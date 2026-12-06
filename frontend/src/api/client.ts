import { ApiError } from '../lib/errors';
import type {
  GeocodeSuggestion,
  HeatmapRequest,
  HeatmapResponse,
  RoutesRequest,
  RoutesResponse,
  ScoreRequest,
  ScoreResponse,
} from './types';

export function apiBase(): string {
  const v = import.meta.env.VITE_API_BASE_URL;
  return (v ?? 'http://localhost:8000').replace(/\/$/, '');
}

function parseJsonOrNull(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    // Back-compat: NETWORK_ERROR code is preserved; classifyErrorKind /
    // errorKindFor map it to CORS_OR_NETWORK or COLD_START (see below).
    throw new ApiError('NETWORK_ERROR', 'Network error', 0);
  }
  const text = await res.text();
  const data: unknown = parseJsonOrNull(text);
  if (!res.ok) {
    const body = (data ?? {}) as { code?: string; message?: string };
    throw new ApiError(body.code ?? 'UNKNOWN_ERROR', body.message ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

/* ------------------------------------------------------------------ */
/* Error-kind classification (F8)                                      */
/* NETWORK_ERROR is ambiguous: it may be a CORS/network failure, or a  */
/* healthy-but-slow cold start. A timed health probe disambiguates.    */
/* ------------------------------------------------------------------ */

export type ErrorKind = 'CORS_OR_NETWORK' | 'COLD_START' | 'WEATHER_RATE_LIMITED' | 'OTHER';

export type HealthState = 'ok-slow' | 'ok' | 'failed';

export interface ClassifyOptions {
  healthState?: HealthState;
  health?: HealthState;
  slow?: boolean;
}

export function errorCodeOf(err: unknown): string | undefined {
  if (err instanceof ApiError) return err.code;
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
  }
  return undefined;
}

/** Pure mapping used by classifyErrorKind/errorKindFor and unit tests. */
export function classifyNetworkError(
  code: string | undefined,
  healthState: HealthState,
): ErrorKind {
  if (code === 'WEATHER_RATE_LIMITED') return 'WEATHER_RATE_LIMITED';
  if (code === 'CORS_OR_NETWORK') return 'CORS_OR_NETWORK';
  if (code === 'COLD_START') return 'COLD_START';
  if (code === 'NETWORK_ERROR') {
    return healthState === 'ok-slow' ? 'COLD_START' : 'CORS_OR_NETWORK';
  }
  return 'OTHER';
}

function healthStateFromOpts(opts?: ClassifyOptions): HealthState {
  if (opts?.healthState) return opts.healthState;
  if (opts?.health) return opts.health;
  if (opts?.slow) return 'ok-slow';
  return 'failed';
}

/**
 * Map any thrown error to a user-facing ErrorKind. Pure/synchronous:
 * pass opts.healthState when a health probe result is already known;
 * otherwise a NETWORK_ERROR defaults to CORS_OR_NETWORK. For the
 * probe-aware async path use errorKindFor().
 */
export function classifyErrorKind(err: unknown, opts?: ClassifyOptions): ErrorKind {
  const code = errorCodeOf(err);
  if (code === 'WEATHER_RATE_LIMITED') return 'WEATHER_RATE_LIMITED';
  if (code === 'CORS_OR_NETWORK' || code === 'COLD_START') return code;
  if (code === 'NETWORK_ERROR') {
    return classifyNetworkError(code, healthStateFromOpts(opts));
  }
  return 'OTHER';
}

export async function checkHealthTimed(signal?: AbortSignal): Promise<{ ok: boolean; ms: number }> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await fetch(`${apiBase()}/api/health`, { signal });
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return { ok: res.ok, ms: Math.max(0, end - start) };
  } catch {
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return { ok: false, ms: Math.max(0, end - start) };
  }
}

export async function checkHealth(signal?: AbortSignal): Promise<boolean> {
  return (await checkHealthTimed(signal)).ok;
}

/** True when /api/health succeeds but takes >3000ms — signature of a cold start. */
export async function probeHealthSlow(signal?: AbortSignal): Promise<boolean> {
  const { ok, ms } = await checkHealthTimed(signal);
  return ok && ms > 3000;
}

/**
 * Async, probe-aware classification: for NETWORK_ERROR errors, times a
 * health probe and maps ok-slow -> COLD_START, anything else -> CORS_OR_NETWORK.
 */
export async function errorKindFor(err: unknown): Promise<ErrorKind> {
  const code = errorCodeOf(err);
  if (code !== 'NETWORK_ERROR') return classifyErrorKind(err);
  const { ok, ms } = await checkHealthTimed();
  const healthState: HealthState = !ok ? 'failed' : ms > 3000 ? 'ok-slow' : 'ok';
  return classifyNetworkError(code, healthState);
}

export async function geocodeSearch(
  q: string,
  focus?: { lat: number; lng: number } | null,
  signal?: AbortSignal,
): Promise<GeocodeSuggestion[]> {
  const params = new URLSearchParams({ q });
  if (focus) {
    params.set('focus_lat', String(focus.lat));
    params.set('focus_lng', String(focus.lng));
  }
  const data = await request<GeocodeSuggestion[]>(`/api/geocode?${params.toString()}`, { signal });
  if (Array.isArray(data)) return data.slice(0, 6);
  const anyData = data as unknown as { results?: GeocodeSuggestion[]; suggestions?: GeocodeSuggestion[] };
  return (anyData?.results ?? anyData?.suggestions ?? []).slice(0, 6);
}

export function fetchRoutes(body: RoutesRequest, signal?: AbortSignal): Promise<RoutesResponse> {
  return request<RoutesResponse>('/api/trips/routes', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
}

export function fetchScore(body: ScoreRequest): Promise<ScoreResponse> {
  return request<ScoreResponse>('/api/trips/score', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchHeatmap(body: HeatmapRequest): Promise<HeatmapResponse> {
  return request<HeatmapResponse>('/api/trips/heatmap', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
