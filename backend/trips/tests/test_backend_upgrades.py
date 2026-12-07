"""Tests for backend upgrades F2-F9 (ui-upgrade branch)."""

import re
from datetime import datetime, timedelta, timezone

import pytest
import respx
from django.conf import settings
from django.test import override_settings
from httpx import Response
from rest_framework.test import APIClient

from trips.api import views
from trips.services import candidates as candidates_svc
from trips.services import geo, routing, weather, weather_metno
from trips.services.recommend import rank_routes
from trips.services.risk import classify_checkpoint

WEATHER_URL = "https://api.open-meteo.com/v1/forecast"
METNO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/complete"


@pytest.fixture
def client():
    return APIClient()


def _rank_route(rid, low=0, moderate=0, high=0, severe=0, no_travel=0, avg=0.0, dur=3600, **extra):
    rm = {"low": low, "moderate": moderate, "high": high, "severe": severe, "no_travel": no_travel}
    sk = (round(no_travel, 1), round(severe, 1), round(high, 1), round(avg, 2), round(dur / 60))
    route = {"id": rid, "risk_miles": rm, "average_risk": avg, "duration_s": dur, "sort_key": list(sk)}
    route.update(extra)
    return route


def _points(origin, destination, n=21, bulge_lat=0.0):
    pts = []
    for i in range(n):
        f = i / (n - 1) if n > 1 else 0
        lat = origin[0] + f * (destination[0] - origin[0])
        if bulge_lat:
            import math

            lat += bulge_lat * math.sin(math.pi * f)
        lng = origin[1] + f * (destination[1] - origin[1])
        pts.append((lat, lng))
    return pts


def _route_dict(points, duration_s=3600, provider="ors", summary=""):
    return {
        "id": "route-x",
        "provider": provider,
        "distance_mi": geo.cumulative_miles(points)[-1],
        "duration_s": duration_s,
        "summary": summary,
        "geometry_points": points,
        "time_profile": None,
    }


def _post_routes(client, monkeypatch, route_dicts, origin=(40.0, -90.0), destination=(40.0, -89.0)):
    def fake_fetch_candidates(o, d):
        return list(route_dicts), "ors", []

    monkeypatch.setattr(candidates_svc, "fetch_candidates", fake_fetch_candidates)
    return client.post(
        "/api/trips/routes",
        {
            "origin": {"lat": origin[0], "lng": origin[1], "label": "A"},
            "destination": {"lat": destination[0], "lng": destination[1], "label": "B"},
        },
        format="json",
    )


def _score(client, routes_id, departure, load=20000, interval=25, scenario=None):
    payload = {
        "routes_id": routes_id,
        "departure": departure.isoformat(),
        "load_weight_lb": load,
        "sample_interval_miles": interval,
    }
    if scenario:
        payload["debug_weather_scenario"] = scenario
    return client.post("/api/trips/score", payload, format="json")


def _calm_series_map(cells, window_hours, provider="open-meteo"):
    return {c: {h: (10.0, 0.0, 0.0) for h in window_hours} for c in cells}, provider


# ---------------------------------------------------------------------------
# F3: one stable route label
# ---------------------------------------------------------------------------

def test_rank_routes_assigns_stable_letter_labels():
    a = _rank_route("r1", severe=0)
    b = _rank_route("r2", severe=12)
    ranked = rank_routes([a, b])
    assert ranked[0]["label"] == "A"
    assert ranked[1]["label"] == "B"
    # display_index kept for compatibility.
    assert ranked[0]["display_index"] == 1
    assert ranked[1]["display_index"] == 2
    assert ranked[0]["reason"] == "0 Severe mi vs 12 on Route B"
    assert ranked[1]["reason"] == "12 Severe mi vs 0 on recommended route"


def test_router_second_route_ranks_first_reason_names_route_a():
    loser = _rank_route("loser", severe=12)
    winner = _rank_route("winner", severe=0)
    ranked = rank_routes([loser, winner])  # loser is router route A, winner is B
    assert ranked[0]["id"] == "winner"
    assert ranked[0]["label"] == "B"
    assert ranked[0]["reason"] == "0 Severe mi vs 12 on Route A"


def test_rank_routes_preserves_existing_label():
    winner = _rank_route("w", severe=0, label="B")
    loser = _rank_route("l", severe=12, label="A")
    ranked = rank_routes([winner, loser])
    assert ranked[0]["label"] == "B"
    assert ranked[0]["reason"] == "0 Severe mi vs 12 on Route A"


