"""Open-Meteo weather client (network).

One representation is shared by scoring and heatmap: for each grid cell a
dict ``{datetime_utc_hour: (wind_mph, rain_in_hr, snow_in_hr)}``.

Cell snapping: cell center uses floor(cell) + cell_deg/2 (see snap_cell).
Retrieval uses ``start_hour``/``end_hour`` (``yyyy-mm-ddThh:mm``) covering the
requested window; if the API rejects that, the client retries once with
``forecast_days=16`` (and slices client-side).

Synthetic debug scenarios: when ``DEBUG_SCENARIOS=1`` and the caller passes
``debug_weather_scenario`` of ``windy``, ``blizzard`` or ``storm``, weather
values are generated locally and deterministically instead of calling
Open-Meteo. This is a clearly synthetic demo data path only; the UI banner
is the frontend's responsibility.

Fallback: when Open-Meteo rate-limits (429) or times out, callers using
``fetch_cells_with_provider`` may fall back to MET Norway Locationforecast
2.0 (see ``weather_metno``); ``fetch_cells`` keeps the historical
exception behaviour when that fallback also fails.
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import httpx
from django.conf import settings
from django.core.cache import cache

from . import geo, weather_metno

logger = logging.getLogger(__name__)

DEFAULT_CELL_DEG = 0.25
ATTRIBUTION = "Weather data by Open-Meteo.com (CC BY 4.0)"
METNO_ATTRIBUTION = weather_metno.ATTRIBUTION
SYNTHETIC_SCENARIOS = ("windy", "blizzard", "storm")


class WeatherRateLimited(Exception):
    pass


class WeatherUnavailable(Exception):
    pass


class WeatherTimeout(Exception):
    pass


def snap_cell(lat: float, lng: float, cell_deg: float = DEFAULT_CELL_DEG):
    """Snap a coordinate to its grid-cell center (lat, lng)."""
    def center(v):
        idx = math.floor(v / cell_deg)
        return round(idx * cell_deg + cell_deg / 2.0, 6)

    return (center(float(lat)), center(float(lng)))


def _hour_floor(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def _fmt_hour(dt: datetime) -> str:
    return _hour_floor(dt).strftime("%Y-%m-%dT%H:%M")


def _parse_hour(value: str) -> datetime:
    # Open-Meteo returns "2026-12-06T14:00" in UTC when timezone=UTC.
    return datetime.strptime(value, "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)


def _base_url() -> str:
    return getattr(settings, "OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast")


def _api_key():
    return getattr(settings, "OPEN_METEO_API_KEY", "") or ""


# ---------------------------------------------------------------------------
# Synthetic debug scenarios (demo only)
# ---------------------------------------------------------------------------

def synthetic_series(cell, hours: list[datetime], scenario: str, storm_cells=None):
    """Deterministic synthetic hourly values for one cell.

    ``storm`` is calm (~12 mph, no precip) everywhere except storm cells
    during hour indices 2..14, which get Severe wind (50 mph / 0.8 in/hr
    snow). When ``storm_cells`` is None the queried cell itself is treated
    as a storm cell; pass an explicit set (possibly empty) via
    ``_synthetic``/``fetch_cells`` to control this precisely.
    """
    lat, lng = cell
    is_storm_cell = True if storm_cells is None else cell in storm_cells
    out = {}
    for idx, hour in enumerate(hours):
        # Vary by latitude and hour so the map is not uniform.
        phase = math.sin(math.radians(lat * 3.0) + idx / 7.0)
        band = (lat + 60.0) / 120.0  # 0..1 south->north
        if scenario == "windy":
            wind = 28.0 + 30.0 * band + 8.0 * phase + (idx % 9)
            wind = max(5.0, min(62.0, wind))
            rain = 0.02 * (idx % 4)
            snow = 0.0
        elif scenario == "storm":
            wind = 12.0 + 2.0 * phase + float(idx % 3)
            rain = 0.0
            snow = 0.0
            if is_storm_cell and 2 <= idx <= 14:
                wind = 50.0
                snow = 0.8
        else:  # blizzard
            wind = 32.0 + 24.0 * band + 6.0 * phase + (idx % 7)
            wind = max(8.0, min(58.0, wind))
            rain = 0.0
            snow = round(1.2 + 2.4 * band + 0.5 * math.sin(idx / 5.0), 3)
            snow = max(0.2, snow)
        out[hour] = (round(float(wind), 2), round(float(rain), 3), round(float(snow), 3))
    return out


def _default_storm_cells(cells):
    """Storm band for heatmap display: cells within ~60 mi of the centre cell.

    Mirrors the scoring path (views._score_routes), where the demo storm is
    a ~120 mi wide band centred on the fastest route's midpoint — not the
    route's whole middle third. The centre cell itself is always included,
    so a sparse request still shows a storm.
    """
    ordered = sorted(dict.fromkeys(cells))
    if not ordered:
        return set()
    centre = ordered[len(ordered) // 2]
    band = {
        cell for cell in ordered if geo.haversine_miles(centre, cell) <= 60.0
    }
    return band or {centre}


def _synthetic(cells, window_hours, scenario, storm_cells=None):
    if scenario == "storm" and storm_cells is None:
        storm_cells = _default_storm_cells(cells)
    return {
        cell: synthetic_series(cell, window_hours, scenario, storm_cells=storm_cells)
        for cell in cells
    }


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------

def _to_float(value):
    return None if value is None else float(value)


def _convert_snow(value, unit):
    if value is None:
        return None
    v = float(value)
    if unit and "cm" in str(unit).lower():
        return v / 2.54
    return v


def parse_forecast_payload(payload, cells, window_hours):
    """Parse an Open-Meteo response into {cell: {hour: (wind, rain, snow)}}.

    ``payload`` may be a single object (one cell) or a list (multi-cell).
    Cells are matched by response order. Missing values become None in that
    hour's tuple (handled by callers as no-data).
    """
    items = payload if isinstance(payload, list) else [payload]
    result = {}
    wanted = set(window_hours)
    for idx, item in enumerate(items):
        if idx >= len(cells):
            break
        cell = cells[idx]
        if not isinstance(item, dict) or "hourly" not in item:
            result[cell] = {}
            continue
        hourly = item.get("hourly") or {}
        units = item.get("hourly_units") or {}
        snow_unit = units.get("snowfall", "")
        times = hourly.get("time") or []
        winds = hourly.get("wind_speed_10m") or []
        rains = hourly.get("rain") or []
        showers = hourly.get("showers") or []
        snows = hourly.get("snowfall") or []
        series = {}
        for j, t in enumerate(times):
            try:
                hour = _parse_hour(t)
            except Exception:
                continue
            if hour not in wanted:
                continue
            wind = _to_float(winds[j]) if j < len(winds) else None
            rain_v = _to_float(rains[j]) if j < len(rains) else None
            shower_v = _to_float(showers[j]) if j < len(showers) else None
            rain_total = None
            if rain_v is not None or shower_v is not None:
                rain_total = (rain_v or 0.0) + (shower_v or 0.0)
            snow_v = _convert_snow(snows[j], snow_unit) if j < len(snows) else None
            series[hour] = (wind, rain_total, snow_v)
        result[cell] = series
    for cell in cells:
        result.setdefault(cell, {})
    return result


def _is_rate_limited(response) -> bool:
    if response.status_code == 429:
        return True
    try:
        body = response.json()
    except Exception:
        return False
    if isinstance(body, dict) and body.get("error"):
        reason = str(body.get("reason", "")).lower()
        return "limit" in reason or "too many" in reason or "rate" in reason
    return False


def _fetch_chunk(cells, window_hours, use_start_hour=True, budget=None):
    # ``budget`` is a one-element list shared across the start_hour ->
    # forecast_days fallback so total retries per chunk stay <= 2.
    if budget is None:
        budget = [2]
    """Fetch one chunk (<=50 cells). Returns {cell: series}."""
    start = window_hours[0]
    # Open-Meteo start_hour/end_hour are inclusive at both ends, so the
    # last requested hour gives exactly len(window_hours) entries.
    end = window_hours[-1]
    params = {
        "latitude": ",".join(str(c[0]) for c in cells),
        "longitude": ",".join(str(c[1]) for c in cells),
        "hourly": "wind_speed_10m,rain,showers,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "UTC",
    }
    if _api_key():
        params["api_key"] = _api_key()
    if use_start_hour:
        params["start_hour"] = _fmt_hour(start)
        params["end_hour"] = _fmt_hour(end)
    else:
        params["forecast_days"] = 16
        # Cover past departures near "now - 1h" as best the API allows.
        params["past_hours"] = 2

    timeout = httpx.Timeout(connect=3.0, read=10.0, write=3.0, pool=3.0)
    while True:
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.get(_base_url(), params=params)
        except httpx.TimeoutException as exc:
            if budget[0] > 0:
                budget[0] -= 1
                continue
            raise WeatherTimeout("Open-Meteo request timed out") from exc
        except httpx.RequestError as exc:
            if budget[0] > 0:
                budget[0] -= 1
                continue
            raise WeatherUnavailable("Open-Meteo request failed") from exc

        if _is_rate_limited(resp):
            raise WeatherRateLimited("Open-Meteo rate limit exceeded")
        if resp.status_code >= 500 and budget[0] > 0:
            budget[0] -= 1
            continue
        if resp.status_code >= 400:
            # Caller may retry with forecast_days fallback.
            raise WeatherUnavailable(f"Open-Meteo returned HTTP {resp.status_code}")
        try:
            payload = resp.json()
        except Exception as exc:
            raise WeatherUnavailable("Open-Meteo returned invalid JSON") from exc
        if isinstance(payload, dict) and payload.get("error"):
            reason = str(payload.get("reason", "")).lower()
            if "limit" in reason:
                raise WeatherRateLimited("Open-Meteo rate limit exceeded")
            raise WeatherUnavailable("Open-Meteo returned an error")
        return parse_forecast_payload(payload, cells, window_hours)


def chunk_cells(cells, size=50):
    cells = list(cells)
    return [cells[i:i + size] for i in range(0, len(cells), size)]


def _fetch_cells_open_meteo(cells, window_hours):
    """Open-Meteo only (with the start_hour -> forecast_days fallback)."""
    # Cache lookup.
    results = {}
    missing = []
    window_start = window_hours[0]
    window_len = len(window_hours)
    for cell in cells:
        key = f"weather:{cell[0]},{cell[1]}:{_fmt_hour(window_start)}:{window_len}"
        cached = cache.get(key)
        if cached is not None:
            results[cell] = cached
        else:
            missing.append((cell, key))
    if not missing:
        return results

    missing_cells = [c for c, _ in missing]
    chunks = chunk_cells(missing_cells, 50)

    def _one(chunk):
        budget = [2]  # shared: retries across both request shapes <= 2
        try:
            return _fetch_chunk(chunk, window_hours, use_start_hour=True, budget=budget)
        except WeatherUnavailable:
            # Fallback: many deployments accept forecast_days only.
            return _fetch_chunk(chunk, window_hours, use_start_hour=False, budget=budget)

    fetched = {}
    if len(chunks) == 1:
        fetched.update(_one(chunks[0]))
    else:
        with ThreadPoolExecutor(max_workers=min(4, len(chunks))) as pool:
            futures = [pool.submit(_one, ch) for ch in chunks]
            for fut in futures:
                fetched.update(fut.result())

    for cell, key in missing:
        series = fetched.get(cell, {})
        results[cell] = series
        if series:  # never cache an empty series for 30 min
            cache.set(key, series, timeout=1800)
    return results


def fetch_cells_with_provider(cells, window_hours, scenario=None, storm_cells=None):
    """Fetch weather and report which provider produced it.

    Returns ``(series_map, provider)`` where provider is ``"synthetic"``,
    ``"open-meteo"`` or ``"metno"``. On Open-Meteo rate-limit/timeout only,
    falls back to MET Norway; if that also fails (or yields no data), the
    original Open-Meteo exception is re-raised.
    """
    cells = list(dict.fromkeys(cells))  # dedupe, keep order
    if not cells or not window_hours:
        return {c: {} for c in cells}, "open-meteo"
    if scenario in SYNTHETIC_SCENARIOS:
        # Synthetic demo weather must never read or pollute the real cache:
        # cached real cells for the same window would otherwise silently
        # override the demo scenario.
        return _synthetic(cells, window_hours, scenario, storm_cells=storm_cells), "synthetic"
    try:
        return _fetch_cells_open_meteo(cells, window_hours), "open-meteo"
    except (WeatherRateLimited, WeatherTimeout) as exc:
        try:
            fallback = weather_metno.fetch_cells(cells, window_hours)
        except Exception:
            raise exc
        if fallback and any(fallback.values()):
            return fallback, "metno"
        raise


def fetch_cells(cells, window_hours, scenario=None, storm_cells=None):
    """Fetch hourly weather for cells over window_hours (list of datetimes).

    Uses the 30-minute per-cell cache. Raises WeatherRateLimited /
    WeatherUnavailable / WeatherTimeout (preserving the historical
    behaviour: MET Norway is tried on rate-limit/timeout, and its failure
    re-raises the original Open-Meteo exception).
    """
    result, _provider = fetch_cells_with_provider(
        cells, window_hours, scenario=scenario, storm_cells=storm_cells
    )
    return result


def value_at(series: dict, hour: datetime):
    """Return (wind, rain, snow) at hour or None if missing/partial."""
    vals = series.get(hour)
    if vals is None:
        return None
    if any(v is None for v in vals):
        return None
    return vals
