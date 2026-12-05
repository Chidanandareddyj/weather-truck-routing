"""Geocoding via OpenRouteService (network)."""

from __future__ import annotations

import logging

import httpx
from django.conf import settings

from .routing import RoutingTimeout

PELIAS_BASE = "https://api.heigit.org/pelias/v1"


def _pelias_base() -> str:
    return (getattr(settings, "PELIAS_BASE_URL", "") or PELIAS_BASE).rstrip("/")

logger = logging.getLogger(__name__)


class GeocodeNotFound(Exception):
    pass


class GeocodeUnavailable(Exception):
    pass


def _headers():
    key = getattr(settings, "ORS_API_KEY", "") or ""
    if not key:
        raise GeocodeUnavailable("Geocoding is not configured (missing ORS_API_KEY)")
    return {"Authorization": key}


def _parse_features(payload, limit=6):
    out = []
    for feat in (payload or {}).get("features") or []:
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        label = props.get("label") or props.get("name") or ""
        if not label:
            parts = [
                props.get("name"),
                props.get("street"),
                props.get("locality"),
                props.get("region"),
                props.get("country"),
            ]
            label = ", ".join(p for p in parts if p)
        out.append({"label": label, "lat": float(coords[1]), "lng": float(coords[0])})
        if len(out) >= limit:
            break
    return out


def autocomplete(query, focus_lat=None, focus_lng=None, limit=6):
    params = {"text": query, "size": limit}
    if focus_lat is not None and focus_lng is not None:
        params["focus.point.lat"] = focus_lat
        params["focus.point.lon"] = focus_lng
    timeout = httpx.Timeout(connect=3.0, read=10.0, write=3.0, pool=3.0)
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(f"{_pelias_base()}/autocomplete", params=params, headers=_headers())
    except httpx.TimeoutException as exc:
        raise RoutingTimeout("Geocoding request timed out") from exc
    except httpx.RequestError as exc:
        raise GeocodeUnavailable("Geocoding request failed") from exc
    if resp.status_code >= 400:
        raise GeocodeUnavailable(f"Geocoding returned HTTP {resp.status_code}")
    results = _parse_features(resp.json(), limit=limit)
    if not results:
        raise GeocodeNotFound(f"No place found for '{query}'")
    return results


def search(query, limit=6):
    params = {"text": query, "size": limit}
    timeout = httpx.Timeout(connect=3.0, read=10.0, write=3.0, pool=3.0)
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(f"{_pelias_base()}/search", params=params, headers=_headers())
    except httpx.TimeoutException as exc:
        raise RoutingTimeout("Geocoding request timed out") from exc
    except httpx.RequestError as exc:
        raise GeocodeUnavailable("Geocoding request failed") from exc
    if resp.status_code >= 400:
        raise GeocodeUnavailable(f"Geocoding returned HTTP {resp.status_code}")
    results = _parse_features(resp.json(), limit=limit)
    if not results:
        raise GeocodeNotFound(f"No place found for '{query}'")
    return results


def resolve_endpoint(endpoint: dict):
    """Resolve {lat,lng,label?} or {query} to {lat,lng,label}."""
    if endpoint.get("query"):
        results = search(endpoint["query"], limit=1)
        return results[0]
    return {
        "lat": float(endpoint["lat"]),
        "lng": float(endpoint["lng"]),
        "label": endpoint.get("label", ""),
    }
