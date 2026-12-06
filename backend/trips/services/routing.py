"""Routing/geocoding HTTP clients for ORS, Mapbox and OSRM (network).

Returns normalized route dicts:
  {id, provider, distance_mi, duration_s, summary,
   geometry_points: [(lat,lng)...], time_profile: [(mile, seconds)...] | None}
"""

from __future__ import annotations

import logging

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

ORS_BASE = "https://api.heigit.org/openrouteservice"


def _ors_base() -> str:
    return (getattr(settings, "ORS_BASE_URL", "") or ORS_BASE).rstrip("/")
OSRM_DEMO = "https://router.project-osrm.org"
MAPBOX_BASE = "https://api.mapbox.com"
METERS_PER_MILE = 1609.344


class RoutingUnavailable(Exception):
    pass


class RoutingTimeout(Exception):
    pass


class NoRoutablePoint(Exception):
    pass


def _timeout():
    return httpx.Timeout(connect=3.0, read=30.0, write=5.0, pool=3.0)


def _ors_key():
    return getattr(settings, "ORS_API_KEY", "") or ""


def _ors_headers():
    key = _ors_key()
    if not key:
        raise RoutingUnavailable("ORS_API_KEY is not configured")
    return {"Authorization": key, "Content-Type": "application/json"}


def _summarize_from_steps(steps, limit=3):
    """Road names with greatest distance from ORS/Mapbox/OSRM steps."""
    distance_by_name = {}
    order = []
    for step in steps or []:
        props = step.get("properties") or {}
        name = step.get("name") or props.get("name") or ""
        if not name:
            continue
        dist = step.get("distance")
        if dist is None:
            dist = props.get("distance", 0) or 0
        if name not in distance_by_name:
            order.append(name)
            distance_by_name[name] = 0.0
        distance_by_name[name] += float(dist)
    ranked = sorted(order, key=lambda n: distance_by_name[n], reverse=True)
    return ranked[:limit]


def _geojson_to_points(geometry):
    coords = (geometry or {}).get("coordinates") or []
    points = []
    for c in coords:
        if len(c) >= 2:
            points.append((float(c[1]), float(c[0])))
    return points


def _parse_ors_feature(feature, idx, coords_for_via=None):
    props = feature.get("properties") or {}
    summary = props.get("summary") or {}
    dist_m = props.get("distance")
    dur_s = props.get("duration")
    if dist_m is None:
        dist_m = summary.get("distance")
    if dur_s is None:
        dur_s = summary.get("duration")
    geometry = feature.get("geometry") or {}
    points = _geojson_to_points(geometry)
    segments = props.get("segments") or []
    steps = []
    for seg in segments:
        steps.extend(seg.get("steps") or [])
    names = _summarize_from_steps(steps)
    via_summary = "via " + " · ".join(names) if names else (summary.get("via") or "")
    return {
        "id": f"route-{idx}",
        "provider": "ors",
        "distance_m": float(dist_m or 0),
        "distance_mi": float(dist_m or 0) / METERS_PER_MILE,
        "duration_s": float(dur_s or 0),
        "summary": via_summary,
        "geometry_points": points,
        "steps": steps,
    }


def _build_time_profile(steps, distance_mi):
    """Anchors (cum_miles_at_step_end, cum_seconds). None if no steps."""
    if not steps:
        return None
    anchors = []
    cum_m = 0.0
    cum_s = 0.0
    for step in steps:
        dist = step.get("distance")
        dur = step.get("duration")
        props = step.get("properties") or {}
        if dist is None:
            dist = props.get("distance", 0) or 0
        if dur is None:
            dur = props.get("duration", 0) or 0
        cum_m += float(dist)
        cum_s += float(dur)
        anchors.append((cum_m / METERS_PER_MILE, cum_s))
    if not anchors:
        return None
    # Scale miles to router total, force last anchor.
    raw_total = anchors[-1][0] or distance_mi
    if raw_total > 0 and distance_mi > 0:
        factor = distance_mi / raw_total
        anchors = [(m * factor, s) for m, s in anchors]
    anchors[-1] = (distance_mi, anchors[-1][1])
    return anchors