def test_rank_routes_average_and_tied_reasons_use_label():
    a = _rank_route("r1", avg=0.5, dur=7200)
    b = _rank_route("r2", avg=1.5, dur=1800)
    ranked = rank_routes([a, b])
    assert ranked[0]["reason"] == "average risk 0.5 vs 1.5 on Route B"
    tied = rank_routes([_rank_route("x"), _rank_route("y")])
    assert tied[0]["reason"] == "Tied with Route B — shortest duration wins"


# ---------------------------------------------------------------------------
# F6: snap check
# ---------------------------------------------------------------------------

def test_filter_snapped_routes_drops_far_endpoints():
    origin = (40.0, -90.0)
    destination = (40.0, -89.0)
    near = _route_dict([(40.0, -90.0), (40.0, -89.5), (40.0, -89.0)])
    far_first = _route_dict([(42.0, -90.0), (41.0, -89.5), (40.0, -89.0)])
    far_last = _route_dict([(40.0, -90.0), (41.0, -89.5), (42.0, -89.0)])
    kept = candidates_svc.filter_snapped_routes([near, far_first, far_last], origin, destination)
    assert kept == [near]


def test_filter_snapped_routes_keeps_within_25_miles():
    origin = (40.0, -90.0)
    destination = (40.0, -89.0)
    # ~0.3 degrees latitude is ~21 miles: inside the 25-mile snap budget.
    nearish = _route_dict([(40.3, -90.0), (40.0, -89.5), (39.7, -89.0)])
    assert candidates_svc.filter_snapped_routes([nearish], origin, destination) == [nearish]
    assert candidates_svc.filter_snapped_routes([], origin, destination) == []


def test_routes_view_no_route_when_all_snapped_far(client, monkeypatch):
    far = _route_dict(_points((45.0, -90.0), (45.0, -89.0), n=5))
    r = _post_routes(client, monkeypatch, [far])
    assert r.status_code == 422, r.content
    assert r.json()["code"] == "NO_ROUTE"
    assert r.json()["message"] == "No drivable route between these places."


def test_routes_view_drops_only_far_routes(client, monkeypatch):
    near = _route_dict(_points((40.0, -90.0), (40.0, -89.0), n=11))
    far = _route_dict(_points((45.0, -90.0), (45.0, -89.0), n=11), duration_s=1800)
    r = _post_routes(client, monkeypatch, [far, near])
    assert r.status_code == 200, r.content
    body = r.json()
    assert len(body["routes"]) == 1
    assert body["routes"][0]["label"] == "A"


# ---------------------------------------------------------------------------
# F5: 3 routes on OSRM fallback (via points)
# ---------------------------------------------------------------------------

def test_osrm_fallback_uses_via_points_to_reach_three(monkeypatch):
    base_pts = [(40.0, -90.0 + i * 0.5) for i in range(11)]

    def fake_ors(*args, **kwargs):
        raise routing.RoutingUnavailable("ORS unavailable")

    def interp(a, b, n):
        return [
            (a[0] + (b[0] - a[0]) * i / (n - 1), a[1] + (b[1] - a[1]) * i / (n - 1))
            for i in range(n)
        ]

    def fake_osrm(origin, destination, via=None):
        if via is None:
            return [_route_dict(base_pts, duration_s=14000, provider="osrm")]
        pts = interp(origin, via, 6) + interp(via, destination, 6)[1:]
        return [_route_dict(pts, duration_s=15000, provider="osrm")]

    monkeypatch.setattr(routing, "ors_directions", fake_ors)
    monkeypatch.setattr(routing, "osrm_directions", fake_osrm)
    chosen, provider, warnings = candidates_svc.fetch_candidates((40.0, -90.0), (40.0, -85.0))
    assert provider == "osrm"
    assert len(chosen) == 3
    assert len({tuple(c["geometry_points"]) for c in chosen}) == 3
    assert not any(w["code"] == "FEWER_THAN_3_ROUTES" for w in warnings)


