"""Checkpoint sampling and ETA interpolation (pure logic, no I/O)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from . import geo


def scale_cumulative(raw_cum: list[float], target_total: float) -> list[float]:
    """Scale haversine cumulatives so the final value equals the router total."""
    if not raw_cum:
        return []
    raw_total = raw_cum[-1]
    if raw_total <= 0:
        return [0.0] * len(raw_cum)
    factor = target_total / raw_total
    scaled = [v * factor for v in raw_cum]
    scaled[-1] = target_total
    return scaled


def prepare_polyline(points, router_distance_mi: float):
    """Return (scaled_cumulative_miles, total_miles) for a full-res polyline."""
    raw = geo.cumulative_miles(points)
    scaled = scale_cumulative(raw, float(router_distance_mi))
    return scaled, float(router_distance_mi)


def checkpoint_miles(total_miles: float, interval: float) -> list[float]:
    """0, N, 2N, ... strictly below total, then total itself.

    If the last regular checkpoint is within 1.0 mile of the destination it
    is dropped (the destination replaces it).
    """
    total = float(total_miles)
    if total <= 0:
        return [0.0]
    miles: list[float] = []
    m = 0.0
    while m < total:
        miles.append(m)
        m += interval
    # Never drop the origin: for sub-mile trips miles==[0.0] must survive.
    if len(miles) > 1 and total - miles[-1] < 1.0:
        miles.pop()
    miles.append(total)
    return miles


def time_profile_anchors(profile, total_miles: float, total_duration_s: float):
    """Normalize a time profile to sorted (mile, cum_seconds) anchors.

    ``profile`` entries are (mile, cum_seconds) pairs. The last anchor is
    forced to (total_miles, total_duration_s). Returns None when unusable.
    """
    if not profile:
        return None
    anchors = [(float(m), float(s)) for m, s in profile if m is not None and s is not None]
    anchors = [a for a in anchors if 0 <= a[0] <= total_miles + 1e-9]
    if not anchors:
        return None
    anchors.sort(key=lambda a: a[0])
    # Deduplicate equal miles keeping the largest seconds (monotone).
    deduped: list[tuple[float, float]] = []
    for mile, sec in anchors:
        if deduped and abs(mile - deduped[-1][0]) < 1e-9:
            deduped[-1] = (mile, max(sec, deduped[-1][1]))
        else:
            deduped.append((mile, sec))
    if deduped[-1][0] < total_miles:
        deduped.append((total_miles, float(total_duration_s)))
    else:
        deduped[-1] = (total_miles, float(total_duration_s))
    if deduped[0][0] > 0:
        deduped.insert(0, (0.0, 0.0))
    return deduped


def time_at_mile(mile: float, profile, total_miles: float, total_duration_s: float) -> float:
    """Seconds from departure at ``mile``.

    Interpolates linearly inside profile anchors; falls back to linear
    scaling ``total_duration * mile / total_miles`` when no profile exists.
    """
    if total_miles <= 0:
        return 0.0
    mile = geo.clamp(float(mile), 0.0, float(total_miles))
    anchors = time_profile_anchors(profile, total_miles, total_duration_s)
    if not anchors:
        return float(total_duration_s) * mile / float(total_miles)
    if mile <= anchors[0][0]:
        return anchors[0][1]
    if mile >= anchors[-1][0]:
        return anchors[-1][1]
    for (m0, s0), (m1, s1) in zip(anchors, anchors[1:]):
        if m0 <= mile <= m1:
            if m1 == m0:
                return s1
            frac = (mile - m0) / (m1 - m0)
            return s0 + frac * (s1 - s0)
    return float(total_duration_s) * mile / float(total_miles)


def forecast_hour(eta: datetime) -> datetime:
    """Round ETA to the nearest hour; :30 rounds up. Result is hour-floored UTC."""
    if eta.tzinfo is None:
        eta = eta.replace(tzinfo=timezone.utc)
    eta_utc = eta.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    # Compare against :30 using microseconds of the original ETA.
    original = eta.astimezone(timezone.utc)
    if original.minute * 60 + original.second + original.microsecond / 1e6 >= 1800:
        return eta_utc + timedelta(hours=1)
    return eta_utc


def pick_forecast(eta: datetime, available_hours: list[datetime]):
    """Return (forecast_time, beyond_forecast).

    Rounds ETA to the nearest hour. If that hour is after the last available
    hour, returns the last hour with beyond_forecast=True.
    """
    if not available_hours:
        return None, False
    wanted = forecast_hour(eta)
    hours = sorted(available_hours)
    if wanted > hours[-1]:
        return hours[-1], True
    if wanted < hours[0]:
        return hours[0], False
    # available_hours are normally contiguous hourly values.
    return wanted, False
