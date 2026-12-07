"""API views: health, geocode, routes, score, heatmap.

State: routes_id -> stored routes (full-res geometry + time profile) in
LocMemCache, TTL 30 min. Candidate sets are also cached 1 h by rounded
origin/destination. No database models.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from ..services import candidates as candidates_svc
from ..services import geo, sampling
from ..services import geocode as geocode_svc
from ..services import heatmap as heatmap_svc
from ..services import recommend as recommend_svc
from ..services import routing as routing_svc
from ..services import weather as weather_svc
from ..services.risk import classify_checkpoint
from . import errors
from .serializers import HeatmapRequestSerializer, RoutesRequestSerializer, ScoreRequestSerializer

logger = logging.getLogger(__name__)

SYNTHETIC_SCENARIOS = ("windy", "blizzard", "storm")
METNO_WARNING = {
    "code": "WEATHER_FALLBACK_PROVIDER",
    "message": "Weather fallback: MET Norway (Locationforecast 2.0) — Open-Meteo was unavailable.",
}


class RoutesScoreThrottle(AnonRateThrottle):
    """30/min on /routes and /score (rate from REST_FRAMEWORK settings)."""

    scope = "routes_score"


class GeocodeThrottle(AnonRateThrottle):
    """120/min on /geocode."""

    scope = "geocode"


def _iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _error_from_serializer(serializer):
    fields = {}
    for field, msgs in serializer.errors.items():
        first = msgs[0] if msgs else "Invalid value"
        fields[field] = str(first)
    return errors.invalid_input("Invalid input", fields=fields)


def _debug_scenario(request_data):
    scenario = request_data.get("debug_weather_scenario")
    if not scenario:
        return None
    if not getattr(settings, "DEBUG_SCENARIOS", False):
        return None
    if scenario not in SYNTHETIC_SCENARIOS:
        return None
    return scenario


def _validate_departure(departure: datetime):
    now = datetime.now(timezone.utc)
    dep = departure
    if dep.tzinfo is None:
        dep = dep.replace(tzinfo=timezone.utc)
    if dep < now - timedelta(hours=1) or dep > now + timedelta(days=14):
        raise errors.departure_out_of_range()
    return dep


def _round5(v):
    return round(float(v), 5)


# ---------------------------------------------------------------------------
# Health / geocode
# ---------------------------------------------------------------------------

class HealthView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        return Response({"status": "ok"})


class GeocodeView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = [GeocodeThrottle]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if not q:
            raise errors.invalid_input("Missing query parameter 'q'", fields={"q": "Required"})
        focus_lat = request.query_params.get("focus_lat")
        focus_lng = request.query_params.get("focus_lng")
        try:
            flat = float(focus_lat) if focus_lat not in (None, "") else None
            flng = float(focus_lng) if focus_lng not in (None, "") else None
        except (TypeError, ValueError) as exc:
            raise errors.invalid_input(
                "Invalid focus coordinates",
                fields={"focus_lat": "Must be a number", "focus_lng": "Must be a number"},
            ) from exc
        if (flat is not None and not (-90 <= flat <= 90)) or (
            flng is not None and not (-180 <= flng <= 180)
        ):
            raise errors.invalid_input(
                "Invalid focus coordinates",
                fields={"focus_lat": "Latitude must be between -90 and 90",
                        "focus_lng": "Longitude must be between -180 and 180"},
            )
        if not getattr(settings, "ORS_API_KEY", ""):
            raise errors.ApiError(
                "GEOCODE_UNAVAILABLE",
                "Place search is not configured on the server",
                status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        try:
            results = geocode_svc.autocomplete(q, focus_lat=flat, focus_lng=flng, limit=6)
        except geocode_svc.GeocodeNotFound as exc:
            raise errors.geocode_not_found(str(exc)) from exc
        except geocode_svc.GeocodeUnavailable as exc:
            raise errors.ApiError(
                "GEOCODE_UNAVAILABLE", str(exc), status.HTTP_503_SERVICE_UNAVAILABLE
            ) from exc
        except routing_svc.RoutingTimeout as exc:
            raise errors.upstream_timeout("Geocoding timed out") from exc
        return Response([
            {"label": r["label"], "lat": _round5(r["lat"]), "lng": _round5(r["lng"])}
            for r in results
        ])


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

def _stored_route(route: dict, idx: int) -> dict:
    # ``idx`` is 1-based (r1, r2, ...); the stable public label is the
    # corresponding letter (A, B, C, ...) in router order.
    points = route["geometry_points"]
    simplified = geo.simplify_for_display(points, tolerance_m=50.0, max_points=3000)
    return {
        "id": f"r{idx}",
        "label": route.get("label") or recommend_svc.label_for_index(idx - 1),
        "summary": route.get("summary", ""),
        "distance_mi": round(float(route["distance_mi"]), 3),
        "duration_s": int(round(float(route["duration_s"]))),
        "geometry_points": points,
        "display_geometry": {
            "type": "LineString",
            "coordinates": geo.to_geojson_coords(simplified),
        },
        "time_profile": route.get("time_profile"),
        "provider": route.get("provider", "ors"),
    }


class RoutesView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = [RoutesScoreThrottle]

    def post(self, request):
        serializer = RoutesRequestSerializer(data=request.data)
        if not serializer.is_valid():
            raise _error_from_serializer(serializer)
        data = serializer.validated_data
        try:
            origin = geocode_svc.resolve_endpoint(data["origin"])
            destination = geocode_svc.resolve_endpoint(data["destination"])
        except geocode_svc.GeocodeNotFound as exc:
            raise errors.geocode_not_found(str(exc)) from exc
        except geocode_svc.GeocodeUnavailable as exc:
            raise errors.ApiError(
                "GEOCODE_UNAVAILABLE", str(exc), status.HTTP_503_SERVICE_UNAVAILABLE
            ) from exc
        except routing_svc.RoutingTimeout as exc:
            raise errors.upstream_timeout("Geocoding timed out") from exc

        origin_pt = (float(origin["lat"]), float(origin["lng"]))
        dest_pt = (float(destination["lat"]), float(destination["lng"]))

        cand_key = (
            f"candidates:{origin_pt[0]:.4f},{origin_pt[1]:.4f}:"
            f"{dest_pt[0]:.4f},{dest_pt[1]:.4f}"
        )
        cached = cache.get(cand_key)
        warnings: list[dict] = []
        provider = "ors"
        try:
            if cached is not None:
                chosen = cached["routes"]
                provider = cached.get("provider", "ors")
                warnings = list(cached.get("warnings", []))
            else:
                chosen_raw, provider, warnings = candidates_svc.fetch_candidates(origin_pt, dest_pt)
                chosen = chosen_raw
                cache.set(cand_key, {"routes": chosen, "provider": provider, "warnings": warnings}, timeout=3600)
        except routing_svc.RoutingTimeout as exc:
            raise errors.upstream_timeout("Routing timed out") from exc
        except routing_svc.RoutingUnavailable as exc:
            raise errors.routing_failed(str(exc) or "Routing failed") from exc

        if not chosen:
            raise errors.routing_failed("No route found")

        # F6 snap check: never store/serve a route whose endpoints snapped
        # far away from the requested origin/destination (also protects
        # candidates served from the 1 h candidate cache above).
        chosen = candidates_svc.filter_snapped_routes(chosen, origin_pt, dest_pt)
        if not chosen:
            raise errors.no_route()

        stored = []
        public_routes = []
        for i, route in enumerate(chosen, start=1):
            s = _stored_route(route, i)
            stored.append(s)
            public_routes.append({
                "id": s["id"],
                "label": s["label"],
                "summary": s["summary"],
                "distance_mi": s["distance_mi"],
                "duration_s": s["duration_s"],
                "geometry": s["display_geometry"],
            })

        routes_id = secrets.token_urlsafe(16)
        payload = {
            "origin": {"lat": _round5(origin_pt[0]), "lng": _round5(origin_pt[1]), "label": origin.get("label", "")},
            "destination": {"lat": _round5(dest_pt[0]), "lng": _round5(dest_pt[1]), "label": destination.get("label", "")},
            "routes": stored,
            "provider": provider,
        }
        cache.set(f"routes:{routes_id}", payload, timeout=1800)

        # Re-derive warnings if cached set had <3 (fetch_candidates already did).
        if len(public_routes) < 3 and not any(w["code"] == "FEWER_THAN_3_ROUTES" for w in warnings):
            warnings.append({
                "code": "FEWER_THAN_3_ROUTES",
                "message": f"Only {len(public_routes)} route(s) available for this trip.",
            })

        return Response({
            "routes_id": routes_id,
            "origin": payload["origin"],
            "destination": payload["destination"],
            "routes": public_routes,
            "warnings": warnings,
            "provider": provider,
        })


# ---------------------------------------------------------------------------
# Score
# ---------------------------------------------------------------------------

def _score_routes(stored_payload, departure, load_lb, interval, scenario):
    """Returns (scored_routes, corridor_assignment, warnings, provider).

    Raises ApiError on weather failures. ``provider`` is the weather
    provider that produced the data ("synthetic" | "open-meteo" | "metno").
    """
    routes = stored_payload["routes"]
    fastest_route_id = None
    if routes:
        fastest_route_id = min(routes, key=lambda r: float(r["duration_s"]))["id"]
    # Build per-route sampling skeleton to know ETAs/window end.
    route_data = []
    max_eta = departure
    for route in routes:
        points = route["geometry_points"]
        total_mi = float(route["distance_mi"])
        cum, _ = sampling.prepare_polyline(points, total_mi)
        miles = sampling.checkpoint_miles(total_mi, float(interval))
        checkpoints_raw = []
        for mile in miles:
            seconds = sampling.time_at_mile(mile, route.get("time_profile"), total_mi, float(route["duration_s"]))
            eta = departure + timedelta(seconds=seconds)
            max_eta = max(max_eta, eta)
            lat, lng = geo.point_at_distance(points, cum, mile)
            checkpoints_raw.append({"mile": float(mile), "lat": float(lat), "lng": float(lng), "eta": eta})
        route_data.append({"route": route, "points": points, "cum": cum, "checkpoints": checkpoints_raw})

    # Corridor cells from all routes.
    polylines = [rd["route"]["geometry_points"] for rd in route_data]
    corridor_cells, cell_deg = heatmap_svc.corridor_cells(polylines)

    # Weather window: departure-1h .. max_eta+2h (hour aligned), also cover heatmap start.
    window_start = (departure - timedelta(hours=2)).replace(minute=0, second=0, microsecond=0)
    window_end = (max_eta + timedelta(hours=3)).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    # Cap window length reasonably (14 days departure + travel).
    window_hours = []
    cur = window_start
    while cur <= window_end:
        window_hours.append(cur)
        cur += timedelta(hours=1)

    # Unique checkpoint cells (+ corridor cells for shared cache warmth).
    needed_cells = set(corridor_cells)
    for rd in route_data:
        for cp in rd["checkpoints"]:
            needed_cells.add(weather_svc.snap_cell(cp["lat"], cp["lng"], cell_deg))

    # For the "storm" demo scenario the base weather is calm everywhere
    # (storm_cells=set()); the storm itself is applied deterministically
    # below as a ~120 mi wide band centred on the fastest route's midpoint
    # (which lies in its middle third), never via the heatmap geographic
    # band used by the standalone heatmap endpoint.
    storm_cells = set() if scenario == "storm" else None
    try:
        series_map, weather_provider = weather_svc.fetch_cells_with_provider(
            sorted(needed_cells), window_hours, scenario=scenario, storm_cells=storm_cells
        )
    except weather_svc.WeatherRateLimited as exc:
        raise errors.weather_rate_limited() from exc
    except weather_svc.WeatherTimeout as exc:
        raise errors.upstream_timeout("Weather request timed out") from exc
    except weather_svc.WeatherUnavailable as exc:
        raise errors.weather_unavailable(str(exc)) from exc

    warnings = []
    scored = []
    for route_pos, rd in enumerate(route_data):
        route = rd["route"]
        points = rd["points"]
        cum = rd["cum"]
        total_mi = float(route["distance_mi"])
        checkpoints_out = []
        for seq, cp in enumerate(rd["checkpoints"], start=1):
            cell = weather_svc.snap_cell(cp["lat"], cp["lng"], cell_deg)
            series = series_map.get(cell, {})
            if not series:
                raise errors.weather_unavailable("Weather data unavailable for a checkpoint cell")
            available = sorted(series.keys())
            forecast_time, beyond = sampling.pick_forecast(cp["eta"], available)
            if forecast_time is None:
                raise errors.weather_unavailable("Weather data unavailable")
            if forecast_time < available[0]:
                raise errors.weather_unavailable("Weather data unavailable for requested time")
            vals = series.get(forecast_time)
            if vals is None or any(v is None for v in vals):
                raise errors.weather_unavailable("Weather data unavailable for a checkpoint hour")
            wind, rain, snow = vals
            if (
                scenario == "storm"
                and route["id"] == fastest_route_id
                and total_mi > 0
                and abs(float(cp["mile"]) - total_mi / 2.0) <= 60.0
                and departure + timedelta(hours=2) <= cp["eta"] <= departure + timedelta(hours=14)
            ):
                # Demo storm: Severe wind (45-54 mph band) + moderate snow
                # in a ~120 mi wide band centred on the fastest route's
                # midpoint only (brief F7: about 120 mi wide, on the
                # route's middle third, +2h..+14h, calm elsewhere).
                wind, rain, snow = 50.0, 0.0, 0.8
            category, reasons = classify_checkpoint(wind, rain, snow, load_lb)
            checkpoints_out.append({
                "seq": seq,
                "mile": round(float(cp["mile"]), 3),
                "lat": _round5(cp["lat"]),
                "lng": _round5(cp["lng"]),
                "eta": _iso(cp["eta"]),
                "forecast_time": _iso(forecast_time),
                "wind_mph": round(float(wind), 2),
                "rain_in_hr": round(float(rain), 4),
                "snow_in_hr": round(float(snow), 4),
                "category": category,
                "reasons": reasons,
                "beyond_forecast": bool(beyond),
            })

        metrics = recommend_svc.route_metrics(checkpoints_out, total_mi, float(route["duration_s"]))
        arrival_eta = departure + timedelta(seconds=float(route["duration_s"]))

        # Segments: slice full-res line between checkpoint miles.
        segments = []
        miles_list = [c["mile"] for c in checkpoints_out]
        for idx, cp in enumerate(checkpoints_out):
            from_mile = float(cp["mile"])
            to_mile = float(miles_list[idx + 1]) if idx + 1 < len(miles_list) else from_mile
            if idx + 1 < len(miles_list):
                seg_points = _slice_polyline(points, cum, from_mile, to_mile)
            else:
                seg_points = [geo.point_at_distance(points, cum, from_mile)]
                # Destination segment has zero length numerically; keep a
                # degenerate 2-point linestring so clients can style it.
                if len(seg_points) == 1:
                    seg_points = [seg_points[0], seg_points[0]]
            if len(seg_points) < 2:
                seg_points = [seg_points[0], seg_points[0]] if seg_points else [[0, 0], [0, 0]]
            simplified = geo.simplify_for_display(seg_points, tolerance_m=50.0, max_points=3000)
            segments.append({
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": geo.to_geojson_coords(simplified)},
                "properties": {
                    "route_id": route["id"],
                    "index": idx,
                    "category": cp["category"],
                    "from_mile": round(from_mile, 3),
                    "to_mile": round(to_mile, 3),
                },
            })

        scored.append({
            "id": route["id"],
            "label": route.get("label") or recommend_svc.label_for_index(route_pos),
            "summary": route.get("summary", ""),
            "distance_mi": total_mi,
            "duration_s": int(route["duration_s"]),
            "arrival_eta": _iso(arrival_eta),
            "risk_miles": metrics["risk_miles"],
            "average_risk": metrics["average_risk"],
            "worst": {
                "category": metrics["worst"]["category"] if metrics["worst"] else "Low",
                "mile": metrics["worst"]["mile"] if metrics["worst"] else 0,
                "eta": metrics["worst"]["eta"] if metrics["worst"] else _iso(departure),
            },
            "sort_key": metrics["sort_key"],
            "sort_key_computed": metrics["sort_key"],
            "segments": {"type": "FeatureCollection", "features": segments},
            "checkpoints": checkpoints_out,
        })

    ranked = recommend_svc.rank_routes(scored)
    if ranked and all(float(r["risk_miles"].get("no_travel", 0)) > 0 for r in ranked):
        warnings.append({
            "code": "ALL_ROUTES_NO_TRAVEL",
            "message": "No route is clear at the forecast arrival times. "
                       "Consider changing the departure time.",
        })
    if scenario in SYNTHETIC_SCENARIOS:
        warnings.append({
            "code": "SYNTHETIC_DEMO_WEATHER",
            "message": f"SYNTHETIC DEMO WEATHER ({scenario}) — not real forecast data.",
        })
    if weather_provider == "metno":
        warnings.append(dict(METNO_WARNING))
    corridor = {"cell_deg": cell_deg, "cells": [[c[0], c[1]] for c in corridor_cells]}
    return ranked, corridor, warnings, weather_provider


def _slice_polyline(points, cum, from_mile, to_mile):
    """Full-res points between two miles (inclusive ends)."""
    if to_mile <= from_mile:
        pt = geo.point_at_distance(points, cum, from_mile)
        return [pt, pt]
    out = [geo.point_at_distance(points, cum, from_mile)]
    for p, c in zip(points, cum):
        if from_mile < c < to_mile:
            out.append(p)
    out.append(geo.point_at_distance(points, cum, to_mile))
    # Dedupe consecutive duplicates.
    deduped = []
    for p in out:
        if not deduped or p != deduped[-1]:
            deduped.append(p)
    if len(deduped) < 2:
        deduped.append(deduped[0])
    return deduped


def _departure_hour_iso(departure: datetime) -> str:
    dep = departure
    if dep.tzinfo is None:
        dep = dep.replace(tzinfo=timezone.utc)
    floored = dep.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    return _iso(floored)


def _scenario_key(scenario) -> str:
    return scenario or "real"


def _stale_key(stored, departure, load, interval, scenario) -> str:
    """Per-trip stale-while-error cache key (F2).

    Keyed by rounded (4dp) origin/destination from the stored payload,
    departure hour (UTC), load, sample interval and scenario (or "real"
    for live weather), so a cached body is only ever served for the exact
    parameters that produced it — synthetic weather is never stored under
    or served from a real-weather key.
    """
    origin = stored["origin"]
    destination = stored["destination"]
    return (
        f"stale-score:"
        f"{float(origin['lat']):.4f},{float(origin['lng']):.4f}:"
        f"{float(destination['lat']):.4f},{float(destination['lng']):.4f}:"
        f"{_departure_hour_iso(departure)}:"
        f"{float(load):g}:{int(interval)}:{_scenario_key(scenario)}"
    )


def _cached_departure_hour_matches(cached, departure) -> bool:
    value = cached.get("departure_hour")
    if value is None:
        return False
    wanted = _departure_hour_iso(departure)
    if value == wanted:
        return True
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return False
    return _departure_hour_iso(parsed) == wanted


class ScoreView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = [RoutesScoreThrottle]

    def post(self, request):
        serializer = ScoreRequestSerializer(data=request.data)
        if not serializer.is_valid():
            raise _error_from_serializer(serializer)
        data = serializer.validated_data
        departure = _validate_departure(data["departure"])
        load_lb = float(data["load_weight_lb"])
        interval = int(data["sample_interval_miles"])
        scenario = _debug_scenario(request.data)
        if request.data.get("debug_weather_scenario") and not getattr(settings, "DEBUG_SCENARIOS", False):
            # Silently ignore when disabled (field accepted but no-op).
            scenario = None

        stored = cache.get(f"routes:{data['routes_id']}")
        if stored is None:
            raise errors.routes_expired()

        stale_key = _stale_key(stored, departure, load_lb, interval, scenario)
        try:
            ranked, corridor, warnings, weather_provider = _score_routes(
                stored, departure, load_lb, interval, scenario
            )
        except errors.ApiError as exc:
            if exc.code == "WEATHER_RATE_LIMITED":
                cached = cache.get(stale_key)
                if (
                    cached is not None
                    and _cached_departure_hour_matches(cached, departure)
                    and cached.get("scenario") in (_scenario_key(scenario), scenario)
                ):
                    body = dict(cached["body"])
                    body["warnings"] = list(body.get("warnings", [])) + [{
                        "code": "STALE_WHILE_ERROR",
                        "message": f"Showing cached results from {cached['saved_at']}",
                    }]
                    return Response(body)
            raise

        recommended_id = ranked[0]["id"] if ranked else None
        routes_out = []
        for r in ranked:
            routes_out.append({
                "id": r["id"],
                "label": r.get("label", ""),
                "rank": r["rank"],
                "recommended": r["recommended"],
                "summary": r["summary"],
                "distance_mi": r["distance_mi"],
                "duration_s": r["duration_s"],
                "arrival_eta": r["arrival_eta"],
                "risk_miles": r["risk_miles"],
                "average_risk": r["average_risk"],
                "worst": r["worst"],
                "sort_key": r["sort_key"],
                "reason": r["reason"],
                "segments": r["segments"],
                "checkpoints": r["checkpoints"],
            })

        attribution = weather_svc.ATTRIBUTION
        if weather_provider == "metno":
            attribution = f"{attribution}; {getattr(weather_svc, 'METNO_ATTRIBUTION', 'Weather data by MET Norway (Locationforecast 2.0)')}"
        body = {
            "recommended_route_id": recommended_id,
            "routes": routes_out,
            "corridor": corridor,
            "warnings": warnings,
            "attribution": attribution,
        }
        cache.set(
            stale_key,
            {
                "body": body,
                "saved_at": _iso(datetime.now(timezone.utc)),
                "departure_hour": _departure_hour_iso(departure),
                "scenario": _scenario_key(scenario),
            },
            timeout=86400,
        )
        return Response(body)


# ---------------------------------------------------------------------------
# Heatmap
# ---------------------------------------------------------------------------

class HeatmapView(APIView):
    authentication_classes = []
    permission_classes = []

    def post(self, request):
        serializer = HeatmapRequestSerializer(data=request.data)
        if not serializer.is_valid():
            raise _error_from_serializer(serializer)
        data = serializer.validated_data
        start = data["start"]
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        start_utc = start.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
        load_lb = float(data["load_weight_lb"])
        scenario = _debug_scenario(request.data)
        cells = [(float(c[0]), float(c[1])) for c in data["cells"]]

        # Cell size comes from the corridor returned by /score (0.25 or 0.5);
        # default 0.25 for direct callers. The requested cells are already
        # snapped centers, so no re-snapping happens here.
        cell_deg = data.get("cell_deg") or weather_svc.DEFAULT_CELL_DEG
        window = [start_utc + timedelta(hours=k) for k in range(49)]
        try:
            series_map, weather_provider = weather_svc.fetch_cells_with_provider(
                cells, window, scenario=scenario
            )
        except weather_svc.WeatherRateLimited as exc:
            raise errors.weather_rate_limited() from exc
        except weather_svc.WeatherTimeout as exc:
            raise errors.upstream_timeout("Weather request timed out") from exc
        except weather_svc.WeatherUnavailable as exc:
            raise errors.weather_unavailable(str(exc)) from exc

        frames = heatmap_svc.build_frames(cells, series_map, start_utc, load_lb, hours=48)
        warnings = []
        if scenario in SYNTHETIC_SCENARIOS:
            warnings.append({
                "code": "SYNTHETIC_DEMO_WEATHER",
                "message": f"SYNTHETIC DEMO WEATHER ({scenario}) — not real forecast data.",
            })
        attribution = weather_svc.ATTRIBUTION
        if weather_provider == "metno":
            warnings.append(dict(METNO_WARNING))
            attribution = f"{attribution}; {getattr(weather_svc, 'METNO_ATTRIBUTION', 'Weather data by MET Norway (Locationforecast 2.0)')}"
        return Response({
            "start": _iso(start_utc),
            "hours": 48,
            "cell_deg": cell_deg,
            "cells": [[c[0], c[1]] for c in cells],
            "frames": frames,
            "warnings": warnings,
            "attribution": attribution,
        })
