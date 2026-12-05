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

export async function checkHealth(signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(`${apiBase()}/api/health`, { signal });
    return res.ok;
  } catch {
    return false;
  }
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
