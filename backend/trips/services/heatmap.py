"""Heatmap corridor cells and frame computation (spec B6)."""

from __future__ import annotations

from datetime import timedelta

from . import geo
from .risk import SCORE, classify_checkpoint
from .weather import DEFAULT_CELL_DEG, snap_cell


def corridor_cells(polylines, cell_deg=DEFAULT_CELL_DEG, max_cells=300):
    """Cells touched by any route (5-mi walk), plus a 1-cell ring while <~300.

    If the base (or ringed) set would exceed ~300 cells, caller should retry
    with 0.5-degree cells; this helper implements that switch internally.
    """
    def base_cells(deg):
        cells = set()
        for poly in polylines:
            if not poly:
                continue
            cum = geo.cumulative_miles(poly)
            for _mile, pt in geo.sample_points_every(poly, cum, 5.0):
                cells.add(snap_cell(pt[0], pt[1], deg))
            cells.add(snap_cell(poly[0][0], poly[0][1], deg))
            cells.add(snap_cell(poly[-1][0], poly[-1][1], deg))
        return cells

    def with_ring(cells, deg):
        out = set(cells)
        for lat, lng in cells:
            for dlat in (-deg, 0.0, deg):
                for dlng in (-deg, 0.0, deg):
                    if dlat == 0.0 and dlng == 0.0:
                        continue
                    nlat = round(lat + dlat, 6)
                    nlng = round(lng + dlng, 6)
                    if -90 <= nlat <= 90 and -180 <= nlng <= 180:
                        out.add((nlat, nlng))
        return out

    cells = base_cells(cell_deg)
    if len(cells) > max_cells:
        cell_deg = 0.5
        cells = base_cells(cell_deg)
        return sorted(cells), cell_deg
    ringed = with_ring(cells, cell_deg)
    if len(ringed) <= max_cells:
        return sorted(ringed), cell_deg
    # Ring would blow the budget: use base cells, coarsening if needed.
    if len(cells) <= max_cells:
        return sorted(cells), cell_deg
    cell_deg = 0.5
    cells = base_cells(cell_deg)
    return sorted(cells), cell_deg


def build_frames(cells, series_map, start_hour, load_lb, hours=48):
    """frames[k][cell] = category score 0..4 (255 no data), k = 0..hours."""
    frames = []
    for k in range(hours + 1):
        hour = start_hour + timedelta(hours=k)
        row = []
        for cell in cells:
            series = series_map.get(cell, {})
            vals = series.get(hour)
            if vals is None or any(v is None for v in vals):
                row.append(255)
                continue
            wind, rain, snow = vals
            category, _reasons = classify_checkpoint(wind, rain, snow, load_lb)
            row.append(SCORE[category])
        frames.append(row)
    return frames