@respx.mock
def test_osrm_directions_via_point_in_url():
    route = respx.get(url__regex=r".*route/v1/driving.*").mock(
        return_value=Response(
            200,
            json={
                "routes": [
                    {
                        "distance": 1000,
                        "duration": 100,
                        "geometry": {"coordinates": [[-90.0, 40.0], [-89.0, 40.0]]},
                    }
                ]
            },
        )
    )
    routes = routing.osrm_directions((40.0, -90.0), (40.0, -89.0), via=(41.0, -89.5))
    assert routes and routes[0]["provider"] == "osrm"
    url = str(route.calls[0].request.url)
    assert "-90,40;-89.5,41;-89,40" in url or "-90.0,40.0;-89.5,41.0;-89.0,40.0" in url


# ---------------------------------------------------------------------------
# F4: MET Norway conversion, fallback, headers, cache
# ---------------------------------------------------------------------------

def test_metno_unit_conversions():
    assert weather_metno.convert_values(10.0, 10.0, 25.4) == (22.37, 1.0, 0.0)
    assert weather_metno.convert_values(0.0, 10.0, 25.4) == (22.37, 0.0, 10.0)
    assert weather_metno.convert_values(-5.0, 0.0, 2.54) == (0.0, 0.0, 1.0)
    assert weather_metno.convert_values(10.0, 10.0, None) == (22.37, None, None)
    # Converted values feed the existing risk bands (in/hr, mph).
    category, _ = classify_checkpoint(*weather_metno.convert_values(10.0, 10.0, 25.4), 10000)
    assert category == "Severe"
    category, _ = classify_checkpoint(*weather_metno.convert_values(-5.0, 0.0, 2.54), 10000)
    assert category == "High"  # 1.0 in/hr snow is High (1.0 <= snow < 2.0)


def test_metno_parse_next6_and_missing_precip():
    hour = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    payload = {
        "properties": {
            "timeseries": [
                {
                    "time": "2026-12-06T00:00:00Z",
                    "data": {
                        "instant": {"details": {"air_temperature": 10.0, "wind_speed": 10.0}},
                        "next_6_hours": {"details": {"precipitation_amount": 152.4}},
                    },
                },
                {
                    "time": "2026-12-06T01:00:00Z",
                    "data": {
                        "instant": {"details": {"air_temperature": 10.0, "wind_speed": 10.0}},
                    },
                },
            ]
        }
    }
    series = weather_metno.parse_payload(payload, [hour, hour + timedelta(hours=1)])
    assert series[hour] == (22.37, 1.0, 0.0)  # 152.4mm/6 = 25.4mm/hr
    assert series[hour + timedelta(hours=1)] == (22.37, None, None)


def _metno_payload():
    return {
        "properties": {
            "timeseries": [
                {
                    "time": "2026-12-06T00:00:00Z",
                    "data": {
                        "instant": {"details": {"air_temperature": 10.0, "wind_speed": 10.0}},
                        "next_1_hours": {"details": {"precipitation_amount": 25.4}},
                    },
                },
                {
                    "time": "2026-12-06T01:00:00Z",
                    "data": {
                        "instant": {"details": {"air_temperature": -5.0, "wind_speed": 5.0}},
                        "next_1_hours": {"details": {"precipitation_amount": 2.54}},
                    },
                },
            ]
        }
    }


@respx.mock
def test_metno_fallback_on_429_headers_rounding_and_cache():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = [start, start + timedelta(hours=1)]
    cell = (40.125, -89.875)
    respx.get(WEATHER_URL).mock(
        return_value=Response(429, json={"error": True, "reason": "Daily API request limit exceeded"})
    )
    metno_route = respx.get(METNO_URL).mock(return_value=Response(200, json=_metno_payload()))

    result, provider = weather.fetch_cells_with_provider([cell], hours)
    assert provider == "metno"
    assert result[cell][hours[0]] == (22.37, 1.0, 0.0)
    assert result[cell][hours[1]] == (11.18, 0.0, 1.0)
    request = metno_route.calls[0].request
    assert request.headers.get("User-Agent") == weather_metno.USER_AGENT
    assert request.url.params.get("lat") == "40.1250"
    assert request.url.params.get("lon") == "-89.8750"

    # Per-cell cache: a second direct MET Norway fetch makes no new request.
    again = weather_metno.fetch_cells([cell], hours)
    assert again[cell][hours[0]] == (22.37, 1.0, 0.0)
    assert metno_route.call_count == 1
    # The historical fetch_cells wrapper also returns MET Norway values.
    via_wrapper = weather.fetch_cells([cell], hours)
    assert via_wrapper[cell][hours[0]] == (22.37, 1.0, 0.0)
    assert metno_route.call_count == 1


