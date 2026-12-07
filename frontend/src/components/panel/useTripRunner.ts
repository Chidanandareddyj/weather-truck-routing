import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { checkHealth, checkHealthTimed, fetchHeatmap, fetchRoutes, fetchScore } from '../../api/client';
import type { HeatmapResponse, RoutesResponse, ScoreResponse } from '../../api/types';
import { validateTrip, type FieldKey, type TripFormValues } from '../../lib/validation';
import { ApiError, isRoutesExpired, plainError } from '../../lib/errors';
import { errorKindFor, type ErrorKind } from '../../lib/errorKind';
import { computeHourStats } from '../../lib/dockHistogram';
import {
  addHours,
  floorHourUTCISO,
  fromLocalInputValue,
  nextFullHour,
  toLocalInputValue,
  toOffsetISOString,
} from '../../lib/time';
import { computeP95 } from '../../lib/sliderLogic';
import type { MapApi } from '../MapView';

export type Phase = 'routing' | 'weather' | 'heatmap' | null;
export type SheetSnap = 'peek' | 'half' | 'full';

type LoadableRoute = { label?: string; rank?: number };

export function routeLabel(r: LoadableRoute | null | undefined, fallbackIndex?: number): string {
  const labelled = (r as { label?: unknown } | null | undefined)?.label;
  if (labelled === 'A' || labelled === 'B' || labelled === 'C') return labelled;
  const rank = r?.rank ?? (fallbackIndex != null ? fallbackIndex + 1 : 1);
  return ['A', 'B', 'C'][rank - 1] ?? String(rank);
}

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

function demoArg(scenario: string): Record<string, 'windy' | 'blizzard' | 'storm'> {
  return scenario === 'windy' || scenario === 'blizzard' || scenario === 'storm'
    ? { debug_weather_scenario: scenario }
    : {};
}

const EXAMPLES = {
  chicago: {
    origin: { label: 'Chicago, IL', lat: 41.8781, lng: -87.6298 },
    destination: { label: 'Denver, CO', lat: 39.7392, lng: -104.9903 },
  },
  seattle: {
    origin: { label: 'Seattle, WA', lat: 47.6062, lng: -122.3321 },
    destination: { label: 'Tacoma, WA', lat: 47.2529, lng: -122.4443 },
  },
} as const;

