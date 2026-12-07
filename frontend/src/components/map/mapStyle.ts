import maplibregl from 'maplibre-gl';
import { MAP_COLORS } from '../../lib/mapColors';

// Source / layer ids shared by MapView and the map hooks.
export const SRC_ROUTES = 'routes';
export const SRC_CP = 'checkpoints';
export const SRC_CHIPS = 'route-chips';
export const SRC_HEAT = 'heat-cells';
export const L_HEAT = 'heat-layer';
export const L_GLOW = 'route-glow';
export const L_CASE = 'route-casing';
export const L_LINE = 'route-lines';
export const L_NOTRAVEL = 'route-notravel';
export const L_LINE_SELECTED = 'route-line-selected';
export const L_CP_RING = 'checkpoint-beyond-ring';
export const L_CP = 'checkpoint-layer';
export const L_CP_X = 'checkpoint-notravel-x';
export const L_CP_HIT = 'checkpoint-hit';
export const L_CP_HIGHLIGHT = 'checkpoint-highlight';
export const L_CHIP = 'route-chip-layer';

const OUR_LAYERS = new Set([
  L_HEAT, L_GLOW, L_CASE, L_LINE, L_NOTRAVEL, L_LINE_SELECTED,
  L_CP_RING, L_CP, L_CP_X, L_CP_HIT, L_CP_HIGHLIGHT, L_CHIP,
]);

export const STYLE_DEFAULT = 'https://tiles.openfreemap.org/styles/dark';
export const STYLE_FALLBACK = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

/**
 * Layer order (bottom -> top): basemap fills -> heatmap -> basemap
 * roads/boundaries -> route casings/lines -> checkpoints -> A/B pins
 * (DOM markers) -> route pills -> place labels.
 *
 * MapLibre draws layers in style order, so hooks INSERT their layers
 * rather than appending: the heatmap goes before the first basemap
 * line layer (roads/boundaries stay above it), routes/checkpoints go
 * before the first remaining basemap symbol layer (place labels), and
 * each hook inserts immediately before that label layer so later hooks
 * stack above earlier ones: heat -> glow/casing/lines -> checkpoints
 * (inserted before the pill layer) -> pills -> labels.
 */
export function firstSymbolLayerId(map: maplibregl.Map): string | undefined {
  return (map.getStyle().layers ?? []).find((l) => l.type === 'symbol' && !OUR_LAYERS.has(l.id))?.id;
}

export function firstLineLayerId(map: maplibregl.Map): string | undefined {
  return (map.getStyle().layers ?? []).find((l) => l.type === 'line' && !OUR_LAYERS.has(l.id))?.id;
}

/**
 * Recolor the basemap into the dark UI palette. Matching is by layer id /
 * source-layer substring with a try/catch per layer (and per paint prop
 * where a style may not support it), so unknown styles degrade gracefully
 * instead of breaking the map.
 */
