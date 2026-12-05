import pytest

from trips.services import candidates, geo
from trips.services.candidates import (
    compute_via_points,
    overlap_fraction,
    select_candidates,
    spur_fraction,
    via_offset_miles,
)


def _pts(offset_lat=0.0, n=11):
    return [(40.0 + offset_lat + i * 0.001, -90.0 + i * 0.1) for i in range(n)]


def _route(rid, points, duration=3600):
    return {
        "id": rid,
        "geometry_points": points,
        "duration_s": duration,
        "distance_mi": geo.cumulative_miles(points)[-1],
    }


def test_offset_clamp():
    assert via_offset_miles(1000) == 80.0
    assert via_offset_miles(100) == 15.0
    assert via_offset_miles(50) == 15.0
    assert via_offset_miles(500) == 60.0


def test_duration_filter_16x():
    base = _route("base", _pts(0), duration=3600)
    slow = _route("slow", _pts(0.5), duration=int(3600 * 1.7))
    ok = _route("ok", _pts(-0.5), duration=int(3600 * 1.5))
    chosen = select_candidates(base, [slow, ok], target=3)
    assert "slow" not in [c["id"] for c in chosen]
    assert "ok" in [c["id"] for c in chosen]


def test_overlap_filter_085():
    base = _route("base", _pts(0), duration=3600)
    dupe = _route("dupe", _pts(0), duration=3500)
    alt = _route("alt", _pts(0.5), duration=3700)
    ov = overlap_fraction(dupe["geometry_points"], geo.cumulative_miles(dupe["geometry_points"]), [base["geometry_points"]])
    assert ov >= 0.85
    chosen = select_candidates(base, [dupe, alt], target=3)
    ids = [c["id"] for c in chosen]
    assert "dupe" not in ids
    assert "alt" in ids


def test_spur_detection():
    # Out-and-back spur: go east then back west along same line.
    pts = [(40.0, -90.0 + i * 0.01) for i in range(20)] + [(40.0, -89.81 - i * 0.01) for i in range(20)]
    cum = geo.cumulative_miles(pts)
    assert spur_fraction(pts, cum) > 0.05
    pts2 = [(40.0, -90.0 + i * 0.1) for i in range(11)]
    assert spur_fraction(pts2, geo.cumulative_miles(pts2)) == pytest.approx(0.0)


def test_spur_candidate_rejected_through_selection():
    base = _route("base", _pts(0), duration=3600)
    spur_pts = [(40.0, -90.0 + i * 0.01) for i in range(20)] + [(40.0, -89.81 - i * 0.01) for i in range(20)]
    spur = _route("spur", spur_pts, duration=3500)
    alt = _route("alt", _pts(0.5), duration=3700)
    chosen = select_candidates(base, [spur, alt], target=3)
    ids = [c["id"] for c in chosen]
    assert "spur" not in ids
    assert "alt" in ids


def test_greedy_lowest_overlap_tie_duration():
    base = _route("base", _pts(0), duration=3600)
    dupe = _route("dupe", _pts(0), duration=3000)
    far_fast = _route("farfast", _pts(0.6), duration=4000)
    far_slow = _route("farslow", _pts(-0.6), duration=4600)
    chosen = select_candidates(base, [dupe, far_slow, far_fast], target=3)
    # Duplicate is filtered (>=85% overlap); the two far routes tie at ~0
    # overlap, so the lower-duration farfast is picked second.
    assert [c["id"] for c in chosen] == ["base", "farfast", "farslow"]


def test_compute_via_points_count():
    pts = [(40.0, -90.0 + i * 0.2) for i in range(11)]
    vias = compute_via_points(pts, trip_miles=500)
    assert len(vias) == 6
    # Left/right pairs differ.
    assert vias[0] != vias[1]


