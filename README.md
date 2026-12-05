# Weather-Aware Truck Routing

A truck driver enters an origin, destination, departure time and load weight.
The app generates **three real driving routes**, samples forecast weather
every 10 / 25 / 50 miles **at the truck's estimated arrival time** at each
checkpoint, scores every checkpoint with the brief's wind/rain/snow risk
table plus the load-weight rules, and recommends the safest route — balancing
weather risk first, travel time last. A 0–48 hour forecast heatmap slider
scrubs a precomputed weather corridor on the map with no network requests.

![Slider scrubbing the 0–48h forecast heatmap](docs/slider-play.gif)

- **Hosted app:** _TODO (Chidananda): paste the Vercel URL here after deploy — see [DEPLOY.md](DEPLOY.md)._
- **Loom walkthrough:** _TODO (Chidananda): paste the 5–10 min Loom link here._
- **Code:** this repository (`Chidanandareddyj/weather-truck-routing`).

![Result view: three routes coloured by segment risk, recommended route first](docs/screens/04-result.png)

## Quick start

Prerequisites: Python 3.12, Node 20+. You need a free
[OpenRouteService](https://openrouteservice.org) key for routing/geocoding
(server-side only). Weather (Open-Meteo) needs no key. Without an ORS key the
backend still runs via the OSRM demo fallback (see [API choices](#api-choices-and-limits)).

```bash
# 1. Backend
cd backend && python -m venv .venv && .venv/Scripts/python -m pip install -r requirements.txt   # Windows; on macOS/Linux: .venv/bin/activate && pip install -r requirements.txt
cp .env.example .env   # then set ORS_API_KEY=... in backend/.env

# 2. Run the backend (terminal 1)
.venv/Scripts/python manage.py runserver 127.0.0.1:8000        # Windows; .venv/bin/python on macOS/Linux

# 3. Frontend (terminal 2)
cd ../frontend && npm install && npm run dev                   # http://localhost:5173
```

Open http://localhost:5173, click **Try example trip — Chicago → Denver**,
then **Find safest route**. `VITE_API_BASE_URL` defaults to
`http://localhost:8000`; set it in `frontend/.env` for the deployed backend.

**Env vars** (names only here — real values never go in git):

| Where | Var | Notes |
|---|---|---|
| backend | `ORS_API_KEY` | Required for routing + place search. Free token from the ORS Dev Dashboard. |
| backend | `DJANGO_SECRET_KEY`, `DEBUG=0`, `ALLOWED_ORIGINS` | Production Django + exact CORS origin of the frontend. |
| backend | `MAPBOX_TOKEN` | Optional extra route source. |
| backend | `DEBUG_SCENARIOS=1` | Optional: enables the synthetic demo-weather scenarios (below). Never in production. |
| frontend | `VITE_API_BASE_URL` | Django base URL, e.g. the Render URL. |
| frontend | `VITE_MAP_STYLE_URL` | MapLibre style; default OpenFreeMap `positron` (no key). |
| frontend | `VITE_DEBUG_SCENARIOS=1` | Shows the demo-weather picker. |

## Architecture

```
Browser (React 18 + TypeScript + Vite + MapLibre GL, direct, no wrapper)
  |
  |-- GET  /api/health              warm-up probe (cold-start message)
  |-- GET  /api/geocode?q=...       place type-ahead (ORS Pelias, server-side key)
  |-- POST /api/trips/routes        3 route geometries  -> map draws gray lines at once
  |-- POST /api/trips/score         ETAs + weather + risk + recommendation
  `-- POST /api/trips/heatmap       49 precomputed frames (hours 0..48)
        |
Django 5 + DRF (no database; LocMemCache)
  |-- OpenRouteService driving-hgv  base route, <=100 km alternatives, via-point detours
  |-- Mapbox Directions             optional, only if MAPBOX_TOKEN is set
  |-- OSRM demo                     emergency fallback only if ORS is unavailable
  `-- Open-Meteo forecast           hourly wind/rain/snow per grid cell, batched + cached
```

**Why three calls?** `/routes` returns fast so the map paints immediately.
`/score` does the weather work; changing load weight, departure or sampling
interval re-runs **only** `/score` + `/heatmap` with the same `routes_id` —
no re-routing. `/heatmap` precomputes all 49 frames on the server
(`frames[k][cell] = 0..4`, 255 = no data); the client stores them as GeoJSON
properties `r0…r48` and scrubbing is a single `setPaintProperty` call — no
fetch, no `setData`, no React re-render. See [docs/architecture.md](docs/architecture.md).

![Checkpoint popup: ETA, wind/rain/snow, level and the reasons that produced it](docs/screens/05-checkpoint-popup.png)

## API choices and limits

Checked against provider docs on 5 Dec 2026:

- **OpenRouteService (ORS), profile `driving-hgv`.** Free plan: 2,000
  directions/day, 40/min; geocoding 3,000/day, 100/min. The HeiGIT host
  (`api.heigit.org/openrouteservice`) is used because the old
  `api.openrouteservice.org` host was shut down (410).
  ⚠️ ORS `alternative_routes` only works for trips **≤ 100 km** (longer trips
  fail with error 2004) — useless on its own for real truck trips. So the
  backend builds a **candidate pipeline**: (1) base ORS route; (2) ORS
  alternatives for short trips; (3) **via-point detours** — points at 35% /
  50% / 65% of the base route pushed sideways by `clamp(0.12 × trip miles,
  15, 80)` mi, routed origin → via → destination in parallel, with a
  half-offset retry; (4) optional Mapbox alternatives; (5) OSRM demo only if
  ORS is down. Candidates are filtered (duration ≤ 1.6× fastest, < 85%
  overlap with chosen routes, no out-and-back spurs) and greedily selected
  starting from the base route. If fewer than 3 distinct routes exist, the
  app shows what it has plus a `FEWER_THAN_3_ROUTES` warning — it never
  invents a geometry.
- **Geocoding:** ORS Pelias autocomplete/search with the server-side key.
  Public Nominatim is **not** used for type-ahead: its policy forbids
  autocomplete and caps use at 1 req/s.
- **Open-Meteo forecast (no key).** One batched call serves many grid cells
  (`latitude=a,b&longitude=…`), params `hourly=wind_speed_10m,rain,showers,snowfall`,
  `wind_speed_unit=mph`, `precipitation_unit=inch`, `timezone=UTC`, window via
  `start_hour`/`end_hour` (verified live 5 Dec 2026; response `hourly_units.snowfall`
  was `inch` — the client still converts cm→in if a deployment ever returns cm).
  Rain = `rain + showers` (preceding-hour sums, i.e. in/hr; `precipitation`
  is avoided because it includes snow water equivalent). Free tier is
  non-commercial with per-IP daily limits (10,000 calls/day) — **shared IPs
  (Render, cloud boxes) can already be exhausted by other tenants**, so the
  backend caches hard (30 min/cell), batches ≤ 50 places per request, and maps
  rate limits to a clear `WEATHER_RATE_LIMITED` error. `docs` attribution:
  Weather data by Open-Meteo.com (CC BY 4.0), shown in the UI footer.
- **OSRM demo** (emergency fallback only): `alternatives=3` returned only 2
  routes for Chicago → Denver / Detroit / New York → Los Angeles in testing,
  and the demo server is non-commercial, ≤ 1 req/s, no uptime guarantee.
- **MapLibre GL JS direct** (no React wrapper, no deck.gl): WebGL layers +
  feature-state keep card↔map sync and slider scrubbing off the React render
  path entirely.

## Risk logic

16 work-hour budget note: every threshold below is unit-tested at its exact
boundary (`backend/trips/tests/test_risk.py`).

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | < 25 | 25 ≤ v < 35 | 35 ≤ v < 45 | 45 ≤ v < 55 | ≥ 55 |
| Rain (in/hr) | < 0.10 | 0.10 ≤ v < 0.25 | 0.25 ≤ v < 0.50 | 0.50 ≤ v ≤ 1.00 | > 1.00 |
| Snow (in/hr) | < 0.5 | 0.5 ≤ v < 1.0 | 1.0 ≤ v < 2.0 | 2.0 ≤ v ≤ 3.0 | > 3.0 |

- **Checkpoint category** = worst of wind/rain/snow, then **load rules as a
  floor** (wind only, they only raise): wind ≥ 55 mph → No Travel (any load);
  wind 45–54 mph and load **> 30,000 lb** → No Travel; wind 35–44 mph and
  load **> 40,000 lb** → at least Severe. "Over" is strict: exactly 30,000 /
  40,000 lb does not trigger. Every fired rule is recorded in `reasons[]`,
  e.g. `Wind 41.2 mph = High; load 42,000 lb > 40,000 lb → Severe`.
- **Scores:** Low 0, Moderate 1, High 2, Severe 3, No Travel 4.
- **Owned miles:** each checkpoint owns the miles from itself to the next
  checkpoint (destination owns 0); per-category miles sum to the route distance.
- **Average risk** = Σ(score × owned miles) / total miles (distance-weighted, 0–4).
- **Recommendation** sorts ascending by
  `(no_travel_miles, severe_miles, high_miles, average_risk, duration)` —
  miles rounded to 0.1, average risk to 0.01, duration to whole minutes
  before comparing — and marks rank 1 `recommended` with a plain-English
  `reason` naming the first differing key. If *every* route has No Travel
  miles they are still ranked and a banner suggests another departure time.
- **Sampling/ETA:** checkpoints at 0, N, 2N, … (N ∈ {10, 25, 50}, default 25)
  plus the destination (a regular checkpoint within 1 mi of the destination
  is dropped). ETA interpolates the router's per-step times (free-flow: no
  traffic, no rest stops), falling back to linear scaling. The forecast hour
  is the ETA rounded to the nearest hour (:29 down, :30 up); beyond the data,
  the last hour is used with `beyond_forecast=true` — weather is never invented.

![Synthetic blizzard demo: every route has No Travel miles, clearly labelled](docs/screens/09-notravel-blizzard.png)

## Assumptions

1. Sample interval is user-chosen (10/25/50 mi, default 25).
2. Boundary values use gap-free half-open bands; where the brief's table
   shares a boundary (rain 0.25/0.50, snow 1.0/2.0) the **higher** category
   wins. Values are never rounded before classifying.
3. **No Travel miles rank before Severe miles** (the brief's list starts at
   Severe; No Travel is worse, so a route with 5 No Travel miles never beats
   one with 5 Severe miles).
4. Average risk is the distance-weighted 0–4 score above.
5. ETAs are free-flow router times — no traffic, no rest stops.
6. The forecast hour for a checkpoint is its ETA rounded to the nearest hour.
7. The heatmap slider is **hours after departure** (frame k = weather at
   departure floored to the hour + k hours, classified with the user's load).
8. Departures must be between now − 1 h and now + 14 days (Open-Meteo gives
   16 days; the heatmap needs departure + 48 h).
9. Load rules use the wind reading only, as written in the brief.
10. Weather variables: `wind_speed_10m`, rain = `rain + showers`, snowfall as
    snow depth per hour. No gust data.
11. Fewer than 3 distinct routes → show what exists + warning; never fabricate.
12. Units: miles, mph, in/hr, lb (load > 0 and ≤ 200,000 lb).
13. Truck profile `driving-hgv`; no vehicle weight/size restrictions are sent.
14. Optional synthetic demo weather (`DEBUG_SCENARIOS=1` + `?demo=windy|blizzard`)
    replaces real weather with clearly-labelled synthetic values for demos
    when the real sky is calm. Off by default; loud banner in the UI.

## Performance

Measured on the author's machine (Windows, Python 3.12 / Node 24, headless
Chromium/SwiftShader) against the local dev stack, 5 Dec 2026, with no ORS
key configured — routing therefore used the **OSRM demo fallback**. Numbers
from `scripts/capture.ts` (`docs/screens/perf-measurements.json`):

| Budget (spec B8.10) | Measured |
|---|---|
| Click → scored routes + cards | 9.2 s cold in the final capture run (routes via OSRM demo fallback — its alternatives search for Chicago → Denver is slow; not the ORS primary path). API calls themselves < 1 s warm (`/routes` 0.56 s, `/score` 0.6–0.9 s). The spec's 5 s warm / 8 s cold-weather budgets target the ORS-keyed deployment; re-measure there. |
| Slider input → paint call | **last 0.30 ms, p95 5.10 ms over 44 samples** in headless SwiftShader (paint = the two `setPaintProperty` calls; budget < 16 ms ✓). Screenshot `13-perf-readout.png` shows the `?perf=1` box. |
| Network requests while scrubbing | **0** (counted by the capture script across a full 0→48 h scrub) |
| `/score` response, 1,005 mi @ 10 mi sampling | 23,124 bytes on the wire (gzip; 137,835 decompressed; 102 + 113 checkpoints) |
| `/score` response, 1,005 mi @ 25 mi sampling | 16,536 bytes on the wire (gzip; 75,384 decompressed) |
| Initial JS (production build) | 292.4 KB gzipped JS + 13.4 KB gzipped CSS (budget < 450 KB ✓) |

Reproduce: `npm run capture` (repo root) prints the scrub timings and writes
`docs/screens/perf-measurements.json`; append `?perf=1` to the app URL for the
on-screen last/p95 slider-paint readout. Lighthouse was not run against a
hosted URL in this environment (no deploy credentials) — run it against the
deployed URL and paste the scores here before submitting.

## UI acceptance checklist (spec B8.11)

- [x] 1. Example trip runs in two clicks (empty-state button → Find safest route).
- [x] 2. All routes visible at once, coloured by segment risk, recommended marked (★ chip + badge).
- [x] 3. Checkpoint popups show mile, ETA, level, wind/rain/snow and reasons (`docs/screens/05-checkpoint-popup.png`).
- [x] 4. Hover/click sync card ↔ map in both directions (`docs/card-hover.gif`).
- [x] 5. Slider scrub 0–48 h changes heatmap with **no network request** (counted by `scripts/capture.ts`) and no `setData` — paint-property only (`docs/slider-play.gif`).
- [x] 6. Slider label in browser local time (`Intl.DateTimeFormat`), same formatter as checkpoint ETAs; `aria-valuetext` reads the full local time.
- [x] 7. Colour is never the only cue: shapes (circle/square/diamond/triangle/octagon-X), text labels, line width/dash all repeat the level; legend shows swatch + shape + name + thresholds.
- [x] 8. Loading / error / empty / fewer-than-3 / No Travel states implemented and screenshotted (`docs/screens/`).
- [x] 9. Responsive at 375 / 768 / 1440 px (mobile screenshot `10-mobile-result.png`); no horizontal scroll by construction (fluid grid, minmax panel widths).
- [x] 10. Keyboard-only: combobox arrows/Enter/Esc, native range arrows + PageUp/PageDown ±6 h, Home/End, cards are real buttons, checkpoints table is the non-map alternative.
- [x] 11. Slider/Lighthouse numbers recorded in [Performance](#performance) above (slider measured; Lighthouse pending hosted URL — see note).

Screenshots (1440×900 unless noted, reproducible with `npm run capture`):

| Empty state | Form filled | Result |
|---|---|---|
| ![Empty](docs/screens/01-empty-state.png) | ![Form](docs/screens/02-form-filled.png) | ![Result](docs/screens/04-result.png) |

| Checkpoint popup | Heatmap +12 h | No Travel (synthetic blizzard) |
|---|---|---|
| ![Popup](docs/screens/05-checkpoint-popup.png) | ![Heatmap](docs/screens/07-heatmap-hour12.png) | ![No Travel](docs/screens/09-notravel-blizzard.png) |

| Validation error | Mobile 375×812 | Perf readout (`?perf=1`) |
|---|---|---|
| ![Error](docs/screens/08-error-validation.png) | ![Mobile](docs/screens/10-mobile-result.png) | ![Perf](docs/screens/13-perf-readout.png) |

![Card hover lighting up its route on the map](docs/card-hover.gif)

## Tests

```bash
# Backend (92 tests: every risk boundary, load rules, sampling/ETA,
# recommendation tie-breaks, candidates, weather client, API contract)
cd backend && python -m pytest -q && ruff check .

# Frontend (vitest: categories, local-time formatting, heatmap expressions,
# slider keyboard logic, form validation) + lint + strict typecheck build
cd frontend && npm test && npm run lint && npm run build
```

Or `make test` (Makefile at repo root; on Windows run the two blocks above).
All backend HTTP is mocked with `respx` — tests never call live APIs.
Recorded live responses kept as evidence: `backend/trips/fixtures/`.

## Deploy

Vercel (frontend) + Render (backend) via `render.yaml` / `vercel.json`.
Full click-by-click steps: **[DEPLOY.md](DEPLOY.md)**. Key points: set
`ALLOWED_ORIGINS` to the exact Vercel origin and `VITE_API_BASE_URL` to the
Render URL; Render free services sleep after ~15 min idle — the app shows a
"Waking the server (about 1 minute)…" state after 4 s and warms the backend
with a `/api/health` call on page load; a free uptime pinger every 10 min
keeps it warm during the review window.

## Known limits & next steps

- Hosted deployment + Loom are Chidananda's steps (account logins) — see
  [DEPLOY.md](DEPLOY.md). Local live smoke tests used the OSRM fallback
  because no ORS key was configured in the build environment.
- ETAs are free-flow router times (no traffic, rest breaks, or driver hours).
- No truck restrictions (height/weight/bridges), closures, or gust data.
- Open-Meteo free tier is non-commercial and per-IP rate-limited on shared
  hosting IPs; stale-while-error caching covers the Chicago → Denver example
  trip only.
- Next: real traffic-aware ETAs, rest-stop insertion, gust variable,
  per-vehicle restrictions via ORS, and a paid weather endpoint for production.

## Credits

Weather data by [Open-Meteo.com](https://open-meteo.com) (CC BY 4.0) ·
Routing & geocoding by [OpenRouteService](https://openrouteservice.org) ·
Map data © OpenStreetMap contributors / OpenFreeMap · [MapLibre GL JS](https://maplibre.org).