export function useTripRunner() {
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
  const [phase, setPhase] = useState<Phase>(null);
  const [cold, setCold] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [errorKind, setErrorKind] = useState<ErrorKind | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [formOpen, setFormOpen] = useState(true);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [liveMsg, setLiveMsg] = useState('');
  const [perf, setPerf] = useState({ paintLast: 0, paintP95: 0, frameLast: 0, frameP95: 0, count: 0 });
  const [serverWarnings, setServerWarnings] = useState<Array<{ code: string; message: string }>>([]);
  const [heatError, setHeatError] = useState<string | null>(null);
  const [canZoom, setCanZoom] = useState(false);

  const perfSamples = useRef<number[]>([]);
  const frameSamples = useRef<number[]>([]);
  const perfTimer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const mapApiRef = useRef<MapApi | null>(null);
  const routesKeyRef = useRef('');

  const perfEnabled = useMemo(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perf'),
    [],
  );
  const demoFromUrl = useMemo(() => {
    const d = new URLSearchParams(window.location.search).get('demo');
    return d === 'windy' || d === 'blizzard' || d === 'storm' ? d : '';
  }, []);
  // Demo scenarios require the explicit env opt-in (the backend also gates
  // them server-side); a bare ?demo= URL on a normal build does nothing.
  const demoEnabled = import.meta.env.VITE_DEBUG_SCENARIOS === '1';
  const [demoScenario, setDemoScenario] = useState<string>(demoEnabled ? demoFromUrl : '');

  useEffect(() => {
    void checkHealth();
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const fn = () => setIsMobile(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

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

  // Perf samples are split (review fix, 7 Dec 2026): paint-call samples
  // measure only the JS setPaintProperty calls (timed inside the effect,
  // so excluding input->effect latency); frame samples measure
  // hour-change -> next map render (including rasterisation). The old
  // single "slider paint" number was labelled as input->paint but was
  // really only the second of these, so the two are now reported apart.
  const flushPerf = useCallback(() => {
    if (perfTimer.current != null) return;
    perfTimer.current = window.setTimeout(() => {
      perfTimer.current = null;
      const paints = perfSamples.current;
      const frames = frameSamples.current;
      setPerf({
        paintLast: paints[paints.length - 1] ?? 0,
        paintP95: computeP95(paints),
        frameLast: frames[frames.length - 1] ?? 0,
        frameP95: computeP95(frames),
        count: paints.length,
      });
    }, 250);
  }, []);

  const onPerf = useCallback(
    (ms: number) => {
      if (!perfEnabled) return;
      perfSamples.current.push(ms);
      if (perfSamples.current.length > 300) perfSamples.current = perfSamples.current.slice(-300);
      flushPerf();
    },
    [perfEnabled, flushPerf],
  );

  const onFrame = useCallback(
    (ms: number) => {
      if (!perfEnabled) return;
      frameSamples.current.push(ms);
      if (frameSamples.current.length > 300) frameSamples.current = frameSamples.current.slice(-300);
      flushPerf();
    },
    [perfEnabled, flushPerf],
  );

  const onHourChange = useCallback((h: number) => setHour(h), []);

  const onMapReady = useCallback((api: MapApi) => {
    mapApiRef.current = api;
    const ext = api as unknown as { zoomIn?: unknown; zoomOut?: unknown };
    setCanZoom(typeof ext.zoomIn === 'function' && typeof ext.zoomOut === 'function');
  }, []);

  const zoomIn = useCallback(() => {
    const ext = mapApiRef.current as unknown as { zoomIn?: () => void } | null;
    ext?.zoomIn?.();
  }, []);
  const zoomOut = useCallback(() => {
    const ext = mapApiRef.current as unknown as { zoomOut?: () => void } | null;
    ext?.zoomOut?.();
  }, []);

  const cycleSnap = useCallback(() => {
    setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
  }, []);

  /** Score with a routes_id, transparently re-routing once on ROUTES_EXPIRED. */
  const scoreWith = useCallback(
    async (
      routesIdIn: string,
      values: TripFormValues,
    ): Promise<{ sr: ScoreResponse; routesId: string; warnings: Array<{ code: string; message: string }> }> => {
      const dep = fromLocalInputValue(values.departureLocal);
      if (!dep) throw new ApiError('INVALID_INPUT', 'Departure is invalid.', 422);
      const scoreBody = {
        routes_id: routesIdIn,
        departure: toOffsetISOString(dep),
        load_weight_lb: values.loadWeightLb,
        sample_interval_miles: values.sampleIntervalMiles,
        ...demoArg(demoScenario),
      } as Parameters<typeof fetchScore>[0];
      try {
        const sr = await scoreMut.mutateAsync(scoreBody);
        return { sr, routesId: routesIdIn, warnings: sr.warnings ?? [] };
      } catch (e) {
        if (!isRoutesExpired(e)) throw e;
        const rr2 = await routesMut.mutateAsync({
          origin: placeArgs(values.origin),
          destination: placeArgs(values.destination),
        });
        routesKeyRef.current = `${placeKey(values.origin)}->${placeKey(values.destination)}`;
        setRoutesResp(rr2);
        const sr = await scoreMut.mutateAsync({ ...scoreBody, routes_id: rr2.routes_id });
        return { sr, routesId: rr2.routes_id, warnings: [...(rr2.warnings ?? []), ...(sr.warnings ?? [])] };
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [demoScenario],
  );

  const runTrip = useCallback(
    async (values: TripFormValues, opts?: { scoreOnly?: boolean }) => {
      setSubmitAttempted(true);
      const errs = validateTrip(values);
      if (Object.keys(errs).length) {
        setError(new ApiError('INVALID_INPUT', 'Please fix the highlighted fields.', 422));
        setErrorKind(null);
        setLiveMsg('Please fix the highlighted fields.');
        const first = (Object.keys(errs) as FieldKey[])[0];
        const idMap: Record<FieldKey, string> = { origin: 'origin', destination: 'destination', departure: 'departure', load: 'load' };
        document.getElementById(idMap[first])?.focus();
        return;
      }
      const dep = fromLocalInputValue(values.departureLocal);
      if (!dep) return;
      setError(null);
      setErrorKind(null);
      setLoading(true);
      setCold(false);
      startedAt.current = Date.now();
      try {
        const key = `${placeKey(values.origin)}->${placeKey(values.destination)}`;
        let routesId = routesResp?.routes_id ?? '';
        let warnings: Array<{ code: string; message: string }> = routesResp?.warnings ?? [];
        const needRoutes = opts?.scoreOnly ? !routesId : !routesId || routesKeyRef.current !== key;
        if (needRoutes) {
          setPhase('routing');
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
        setPhase('weather');
        setStage('Checking weather and scoring…');
        const { sr } = await scoreWith(routesId, values);
        warnings = [...warnings, ...(sr.warnings ?? [])];
        // Dedupe identical warnings (routes + score both emit some codes).
        warnings = warnings.filter((w, i) => warnings.findIndex((x) => x.code === w.code && x.message === w.message) === i);
        setServerWarnings(warnings);
        setScoreResp(sr);
        setHeatResp(null);
        setHeatError(null);
        const rec = sr.recommended_route_id ?? sr.routes.find((r) => r.recommended)?.id ?? sr.routes[0]?.id ?? null;
        setSelectedId(rec);
        setFitSignal((s) => s + 1);
        const recRoute = sr.routes.find((r) => r.id === rec);
        setLiveMsg(`Recommended: Route ${routeLabel(recRoute ?? undefined, sr.routes.findIndex((r) => r.id === rec))}`);
        setFormOpen(false);
        if (window.innerWidth < 768) setSheetSnap('peek');

        setPhase('heatmap');
        setStage('Loading forecast frames…');
        try {
          const hr = await heatMut.mutateAsync({
            cells: sr.corridor.cells,
            start: floorHourUTCISO(dep),
            load_weight_lb: values.loadWeightLb,
            hours: 48,
            cell_deg: sr.corridor.cell_deg,
            ...demoArg(demoScenario),
          } as Parameters<typeof fetchHeatmap>[0]);
          setHeatResp(hr);
          if (hr.warnings?.length) {
            const extra = hr.warnings;
            setServerWarnings((prev) => [...prev, ...extra].filter((w, i, all) => all.findIndex((x) => x.code === w.code && x.message === w.message) === i));
          }
          setShowHeat(true);
          setHour(0);
        } catch (e) {
          setHeatResp(null);
          const he = e instanceof ApiError ? e : null;
          setHeatError(he ? plainError(he.code, he.message).detail : 'Forecast frames failed to load.');
        }
        setStage('');
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError('NETWORK_ERROR', 'Network error', 0);
        // NETWORK_ERROR is ambiguous: probe /api/health timed. Slow-but-ok
        // (>3s) means COLD_START; anything else CORS_OR_NETWORK. The >4s
        // cold timer is the fallback if the probe itself throws.
        let kind: ErrorKind;
        if (err.code === 'NETWORK_ERROR') {
          let coldSlow = Date.now() - startedAt.current > 4000;
          try {
            const h = await checkHealthTimed();
            coldSlow = h.ok && h.ms > 3000;
          } catch { /* keep timer fallback */ }
          kind = errorKindFor(err, coldSlow);
        } else {
          kind = errorKindFor(err, false);
        }
        setError(err);
        setErrorKind(kind);
        const shown = kind !== 'OTHER' ? plainError(kind, err.message) : plainError(err.code, err.message);
        setLiveMsg(`${shown.title}. ${shown.detail}`);
        setStage('');
      } finally {
        setLoading(false);
        setPhase(null);
      }
    },
    [routesResp, demoScenario, scoreWith, routesMut, heatMut],
  );

  /** Re-score the same routes at a shifted departure (No-Travel quick actions). */
  const runScoreOnly = useCallback(
    (offsetHours: number) => {
      const dep = fromLocalInputValue(form.departureLocal);
      if (!dep) return;
      const values: TripFormValues = {
        ...form,
        departureLocal: toLocalInputValue(addHours(dep, offsetHours)),
      };
      setForm(values);
      void runTrip(values, { scoreOnly: true });
    },
    [form, runTrip],
  );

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
        ...demoArg(demoScenario),
      } as Parameters<typeof fetchHeatmap>[0]);
      setHeatResp(hr);
      setShowHeat(true);
    } catch (e) {
      const he = e instanceof ApiError ? e : null;
      setHeatError(he ? plainError(he.code, he.message).detail : 'Forecast frames failed to load.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoreResp, form, demoScenario]);

  // checkpoint lookup for map popup (MapView reads window.__cpLookup)
  useEffect(() => {
    const map = new Map<string, unknown>();
    for (const r of scoreResp?.routes ?? []) {
      for (const cp of r.checkpoints ?? []) map.set(`${r.id}:${cp.seq}`, { ...cp, distance_mi: r.distance_mi });
    }
    (window as unknown as { __cpLookup?: Map<string, unknown> }).__cpLookup = map;
  }, [scoreResp]);

  const applyExample = useCallback((kind: 'chicago' | 'seattle' = 'chicago') => {
    const ex = EXAMPLES[kind];
    setForm((f) => ({
      ...f,
      origin: { ...ex.origin },
      destination: { ...ex.destination },
      departureLocal: toLocalInputValue(nextFullHour()),
      loadWeightLb: 40000,
      sampleIntervalMiles: 25,
    }));
    setFormOpen(true);
    if (typeof window !== 'undefined' && window.innerWidth < 768) setSheetSnap('half');
  }, []);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    const el = document.querySelector(`[data-route-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, []);

  const handleDemoScenario = useCallback((s: string) => {
    setDemoScenario(s);
    if (s) window.history.replaceState(null, '', `?demo=${s}`);
    else window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const departureDate = useMemo(() => fromLocalInputValue(form.departureLocal), [form.departureLocal]);
  const hasResult = !!scoreResp && scoreResp.routes.length > 0;
  const fastestId = useMemo(() => {
    if (!scoreResp?.routes.length) return null;
    return [...scoreResp.routes].sort((a, b) => a.duration_s - b.duration_s)[0].id;
  }, [scoreResp]);
  const selectedRoute = scoreResp?.routes.find((r) => r.id === selectedId) ?? scoreResp?.routes[0] ?? null;
  const recommendedRoute =
    scoreResp?.routes.find((r) => r.id === scoreResp.recommended_route_id) ??
    scoreResp?.routes.find((r) => r.recommended) ??
    selectedRoute;
  const allNoTravel = hasResult && scoreResp!.routes.every((r) => (r.risk_miles?.no_travel ?? 0) > 0);
  const fewerThan3 = scoreResp
    ? scoreResp.routes.length < 3
    : routesResp
      ? routesResp.routes.length < 3
      : false;
  const hourStats = useMemo(() => computeHourStats(heatResp?.frames ?? null), [heatResp]);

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

  return {
    form,
    setForm,
    touched: setTouched,
    errors,
    routesResp,
    scoreResp,
    heatResp,
    selectedId,
    setSelectedId,
    hoverId,
    setHoverId,
    hoverCp,
    setHoverCp,
    hour,
    setHour,
    showHeat,
    setShowHeat,
    showCp,
    setShowCp,
    loading,
    stage,
    phase,
    cold,
    error,
    errorKind,
    fitSignal,
    setFitSignal,
    formOpen,
    setFormOpen,
    sheetSnap,
    setSheetSnap,
    cycleSnap,
    isMobile,
    liveMsg,
    perf,
    perfEnabled,
    onPerf,
    onFrame,
    onHourChange,
    onMapReady,
    canZoom,
    zoomIn,
    zoomOut,
    demoEnabled,
    demoScenario,
    handleDemoScenario,
    serverWarnings,
    heatError,
    departureDate,
    hasResult,
    fastestId,
    selectedRoute,
    recommendedRoute,
    allNoTravel,
    fewerThan3,
    hourStats,
    originPoint,
    destPoint,
    runTrip,
    runScoreOnly,
    retryHeatmap,
    applyExample,
    handleSelect,
  };
}