@respx.mock
def test_metno_fallback_one_request_per_cell():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = [start, start + timedelta(hours=1)]
    cells = [(40.125, -89.875), (40.375, -89.875)]
    respx.get(WEATHER_URL).mock(
        return_value=Response(429, json={"error": True, "reason": "Daily API request limit exceeded"})
    )
    metno_route = respx.get(METNO_URL).mock(return_value=Response(200, json=_metno_payload()))
    result, provider = weather.fetch_cells_with_provider(cells, hours)
    assert provider == "metno"
    assert set(result) == set(cells)
    assert metno_route.call_count == 2  # one request per cell


@respx.mock
def test_metno_failure_reraises_original_rate_limit():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    respx.get(WEATHER_URL).mock(return_value=Response(429, json={"error": True, "reason": "limit"}))
    respx.get(METNO_URL).mock(return_value=Response(500, json={}))
    with pytest.raises(weather.WeatherRateLimited):
        weather.fetch_cells([(40.125, -89.875)], [start])


@respx.mock
def test_metno_not_tried_on_openmeteo_unavailable():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    respx.get(WEATHER_URL).mock(return_value=Response(400, json={"error": True, "reason": "bad"}))
    metno_route = respx.get(METNO_URL).mock(return_value=Response(200, json=_metno_payload()))
    with pytest.raises(weather.WeatherUnavailable):
        weather.fetch_cells_with_provider([(40.125, -89.875)], [start])
    assert metno_route.call_count == 0


def test_score_metno_provider_warning_and_attribution(client, monkeypatch):
    route = _route_dict(_points((40.0, -90.0), (40.0, -89.0), n=11))
    routes_id = _post_routes(client, monkeypatch, [route]).json()["routes_id"]

    def fake_provider(cells, window_hours, scenario=None, storm_cells=None):
        return _calm_series_map(cells, window_hours, provider="metno")

    monkeypatch.setattr(weather, "fetch_cells_with_provider", fake_provider)
    dep = datetime.now(timezone.utc) + timedelta(hours=2)
    r = _score(client, routes_id, dep, load=10000)
    assert r.status_code == 200, r.content
    body = r.json()
    assert any(w["code"] == "WEATHER_FALLBACK_PROVIDER" for w in body["warnings"])
    assert "MET Norway" in body["attribution"]
    assert "Open-Meteo" in body["attribution"]


# ---------------------------------------------------------------------------
# F2: stale-while-error cache keyed by trip params
# ---------------------------------------------------------------------------

def test_stale_key_varies_with_params_and_rounds_coords():
    stored = {
        "origin": {"lat": 40.0, "lng": -90.0},
        "destination": {"lat": 40.0, "lng": -89.0},
    }
    dep = datetime(2026, 12, 6, 14, 30, tzinfo=timezone.utc)
    base = views._stale_key(stored, dep, 30000, 25, None)
    # Same hour / load / interval, coords differing below 4dp: same key.
    same = views._stale_key(
        {
            "origin": {"lat": 40.00001, "lng": -90.00001},
            "destination": {"lat": 40.0, "lng": -89.0},
        },
        dep,
        30000.0,
        25,
        None,
    )
    assert base == same
    assert base.endswith(":real")
    assert views._stale_key(stored, dep, 30001, 25, None) != base
    assert views._stale_key(stored, dep, 30000, 25, "windy") != base
    assert views._stale_key(stored, dep + timedelta(hours=1), 30000, 25, None) != base
    assert views._stale_key(stored, dep, 30000, 50, None) != base


