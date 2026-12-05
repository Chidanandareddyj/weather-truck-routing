# Architecture

```
Browser (React + MapLibre GL)
  |
  |-- GET  /api/health              (warm-up / cold-start message)
  |-- GET  /api/geocode?q=...       (type-ahead, ORS Pelias, server-side key)
  |-- POST /api/trips/routes        (3 candidate geometries, drawn gray)
  |-- POST /api/trips/score         (ETA + weather + risk + recommendation)
  `-- POST /api/trips/heatmap       (49 precomputed frames 0..48h)
        |
Django (DRF, LocMemCache, no DB)
  |-- OpenRouteService driving-hgv  (base route + alternatives <=100km + via-point detours)
  |-- Mapbox Directions (optional, only if MAPBOX_TOKEN set)
  |-- OSRM demo (emergency fallback only)
  `-- Open-Meteo forecast           (hourly wind/rain/snow per 0.25° cell, batched, cached)
```

## Why three calls

1. `/routes` returns fast — the map draws gray lines immediately.
2. `/score` does the expensive weather work. Changing load weight, departure, or
   sampling interval re-runs only `/score` + `/heatmap` with the same
   `routes_id`; no re-routing.
3. `/heatmap` precomputes all 49 frames server-side. The client stores them as
   GeoJSON properties `r0..r48` and scrubbing is a single
   `setPaintProperty` call — no network, no `setData`, no React re-render.

## Risk pipeline (per checkpoint)

1. Sample checkpoints every N miles (10/25/50) along the full-resolution
   polyline; cumulative miles scaled to the router's distance.
2. ETA = departure + router time at that mile (step interpolation, free-flow).
3. Weather at the nearest forecast hour for the checkpoint's grid cell.
4. Classify wind/rain/snow with gap-free half-open bands; take the worst;
   apply load rules as a floor (wind only).
5. Each checkpoint owns miles to the next checkpoint; distance-weighted
   average risk; recommendation sort key
   `(no_travel_mi, severe_mi, high_mi, average_risk, duration)`.

## Caching

- Candidate route sets: 1 hour, keyed by rounded origin/destination;
  `routes_id` TTL 30 min (410 `ROUTES_EXPIRED` → client silently re-requests).
- Weather cells: 30 min, keyed by cell + window. Checkpoint scoring and the
  heatmap share the same cell cache and one batched fetch path.
