# Deploy guide

The agent writes code + config. Account logins for Vercel/Render are Chidananda's.
If the CLIs are already logged in, the commands below can be run directly;
otherwise follow the dashboard steps.

## 0. Prerequisites (one time, ~15 min)

1. **ORS key**: sign up at https://openrouteservice.org (Dev Dashboard) and
   request a free token. Put it in `backend/.env` as `ORS_API_KEY=...`
   (never commit `.env`).
2. Optional: `MAPBOX_TOKEN` — skip unless via-point detours look weak.
3. GitHub: `gh auth status` should show `Chidanandareddyj`.

## 1. Backend → Render (free web service)

Dashboard path:

1. Render → New → Web Service → connect `Chidanandareddyj/weather-truck-routing`.
2. Root directory: `backend`
3. Build command: `pip install -r requirements.txt`
4. Start command: `gunicorn config.wsgi --workers 1 --threads 8 --bind 0.0.0.0:$PORT`
5. Health check path: `/api/health`
6. Environment variables:
   - `DJANGO_SECRET_KEY` = (generate a long random value)
   - `DEBUG` = `0`
   - `ORS_API_KEY` = your ORS token
   - `ALLOWED_ORIGINS` = your Vercel URL (exact origin, e.g. `https://weather-truck-routing.vercel.app`)
   - `MAPBOX_TOKEN` = (optional, blank to skip)
7. Or use the included blueprint: Render → New → Blueprint → select the repo;
   `render.yaml` at repo root defines the same service.

Notes: free services sleep after ~15 min idle and take ~1 min to wake. The
frontend shows a "Waking the server (about 1 minute)…" state. For the review
window, a free uptime pinger every 10 minutes keeps it warm.

Smoke test: open `https://<your-render-host>/api/health` → `{"status":"ok"}`.

## 2. Frontend → Vercel

```bash
cd frontend
vercel link        # connect to the GitHub repo / create project
vercel env add VITE_API_BASE_URL production   # paste Render URL, no trailing slash issues
vercel env add VITE_MAP_STYLE_URL production  # optional; default is OpenFreeMap positron
vercel --prod
```

Dashboard alternative: Vercel → New Project → import the repo, Root Directory
`frontend`, framework preset Vite, env vars `VITE_API_BASE_URL` (Render URL)
and optionally `VITE_MAP_STYLE_URL`. `frontend/vercel.json` handles SPA fallback.

## 3. Post-deploy checks

- [ ] Hosted URL opens incognito and on phone (cold-start test after idle).
- [ ] One full trip runs end to end (Chicago → Denver example).
- [ ] DevTools Network: slider scrubbing makes **no** requests.
- [ ] No console errors; CORS correct.
- [ ] Open-Meteo not rate-limited right now (shared-IP daily limit).

## 4. GitHub repo (if not already created)

```bash
gh repo create Chidanandareddyj/weather-truck-routing --public --source=. --push
```

If push rejects `.github/workflows/ci.yml` due to token scope, delete that
file from the commit and note it in the README.