@override_settings(DEBUG_SCENARIOS=True)
def test_windy_cache_not_served_for_real_or_other_load(client, monkeypatch):
    route = _route_dict(_points((40.0, -90.0), (40.0, -89.0), n=11))
    routes_id = _post_routes(client, monkeypatch, [route]).json()["routes_id"]
    dep = datetime.now(timezone.utc) + timedelta(hours=2)

    windy = _score(client, routes_id, dep, load=30000, scenario="windy")
    assert windy.status_code == 200, windy.content
    assert any(w["code"] == "SYNTHETIC_DEMO_WEATHER" for w in windy.json()["warnings"])

    def raiser(*args, **kwargs):
        raise weather.WeatherRateLimited("429")

    monkeypatch.setattr(weather, "fetch_cells_with_provider", raiser)
    # Real weather must not be served the synthetic windy body.
    real = _score(client, routes_id, dep, load=30000)
    assert real.status_code == 503
    assert real.json()["code"] == "WEATHER_RATE_LIMITED"
    # A different load must not get the cached windy body either.
    other_load = _score(client, routes_id, dep, load=31000, scenario="windy")
    assert other_load.status_code == 503
    # Nor a different departure hour.
    later = _score(client, routes_id, dep + timedelta(hours=1), load=30000, scenario="windy")
    assert later.status_code == 503


def test_stale_served_for_exact_real_params(client, monkeypatch):
    route = _route_dict(_points((40.0, -90.0), (40.0, -89.0), n=11))
    routes_id = _post_routes(client, monkeypatch, [route]).json()["routes_id"]
    dep = datetime.now(timezone.utc) + timedelta(hours=2)

    def fake_provider(cells, window_hours, scenario=None, storm_cells=None):
        return _calm_series_map(cells, window_hours)

    monkeypatch.setattr(weather, "fetch_cells_with_provider", fake_provider)
    first = _score(client, routes_id, dep, load=20000)
    assert first.status_code == 200, first.content

    def raiser(*args, **kwargs):
        raise weather.WeatherRateLimited("429")

    monkeypatch.setattr(weather, "fetch_cells_with_provider", raiser)
    stale = _score(client, routes_id, dep, load=20000)
    assert stale.status_code == 200, stale.content
    body = stale.json()
    assert any(w["code"] == "STALE_WHILE_ERROR" for w in body["warnings"])
    assert body["recommended_route_id"] == first.json()["recommended_route_id"]


# ---------------------------------------------------------------------------
# F7: "storm" demo scenario
# ---------------------------------------------------------------------------

def test_storm_synthetic_band_and_calm_override():
    start = datetime(2026, 12, 6, 0, tzinfo=timezone.utc)
    hours = [start + timedelta(hours=i) for i in range(20)]
    cells = [(39.0 + i * 0.25, -89.0) for i in range(9)]
    result = weather.fetch_cells(cells, hours, scenario="storm")
    # Storm band is ~120 mi wide centred on the middle cell (40.0, -89.0):
    # cells are ~17.3 mi apart, so indices 1..7 are within 60 mi of the
    # centre and the two edge cells (~69 mi away) stay calm.
    storm_cells = sorted(cells)[1:8]
    for cell in storm_cells:
        assert result[cell][hours[5]][0] == 50.0
        assert result[cell][hours[0]][0] < 25  # calm outside idx 2..14
        assert result[cell][hours[15]][0] < 25
    for cell in cells:
        if cell not in storm_cells:
            assert all(v[0] < 25 for v in result[cell].values())
    calm = weather.fetch_cells(cells, hours, scenario="storm", storm_cells=set())
    assert all(v[0] < 25 for series in calm.values() for v in series.values())


