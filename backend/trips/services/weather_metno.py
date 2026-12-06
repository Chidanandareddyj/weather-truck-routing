"""MET Norway Locationforecast 2.0 weather client (network, fallback).

Used only as a fallback when Open-Meteo rate-limits or times out (see
``trips.services.weather.fetch_cells_with_provider``). One request per
grid cell; results are cached 30 minutes per cell in Django's cache.

Snow assumption: MET Norway ``precipitation_amount`` is a liquid-water
equivalent in mm. When ``air_temperature`` is at or below 0 C we assume
all of that precipitation falls as snow at a 10:1 snow-to-liquid ratio
(``snow_in_hr = precip_in * 10``); above 0 C it is all rain. This is a
heuristic demo/fallback approximation, not a phase forecast.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import httpx
from django.core.cache import cache

logger = logging.getLogger(__name__)

BASE_URL = "https://api.met.no/weatherapi/locationforecast/2.0/complete"
USER_AGENT = "weather-truck-routing/1.0 github.com/Chidanandareddyj/weather-truck-routing"
ATTRIBUTION = "Weather data by MET Norway (Locationforecast 2.0)"

MS_TO_MPH = 2.23694
MM_PER_INCH = 25.4
CACHE_TIMEOUT_S = 1800


class MetNoError(Exception):
    pass


class MetNoRateLimited(MetNoError):
    pass


class MetNoUnavailable(MetNoError):
    pass


class MetNoTimeout(MetNoError):
    pass


def _hour_floor(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def _parse_time(value):
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    return _hour_floor(parsed)


def convert_values(air_temperature_c, wind_speed_ms, precipitation_mm):
    """Convert MET Norway units to (wind_mph, rain_in_hr, snow_in_hr).

    ``precipitation_mm`` is the per-hour liquid equivalent (already divided
    by 6 by the caller when it came from ``next_6_hours``). ``None`` inputs
    stay ``None`` so callers can treat that hour as no-data.
    """
    wind_mph = None if wind_speed_ms is None else round(float(wind_speed_ms) * MS_TO_MPH, 2)
    if precipitation_mm is None or air_temperature_c is None:
        return (wind_mph, None, None)
    precip_in = float(precipitation_mm) / MM_PER_INCH
    if float(air_temperature_c) <= 0:
        return (wind_mph, 0.0, round(precip_in * 10.0, 4))
    return (wind_mph, round(precip_in, 4), 0.0)


def _precipitation_mm(data: dict):
    """Per-hour precipitation (mm) from next_1_hours, else next_6_hours/6.

    Returns ``None`` only when no precipitation block/value exists for the
    hour at all.
    """
    if not isinstance(data, dict):
        return None
    for block_name, divisor in (("next_1_hours", 1.0), ("next_6_hours", 6.0)):
        block = data.get(block_name) or {}
        details = block.get("details") or {}
        for key in ("precipitation_amount", "precipitation_amount_mm"):
            if details.get(key) is not None:
                return float(details[key]) / divisor
    return None


def parse_payload(payload, window_hours):
    """Parse one cell's Locationforecast payload into {hour: (wind, rain, snow)}."""
    wanted = {_hour_floor(h) for h in window_hours}
    series = {}
    if not isinstance(payload, dict):
        return series
    timeseries = ((payload.get("properties") or {}).get("timeseries")) or []
    for entry in timeseries:
        if not isinstance(entry, dict) or entry.get("time") is None:
            continue
        try:
            hour = _parse_time(entry["time"])
        except Exception:
            continue
        if hour not in wanted:
            continue
        data = entry.get("data") or {}
        instant = ((data.get("instant") or {}).get("details")) or {}
        series[hour] = convert_values(
            instant.get("air_temperature"),
            instant.get("wind_speed"),
            _precipitation_mm(data),
        )
    return series


def _cache_key(cell, window_hours):
    lat, lng = float(cell[0]), float(cell[1])
    start = _hour_floor(window_hours[0]).strftime("%Y-%m-%dT%H:%M")
    return f"metno:{lat:.4f},{lng:.4f}:{start}:{len(window_hours)}"


def fetch_cell(cell, window_hours):
    """Fetch (or return cached) series for one cell. Raises MetNo* errors."""
    key = _cache_key(cell, window_hours)
    cached = cache.get(key)
    if cached is not None:
        return cached
    lat, lng = float(cell[0]), float(cell[1])
    params = {"lat": f"{lat:.4f}", "lon": f"{lng:.4f}"}
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    timeout = httpx.Timeout(connect=3.0, read=10.0, write=3.0, pool=3.0)
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(BASE_URL, params=params, headers=headers)
    except httpx.TimeoutException as exc:
        raise MetNoTimeout("MET Norway request timed out") from exc
    except httpx.RequestError as exc:
        raise MetNoUnavailable("MET Norway request failed") from exc
    if resp.status_code == 429:
        raise MetNoRateLimited("MET Norway rate limit exceeded")
    if resp.status_code >= 400:
        raise MetNoUnavailable(f"MET Norway returned HTTP {resp.status_code}")
    try:
        payload = resp.json()
    except Exception as exc:
        raise MetNoUnavailable("MET Norway returned invalid JSON") from exc
    series = parse_payload(payload, window_hours)
    if series:
        cache.set(key, series, timeout=CACHE_TIMEOUT_S)
    return series


def fetch_cells(cells, window_hours):
    """Fetch ``{cell: {hour: (wind, rain, snow)}}``; one request per cell."""
    cells = list(dict.fromkeys((float(c[0]), float(c[1])) for c in cells))
    if not cells or not window_hours:
        return {c: {} for c in cells}
    if len(cells) == 1:
        return {cells[0]: fetch_cell(cells[0], window_hours)}
    results = {}
    with ThreadPoolExecutor(max_workers=min(4, len(cells))) as pool:
        futures = {pool.submit(fetch_cell, cell, window_hours): cell for cell in cells}
        for fut, cell in futures.items():
            results[cell] = fut.result()
    return results
