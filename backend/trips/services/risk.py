"""Weather risk classification (pure logic, no I/O). Spec section B2.

Gap-free half-open bands; where the brief table shares a boundary the
higher category wins. Weather values are never rounded before classifying.
"""

from __future__ import annotations

CATEGORIES = ("Low", "Moderate", "High", "Severe", "No Travel")
SCORE = {"Low": 0, "Moderate": 1, "High": 2, "Severe": 3, "No Travel": 4}
# Category -> risk_miles key used in API responses.
MILES_KEY = {
    "Low": "low",
    "Moderate": "moderate",
    "High": "high",
    "Severe": "severe",
    "No Travel": "no_travel",
}


def classify_wind(v: float) -> str:
    if v < 25:
        return "Low"
    if v < 35:
        return "Moderate"
    if v < 45:
        return "High"
    if v < 55:
        return "Severe"
    return "No Travel"


def classify_rain(v: float) -> str:
    # Severe includes 1.00 exactly; No Travel is strictly > 1.00.
    if v < 0.10:
        return "Low"
    if v < 0.25:
        return "Moderate"
    if v < 0.50:
        return "High"
    if v <= 1.00:
        return "Severe"
    return "No Travel"


def classify_snow(v: float) -> str:
    # Severe includes 3.0 exactly; No Travel is strictly > 3.0.
    if v < 0.5:
        return "Low"
    if v < 1.0:
        return "Moderate"
    if v < 2.0:
        return "High"
    if v <= 3.0:
        return "Severe"
    return "No Travel"


def _fmt(value: float) -> str:
    return f"{value:.1f}"


def classify_checkpoint(wind_mph, rain_in_hr, snow_in_hr, load_lb):
    """Return (category, reasons).

    Category is the worst of wind/rain/snow, raised (never lowered) by the
    wind/load floor rules. One reason per tied worst condition; a load
    reason is added only when the floor raises the category.
    """
    wind_cat = classify_wind(wind_mph)
    rain_cat = classify_rain(rain_in_hr)
    snow_cat = classify_snow(snow_in_hr)

    base = max((wind_cat, rain_cat, snow_cat), key=lambda c: SCORE[c])

    reasons: list[str] = []
    if wind_cat == base:
        reasons.append(f"Wind {_fmt(wind_mph)} mph = {base}")
    if rain_cat == base:
        reasons.append(f"Rain {_fmt(rain_in_hr)} in/hr = {base}")
    if snow_cat == base:
        reasons.append(f"Snow {_fmt(snow_in_hr)} in/hr = {base}")
    if not reasons:  # pragma: no cover - base always comes from somewhere
        reasons.append(f"{base}")

    floor = base
    floor_reason = None
    if wind_mph >= 55:
        floor = "No Travel"
        # The wind band already says No Travel; load rule text not needed.
    elif 45 <= wind_mph < 55 and load_lb > 30000:
        floor = "No Travel"
        floor_reason = f"load {int(round(load_lb)):,} lb > 30,000 lb → No Travel"
    elif 35 <= wind_mph < 45 and load_lb > 40000:
        floor = "Severe"
        floor_reason = f"load {int(round(load_lb)):,} lb > 40,000 lb → Severe"

    if SCORE[floor] > SCORE[base]:
        result = floor
        if floor_reason:
            reasons.append(floor_reason)
    else:
        result = base
    return result, reasons
