from datetime import datetime, timedelta, timezone

import pytest
import respx
from django.core.cache import cache
from django.test import override_settings
from httpx import Response
from rest_framework.test import APIClient

from trips.tests.factories import open_meteo_payload, ors_feature, ors_geojson, straight_points

ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-hgv/geojson"
WEATHER_URL = "https://api.open-meteo.com/v1/forecast"


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def client():
    return APIClient()


def _departure(hours_from_now=2):
    return (datetime.now(timezone.utc) + timedelta(hours=hours_from_now)).isoformat()


def _hour_strings(start, n):
    return [(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(n)]


def _weather_side_effect(hours, wind=10.0):
    def callback(request):
        lats = request.url.params.get("latitude", "")
        n = len([x for x in lats.split(",") if x]) or 1
        payloads = [open_meteo_payload(hours, wind=wind) for _ in range(n)]
        body = payloads[0] if n == 1 else payloads
        return Response(200, json=body)
    return callback


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_geocode_happy(client):
    payload = {
        "features": [
            {
                "properties": {"label": "Chicago, IL, USA"},
                "geometry": {"coordinates": [-87.6298, 41.8781]},
            }
        ]
    }
    respx.get("https://api.heigit.org/pelias/v1/autocomplete").mock(
        return_value=Response(200, json=payload)
    )
    r = client.get("/api/geocode", {"q": "Chicago"})
    assert r.status_code == 200
    body = r.json()
    assert body[0]["label"] == "Chicago, IL, USA"
    assert body[0]["lat"] == pytest.approx(41.8781)


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_routes_and_score_happy(client):
    pts = straight_points(21)
    feature = ors_feature(pts, distance_m=100000, duration_s=3600)
    respx.post(ORS_URL).mock(return_value=Response(200, json=ors_geojson([feature])))

    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40.0, "lng": -90.0, "label": "A"},
         "destination": {"lat": 40.0, "lng": -89.0, "label": "B"}},
        format="json",
    )
    assert r.status_code == 200, r.content
    body = r.json()
    assert body["routes"]
    assert body["routes"][0]["geometry"]["type"] == "LineString"
    assert any(w["code"] == "FEWER_THAN_3_ROUTES" for w in body["warnings"])

    dep = datetime.now(timezone.utc) + timedelta(hours=2)
    dep_h = dep.replace(minute=0, second=0, microsecond=0)
    hours = _hour_strings(dep_h - timedelta(hours=3), 80)
    respx.get(WEATHER_URL).mock(side_effect=_weather_side_effect(hours, wind=10.0))

    r2 = client.post(
        "/api/trips/score",
        {
            "routes_id": body["routes_id"],
            "departure": dep.isoformat(),
            "load_weight_lb": 30000,
            "sample_interval_miles": 25,
        },
        format="json",
    )
    assert r2.status_code == 200, r2.content
    scored = r2.json()
    assert scored["recommended_route_id"]
    route = scored["routes"][0]
    assert route["rank"] == 1
    assert route["recommended"] is True
    assert route["checkpoints"]
    assert route["segments"]["type"] == "FeatureCollection"
    assert "Open-Meteo" in scored["attribution"]
    assert scored["corridor"]["cells"]


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_score_invalid_weight(client):
    pts = straight_points(5)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40, "lng": -90}, "destination": {"lat": 40, "lng": -89}},
        format="json",
    )
    rid = r.json()["routes_id"]
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": _departure(), "load_weight_lb": 0,
         "sample_interval_miles": 25},
        format="json",
    )
    assert r2.status_code == 422
    assert r2.json()["code"] == "INVALID_INPUT"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_score_invalid_interval(client):
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": "x", "departure": _departure(), "load_weight_lb": 10000,
         "sample_interval_miles": 7},
        format="json",
    )
    assert r2.status_code == 422
    assert r2.json()["code"] == "INVALID_INPUT"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_score_past_departure(client):
    pts = straight_points(5)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40, "lng": -90}, "destination": {"lat": 40, "lng": -89}},
        format="json",
    )
    rid = r.json()["routes_id"]
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": past, "load_weight_lb": 10000,
         "sample_interval_miles": 25},
        format="json",
    )
    assert r2.status_code == 422
    assert r2.json()["code"] == "DEPARTURE_OUT_OF_RANGE"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_score_departure_over_14d(client):
    pts = straight_points(5)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40, "lng": -90}, "destination": {"lat": 40, "lng": -89}},
        format="json",
    )
    rid = r.json()["routes_id"]
    future = (datetime.now(timezone.utc) + timedelta(days=15)).isoformat()
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": future, "load_weight_lb": 10000,
         "sample_interval_miles": 25},
        format="json",
    )
    assert r2.status_code == 422
    assert r2.json()["code"] == "DEPARTURE_OUT_OF_RANGE"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_expired_routes_id_410(client):
    r = client.post(
        "/api/trips/score",
        {"routes_id": "does-not-exist", "departure": _departure(),
         "load_weight_lb": 10000, "sample_interval_miles": 25},
        format="json",
    )
    assert r.status_code == 410
    assert r.json()["code"] == "ROUTES_EXPIRED"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_heatmap_shape(client):
    dep = datetime.now(timezone.utc) + timedelta(hours=3)
    dep_h = dep.replace(minute=0, second=0, microsecond=0)
    hours = _hour_strings(dep_h, 60)
    cells = [[40.125, -89.875], [40.375, -89.875]]
    respx.get(WEATHER_URL).mock(side_effect=_weather_side_effect(hours, wind=30.0))
    r = client.post(
        "/api/trips/heatmap",
        {"cells": cells, "start": dep.isoformat(), "load_weight_lb": 20000, "hours": 48},
        format="json",
    )
    assert r.status_code == 200, r.content
    body = r.json()
    assert body["hours"] == 48
    assert len(body["frames"]) == 49
    for frame in body["frames"]:
        assert len(frame) == len(cells)
        assert all(isinstance(v, int) and 0 <= v <= 4 for v in frame)


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_weather_429_maps_to_503(client):
    pts = straight_points(5)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40, "lng": -90}, "destination": {"lat": 40, "lng": -89}},
        format="json",
    )
    rid = r.json()["routes_id"]
    respx.get(WEATHER_URL).mock(
        return_value=Response(429, json={"error": True, "reason": "Daily API request limit exceeded"})
    )
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": _departure(), "load_weight_lb": 10000,
         "sample_interval_miles": 25},
        format="json",
    )
    assert r2.status_code == 503
    assert r2.json()["code"] == "WEATHER_RATE_LIMITED"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_geocode_no_key_503(client):
    with override_settings(ORS_API_KEY=""):
        r = client.get("/api/geocode", {"q": "Chicago"})
        assert r.status_code == 503


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_geocode_invalid_focus_422(client):
    r = client.get("/api/geocode", {"q": "Chicago", "focus_lat": "abc"})
    assert r.status_code == 422
    assert r.json()["code"] == "INVALID_INPUT"
    r2 = client.get("/api/geocode", {"q": "Chicago", "focus_lat": "999"})
    assert r2.status_code == 422


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_heatmap_cell_deg_echoed(client):
    dep = datetime.now(timezone.utc) + timedelta(hours=3)
    dep_h = dep.replace(minute=0, second=0, microsecond=0)
    hours = _hour_strings(dep_h, 60)
    respx.get(WEATHER_URL).mock(side_effect=_weather_side_effect(hours, wind=30.0))
    r = client.post(
        "/api/trips/heatmap",
        {"cells": [[40.25, -89.75]], "start": dep.isoformat(),
         "load_weight_lb": 20000, "hours": 48, "cell_deg": 0.5},
        format="json",
    )
    assert r.status_code == 200, r.content
    assert r.json()["cell_deg"] == 0.5
    bad = client.post(
        "/api/trips/heatmap",
        {"cells": [[40.25, -89.75]], "start": dep.isoformat(),
         "load_weight_lb": 20000, "hours": 48, "cell_deg": 1.0},
        format="json",
    )
    assert bad.status_code == 422


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_geocode_not_found_404(client):
    respx.get("https://api.heigit.org/pelias/v1/autocomplete").mock(
        return_value=Response(200, json={"features": []})
    )
    r = client.get("/api/geocode", {"q": "Nowhereville"})
    assert r.status_code == 404
    assert r.json()["code"] == "GEOCODE_NOT_FOUND"


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_weather_timeout_504(client):
    import httpx

    pts = straight_points(5)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40, "lng": -90}, "destination": {"lat": 40, "lng": -89}},
        format="json",
    )
    rid = r.json()["routes_id"]
    respx.get(WEATHER_URL).mock(side_effect=httpx.ConnectTimeout("timed out"))
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": _departure(), "load_weight_lb": 10000,
         "sample_interval_miles": 25},
        format="json",
    )
    assert r2.status_code == 504
    assert r2.json()["code"] == "UPSTREAM_TIMEOUT"


