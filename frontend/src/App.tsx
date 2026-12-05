import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import MapView, { type MapApi } from './components/MapView';
import TripForm from './components/TripForm';
import RouteCard from './components/RouteCard';
import ForecastDock from './components/ForecastDock';
import { checkHealth, fetchHeatmap, fetchRoutes, fetchScore } from './api/client';
import type { HeatmapResponse, RoutesResponse, ScoreResponse } from './api/types';
import {
  validateTrip,
  type FieldKey,
  type TripFormValues,
} from './lib/validation';
import { CATEGORIES } from './lib/categories';
import { ApiError, isRoutesExpired, plainError } from './lib/errors';
import {
  browserTimeZone,
  floorHourUTC,
  floorHourUTCISO,
  formatLocalTime,
  fromLocalInputValue,
  nextFullHour,
  toLocalInputValue,
  toOffsetISOString,
} from './lib/time';
import { computeP95 } from './lib/sliderLogic';

const EXAMPLE = {
  origin: { label: 'Chicago, IL', lat: 41.8781, lng: -87.6298 },
  destination: { label: 'Denver, CO', lat: 39.7392, lng: -104.9903 },
};

function initialForm(): TripFormValues {
  return {
    origin: { label: '' },
    destination: { label: '' },
    departureLocal: toLocalInputValue(nextFullHour()),
    loadWeightLb: 40000,
    sampleIntervalMiles: 25,
  };
}

function placeArgs(p: { label: string; lat?: number; lng?: number }) {
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng, label: p.label || undefined };
  return { query: p.label.trim() };
}

function placeKey(p: { label: string; lat?: number; lng?: number }): string {
  return p.lat != null && p.lng != null ? `${p.lat.toFixed(4)},${p.lng.toFixed(4)}` : p.label.trim().toLowerCase();
}

