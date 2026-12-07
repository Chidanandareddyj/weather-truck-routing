import maplibregl from 'maplibre-gl';
import type { Point } from 'geojson';
import { CATEGORIES, clampCategory } from '../../lib/categories';
import { MAP_COLORS } from '../../lib/mapColors';
import { formatLocalDateTime, formatLocalTime } from '../../lib/time';
import { routeLabelFor } from './mapStyle';

interface CpDetail {
  mile?: number;
  eta?: string;
  forecast_time?: string;
  wind_mph?: number;
  rain_in_hr?: number;
  snow_in_hr?: number;
  category?: string | number;
  reasons?: string[];
  beyond_forecast?: boolean;
  distance_mi?: number;
}

// Per-variable level thresholds (overall category can also come from the
// load rule server-side, so rows estimate their own level from the value).
export function windLevel(mph: number | undefined): number | null {
  if (mph == null || !Number.isFinite(mph)) return null;
  return mph < 25 ? 0 : mph < 35 ? 1 : mph < 45 ? 2 : mph < 55 ? 3 : 4;
}
export function rainLevel(inHr: number | undefined): number | null {
  if (inHr == null || !Number.isFinite(inHr)) return null;
  return inHr < 0.1 ? 0 : inHr <= 0.25 ? 1 : inHr <= 0.5 ? 2 : inHr <= 1 ? 3 : 4;
}
export function snowLevel(inHr: number | undefined): number | null {
  if (inHr == null || !Number.isFinite(inHr)) return null;
  return inHr < 0.5 ? 0 : inHr <= 1 ? 1 : inHr <= 2 ? 2 : inHr <= 3 ? 3 : 4;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function fmtNum(v: number | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return digits === 0 ? String(Math.round(v)) : v.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

function levelCell(level: number | null): string {
  if (level == null) {
    return `<span class="cp-dot" style="background:${MAP_COLORS.nodata}"></span>—`;
  }
  return `<span class="cp-dot" style="background:${MAP_COLORS.risk[level]}"></span>${esc(CATEGORIES[level].label)}`;
}

/**
 * Hover (80ms-delayed, non-sticky) and click (sticky) checkpoint popup.
 * Detail comes from App's window.__cpLookup (routeId:seq -> checkpoint +
 * route distance_mi); feature properties are the fallback.
 */
export function showCheckpointPopup(
  map: maplibregl.Map,
  feature: maplibregl.MapGeoJSONFeature,
  popupRef: { current: maplibregl.Popup | null },
  sticky = false,
): void {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const routeId = String(props.route_id ?? '');
  const seq = Number(props.seq ?? 0);
  const lookup = (window as unknown as { __cpLookup?: Map<string, unknown> }).__cpLookup;
  const cp = (lookup?.get(`${routeId}:${seq}`) ?? null) as CpDetail | null;
  const cat = clampCategory(cp?.category ?? props.category);
  const def = CATEGORIES[cat];
  const label = routeLabelFor(routeId, String(props.route_label ?? '') || undefined);
  const mile = cp?.mile ?? Number(props.mile ?? NaN);
  const mileText = Number.isFinite(mile) ? Math.round(mile).toLocaleString('en-US') : '?';
  const total = cp?.distance_mi;
  const totalText = total != null && Number.isFinite(total) ? ` of ${Math.round(total).toLocaleString('en-US')}` : '';
  const eta = cp?.eta ? formatLocalDateTime(cp.eta) : '—';
  const fc = cp?.forecast_time ? formatLocalTime(cp.forecast_time) : '—';
  const html = `
    <div class="cp-head">Mile ${mileText}${totalText} · Route ${esc(label)}</div>
    <div class="cp-meta">ETA ${esc(eta)} · Forecast ${esc(fc)}</div>
    <div class="cp-chip-row"><span class="cat-chip" style="background:${MAP_COLORS.risk[cat]};color:${MAP_COLORS.riskText[cat]}">${esc(def.label)}</span></div>
    <table class="cp-table"><tbody>
      <tr><td>Wind</td><td>${fmtNum(cp?.wind_mph)} mph</td><td>${levelCell(windLevel(cp?.wind_mph))}</td></tr>
      <tr><td>Rain</td><td>${fmtNum(cp?.rain_in_hr, 2)} in/hr</td><td>${levelCell(rainLevel(cp?.rain_in_hr))}</td></tr>
      <tr><td>Snow</td><td>${fmtNum(cp?.snow_in_hr, 2)} in/hr</td><td>${levelCell(snowLevel(cp?.snow_in_hr))}</td></tr>
    </tbody></table>
    ${(cp?.reasons ?? []).map((r) => `<div class="reason-line">${esc(r)}</div>`).join('')}
    ${cp?.beyond_forecast ? `<div class="cp-beyond" style="color:${MAP_COLORS.risk[4]}">Beyond forecast: last available hour used.</div>` : ''}
  `;
  if (popupRef.current) popupRef.current.remove();
  const [lng, lat] = (feature.geometry as Point).coordinates as [number, number];
  popupRef.current = new maplibregl.Popup({
    closeButton: sticky,
    closeOnClick: false,
    className: 'cp-popup',
    maxWidth: '280px',
    offset: [12, 12],
  }).setLngLat([lng, lat]).setHTML(html).addTo(map);
}