export function muteBasemap(map: maplibregl.Map): void {
  const c = MAP_COLORS.basemap;
  for (const layer of map.getStyle().layers ?? []) {
    try {
      const srcLayer = String((layer as unknown as Record<string, unknown>)['source-layer'] ?? '');
      const hay = `${layer.id} ${srcLayer}`.toLowerCase();
      if (/poi|building/.test(hay) || layer.type === 'raster') {
        // Hide POIs/buildings and the style's shaded-relief raster (bright
        // white terrain blobs at country zoom would fight the dark UI).
        map.setLayoutProperty(layer.id, 'visibility', 'none');
      } else if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', c.background);
      } else if (layer.type === 'fill' && /water/.test(hay)) {
        map.setPaintProperty(layer.id, 'fill-color', c.water);
      } else if (layer.type === 'line' && /waterway/.test(hay)) {
        map.setPaintProperty(layer.id, 'line-color', c.water);
      } else if (layer.type === 'fill' && /land|park|wood|residential/.test(hay)) {
        // Flatten landcover/landuse (incl. white ice-shelf/glacier fills).
        map.setPaintProperty(layer.id, 'fill-color', c.land);
      } else if (layer.type === 'line' && /motorway/.test(hay)) {
        map.setPaintProperty(layer.id, 'line-color', c.motorway);
        map.setPaintProperty(layer.id, 'line-opacity', 0.6);
      } else if (layer.type === 'line' && /boundar|admin/.test(hay)) {
        map.setPaintProperty(layer.id, 'line-color', c.boundary);
        try { map.setPaintProperty(layer.id, 'line-dasharray', [2, 2]); } catch { /* noop */ }
      } else if (layer.type === 'line' && /road|street|highway|trunk|primary|secondary|tertiary|path|track/.test(hay)) {
        map.setPaintProperty(layer.id, 'line-color', c.road);
        map.setPaintProperty(layer.id, 'line-opacity', 0.6);
      } else if (layer.type === 'symbol') {
        try { map.setPaintProperty(layer.id, 'text-color', c.label); } catch { /* noop */ }
        try { map.setPaintProperty(layer.id, 'text-halo-color', c.background); } catch { /* noop */ }
      }
    } catch { /* per-layer: unknown ids/props must not break the map */ }
  }
}

/** Display letter for a route: backend label, else r1->A / r2->B / r3->C. */
export function routeLabelFor(id: string, explicit?: string | null, index?: number): string {
  const e = explicit?.trim().toUpperCase();
  if (e && /^[A-Z]$/.test(e)) return e;
  const m = /^r(\d+)$/i.exec(id.trim());
  if (m) return String.fromCharCode(64 + Number(m[1]));
  if (index != null && index >= 0) return String.fromCharCode(65 + index);
  return 'A';
}

/** "17h 49m" (or "49m") for route pills. */
export function formatPillDuration(durationS: number): string {
  if (!Number.isFinite(durationS) || durationS < 0) return '';
  const mins = Math.round(durationS / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** X glyph for No-Travel checkpoints (SDF so icon-color tints it). */
export function drawXIcon(map: maplibregl.Map): void {
  if (map.hasImage('icon-x')) return;
  const s = 28;
  const canvas = document.createElement('canvas');
  canvas.width = s; canvas.height = s;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.strokeStyle = MAP_COLORS.text;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(6, 6); ctx.lineTo(s - 6, s - 6);
  ctx.moveTo(s - 6, 6); ctx.lineTo(6, s - 6);
  ctx.stroke();
  map.addImage('icon-x', ctx.getImageData(0, 0, s, s), { sdf: true });
}

/**
 * Pill icon for a route ("B · 17h 49m"), drawn on canvas at 2x.
 * NOTE: with pixelRatio: 2 the ImageData must be at 2x pixel size —
 * passing 1x size throws "mismatched image size" inside addImage.
 */
export function drawPillIcon(map: maplibregl.Map, name: string, text: string, recommended: boolean): void {
  if (map.hasImage(name)) return;
  const font = '700 15px system-ui, sans-serif';
  const meas = document.createElement('canvas').getContext('2d');
  if (!meas) return;
  meas.font = font;
  const w = Math.ceil(meas.measureText(text).width) + 28;
  const h = 30;
  const canvas = document.createElement('canvas');
  canvas.width = w * 2; canvas.height = h * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  ctx.beginPath();
  const r = h / 2;
  if (typeof ctx.roundRect === 'function') ctx.roundRect(1, 1, w - 2, h - 2, r);
  else ctx.rect(1, 1, w - 2, h - 2);
  ctx.fillStyle = recommended ? MAP_COLORS.accent : MAP_COLORS.surface2;
  ctx.fill();
  if (!recommended) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = MAP_COLORS.basemap.boundary;
    ctx.stroke();
  }
  ctx.fillStyle = recommended ? MAP_COLORS.casing : MAP_COLORS.text;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 1);
  map.addImage(name, ctx.getImageData(0, 0, w * 2, h * 2), { pixelRatio: 2 });
}
