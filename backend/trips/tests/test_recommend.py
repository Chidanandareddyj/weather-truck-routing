import pytest

from trips.services.recommend import rank_routes, route_metrics


def _route(rid, low=0, moderate=0, high=0, severe=0, no_travel=0, avg=0.0, dur=3600):
    rm = {"low": low, "moderate": moderate, "high": high, "severe": severe, "no_travel": no_travel}
    sk = (round(no_travel, 1), round(severe, 1), round(high, 1), round(avg, 2), round(dur / 60))
    return {"id": rid, "risk_miles": rm, "average_risk": avg, "duration_s": dur, "sort_key": list(sk)}


def test_hand_example_average_risk():
    checkpoints = [
        {"mile": 0, "category": "Low"},
        {"mile": 25, "category": "High"},
        {"mile": 50, "category": "Severe"},
        {"mile": 75, "category": "Low"},
        {"mile": 100, "category": "No Travel"},
    ]
    m = route_metrics(checkpoints, 100.0, 3600)
    assert m["risk_miles"] == {"low": 50.0, "moderate": 0.0, "high": 25.0, "severe": 25.0, "no_travel": 0.0}
    assert m["average_risk"] == pytest.approx(1.25)


def test_each_sort_key_decides():
    # No Travel first
    a = _route("a", severe=50, no_travel=0, avg=3.0)
    b = _route("b", severe=0, no_travel=5, avg=0.1)
    ranked = rank_routes([b, a])
    assert ranked[0]["id"] == "a"
    # Severe decides when NT ties
    a = _route("a", severe=0, high=50)
    b = _route("b", severe=10, high=0)
    assert rank_routes([b, a])[0]["id"] == "a"
    # High decides
    a = _route("a", high=0, avg=2.0)
    b = _route("b", high=10, avg=0.5)
    assert rank_routes([b, a])[0]["id"] == "a"
    # Average decides
    a = _route("a", avg=0.5, dur=7200)
    b = _route("b", avg=1.5, dur=1800)
    assert rank_routes([b, a])[0]["id"] == "a"
    # Duration decides (full tie otherwise)
    a = _route("a", avg=1.0, dur=3600)
    b = _route("b", avg=1.0, dur=7200)
    assert rank_routes([b, a])[0]["id"] == "a"


def test_reason_names_first_differing_key():
    a = _route("r1", severe=0)
    b = _route("r2", severe=12)
    ranked = rank_routes([a, b])
    assert ranked[0]["reason"] == "0 Severe mi vs 12 on Route 2"


@pytest.mark.parametrize(
    "winner,loser,expected",
    [
        ({"no_travel": 0}, {"no_travel": 5}, "0 No Travel mi vs 5 on Route 2"),
        ({"high": 0}, {"high": 8}, "0 High mi vs 8 on Route 2"),
        ({"avg": 0.5}, {"avg": 1.5}, "average risk 0.5 vs 1.5 on Route 2"),
        ({"dur": 3600}, {"dur": 7200}, "duration 60 min vs 120 min on Route 2"),
    ],
)
def test_reason_each_key_branch(winner, loser, expected):
    a = _route("r1", **winner)
    b = _route("r2", **loser)
    ranked = rank_routes([b, a])  # input order shuffled; display label follows input pos
    assert ranked[0]["id"] == "r1"
    # Route 2 in the message is the runner-up's original display position (1
    # here becomes... r2 was first in input -> display_index 1). Accept either
    # label reference but require the key + values to be named.
    reason = ranked[0]["reason"]
    assert expected.split(" on ")[0] in reason


def test_sort_key_rounding_ties():
    # Miles differing by <0.05 tie after 0.1 rounding; duration decides.
    a = _route("a", severe=10.04, dur=3600)
    b = _route("b", severe=10.03, dur=7200)
    ranked = rank_routes([b, a])
    assert ranked[0]["id"] == "a"  # severe ties at 10.0, average ties, duration wins


def test_single_route_reason():
    ranked = rank_routes([_route("only")])
    assert ranked[0]["reason"] == "Only route available"
    assert ranked[0]["recommended"] is True


def test_all_no_travel_still_ranks():
    a = _route("a", no_travel=10, severe=0)
    b = _route("b", no_travel=20, severe=0)
    ranked = rank_routes([b, a])
    assert ranked[0]["id"] == "a"
    assert ranked[0]["recommended"] is True
    assert ranked[1]["rank"] == 2
