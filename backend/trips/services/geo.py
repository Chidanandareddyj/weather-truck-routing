"""Pure geometry helpers (no network, no Django).

Coordinates are handled internally as ``(lat, lng)`` tuples, except GeoJSON
output which is ``[lng, lat]``.
"""

from __future__ import annotations

import math

EARTH_RADIUS_MILES = 3958.7613
EARTH_RADIUS_METERS = 6371000.0

Point = tuple[float, float]  # (lat, lng)


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def haversine_miles(a: Point, b: Point) -> float:
    lat1, lng1 = math.radians(a[0]), math.radians(a[1])
    lat2, lng2 = math.radians(b[0]), math.radians(b[1])
    dlat = lat2 - lat1
    dlng = lng2 - lng1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(h)))


def cumulative_miles(points: list[Point]) -> list[float]:
    """Cumulative haversine miles at each vertex (first entry 0)."""
    if not points:
        return []
    out = [0.0]
    for prev, cur in zip(points, points[1:]):
        out.append(out[-1] + haversine_miles(prev, cur))
    return out


def bearing_deg(a: Point, b: Point) -> float:
    """Initial bearing from a to b, degrees clockwise from north."""
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlng = math.radians(b[1] - a[1])
    x = math.sin(dlng) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlng)
    return (math.degrees(math.atan2(x, y)) + 360.0) % 360.0


def destination_point(a: Point, bearing_degrees: float, distance_miles: float) -> Point:
    """Point reached by travelling distance from a along a bearing."""
    if distance_miles == 0:
        return a
    delta = distance_miles / EARTH_RADIUS_MILES
    theta = math.radians(bearing_degrees)
    lat1, lng1 = math.radians(a[0]), math.radians(a[1])
    lat2 = math.asin(
        math.sin(lat1) * math.cos(delta) + math.cos(lat1) * math.sin(delta) * math.cos(theta)
    )
    lng2 = lng1 + math.atan2(
        math.sin(theta) * math.sin(delta) * math.cos(lat1),
        math.cos(delta) - math.sin(lat1) * math.sin(lat2),
    )
    lng = (math.degrees(lng2) + 540.0) % 360.0 - 180.0
    return (math.degrees(lat2), lng)


def offset_perpendicular(point: Point, bearing: float, offset_miles: float, side: int) -> Point:
    """Move ``point`` sideways. side=+1 is right of travel, -1 is left."""
    return destination_point(point, (bearing + 90.0 * side) % 360.0, abs(offset_miles))


def point_at_distance(points: list[Point], cum: list[float], mile: float) -> Point:
    """Interpolated position at ``mile`` along the polyline."""
    if not points:
        raise ValueError("empty polyline")
    if mile <= 0 or len(points) == 1:
        return points[0]
    total = cum[-1]
    if mile >= total:
        return points[-1]
    for i in range(1, len(points)):
        if cum[i] >= mile:
            seg = cum[i] - cum[i - 1]
            if seg <= 0:
                return points[i]
            frac = (mile - cum[i - 1]) / seg
            lat = points[i - 1][0] + frac * (points[i][0] - points[i - 1][0])
            lng = points[i - 1][1] + frac * (points[i][1] - points[i - 1][1])
            return (lat, lng)
    return points[-1]


def local_bearing_at(points: list[Point], cum: list[float], mile: float) -> float:
    if len(points) < 2:
        return 0.0
    mile = clamp(mile, 0.0, cum[-1])
    for i in range(1, len(points)):
        if cum[i] >= mile and cum[i] > cum[i - 1]:
            return bearing_deg(points[i - 1], points[i])
    return bearing_deg(points[-2], points[-1])


def straight_line_miles(a: Point, b: Point) -> float:
    return haversine_miles(a, b)


def _dist_point_to_segment_m(p: Point, a: Point, b: Point) -> float:
    """Distance (meters) from p to segment a-b in a local equirectangular frame."""
    # Scale longitude by cos(mean latitude) so degrees are comparable.
    ref_lat = math.radians((a[0] + b[0] + p[0]) / 3.0)
    kx = EARTH_RADIUS_METERS * math.cos(ref_lat)
    ky = EARTH_RADIUS_METERS

    def xy(pt: Point) -> tuple[float, float]:
        return (math.radians(pt[1]) * kx, math.radians(pt[0]) * ky)

    px, py = xy(p)
    ax, ay = xy(a)
    bx, by = xy(b)
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        return math.hypot(px - ax, py - ay)
    t = clamp(((px - ax) * dx + (py - ay) * dy) / length_sq, 0.0, 1.0)
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def min_distance_to_polyline_m(p: Point, points: list[Point]) -> float:
    if not points:
        return math.inf
    if len(points) == 1:
        return haversine_miles(p, points[0]) * 1609.344
    return min(
        _dist_point_to_segment_m(p, a, b) for a, b in zip(points, points[1:])
    )


def sample_points_every(points: list[Point], cum: list[float], step_miles: float) -> list[tuple[float, Point]]:
    """(mile, interpolated point) samples at 0, step, 2*step, ... plus the end."""
    if not points:
        return []
    total = cum[-1]
    miles = []
    m = 0.0
    while m < total:
        miles.append(m)
        m += step_miles
    miles.append(total)
    return [(mi, point_at_distance(points, cum, mi)) for mi in miles]


def perp_distance_m(p: Point, a: Point, b: Point) -> float:
    return _dist_point_to_segment_m(p, a, b)


def douglas_peucker(points: list[Point], tolerance_m: float) -> list[Point]:
    """Simplify a polyline (vertices kept only). Endpoints always kept."""
    if len(points) <= 2:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        if last - first < 2:
            continue
        a, b = points[first], points[last]
        max_dist = -1.0
        max_idx = -1
        for i in range(first + 1, last):
            d = perp_distance_m(points[i], a, b)
            if d > max_dist:
                max_dist, max_idx = d, i
        if max_dist > tolerance_m and max_idx > 0:
            keep[max_idx] = True
            stack.append((first, max_idx))
            stack.append((max_idx, last))
    return [p for p, k in zip(points, keep) if k]


def simplify_for_display(points: list[Point], tolerance_m: float = 50.0, max_points: int = 3000) -> list[Point]:
    if len(points) <= max_points:
        simple = douglas_peucker(points, tolerance_m)
        if len(simple) <= max_points:
            return simple
    # Fall back to a larger tolerance until the point budget is met.
    tol = tolerance_m
    for _ in range(8):
        tol *= 2.0
        simple = douglas_peucker(points, tol)
        if len(simple) <= max_points:
            return simple
    step = math.ceil(len(points) / max_points)
    sampled = points[::step]
    if sampled[-1] != points[-1]:
        sampled.append(points[-1])
    return sampled


def round_coord(value: float, digits: int = 5) -> float:
    return round(float(value), digits)


def to_geojson_coords(points: list[Point], digits: int = 5) -> list[list[float]]:
    return [[round_coord(lng, digits), round_coord(lat, digits)] for lat, lng in points]
