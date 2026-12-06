import { useEffect, useRef, type RefObject } from 'react';
import type maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, LineString } from 'geojson';
import type { RouteOption, ScoredRoute } from '../../api/types';
import { clampCategory } from '../../lib/categories';
import { midpointCoord } from '../../lib/geo';
import { MAP_COLORS } from '../../lib/mapColors';
import {
  L_CASE, L_CHIP, L_GLOW, L_LINE, L_LINE_SELECTED, L_NOTRAVEL,
  SRC_CHIPS, SRC_ROUTES, drawPillIcon, firstSymbolLayerId, formatPillDuration, routeLabelFor,
} from './mapStyle';

type ScoredWithLabel = ScoredRoute & { label?: string };

interface Args {
  mapRef: RefObject<maplibregl.Map | null>;
  readyRef: RefObject<boolean>;
  styleEpoch: number;
  grayRoutes: RouteOption[] | null;
  scoredRoutes: ScoredRoute[] | null;
  recommendedId: string | null;
  selectedId: string | null;
  hoverId: string | null;
}

const RISK = MAP_COLORS.risk;
const SEL = ['boolean', ['feature-state', 'selected'], false] as never;
const HOV = ['boolean', ['feature-state', 'hover'], false] as never;
const dimExceptSelHov = (sel: number, hov: number, rest: number) => ['case', SEL, sel, HOV, hov, rest] as never;

function grayFC(routes: RouteOption[]): FeatureCollection<LineString, Record<string, string | number>> {
  return {
    type: 'FeatureCollection',
    features: routes.map((r): Feature<LineString, Record<string, string | number>> => ({
      type: 'Feature',
      id: Number(r.id) || r.id,
      geometry: r.geometry,
      properties: { route_id: String(r.id), category: -1 },
    })),
  };
}

function segmentsFC(routes: ScoredRoute[]): FeatureCollection<LineString, Record<string, string | number>> {
  const feats: Array<Feature<LineString, Record<string, string | number>>> = [];
  for (const r of routes) {
    if (!r.segments?.features) continue;
    r.segments.features.forEach((f, i) => {
      const props = (f.properties ?? {}) as unknown as Record<string, unknown>;
      feats.push({
        type: 'Feature',
        id: `${String(props.route_id ?? r.id)}:${i}`,
        geometry: f.geometry as LineString,
        properties: { route_id: String(props.route_id ?? r.id), category: clampCategory(props.category), index: i },
      });
    });
  }
  return { type: 'FeatureCollection', features: feats };
}

function riskColorExpr(): never {
  return ['match', ['get', 'category'], 0, RISK[0], 1, RISK[1], 2, RISK[2], 3, RISK[3], 4, RISK[4], MAP_COLORS.nodata] as never;
}

/**
 * Route lines (casing + per-segment risk colors + dashed No-Travel +
 * selected redraw), recommended glow, feature-state hover/selection via
 * an id registry, and midpoint pills. Layers insert before the first
 * basemap symbol layer so place labels stay on top.
 */
