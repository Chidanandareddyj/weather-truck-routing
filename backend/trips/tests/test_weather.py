from datetime import datetime, timedelta, timezone

import pytest
import respx
from django.core.cache import cache
from httpx import Response

from trips.services import weather
from trips.tests.factories import open_meteo_payload


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()
    yield
    cache.clear()


def _hours(start, n):
    return [start + timedelta(hours=i) for i in range(n)]


def test_cm_to_in_conversion():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 3)
    payload = open_meteo_payload([h.strftime("%Y-%m-%dT%H:%M") for h in hours], snow=2.54, snow_unit="cm")
    cells = [(40.125, -89.875)]
    parsed = weather.parse_forecast_payload(payload, cells, hours)
    vals = parsed[cells[0]][hours[0]]
    assert vals[2] == pytest.approx(1.0)


def test_inch_unit_not_converted():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 2)
    payload = open_meteo_payload([h.strftime("%Y-%m-%dT%H:%M") for h in hours], snow=1.5, snow_unit="inch")
    cells = [(40.125, -89.875)]
    parsed = weather.parse_forecast_payload(payload, cells, hours)
    assert parsed[cells[0]][hours[0]][2] == pytest.approx(1.5)


def test_rain_plus_showers():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 1)
    payload = {
        "hourly": {"time": ["2026-12-06T00:00"], "wind_speed_10m": [12], "rain": [0.1], "showers": [0.05], "snowfall": [0]},
        "hourly_units": {"snowfall": "inch"},
    }
    parsed = weather.parse_forecast_payload(payload, [(40.0, -90.0)], hours)
    assert parsed[(40.0, -90.0)][hours[0]][1] == pytest.approx(0.15)


def test_chunking_at_50():
    cells = [(40.0 + i * 0.01, -90.0) for i in range(120)]
    chunks = weather.chunk_cells(cells, 50)
    assert [len(c) for c in chunks] == [50, 50, 20]


@respx.mock
def test_429_mapping():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 2)
    route = respx.get(url__regex=r".*open-meteo.*").mock(
        return_value=Response(429, json={"error": True, "reason": "Daily API request limit exceeded"})
    )
    with pytest.raises(weather.WeatherRateLimited):
        weather.fetch_cells([(40.125, -89.875)], hours)
    assert route.call_count == 1  # never retry on 429


@respx.mock
def test_missing_values_become_none():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 2)
    payload = {
        "hourly": {
            "time": ["2026-12-06T00:00", "2026-12-06T01:00"],
            "wind_speed_10m": [10, None],
            "rain": [0.0, 0.0],
            "showers": [0.0, 0.0],
            "snowfall": [0.0, 0.0],
        },
        "hourly_units": {"snowfall": "inch"},
    }
    respx.get(url__regex=r".*open-meteo.*").mock(return_value=Response(200, json=payload))
    result = weather.fetch_cells([(40.125, -89.875)], hours)
    series = result[(40.125, -89.875)]
    assert weather.value_at(series, hours[0]) is not None
    assert weather.value_at(series, hours[1]) is None


def test_snap_cell():
    assert weather.snap_cell(40.0, -90.0, 0.25) == (40.125, -89.875)
    assert weather.snap_cell(40.24, -89.76, 0.25) == (40.125, -89.875)


def test_synthetic_scenario_bypasses_real_cache():
    """Regression: cached real weather must not override a demo scenario,
    and scenario fetches must not pollute the real cache."""
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = _hours(start, 3)
    cell = (40.125, -89.875)
    bogus = {h: (1.0, 0.0, 0.0) for h in hours}
    key = f"weather:{cell[0]},{cell[1]}:{start.strftime('%Y-%m-%dT%H:%M')}:3"
    cache.set(key, bogus, timeout=1800)

    result = weather.fetch_cells([cell], hours, scenario="windy")
    winds = [result[cell][h][0] for h in hours]
    assert all(w != 1.0 for w in winds)  # synthetic, not the cached bogus series
    assert max(winds) > 35  # windy scenario at this latitude is strong
    assert cache.get(key) == bogus  # real cache entry untouched
