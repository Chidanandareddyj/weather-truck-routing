"""Route metrics and recommendation ranking (pure logic, no I/O)."""

from __future__ import annotations

from .risk import MILES_KEY, SCORE


def route_metrics(checkpoints: list[dict], total_miles: float, duration_s: float) -> dict:
    """Owned miles per category, average risk, and worst checkpoint.

    Each checkpoint owns the miles from itself to the next checkpoint; the
    destination owns 0 miles.
    """
    risk_miles = {"low": 0.0, "moderate": 0.0, "high": 0.0, "severe": 0.0, "no_travel": 0.0}
    weighted = 0.0
    for i, cp in enumerate(checkpoints):
        if i + 1 < len(checkpoints):
            owned = float(checkpoints[i + 1]["mile"]) - float(cp["mile"])
        else:
            owned = 0.0
        owned = max(0.0, owned)
        category = cp["category"]
        risk_miles[MILES_KEY[category]] += owned
        weighted += SCORE[category] * owned

    total = float(total_miles)
    average = (weighted / total) if total > 0 else 0.0

    worst = None
    if checkpoints:
        worst_cp = max(checkpoints, key=lambda c: SCORE[c["category"]])
        worst = {
            "category": worst_cp["category"],
            "mile": float(worst_cp["mile"]),
            "eta": worst_cp.get("eta"),
        }

    sort_key = _rounded_sort_key(risk_miles, average, duration_s)
    return {
        "risk_miles": {k: round(v, 2) for k, v in risk_miles.items()},
        "average_risk": round(average, 4),
        "worst": worst,
        "sort_key": list(sort_key),
    }


def _rounded_sort_key(risk_miles: dict, average_risk: float, duration_s: float) -> tuple:
    return (
        round(float(risk_miles.get("no_travel", 0.0)), 1),
        round(float(risk_miles.get("severe", 0.0)), 1),
        round(float(risk_miles.get("high", 0.0)), 1),
        round(float(average_risk), 2),
        round(float(duration_s) / 60.0),
    )


def _fmt_miles(value) -> str:
    v = float(value)
    return f"{int(v)}" if v == int(v) else f"{v:.1f}"


def explain_rank(ranked: list[dict]) -> dict:
    """Assign rank/recommended and a plain-English reason per route.

    ``ranked`` items need: id, risk_miles, average_risk, duration_s and a
    numeric ``sort_key``. Returns {route_id: reason}.
    """
    reasons: dict[str, str] = {}
    if not ranked:
        return reasons
    if len(ranked) == 1:
        reasons[ranked[0]["id"]] = "Only route available"
        return reasons

    first = ranked[0]
    second = ranked[1]
    # First key that differs between rank 1 and rank 2.
    reason = _first_difference_reason(first, second)
    reasons[first["id"]] = reason
    for route in ranked[1:]:
        reasons[route["id"]] = _second_reason(route, first)
    return reasons


def _first_difference_reason(first: dict, second: dict) -> str:
    sk_first = first.get("sort_key_computed") or first.get("sort_key") or []
    sk_second = second.get("sort_key_computed") or second.get("sort_key") or []
    labels = ["No Travel", "Severe", "High", "average risk", "duration"]
    # Position of each tested route in the original (unranked) ordering is
    # unknown here; callers pass pre-rank ids "Route 1..N" as given. The
    # comparison label uses the second route's display position stored in
    # ``display_index`` when present, else 2.
    second_label = f"Route {second.get('display_index', 2)}"
    for idx, label in enumerate(labels):
        if idx >= len(sk_first) or idx >= len(sk_second):
            break
        a, b = sk_first[idx], sk_second[idx]
        if a != b:
            if idx < 3:
                return f"{_fmt_miles(a)} {label} mi vs {_fmt_miles(b)} on {second_label}"
            if idx == 3:
                return f"average risk {a} vs {b} on {second_label}"
            return f"duration {a} min vs {b} min on {second_label}"
    return f"Tied with {second_label} — shortest duration wins"


def _second_reason(route: dict, first: dict) -> str:
    sk_a = route.get("sort_key_computed") or route.get("sort_key") or []
    sk_b = first.get("sort_key_computed") or first.get("sort_key") or []
    labels = ["No Travel", "Severe", "High", "average risk", "duration"]
    for idx, label in enumerate(labels):
        if idx >= len(sk_a) or idx >= len(sk_b):
            break
        a, b = sk_a[idx], sk_b[idx]
        if a != b:
            if idx < 3:
                return f"{_fmt_miles(a)} {label} mi vs {_fmt_miles(b)} on recommended route"
            if idx == 3:
                return f"average risk {a} vs {b} on recommended route"
            return f"duration {a} min vs {b} min on recommended route"
    return "Tied with recommended route"


def rank_routes(routes: list[dict]) -> list[dict]:
    """Sort route dicts (with sort_key_computed / sort_key) ascending.

    Each dict is copied, given ``rank`` and ``recommended``. Reasons are
    attached using each route's position in the *original* list (1-based)
    as its display label, so "Route 2" means the second route the router
    returned.
    """
    enriched = []
    for idx, route in enumerate(routes):
        item = dict(route)
        item["display_index"] = idx + 1
        if "sort_key_computed" not in item and "sort_key" in item:
            item["sort_key_computed"] = item["sort_key"]
        enriched.append(item)

    def key(item):
        return tuple(item.get("sort_key_computed") or item.get("sort_key") or ())

    ordered = sorted(enriched, key=key)
    reasons = explain_rank(ordered)
    for i, item in enumerate(ordered):
        item["rank"] = i + 1
        item["recommended"] = i == 0
        item["reason"] = reasons.get(item["id"], "")
    return ordered