export default function App() {
  const [form, setForm] = useState<TripFormValues>(initialForm);
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [routesResp, setRoutesResp] = useState<RoutesResponse | null>(null);
  const [scoreResp, setScoreResp] = useState<ScoreResponse | null>(null);
  const [heatResp, setHeatResp] = useState<HeatmapResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [hoverCp, setHoverCp] = useState<{ routeId: string; seq: number } | null>(null);
  const [hour, setHour] = useState(0);
  const [showHeat, setShowHeat] = useState(true);
  const [showCp, setShowCp] = useState(true);
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState('');
  const [cold, setCold] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [legendOpen, setLegendOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
  const [formOpen, setFormOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [liveMsg, setLiveMsg] = useState('');
  const [perf, setPerf] = useState<{ last: number; p95: number; count: number }>({ last: 0, p95: 0, count: 0 });
  const perfSamples = useRef<number[]>([]);
  const perfTimer = useRef<number | null>(null);
  const startedAt = useRef<number>(0);
  const mapApi = useRef<MapApi | null>(null);
  const routesKeyRef = useRef<string>('');

  const perfEnabled = useMemo(() => new URLSearchParams(window.location.search).has('perf'), []);
  const demoFromUrl = useMemo(() => {
    const d = new URLSearchParams(window.location.search).get('demo');
    return d === 'windy' || d === 'blizzard' ? d : '';
  }, []);
  // Demo scenarios require the explicit env opt-in (the backend also gates
  // them server-side); a bare ?demo= URL on a normal build does nothing.
  const demoEnabled = import.meta.env.VITE_DEBUG_SCENARIOS === '1';
  const [demoScenario, setDemoScenario] = useState<string>(demoEnabled ? demoFromUrl : '');
  const [serverWarnings, setServerWarnings] = useState<Array<{ code: string; message: string }>>([]);
  const [heatError, setHeatError] = useState<string | null>(null);

  // warm server
  useEffect(() => { void checkHealth(); }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const fn = () => setIsMobile(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

  // cold-server timer (setCold(false) happens when a run starts, in runTrip)
  useEffect(() => {
    if (!loading) return;
    const id = window.setInterval(() => {
      if (Date.now() - startedAt.current > 4000) setCold(true);
    }, 400);
    return () => window.clearInterval(id);
  }, [loading]);

  const routesMut = useMutation({ mutationFn: (body: Parameters<typeof fetchRoutes>[0]) => fetchRoutes(body) });
  const scoreMut = useMutation({ mutationFn: fetchScore });
  const heatMut = useMutation({ mutationFn: fetchHeatmap });

  const errors = useMemo(() => {
    const all = validateTrip(form);
    const shown: Partial<Record<FieldKey, string>> = {};
    (Object.keys(all) as FieldKey[]).forEach((k) => {
      if (submitAttempted || touched[k]) shown[k] = all[k];
    });
    return shown;
  }, [form, touched, submitAttempted]);

  const onPerf = useCallback((ms: number) => {
    if (!perfEnabled) return; // don't collect/rerender when readout is off
    perfSamples.current.push(ms);
    if (perfSamples.current.length > 300) perfSamples.current = perfSamples.current.slice(-300);
    if (perfTimer.current == null) {
      perfTimer.current = window.setTimeout(() => {
        perfTimer.current = null;
        const arr = perfSamples.current;
        setPerf({ last: arr[arr.length - 1] ?? 0, p95: computeP95(arr), count: arr.length });
      }, 250);
    }
  }, [perfEnabled]);

  // Single paint path: hour state -> MapView effect -> setPaintProperty.
  // (Previously this also called mapApi.setHour, painting twice per frame.)
  const onHourChange = useCallback((h: number) => {
    setHour(h);
  }, []);

  const departureDate = useMemo(() => fromLocalInputValue(form.departureLocal), [form.departureLocal]);

  const runTrip = useCallback(async (values: TripFormValues) => {
    setSubmitAttempted(true);
    const errs = validateTrip(values);
    if (Object.keys(errs).length) {
      setError(new ApiError('INVALID_INPUT', 'Please fix the highlighted fields.', 422));
      setLiveMsg('Please fix the highlighted fields.');
      const first = (Object.keys(errs) as FieldKey[])[0];
      const idMap: Record<FieldKey, string> = { origin: 'origin', destination: 'destination', departure: 'departure', load: 'load' };
      document.getElementById(idMap[first])?.focus();
      return;
    }
    const dep = fromLocalInputValue(values.departureLocal);
    if (!dep) return;
    setError(null);
    setLoading(true);
    setCold(false);
    startedAt.current = Date.now();
    try {
      const key = `${placeKey(values.origin)}->${placeKey(values.destination)}`;
      let routesId = routesResp?.routes_id ?? '';
      let warnings: Array<{ code: string; message: string }> = [];
      const needRoutes = !routesId || routesKeyRef.current !== key;
      if (needRoutes) {
        setStage('Finding routes…');
        const rr = await routesMut.mutateAsync({
          origin: placeArgs(values.origin),
          destination: placeArgs(values.destination),
        });
        routesId = rr.routes_id;
        routesKeyRef.current = key;
        warnings = rr.warnings ?? [];
        setRoutesResp(rr);
        setScoreResp(null);
        setHeatResp(null);
        setFitSignal((s) => s + 1);
      }
      setStage('Checking weather and scoring…');
      const scoreBody = {
        routes_id: routesId,
        departure: toOffsetISOString(dep),
        load_weight_lb: values.loadWeightLb,
        sample_interval_miles: values.sampleIntervalMiles,
        ...(demoScenario === 'windy' || demoScenario === 'blizzard'
          ? { debug_weather_scenario: demoScenario as 'windy' | 'blizzard' }
          : {}),
      };
      let sr: ScoreResponse;
      try {
        sr = await scoreMut.mutateAsync(scoreBody);
      } catch (e) {
        if (isRoutesExpired(e)) {
          // silently re-request routes then score
          const rr2 = await routesMut.mutateAsync({
            origin: placeArgs(values.origin),
            destination: placeArgs(values.destination),
          });
          routesId = rr2.routes_id;
          routesKeyRef.current = key;
          setRoutesResp(rr2);
          sr = await scoreMut.mutateAsync({ ...scoreBody, routes_id: routesId });
        } else throw e;
      }
      warnings = [...warnings, ...(sr.warnings ?? [])];
      setServerWarnings(warnings);
      setScoreResp(sr);
      // Previous heatmap frames describe the old departure/load; clear them
      // so the dock shows its loading state instead of stale frames.
      setHeatResp(null);
      setHeatError(null);
      const rec = sr.recommended_route_id ?? sr.routes.find((r) => r.recommended)?.id ?? sr.routes[0]?.id ?? null;
      setSelectedId(rec);
      setFitSignal((s) => s + 1);
      setLiveMsg(
        `${sr.routes.length} route${sr.routes.length === 1 ? '' : 's'} found. Recommended: Route ${sr.routes.find((r) => r.id === rec)?.rank ?? 1}.`,
      );
      if (window.innerWidth < 768) setFormOpen(false);

      setStage('Loading forecast frames…');
      try {
        const hr = await heatMut.mutateAsync({
          cells: sr.corridor.cells,
          start: floorHourUTCISO(dep),
          load_weight_lb: values.loadWeightLb,
          hours: 48,
          cell_deg: sr.corridor.cell_deg,
          ...(demoScenario === 'windy' || demoScenario === 'blizzard'
            ? { debug_weather_scenario: demoScenario as 'windy' | 'blizzard' }
            : {}),
        });
        setHeatResp(hr);
        setShowHeat(true);
        setHour(0);
      } catch (e) {
        // Heatmap failure must not hide scored results, but say so plainly
        // (with a Retry) instead of failing silently.
        setHeatResp(null);
        const he = e instanceof ApiError ? e : null;
        setHeatError(he ? plainError(he.code, he.message).detail : 'Forecast frames failed to load.');
      }
      setStage('');
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('NETWORK_ERROR', 'Network error', 0);
      setError(err);
      const p = plainError(err.code, err.message);
      setLiveMsg(`${p.title}. ${p.detail}`);
      setStage('');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routesResp, demoScenario]);

  const retryHeatmap = useCallback(async () => {
    if (!scoreResp) return;
    const dep = fromLocalInputValue(form.departureLocal);
    if (!dep) return;
    setHeatError(null);
    try {
      const hr = await heatMut.mutateAsync({
        cells: scoreResp.corridor.cells,
        start: floorHourUTCISO(dep),
        load_weight_lb: form.loadWeightLb,
        hours: 48,
        cell_deg: scoreResp.corridor.cell_deg,
        ...(demoScenario === 'windy' || demoScenario === 'blizzard'
          ? { debug_weather_scenario: demoScenario as 'windy' | 'blizzard' }
          : {}),
      });
      setHeatResp(hr);
      setShowHeat(true);
    } catch (e) {
      const he = e instanceof ApiError ? e : null;
      setHeatError(he ? plainError(he.code, he.message).detail : 'Forecast frames failed to load.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoreResp, form, demoScenario]);

  // checkpoint lookup for popup
  useEffect(() => {
    const map = new Map<string, unknown>();
    for (const r of scoreResp?.routes ?? []) {
      for (const cp of r.checkpoints ?? []) map.set(`${r.id}:${cp.seq}`, { ...cp, distance_mi: r.distance_mi });
    }
    (window as unknown as { __cpLookup?: Map<string, unknown> }).__cpLookup = map;
  }, [scoreResp]);

  const hasResult = !!scoreResp && scoreResp.routes.length > 0;
  const fastestId = useMemo(() => {
    if (!scoreResp?.routes.length) return null;
    return [...scoreResp.routes].sort((a, b) => a.duration_s - b.duration_s)[0].id;
  }, [scoreResp]);

  const selectedRoute = scoreResp?.routes.find((r) => r.id === selectedId) ?? scoreResp?.routes[0] ?? null;
  const allNoTravel = hasResult && scoreResp!.routes.every((r) => (r.risk_miles?.no_travel ?? 0) > 0);
  const fewerThan3 = scoreResp ? scoreResp.routes.length < 3 : routesResp ? routesResp.routes.length < 3 : false;

  const originPoint = useMemo(() => {
    if (form.origin.lat != null && form.origin.lng != null) return { lat: form.origin.lat, lng: form.origin.lng };
    const o = routesResp?.origin as { lat?: number; lng?: number } | undefined;
    return o?.lat != null && o.lng != null ? { lat: o.lat, lng: o.lng } : null;
  }, [form.origin, routesResp]);
  const destPoint = useMemo(() => {
    if (form.destination.lat != null && form.destination.lng != null) return { lat: form.destination.lat, lng: form.destination.lng };
    const d = routesResp?.destination as { lat?: number; lng?: number } | undefined;
    return d?.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;
  }, [form.destination, routesResp]);

  function applyExample() {
    setForm((f) => ({
      ...f,
      origin: EXAMPLE.origin,
      destination: EXAMPLE.destination,
      departureLocal: toLocalInputValue(nextFullHour()),
      loadWeightLb: 40000,
      sampleIntervalMiles: 25,
    }));
  }

  function handleSelect(id: string) {
    setSelectedId(id);
    const el = document.querySelector(`[data-route-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }

  const plain = error ? plainError(error.code, error.message) : null;

  return (
    <div className="shell">
      <a className="skip-link" href="#panel">Skip to trip panel</a>
      <header className="topbar">
        <h1>Weather-Aware Truck Routing</h1>
        <span className="topbar-sub">Safest route by forecast weather, load &amp; travel time</span>
      </header>

      <div className="layout">
        <aside id="panel" className="panel" aria-label="Trip planning panel" tabIndex={-1}>
          <div style={{ display: 'grid', gap: 14 }}>
            {demoScenario && (
              <div className="banner banner-synth" role="alert">
                SYNTHETIC DEMO WEATHER — {demoScenario.toUpperCase()} scenario. Not real forecast data.
              </div>
            )}

            {(!hasResult || formOpen || !isMobile) && (
              <TripForm
                values={form}
                onChange={setForm}
                errors={errors}
                onTouch={(k) => setTouched((t) => ({ ...t, [k]: true }))}
                onSubmit={() => void runTrip(form)}
                loading={loading}
                onExample={applyExample}
                demoEnabled={demoEnabled}
                demoScenario={demoScenario}
                onDemoScenario={(s) => { setDemoScenario(s); if (s) window.history.replaceState(null, '', `?demo=${s}`); else window.history.replaceState(null, '', window.location.pathname); }}
              />
            )}
            {hasResult && isMobile && !formOpen && (
              <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13.5 }}>
                  {form.origin.label || 'Origin'} → {form.destination.label || 'Destination'} ·{' '}
                  {departureDate ? formatLocalTime(departureDate) : ''} · {Number(form.loadWeightLb).toLocaleString('en-US')} lb
                </span>
                <button type="button" className="btn-secondary" onClick={() => setFormOpen(true)}>Edit</button>
              </div>
            )}

            {loading && (
              <div className="card" role="status" aria-label="Loading">
                <div style={{ fontWeight: 700 }}>{stage || 'Working…'}</div>
                {cold && <div style={{ marginTop: 4 }}>Waking the server (about 1 minute)…</div>}
                <div className="indeterminate" style={{ marginTop: 10 }} />
                <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                  <div className="skel" style={{ height: 110 }} />
                  <div className="skel" style={{ height: 110 }} />
                  <div className="skel" style={{ height: 110 }} />
                </div>
              </div>
            )}

            {error && plain && (
              <div className="banner banner-danger" role="alert">
                <strong>{plain.title}.</strong> {plain.detail}
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn-secondary" onClick={() => void runTrip(form)}>
                    Retry
                  </button>
                </div>
              </div>
            )}

            {hasResult && fewerThan3 && (
              <div className="banner banner-warn" role="status">
                Only {scoreResp!.routes.length} route{scoreResp!.routes.length === 1 ? '' : 's'} available for this trip.
              </div>
            )}
            {allNoTravel && (
              <div className="banner banner-danger" role="alert">
                <strong>No route is clear at the forecast arrival times.</strong> Every route has No Travel miles — consider another departure time.
              </div>
            )}

            {serverWarnings
              .filter((w) => w.code === 'STALE_WHILE_ERROR')
              .map((w, i) => (
                <div key={`${w.code}-${i}`} className="banner banner-warn" role="status">
                  {w.message}
                </div>
              ))}

            {heatError && (
              <div className="banner banner-warn" role="alert">
                <strong>Forecast heatmap unavailable.</strong> {heatError}
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn-secondary" onClick={() => void retryHeatmap()}>
                    Retry forecast frames
                  </button>
                </div>
              </div>
            )}

            {hasResult && (
              <section aria-label="Route results" style={{ display: 'grid', gap: 10 }}>
                <div style={{ fontSize: 14 }}>
                  <strong>
                    {scoreResp!.routes.length} routes · Recommended: Route{' '}
                    {scoreResp!.routes.find((r) => r.recommended)?.rank ?? scoreResp!.routes[0].rank}
                  </strong>
                  <span className="hint"> · Times in {browserTimeZone()} · ETAs use free-flow router times (no traffic/rest stops).</span>
                </div>
                {scoreResp!.routes.map((r) => (
                  <RouteCard
                    key={r.id}
                    route={r}
                    isFastest={r.id === fastestId}
                    isSelected={r.id === selectedId}
                    isHover={r.id === hoverId}
                    onSelect={(id) => setSelectedId(id)}
                    onHover={setHoverId}
                    onCheckpointHover={setHoverCp}
                  />
                ))}
              </section>
            )}

            {!hasResult && !loading && !error && (
              <div className="card">
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>Plan a trip</h2>
                <p style={{ margin: 0, fontSize: 14 }}>
                  Enter an origin and destination, pick a departure time and load weight, then tap <strong>Find safest route</strong>.
                  We check forecast weather at your arrival time at each checkpoint and rank three routes by risk.
                </p>
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="btn-secondary" onClick={applyExample}>
                    Try example trip — Chicago → Denver
                  </button>
                </div>
              </div>
            )}

            <details className="card">
              <summary style={{ fontWeight: 800, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                How risk is scored
              </summary>
              <div style={{ fontSize: 13, display: 'grid', gap: 6, marginTop: 6 }}>
                <div>Each checkpoint uses the worst of wind, rain and snow at the truck’s arrival hour:</div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {CATEGORIES.map((c) => (
                    <li key={c.index}><strong>{c.label}:</strong> {c.thresholdWords}</li>
                  ))}
                </ul>
                <div><strong>Load rules (wind only):</strong> ≥55 mph → No Travel (any load); 45–54 mph &amp; load &gt;30,000 lb → No Travel; 35–44 mph &amp; load &gt;40,000 lb → at least Severe.</div>
                <div>Routes rank by fewest No Travel miles, then Severe, then High, then lowest average risk (0–4, distance-weighted), then shortest time.</div>
                <div>Assumptions: ETAs are free-flow (no traffic or rest stops); forecast hour is the nearest hour to arrival; slider frames start at departure floored to the hour; departure must be within the next 14 days.</div>
                <div>Load weight changes only raise risk, never lower it. Clear on the heatmap = Low.</div>
              </div>
            </details>

            <footer style={{ fontSize: 12, color: 'var(--text-muted)', paddingBottom: 8 }}>
              Weather data by Open-Meteo.com (CC BY 4.0) · Routing &amp; geocoding by OpenRouteService · Map © OpenStreetMap contributors / OpenFreeMap · MapLibre GL
              {scoreResp?.attribution ? <div>{scoreResp.attribution}</div> : null}
            </footer>
          </div>
        </aside>

        <main className="mapwrap" aria-label="Map">
          <div className="map-canvas-wrap">
            <MapView
              grayRoutes={!scoreResp && routesResp ? routesResp.routes : null}
              scoredRoutes={scoreResp?.routes ?? null}
              recommendedId={scoreResp?.recommended_route_id ?? null}
              selectedId={selectedId}
              hoverId={hoverId}
              hoverCheckpoint={hoverCp}
              showHeatmap={showHeat}
              showCheckpoints={showCp}
              heatmapCells={heatResp?.cells ?? null}
              heatmapFrames={heatResp?.frames ?? null}
              cellDeg={heatResp?.cell_deg ?? 0.25}
              hour={hour}
              originPoint={originPoint}
              destPoint={destPoint}
              onSelectRoute={handleSelect}
              onHoverRoute={setHoverId}
              onMapReady={(api) => { mapApi.current = api; }}
              fitSignal={fitSignal}
              perfEnabled={perfEnabled}
              onPerf={onPerf}
            />
            <div className="map-btns">
              <button type="button" className="map-btn" onClick={() => setFitSignal((s) => s + 1)} aria-label="Fit all routes on map">⛶ Fit routes</button>
              <button
                type="button"
                className="map-btn"
                aria-pressed={showHeat}
                onClick={() => setShowHeat((s) => !s)}
                aria-label="Toggle weather heatmap"
              >
                Heatmap
              </button>
              <button
                type="button"
                className="map-btn"
                aria-pressed={showCp}
                onClick={() => setShowCp((s) => !s)}
                aria-label="Toggle checkpoints"
              >
                Checkpoints
              </button>
            </div>

            <div className="legend-card">
              <button
                type="button"
                className="legend-head"
                aria-expanded={legendOpen}
                onClick={() => setLegendOpen((s) => !s)}
              >
                <span>Risk legend</span><span aria-hidden="true">{legendOpen ? '▾' : '▸'}</span>
              </button>
              {legendOpen && (
                <div className="legend-body">
                  {CATEGORIES.map((c) => (
                    <div key={c.index} className="legend-row">
                      <span
                        aria-hidden="true"
                        style={{
                          width: 16, height: 16, flex: 'none',
                          background: c.color,
                          borderRadius: c.index === 0 ? '50%' : 2,
                          transform: c.index === 2 ? 'rotate(45deg)' : undefined,
                          clipPath: c.index === 3 ? 'polygon(50% 0%,100% 100%,0% 100%)' : c.index === 4 ? 'polygon(30% 0%,70% 0%,100% 30%,100% 70%,70% 100%,30% 100%,0% 70%,0% 30%)' : undefined,
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          color: '#fff', fontSize: 9, fontWeight: 900,
                        }}
                      >
                        {c.index === 4 ? '✕' : ''}
                      </span>
                      <span style={{ fontWeight: 700 }}>{c.label}</span>
                      <span className="legend-thresh">— {c.thresholdWords}</span>
                    </div>
                  ))}
                  <div style={{ marginTop: 6, color: 'var(--text-muted)' }}>Clear on heatmap = Low</div>
                  <div style={{ color: 'var(--text-muted)' }}>Load rules: &gt;30k lb + wind 45+ → No Travel; &gt;40k lb + wind 35+ → at least Severe.</div>
                </div>
              )}
            </div>

            {perfEnabled && (
              <div className="perf-box" role="status">
                {`slider paint last ${perf.last.toFixed(2)} ms\np95 ${perf.p95.toFixed(2)} ms (${perf.count} samples)`}
              </div>
            )}
          </div>

          <ForecastDock
            departure={departureDate ? floorHourUTC(departureDate) : null}
            durationHours={selectedRoute ? selectedRoute.duration_s / 3600 : 0}
            enabled={!!heatResp}
            loadingFrames={loading && !heatResp}
            hour={hour}
            onHourChange={onHourChange}
            onPerf={onPerf}
          />
        </main>
      </div>

      <div className="sr-only" aria-live="polite" role="status">{liveMsg}</div>
    </div>
  );
}