def ors_directions(coords_lng_lat, alternative_routes=False):
    """POST ORS directions. Returns list of normalized route dicts."""
    body = {"coordinates": coords_lng_lat, "instructions": True}
    if alternative_routes:
        body["alternative_routes"] = {
            "target_count": 3,
            "share_factor": 0.6,
            "weight_factor": 1.4,
        }
    url = f"{_ors_base()}/v2/directions/driving-hgv/geojson"
    try:
        with httpx.Client(timeout=_timeout()) as client:
            resp = client.post(url, json=body, headers=_ors_headers())
    except httpx.TimeoutException as exc:
        raise RoutingTimeout("ORS request timed out") from exc
    except httpx.RequestError as exc:
        raise RoutingUnavailable("ORS request failed") from exc

    if resp.status_code == 429:
        raise RoutingUnavailable("ORS rate limited")
    if resp.status_code >= 400:
        # Error code 2004 = alternatives unsupported beyond 100 km.
        code = None
        detail = ""
        try:
            payload = resp.json()
            err = payload.get("error") or {}
            code = err.get("code")
            detail = str(err.get("message", "")) or str(payload.get("message", ""))
        except Exception:
            detail = resp.text[:200]
        text = f"{code} {detail}".lower()
        if code == 2004 or "2004" in text or "alternative" in text and "100" in text:
            raise NoRoutablePoint(f"ORS alternative routes unavailable (code {code})")
        if "routable point" in text or "within" in text and "radius" in text or "could not find" in text:
            raise NoRoutablePoint(detail or "No routable point near via-point")
        if resp.status_code >= 500:
            raise RoutingUnavailable("ORS server error")
        raise RoutingUnavailable(detail or f"ORS returned HTTP {resp.status_code}")

    try:
        payload = resp.json()
    except Exception as exc:
        raise RoutingUnavailable("ORS returned invalid JSON") from exc
    features = payload.get("features") or []
    routes = []
    for i, feat in enumerate(features):
        route = _parse_ors_feature(feat, i + 1)
        if route["geometry_points"] and route["distance_mi"] > 0:
            route["time_profile"] = _build_time_profile(route.pop("steps", []), route["distance_mi"])
            routes.append(route)
    return routes


def mapbox_directions(coords_lng_lat):
    token = getattr(settings, "MAPBOX_TOKEN", "") or ""
    if not token:
        return []
    coord_str = ";".join(f"{lng},{lat}" for lng, lat in coords_lng_lat)
    url = f"{MAPBOX_BASE}/directions/v5/mapbox/driving/{coord_str}"
    params = {
        "alternatives": "true",
        "geometries": "geojson",
        "overview": "full",
        "steps": "true",
        "access_token": token,
    }
    try:
        with httpx.Client(timeout=_timeout()) as client:
            resp = client.get(url, params=params)
    except httpx.TimeoutException as exc:
        raise RoutingTimeout("Mapbox request timed out") from exc
    except httpx.RequestError as exc:
        raise RoutingUnavailable("Mapbox request failed") from exc
    if resp.status_code >= 400:
        raise RoutingUnavailable(f"Mapbox returned HTTP {resp.status_code}")
    payload = resp.json()
    routes = []
    for i, r in enumerate(payload.get("routes") or []):
        points = _geojson_to_points(r.get("geometry") or {})
        if not points:
            continue
        steps = []
        for leg in r.get("legs") or []:
            steps.extend(leg.get("steps") or [])
        names = _summarize_from_steps(steps)
        dist_mi = float(r.get("distance") or 0) / METERS_PER_MILE
        route = {
            "id": f"route-{i + 1}",
            "provider": "mapbox",
            "distance_m": float(r.get("distance") or 0),
            "distance_mi": dist_mi,
            "duration_s": float(r.get("duration") or 0),
            "summary": ("via " + " · ".join(names)) if names else "",
            "geometry_points": points,
            "time_profile": _build_time_profile(steps, dist_mi) if steps else None,
        }
        routes.append(route)
    return routes


def osrm_directions(origin_latlng, dest_latlng, via=None):
    """OSRM directions, optionally through a ``via`` (lat, lng) point."""
    olat, olng = origin_latlng
    dlat, dlng = dest_latlng
    coords = f"{olng},{olat}"
    if via is not None:
        vlat, vlng = via
        coords += f";{vlng},{vlat}"
    coords += f";{dlng},{dlat}"
    url = f"{OSRM_DEMO}/route/v1/driving/{coords}"
    params = {
        "alternatives": "3",
        "overview": "full",
        "geometries": "geojson",
        "steps": "true",
    }
    try:
        with httpx.Client(timeout=_timeout()) as client:
            resp = client.get(url, params=params)
    except httpx.TimeoutException as exc:
        raise RoutingTimeout("OSRM request timed out") from exc
    except httpx.RequestError as exc:
        raise RoutingUnavailable("OSRM request failed") from exc
    if resp.status_code >= 400:
        raise RoutingUnavailable(f"OSRM returned HTTP {resp.status_code}")
    payload = resp.json()
    routes = []
    for i, r in enumerate(payload.get("routes") or []):
        points = _geojson_to_points(r.get("geometry") or {})
        if not points:
            continue
        steps = []
        for leg in r.get("legs") or []:
            steps.extend(leg.get("steps") or [])
        names = _summarize_from_steps(steps)
        dist_mi = float(r.get("distance") or 0) / METERS_PER_MILE
        routes.append({
            "id": f"route-{i + 1}",
            "provider": "osrm",
            "distance_m": float(r.get("distance") or 0),
            "distance_mi": dist_mi,
            "duration_s": float(r.get("duration") or 0),
            "summary": ("via " + " · ".join(names)) if names else "",
            "geometry_points": points,
            "time_profile": _build_time_profile(steps, dist_mi) if steps else None,
        })
    return routes
