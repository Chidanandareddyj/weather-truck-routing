# Recorded fixtures

Small trimmed responses recorded from the live APIs on 5 Dec 2026:

- `open_meteo_forecast.json` — Open-Meteo forecast for 2 cells × 6 hours.
  Confirms: `start_hour`/`end_hour` are accepted, and with
  `precipitation_unit=inch` the `hourly_units.snowfall` is `inch`
  (the client still converts cm→in if the unit ever says `cm`).
- `osrm_chicago_denver.json` — OSRM demo route response (geometry decimated
  to every 40th point, steps trimmed). `alternatives=3` returned only
  **2** routes for Chicago → Denver, matching the research in the build
  plan; that is why ORS via-point detours are the primary path.

The pytest suite does not call these files at runtime — tests mock HTTP
with `respx` and build payloads in `trips/tests/factories.py`. These
fixtures are evidence of what the real APIs return today.
