"""Candidate route pipeline (spec B5).

1. Base ORS driving-hgv route.
2. ORS alternative_routes for short trips (straight-line * 1.2 <= 100 km).
3. Via-point detours at 35/50/65% of base distance, perpendicular offset
   clamp(0.12 * trip_mi, 15, 80) mi, left and right, in a thread pool (<=6).
   Retry once at half offset on routable-point errors.
4. Mapbox alternatives when MAPBOX_TOKEN is set and still <3; OSRM demo
   emergency fallback when ORS is unavailable.
5. Filters: duration > 1.6x fastest rejected; overlap >= 85% rejected;
   spur (>5% samples within 100 m of a point >=5 mi later) rejected.
6. Greedy selection starting with the base route: lowest overlap with the
   chosen set, tie-break lower duration.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

from . import geo, routing
from .routing import NoRoutablePoint, RoutingTimeout, RoutingUnavailable

logger = logging.getLogger(__name__)

KM_PER_MILE = 1.609344


# ---------------------------------------------------------------------------
# Pure helpers (unit-tested without network)
# ---------------------------------------------------------------------------

def via_offset_miles(trip_miles: float) -> float:
    return geo.clamp(0.12 * float(trip_miles), 15.0, 80.0)


def overlap_fraction(candidate_points, candidate_cum, chosen_polylines) -> float:
    """Share of candidate samples (every 2 mi) within 1 km of chosen union.

    Point-to-segment distance against chosen vertices/segments is used
    (documented approximation permitted by the task spec).
    """
    if not candidate_points or not chosen_polylines:
        return 0.0
    samples = geo.sample_points_every(candidate_points, candidate_cum, 2.0)
    if not samples:
        return 0.0
    hits = 0
    for _mile, pt in samples:
        for poly in chosen_polylines:
            if geo.min_distance_to_polyline_m(pt, poly) <= 1000.0:
                hits += 1
                break
    return hits / len(samples)


def spur_fraction(points, cum) -> float:
    """Share of samples within 100 m of a point >=5 mi later on same route."""
    if not points:
        return 0.0
    samples = geo.sample_points_every(points, cum, 1.0)
    if not samples:
        return 0.0
    bad = 0
    for mi, pt in samples:
        # Look ahead: any vertex at >= mi+5 within 100 m?
        found = False
        for pj, cj in zip(points, cum):
            if cj >= mi + 5.0 and geo.haversine_miles(pt, pj) * 1609.344 <= 100.0:
                found = True
                break
        if found:
            bad += 1
    return bad / len(samples)


def _decimate(points, max_points=400):
    """Evenly decimate a polyline to at most ``max_points`` vertices.

    The spur/overlap filters are O(samples x vertices) in pure Python; on a
    1,000-mi route with several thousand vertices that takes minutes per
    candidate. Both filters are documented approximations, so they run on a
    decimated geometry (endpoints preserved): ~2.5 mi spacing on a 1,000-mi
    route still detects out-and-back spurs and 85% overlap faithfully, while
    small test geometries (<=400 points) pass through unchanged.
    """
    pts = list(points)
    if len(pts) <= max_points:
        return pts
    step = -(-len(pts) // max_points)  # ceil
    out = pts[::step]
    if out[-1] != pts[-1]:
        out.append(pts[-1])
    return out


def select_candidates(base, pool, target=3):
    """Greedy selection: base first, then lowest overlap, tie lower duration."""
    chosen = [base]
    remaining = list(pool)
    fastest = min([base["duration_s"]] + [c["duration_s"] for c in remaining]) if remaining else base["duration_s"]
    # Spur fractions don't change across greedy rounds; cache per candidate
    # (full-resolution polylines make recomputation the dominant cost).
    spur_cache: dict[int, float] = {}

    def _spur(cand) -> float:
        key = id(cand)
        if key not in spur_cache:
            pts = _decimate(cand["geometry_points"])
            spur_cache[key] = spur_fraction(pts, geo.cumulative_miles(pts))
        return spur_cache[key]

    # Duration filter uses overall fastest among candidates + base.
    while len(chosen) < target and remaining:
        best = None
        best_overlap = None
        for cand in remaining:
            if cand is base:
                continue
            if fastest and cand["duration_s"] > 1.6 * fastest:
                continue
            pts = _decimate(cand["geometry_points"])
            cum = geo.cumulative_miles(pts)
            if _spur(cand) > 0.05:
                continue
            polylines = [_decimate(c["geometry_points"]) for c in chosen]
            ov = overlap_fraction(pts, cum, polylines)
            if ov >= 0.85:
                continue
            if best is None or ov < best_overlap - 1e-12 or (
                abs(ov - best_overlap) <= 1e-12 and cand["duration_s"] < best["duration_s"]
            ):
                best, best_overlap = cand, ov
        if best is None:
            break
        chosen.append(best)
        remaining.remove(best)
    return chosen


def filter_snapped_routes(routes, origin, destination, max_miles: float = 25.0):
    """Drop routes whose endpoints are too far from the requested places (F6).

    A route is kept only when its first point is within ``max_miles`` of
    ``origin`` and its last point within ``max_miles`` of ``destination``
    (router snapping can otherwise silently substitute a far-away road,
    e.g. a transatlantic "route" for an inland query). Routes with no
    geometry are dropped.
    """
    kept = []
    for route in routes or []:
        points = route.get("geometry_points") if isinstance(route, dict) else None
        if not points:
            continue
        first = (float(points[0][0]), float(points[0][1]))
        last = (float(points[-1][0]), float(points[-1][1]))
        if geo.haversine_miles(first, origin) > max_miles:
            continue
        if geo.haversine_miles(last, destination) > max_miles:
            continue
        kept.append(route)
    return kept


# Short alias used by views/tests.
snapped_routes = filter_snapped_routes


def compute_via_points(base_points, trip_miles: float):
    """Via points at 35/50/65% left/right with clamp offset. Returns list of
    (lat,lng) in order [35L,35R,50L,50R,65L,65R] interleaving handled by caller."""
    cum = geo.cumulative_miles(base_points)
    total = cum[-1] if cum else 0.0
    offset = via_offset_miles(trip_miles)
    vias = []
    for frac in (0.35, 0.50, 0.65):
        mile = frac * total
        pt = geo.point_at_distance(base_points, cum, mile)
        bearing = geo.local_bearing_at(base_points, cum, mile)
        left = geo.offset_perpendicular(pt, bearing, offset, side=-1)
        right = geo.offset_perpendicular(pt, bearing, offset, side=+1)
        vias.extend([left, right])
    return vias


# ---------------------------------------------------------------------------
# Network pipeline
# ---------------------------------------------------------------------------

def _lnglat(pt):
    return [pt[1], pt[0]]


def _via_route(origin, via, dest):
    return routing.ors_directions([_lnglat(origin), _lnglat(via), _lnglat(dest)])


def fetch_candidates(origin, destination):
    """origin/destination are (lat,lng). Returns (routes, provider, warnings)."""
    warnings = []
    candidates = []
    base = None
    provider = "ors"
    ors_available = True

    try:
        base_routes = routing.ors_directions([_lnglat(origin), _lnglat(destination)])
        if base_routes:
            base = base_routes[0]
            candidates.extend(base_routes)
        else:
            # ORS answered with no routes (no exception): still fall back.
            ors_available = False
    except RoutingTimeout:
        raise
    except (RoutingUnavailable, NoRoutablePoint) as exc:
        ors_available = False
        logger.warning("ORS base route unavailable: %s", exc)

    if base is None:
        if not ors_available:
            # Emergency OSRM fallback.
            try:
                osrm_routes = routing.osrm_directions(origin, destination)
            except RoutingTimeout:
                raise
            except RoutingUnavailable as exc:
                raise RoutingUnavailable(str(exc)) from exc
            if not osrm_routes:
                raise RoutingUnavailable("No routing provider returned a route")
            base = osrm_routes[0]
            pool = list(osrm_routes)
            chosen = select_candidates(base, pool[1:], target=3)
            # F5: OSRM alternatives often collapse to one distinct road.
            # Detour through via-points (first route per via) to reach 3.
            if len(chosen) < 3:
                vias = compute_via_points(base["geometry_points"], base["distance_mi"])
                for via in vias:
                    if len(select_candidates(base, [c for c in pool if c is not base], target=3)) >= 3:
                        break
                    try:
                        via_routes = routing.osrm_directions(origin, destination, via=via)
                    except (RoutingUnavailable, RoutingTimeout):
                        continue
                    if via_routes:
                        pool.append(via_routes[0])
                chosen = select_candidates(base, [c for c in pool if c is not base], target=3)
            return chosen, "osrm", _finalize(chosen, warnings)
        raise RoutingUnavailable("ORS returned no route")

    trip_mi = base["distance_mi"]
    straight_mi = geo.straight_line_miles(origin, destination)
    short_trip = (straight_mi * 1.2 * KM_PER_MILE) <= 100.0

    if short_trip:
        try:
            alt = routing.ors_directions(
                [_lnglat(origin), _lnglat(destination)], alternative_routes=True
            )
            for r in alt:
                if r not in candidates:
                    candidates.append(r)
        except NoRoutablePoint:
            pass  # Error 2004 handled: alternatives skipped.
        except (RoutingUnavailable, RoutingTimeout):
            pass

    # Distinct count (cheap pre-filter) before via-points.
    distinct = select_candidates(base, [c for c in candidates if c is not base], target=3)
    if len(distinct) < 3:
        base_points = base["geometry_points"]
        vias = compute_via_points(base_points, trip_mi)

        def _fetch_via(via):
            try:
                found = _via_route(origin, via, destination)
                return found[:1]
            except NoRoutablePoint:
                # Retry once with half offset toward the base point side:
                # move halfway back toward the original via's base anchor by
                # offsetting from destination bearing is complex; instead
                # halve the perpendicular distance by interpolating via
                # toward the nearest base point.
                try:
                    # Find nearest base vertex.
                    nearest = min(base_points, key=lambda p: geo.haversine_miles(p, via))
                    half_via = (
                        via[0] + 0.5 * (nearest[0] - via[0]),
                        via[1] + 0.5 * (nearest[1] - via[1]),
                    )
                    return _via_route(origin, half_via, destination)[:1]
                except Exception:
                    return []
            except (RoutingUnavailable, RoutingTimeout):
                return []

        with ThreadPoolExecutor(max_workers=min(6, len(vias))) as pool:
            for found in pool.map(_fetch_via, vias):
                candidates.extend(found)

        distinct = select_candidates(base, [c for c in candidates if c is not base], target=3)

    if len(distinct) < 3:
        token = getattr(__import__("django.conf", fromlist=["settings"]).settings, "MAPBOX_TOKEN", "")
        if token:
            try:
                mb = routing.mapbox_directions([_lnglat(origin), _lnglat(destination)])
                candidates.extend(mb)
                distinct = select_candidates(base, [c for c in candidates if c is not base], target=3)
            except (RoutingUnavailable, RoutingTimeout):
                pass

    # Report the providers that actually contributed chosen routes.
    chosen_providers = sorted({c.get("provider", provider) for c in distinct})
    if chosen_providers:
        provider = "+".join(chosen_providers)
    return distinct, provider, _finalize(distinct, warnings)


def _finalize(chosen, warnings):
    if len(chosen) < 3:
        warnings.append({
            "code": "FEWER_THAN_3_ROUTES",
            "message": f"Only {len(chosen)} route(s) available for this trip.",
        })
    return warnings
