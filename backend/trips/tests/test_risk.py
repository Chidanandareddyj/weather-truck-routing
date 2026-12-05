import pytest

from trips.services.risk import (
    SCORE,
    classify_checkpoint,
    classify_rain,
    classify_snow,
    classify_wind,
)

WIND_CASES = [
    (24.99, "Low"), (25, "Moderate"), (34.99, "Moderate"), (35, "High"),
    (44.99, "High"), (45, "Severe"), (54.99, "Severe"), (55, "No Travel"), (70, "No Travel"),
]
RAIN_CASES = [
    (0.0999, "Low"), (0.10, "Moderate"), (0.2499, "Moderate"), (0.25, "High"),
    (0.4999, "High"), (0.50, "Severe"), (1.00, "Severe"), (1.0001, "No Travel"),
]
SNOW_CASES = [
    (0.4999, "Low"), (0.5, "Moderate"), (0.9999, "Moderate"), (1.0, "High"),
    (1.9999, "High"), (2.0, "Severe"), (3.0, "Severe"), (3.0001, "No Travel"),
]


@pytest.mark.parametrize("v,expected", WIND_CASES)
def test_wind_boundaries(v, expected):
    assert classify_wind(v) == expected


@pytest.mark.parametrize("v,expected", RAIN_CASES)
def test_rain_boundaries(v, expected):
    assert classify_rain(v) == expected


@pytest.mark.parametrize("v,expected", SNOW_CASES)
def test_snow_boundaries(v, expected):
    assert classify_snow(v) == expected


def test_load_severe_band_strict_30000():
    cat, reasons = classify_checkpoint(45, 0, 0, 30000)
    assert cat == "Severe"
    cat, reasons = classify_checkpoint(45, 0, 0, 30001)
    assert cat == "No Travel"
    assert any("30,000" in r for r in reasons)

    cat, _ = classify_checkpoint(54.9, 0, 0, 30000)
    assert cat == "Severe"
    cat, _ = classify_checkpoint(54.9, 0, 0, 30001)
    assert cat == "No Travel"


def test_load_high_band_strict_40000():
    cat, _ = classify_checkpoint(35, 0, 0, 40000)
    assert cat == "High"
    cat, reasons = classify_checkpoint(35, 0, 0, 40001)
    assert cat == "Severe"
    assert any("40,000" in r for r in reasons)

    cat, _ = classify_checkpoint(44.9, 0, 0, 40000)
    assert cat == "High"
    cat, _ = classify_checkpoint(44.9, 0, 0, 40001)
    assert cat == "Severe"


def test_wind_55_any_load():
    cat, _ = classify_checkpoint(55, 0, 0, 0)
    assert cat == "No Travel"
    cat, _ = classify_checkpoint(55, 0, 0, 100000)
    assert cat == "No Travel"


def test_load_floor_never_lowers():
    # Rain No Travel with modest wind + heavy load: floor Severe-ish wind rule
    # must not lower below No Travel.
    cat, _ = classify_checkpoint(36, 2.0, 0, 45000)
    assert cat == "No Travel"
    # Snow Severe with wind High + load>40k -> wind floor Severe, no lowering.
    cat, _ = classify_checkpoint(36, 0, 2.5, 45000)
    assert cat == "Severe"
    # Rain Severe, wind Moderate, load high but wind <35: load rule n/a.
    cat, reasons = classify_checkpoint(20, 0.6, 0, 45000)
    assert cat == "Severe"
    assert not any("load" in r for r in reasons)


def test_load_reason_only_when_floor_raises():
    # Wind Severe already; load>30k at 50mph raises to No Travel -> reason.
    cat, reasons = classify_checkpoint(50, 0, 0, 35000)
    assert cat == "No Travel"
    assert any("load" in r for r in reasons)
    # Wind High (36) rain Severe (0.6): base Severe; load floor Severe does
    # not raise -> no load reason.
    cat, reasons = classify_checkpoint(36, 0.6, 0, 45000)
    assert cat == "Severe"
    assert not any("load" in r for r in reasons)


def test_worst_of_three():
    cat, _ = classify_checkpoint(10, 0.6, 0, 10000)
    assert cat == "Severe"
    cat, _ = classify_checkpoint(10, 0, 2.5, 10000)
    assert cat == "Severe"
    cat, _ = classify_checkpoint(60, 0, 0, 10000)
    assert cat == "No Travel"
    cat, reasons = classify_checkpoint(41.2, 0, 0, 10000)
    assert cat == "High"
    assert reasons == ["Wind 41.2 mph = High"]


def test_tied_worst_reasons():
    cat, reasons = classify_checkpoint(45, 0.6, 0, 10000)
    assert cat == "Severe"
    assert len(reasons) == 2


def test_score_table():
    assert SCORE == {"Low": 0, "Moderate": 1, "High": 2, "Severe": 3, "No Travel": 4}