@override_settings(DEBUG_SCENARIOS=True)
def test_storm_scenario_slower_detour_beats_fastest(client, monkeypatch):
    origin, destination = (40.0, -90.0), (40.0, -86.0)
    fastest = _route_dict(_points(origin, destination, n=41), duration_s=6 * 3600)
    detour = _route_dict(
        _points(origin, destination, n=41, bulge_lat=0.6), duration_s=8 * 3600
    )
    r = _post_routes(client, monkeypatch, [fastest, detour], origin=origin, destination=destination)
    assert r.status_code == 200, r.content
    body = r.json()
    assert [rt["label"] for rt in body["routes"]] == ["A", "B"]
    fastest_id = body["routes"][0]["id"]
    detour_id = body["routes"][1]["id"]

    dep = datetime.now(timezone.utc) + timedelta(hours=2)
    scored_r = _score(client, body["routes_id"], dep, load=20000, scenario="storm")
    assert scored_r.status_code == 200, scored_r.content
    scored = scored_r.json()
    assert any(
        w["code"] == "SYNTHETIC_DEMO_WEATHER" and "storm" in w["message"]
        for w in scored["warnings"]
    )
    by_id = {rt["id"]: rt for rt in scored["routes"]}
    assert by_id[fastest_id]["label"] == "A"
    assert by_id[detour_id]["label"] == "B"
    # The slower detour wins because the fastest route crosses the storm.
    assert scored["recommended_route_id"] == detour_id
    assert scored["recommended_route_id"] != fastest_id
    # The storm is a ~120 mi band, not the route's whole middle third:
    # Severe miles are real but bounded (a middle-third storm on this
    # ~212 mi route would still be ~70 mi; on a 1,005 mi route it was
    # ~325 mi before the fix).
    severe_mi = by_id[fastest_id]["risk_miles"]["severe"]
    assert 0 < severe_mi <= 150
    assert by_id[detour_id]["risk_miles"]["severe"] == 0
    reason = by_id[detour_id]["reason"]
    assert "Severe mi vs" in reason
    assert reason.endswith("on Route A")
    storm_cps = [
        cp
        for cp in by_id[fastest_id]["checkpoints"]
        if cp["category"] == "Severe" and cp["wind_mph"] == 50.0
    ]
    assert storm_cps
    # Every storm-affected checkpoint lies inside a ~120 mi wide band
    # centred on the fastest route's midpoint.
    total_mi = by_id[fastest_id]["distance_mi"]
    storm_miles = [cp["mile"] for cp in storm_cps]
    assert max(storm_miles) - min(storm_miles) <= 120
    for mile in storm_miles:
        assert abs(mile - total_mi / 2.0) <= 60.0 + 25  # band edge + one sample interval of owned-mile slop


@override_settings(DEBUG_SCENARIOS=True)
def test_heatmap_storm_scenario_shows_storm_band(client):
    start = datetime.now(timezone.utc) + timedelta(hours=3)
    cells = [[39.0 + i * 0.25, -89.0] for i in range(9)]
    r = client.post(
        "/api/trips/heatmap",
        {
            "cells": cells,
            "start": start.isoformat(),
            "load_weight_lb": 20000,
            "hours": 48,
            "debug_weather_scenario": "storm",
        },
        format="json",
    )
    assert r.status_code == 200, r.content
    body = r.json()
    assert any(w["code"] == "SYNTHETIC_DEMO_WEATHER" for w in body["warnings"])
    assert max(body["frames"][0]) < 3  # calm at hour 0
    assert max(body["frames"][5]) == 3  # Severe (score 3) inside the storm band


# ---------------------------------------------------------------------------
# F8 / F9: CORS regex + throttling
# ---------------------------------------------------------------------------

def test_cors_allowed_origin_regexes_default_vercel_pattern():
    patterns = settings.CORS_ALLOWED_ORIGIN_REGEXES
    assert patterns
    assert any(re.match(p, "https://weather-truck-routing.vercel.app") for p in patterns)
    assert any(re.match(p, "https://weather-truck-routing-abc123.vercel.app") for p in patterns)
    assert not any(re.match(p, "https://weather-truck-routing.vercel.app.evil.example") for p in patterns)
    assert not any(re.match(p, "https://evil.vercel.app") for p in patterns)


def test_throttle_rates_and_view_scopes():
    rates = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    assert rates["routes_score"] == "30/min"
    assert rates["geocode"] == "120/min"
    assert views.RoutesScoreThrottle.scope == "routes_score"
    assert views.GeocodeThrottle.scope == "geocode"
    assert views.RoutesView.throttle_classes == [views.RoutesScoreThrottle]
    assert views.ScoreView.throttle_classes == [views.RoutesScoreThrottle]
    assert views.GeocodeView.throttle_classes == [views.GeocodeThrottle]


def test_routes_throttled_after_30_per_minute(client, monkeypatch):
    route = _route_dict(_points((40.0, -90.0), (40.0, -89.0), n=5))
    monkeypatch.setattr(
        candidates_svc,
        "fetch_candidates",
        lambda o, d: ([route], "ors", []),
    )
    for i in range(30):
        r = client.post(
            "/api/trips/routes",
            {"origin": {"lat": 40.0, "lng": -90.0}, "destination": {"lat": 40.0, "lng": -89.0}},
            format="json",
        )
        assert r.status_code == 200, (i, r.content)
    r31 = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40.0, "lng": -90.0}, "destination": {"lat": 40.0, "lng": -89.0}},
        format="json",
    )
    assert r31.status_code == 429
    assert r31.json()["code"] == "RATE_LIMITED"