@respx.mock
@override_settings(ORS_API_KEY="test-key", DEBUG_SCENARIOS=True)
def test_synthetic_scenario_warnings(client):
    pts = straight_points(21)
    respx.post(ORS_URL).mock(
        return_value=Response(200, json=ors_geojson([ors_feature(pts)]))
    )
    r = client.post(
        "/api/trips/routes",
        {"origin": {"lat": 40.0, "lng": -90.0}, "destination": {"lat": 40.0, "lng": -89.0}},
        format="json",
    )
    rid = r.json()["routes_id"]
    r2 = client.post(
        "/api/trips/score",
        {"routes_id": rid, "departure": _departure(), "load_weight_lb": 45000,
         "sample_interval_miles": 25, "debug_weather_scenario": "blizzard"},
        format="json",
    )
    assert r2.status_code == 200, r2.content
    codes = [w["code"] for w in r2.json()["warnings"]]
    assert "SYNTHETIC_DEMO_WEATHER" in codes
    assert "ALL_ROUTES_NO_TRAVEL" in codes


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_ors_2004_error_parsing():
    """Real ORS error payload with code 2004 -> NoRoutablePoint (not a crash)."""
    from trips.services import routing

    respx.post(ORS_URL).mock(
        return_value=Response(400, json={"error": {"code": 2004, "message": "alternative routes not supported"}})
    )
    with pytest.raises(routing.NoRoutablePoint):
        routing.ors_directions([[-90.0, 40.0], [-89.0, 40.0]], alternative_routes=True)


@respx.mock
@override_settings(ORS_API_KEY="test-key")
def test_heatmap_invalid_cells_422(client):
    dep = _departure()
    r = client.post(
        "/api/trips/heatmap",
        {"cells": [[999.0, 0.0]], "start": dep, "load_weight_lb": 10000, "hours": 48},
        format="json",
    )
    assert r.status_code == 422
    assert r.json()["code"] == "INVALID_INPUT"