def test_short_trip_uses_alternatives(monkeypatch):
    """Mock ORS: base returns 1, alternatives call returns 3 -> no via calls."""
    from trips.services import routing

    base_pts = _pts(0)
    calls = {"alt": 0, "plain": 0}

    def fake(coords, alternative_routes=False):
        if alternative_routes:
            calls["alt"] += 1
            return [
                {"id": "route-1", "provider": "ors", "distance_mi": 10.0, "duration_s": 1000,
                 "summary": "", "geometry_points": base_pts, "time_profile": None},
                {"id": "route-2", "provider": "ors", "distance_mi": 11.0, "duration_s": 1100,
                 "summary": "", "geometry_points": _pts(0.3), "time_profile": None},
                {"id": "route-3", "provider": "ors", "distance_mi": 12.0, "duration_s": 1200,
                 "summary": "", "geometry_points": _pts(-0.3), "time_profile": None},
            ]
        calls["plain"] += 1
        return [{"id": "route-1", "provider": "ors", "distance_mi": 10.0, "duration_s": 1000,
                 "summary": "", "geometry_points": base_pts, "time_profile": None}]

    monkeypatch.setattr(routing, "ors_directions", fake)
    chosen, provider, warnings = candidates.fetch_candidates((40.0, -90.0), (40.0, -89.9))
    assert calls["alt"] >= 1
    assert len(chosen) == 3


def test_long_trip_uses_via_points(monkeypatch):
    from trips.services import routing

    base_pts = [(40.0, -90.0 + i * 0.5) for i in range(11)]
    via_calls = []

    def fake(coords, alternative_routes=False):
        if len(coords) == 3:
            via_calls.append(coords)
            lat_offset = coords[1][1] - 40.0
            pts = [(40.0 + lat_offset, -90.0 + i * 0.5) for i in range(11)]
            return [{"id": "route-x", "provider": "ors", "distance_mi": 300.0, "duration_s": 15000,
                     "summary": "", "geometry_points": pts, "time_profile": None}]
        return [{"id": "route-1", "provider": "ors", "distance_mi": 280.0, "duration_s": 14000,
                 "summary": "", "geometry_points": base_pts, "time_profile": None}]

    monkeypatch.setattr(routing, "ors_directions", fake)
    chosen, provider, warnings = candidates.fetch_candidates((40.0, -90.0), (40.0, -85.0))
    assert len(via_calls) >= 1
    assert len(chosen) >= 2


def test_fewer_than_3_warning(monkeypatch):
    from trips.services import routing

    base_pts = _pts(0)

    def fake(coords, alternative_routes=False):
        # Every call (incl. alternatives/via) returns the base geometry,
        # so all candidates are duplicates and only the base survives.
        return [{"id": "route-1", "provider": "ors", "distance_mi": 10.0, "duration_s": 1000,
                 "summary": "", "geometry_points": base_pts, "time_profile": None}]

    monkeypatch.setattr(routing, "ors_directions", fake)
    chosen, provider, warnings = candidates.fetch_candidates((40.0, -90.0), (40.0, -89.9))
    assert len(chosen) == 1
    assert any(w["code"] == "FEWER_THAN_3_ROUTES" for w in warnings)


def test_ors_2004_handled(monkeypatch):
    """Alternatives raising NoRoutablePoint (2004) must not crash the pipeline."""
    from trips.services import routing
    from trips.services.routing import NoRoutablePoint

    base_pts = _pts(0)
    state = {"alt_calls": 0}

    def fake(coords, alternative_routes=False):
        if alternative_routes:
            state["alt_calls"] += 1
            raise NoRoutablePoint("2004 alternatives unsupported")
        if len(coords) == 3:
            return [{"id": "route-v", "provider": "ors", "distance_mi": 300.0, "duration_s": 15000,
                     "summary": "", "geometry_points": _pts(0.4), "time_profile": None}]
        return [{"id": "route-1", "provider": "ors", "distance_mi": 280.0, "duration_s": 14000,
                 "summary": "", "geometry_points": base_pts, "time_profile": None}]

    monkeypatch.setattr(routing, "ors_directions", fake)
    chosen, provider, warnings = candidates.fetch_candidates((40.0, -90.0), (40.0, -89.9))
    assert state["alt_calls"] >= 1
    assert len(chosen) >= 1
