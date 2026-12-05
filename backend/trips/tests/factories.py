"""Shared test factories: straight-line geometries and upstream JSON builders."""

from __future__ import annotations


def straight_points(n=21, lat0=40.0, lng0=-90.0, lat1=40.0, lng1=-89.0):
    pts = []
    for i in range(n):
        f = i / (n - 1) if n > 1 else 0
        pts.append((lat0 + f * (lat1 - lat0), lng0 + f * (lng1 - lng0)))
    return pts


def ors_feature(points_latlng, distance_m=100000.0, duration_s=3600.0, road="I-80"):
    coords = [[lng, lat] for lat, lng in points_latlng]
    return {
        "type": "Feature",
        "geometry": {"type": "LineString", "coordinates": coords},
        "properties": {
            "distance": distance_m,
            "duration": duration_s,
            "summary": {"distance": distance_m, "duration": duration_s},
            "segments": [
                {
                    "distance": distance_m,
                    "duration": duration_s,
                    "steps": [
                        {
                            "distance": distance_m * 0.6,
                            "duration": duration_s * 0.6,
                            "name": road,
                        },
                        {
                            "distance": distance_m * 0.4,
                            "duration": duration_s * 0.4,
                            "name": "I-76",
                        },
                    ],
                }
            ],
        },
    }


def ors_geojson(features):
    return {"type": "FeatureCollection", "features": features}


def open_meteo_payload(hours_iso, wind=10.0, rain=0.0, snow=0.0, snow_unit="inch", n_cells=1):
    """Single-object or list payload with constant values per cell."""
    def one(cell_idx=0):
        n = len(hours_iso)
        return {
            "latitude": 40.0 + cell_idx,
            "longitude": -90.0,
            "hourly": {
                "time": list(hours_iso),
                "wind_speed_10m": [wind] * n,
                "rain": [rain] * n,
                "showers": [0.0] * n,
                "snowfall": [snow] * n,
            },
            "hourly_units": {
                "wind_speed_10m": "mph",
                "rain": "inch",
                "showers": "inch",
                "snowfall": snow_unit,
            },
        }

    if n_cells == 1:
        return one()
    return [one(i) for i in range(n_cells)]
