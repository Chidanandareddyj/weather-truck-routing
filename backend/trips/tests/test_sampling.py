from datetime import datetime, timedelta, timezone

import pytest

from trips.services import geo
from trips.services.recommend import route_metrics
from trips.services.sampling import (
    checkpoint_miles,
    forecast_hour,
    pick_forecast,
    time_at_mile,
)


@pytest.mark.parametrize("interval,expected_count", [(10, 11), (25, 5), (50, 3)])
def test_checkpoint_counts_100mi(interval, expected_count):
    miles = checkpoint_miles(100.0, interval)
    assert len(miles) == expected_count
    assert miles[0] == 0.0
    assert miles[-1] == 100.0


def test_checkpoint_positions():
    assert checkpoint_miles(100.0, 25) == [0.0, 25.0, 50.0, 75.0, 100.0]
    assert checkpoint_miles(100.0, 50) == [0.0, 50.0, 100.0]


def test_last_checkpoint_merge():
    # 100 mi at 25: last regular 75 is 25 away -> kept (count 5).
    assert checkpoint_miles(100.0, 25)[-2] == 75.0
    # 100.5 at 25: regular ...100 is 0.5 from end -> dropped.
    miles = checkpoint_miles(100.5, 25)
    assert miles == [0.0, 25.0, 50.0, 75.0, 100.5]
    # Exactly 1.0 away: NOT dropped (rule is < 1.0).
    miles = checkpoint_miles(101.0, 25)
    assert 100.0 in miles


def test_owned_miles_sum():
    checkpoints = [
        {"mile": float(m), "category": "Low"}
        for m in checkpoint_miles(100.0, 25)
    ]
    metrics = route_metrics(checkpoints, 100.0, 3600)
    total = sum(metrics["risk_miles"].values())
    assert total == pytest.approx(100.0)


def test_destination_owns_zero():
    checkpoints = [
        {"mile": 0.0, "category": "Low"},
        {"mile": 50.0, "category": "No Travel"},
    ]
    metrics = route_metrics(checkpoints, 50.0, 3600)
    assert metrics["risk_miles"]["no_travel"] == 0.0
    assert metrics["risk_miles"]["low"] == 50.0


def test_time_interpolation():
    profile = [(0.0, 0.0), (50.0, 1800.0), (100.0, 3600.0)]
    assert time_at_mile(25, profile, 100.0, 3600) == pytest.approx(900)
    assert time_at_mile(75, profile, 100.0, 3600) == pytest.approx(2700)
    assert time_at_mile(0, profile, 100.0, 3600) == 0
    assert time_at_mile(100, profile, 100.0, 3600) == pytest.approx(3600)


def test_time_linear_fallback():
    assert time_at_mile(25, None, 100.0, 3600) == pytest.approx(900)
    assert time_at_mile(50, [], 100.0, 3600) == pytest.approx(1800)


def test_forecast_hour_rounding():
    base = datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc)
    assert forecast_hour(base + timedelta(minutes=29)) == base
    assert forecast_hour(base + timedelta(minutes=30)) == base + timedelta(hours=1)
    assert forecast_hour(base + timedelta(minutes=29, seconds=59)) == base
    assert forecast_hour(base + timedelta(minutes=30, seconds=1)) == base + timedelta(hours=1)


def test_beyond_forecast():
    hours = [datetime(2026, 12, 6, h, tzinfo=timezone.utc) for h in range(24)]
    eta = datetime(2026, 12, 7, 5, 0, tzinfo=timezone.utc)
    picked, beyond = pick_forecast(eta, hours)
    assert beyond is True
    assert picked == hours[-1]
    eta_in = datetime(2026, 12, 6, 10, 20, tzinfo=timezone.utc)
    picked, beyond = pick_forecast(eta_in, hours)
    assert beyond is False
    assert picked == datetime(2026, 12, 6, 10, tzinfo=timezone.utc)


def test_point_at_mile():
    pts = [(40.0, -90.0), (40.0, -89.0)]
    cum = geo.cumulative_miles(pts)
    mid = geo.point_at_distance(pts, cum, cum[-1] / 2)
    assert mid[0] == pytest.approx(40.0)
    assert mid[1] == pytest.approx(-89.5)