export function useRouteLayers({ mapRef, readyRef, styleEpoch, grayRoutes, scoredRoutes, recommendedId, selectedId, hoverId }: Args) {
  const routeFeatureIds = useRef<Map<string, Array<string | number>>>(new Map());
  const prevSelectionRef = useRef<{ hover: string | null; selected: string | null }>({ hover: null, selected: null });

  // Ensure sources + layers (re-runs after a basemap style reload).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (!map.getSource(SRC_ROUTES)) map.addSource(SRC_ROUTES, { type: 'geojson', data: empty });
    if (!map.getSource(SRC_CHIPS)) map.addSource(SRC_CHIPS, { type: 'geojson', data: empty });
    const before = firstSymbolLayerId(map);
    const lineLayout = { 'line-cap': 'round', 'line-join': 'round' } as const;
    if (!map.getLayer(L_GLOW)) {
      map.addLayer({
        id: L_GLOW, type: 'line', source: SRC_ROUTES, layout: lineLayout,
        filter: ['==', ['get', 'route_id'], '__none__'] as never,
        paint: { 'line-color': MAP_COLORS.accent, 'line-width': 16, 'line-blur': 8, 'line-opacity': 0.28 },
      }, before);
    }
    if (!map.getLayer(L_CASE)) {
      map.addLayer({
        id: L_CASE, type: 'line', source: SRC_ROUTES, layout: lineLayout,
        paint: {
          'line-color': MAP_COLORS.casing,
          'line-width': ['case', SEL, 10, 7] as never,
          'line-opacity': dimExceptSelHov(0.95, 0.95, 0.38),
          'line-opacity-transition': { duration: 120, delay: 0 },
        } as never,
      }, before);
    }
    if (!map.getLayer(L_LINE)) {
      map.addLayer({
        id: L_LINE, type: 'line', source: SRC_ROUTES, layout: lineLayout,
        // Category 4 is drawn only by the dashed layer below — a solid
        // underlay would fill the dash gaps and negate the cue.
        filter: ['!=', ['get', 'category'], 4] as never,
        paint: {
          'line-color': riskColorExpr(),
          'line-width': ['case', SEL, 6, 4] as never,
          'line-opacity': dimExceptSelHov(1, 0.95, 0.38),
          'line-opacity-transition': { duration: 120, delay: 0 },
        } as never,
      }, before);
    }
    if (!map.getLayer(L_NOTRAVEL)) {
      map.addLayer({
        id: L_NOTRAVEL, type: 'line', source: SRC_ROUTES, layout: lineLayout,
        filter: ['==', ['get', 'category'], 4] as never,
        paint: {
          'line-color': RISK[4],
          'line-width': ['case', SEL, 6, HOV, 6, 4] as never,
          'line-dasharray': [6, 4],
          'line-opacity': dimExceptSelHov(0.95, 0.95, 0.38),
          'line-opacity-transition': { duration: 120, delay: 0 },
        } as never,
      }, before);
    }
    if (!map.getLayer(L_LINE_SELECTED)) {
      // Selected route redrawn above the others (z-order), incl. dashes
      // handled by L_NOTRAVEL's feature-state widths/opacities.
      map.addLayer({
        id: L_LINE_SELECTED, type: 'line', source: SRC_ROUTES, layout: lineLayout,
        filter: ['all', ['==', ['get', 'route_id'], '__none__'], ['!=', ['get', 'category'], 4]] as never,
        paint: { 'line-color': riskColorExpr(), 'line-width': 6, 'line-opacity': 0.95 },
      }, before);
    }
    if (!map.getLayer(L_CHIP)) {
      map.addLayer({
        id: L_CHIP, type: 'symbol', source: SRC_CHIPS,
        layout: {
          'icon-image': ['get', 'pillImage'] as never,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-allow-overlap': true,
        },
        paint: {},
      }, before);
    }
  }, [styleEpoch, mapRef, readyRef]);

  // Route data + feature-id registry (state updates touch only affected ids).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_ROUTES) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const fc = scoredRoutes?.length ? segmentsFC(scoredRoutes)
      : grayRoutes?.length ? grayFC(grayRoutes)
      : { type: 'FeatureCollection', features: [] } as FeatureCollection<LineString, Record<string, string | number>>;
    src.setData(fc as never);
    const registry = new Map<string, Array<string | number>>();
    for (const f of fc.features) {
      const rid = String(f.properties.route_id ?? '');
      const fid = f.id as string | number | undefined;
      if (fid === undefined || !rid) continue;
      registry.set(rid, [...(registry.get(rid) ?? []), fid]);
    }
    routeFeatureIds.current = registry;
  }, [scoredRoutes, grayRoutes, styleEpoch, mapRef, readyRef]);

  // Recommended glow follows the recommended route only.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getLayer(L_GLOW)) return;
    const id = recommendedId ?? (scoredRoutes ?? []).find((r) => r.recommended)?.id ?? '__none__';
    try { map.setFilter(L_GLOW, ['==', ['get', 'route_id'], id] as never); } catch { /* noop */ }
  }, [recommendedId, scoredRoutes, styleEpoch, mapRef, readyRef]);

  // Selection / hover feature-state (registry-based, no querySourceFeatures sweep).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const setRouteState = (routeId: string | null, key: string, value: boolean) => {
      const ids = routeId ? routeFeatureIds.current.get(routeId) ?? [] : [];
      for (const id of ids) {
        try { map.setFeatureState({ source: SRC_ROUTES, id }, { [key]: value }); } catch { /* noop */ }
      }
    };
    const prev = prevSelectionRef.current;
    if (prev.hover && prev.hover !== hoverId) setRouteState(prev.hover, 'hover', false);
    if (prev.selected && prev.selected !== selectedId) setRouteState(prev.selected, 'selected', false);
    if (hoverId) setRouteState(hoverId, 'hover', true);
    if (selectedId) setRouteState(selectedId, 'selected', true);
    prevSelectionRef.current = { hover: hoverId, selected: selectedId };
    if (map.getLayer(L_LINE_SELECTED)) {
      try {
        map.setFilter(L_LINE_SELECTED, [
          'all',
          ['==', ['get', 'route_id'], selectedId ?? '__none__'],
          ['!=', ['get', 'category'], 4],
        ] as never);
      } catch { /* noop */ }
    }
  }, [selectedId, hoverId, scoredRoutes, styleEpoch, mapRef, readyRef]);

  // Midpoint pills: "B · 17h 49m", lime for the recommended route.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_CHIPS) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const scored = scoredRoutes ?? [];
    const gray = grayRoutes ?? [];
    const coordsFor = (id: string): Array<[number, number]> => {
      const s = scored.find((r) => r.id === id);
      if (s) {
        const all: Array<[number, number]> = [];
        for (const f of s.segments?.features ?? []) all.push(...((f.geometry as LineString).coordinates as Array<[number, number]>));
        return all;
      }
      return (gray.find((g) => g.id === id)?.geometry.coordinates ?? []) as Array<[number, number]>;
    };
    const ids = scored.length ? scored.map((r) => r.id) : gray.map((g) => g.id);
    const feats = ids.map((id, i) => {
        const scoredRoute = scored.find((r) => r.id === id) as ScoredWithLabel | undefined;
        const grayRoute = gray.find((g) => g.id === id);
        const isRec = recommendedId === id || scoredRoute?.recommended === true;
        const label = routeLabelFor(id, scoredRoute?.label, i);
        const dur = scoredRoute?.duration_s ?? grayRoute?.duration_s;
        const text = dur != null ? `${label} · ${formatPillDuration(dur)}` : label;
        const image = `pill-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}-${isRec ? 'rec' : 'std'}`;
        try { drawPillIcon(map, image, text, isRec); } catch { /* noop */ }
        const mid = midpointCoord(coordsFor(id));
        return mid ? {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: mid },
          properties: { pillImage: image, route_id: id },
        } : null;
      }).filter((f) => f !== null);
    src.setData({ type: 'FeatureCollection', features: feats } as never);
  }, [scoredRoutes, grayRoutes, recommendedId, styleEpoch, mapRef, readyRef]);
}
