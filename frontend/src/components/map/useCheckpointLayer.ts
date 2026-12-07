import { useEffect, useRef, type RefObject } from 'react';
import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, Point } from 'geojson';
import type { ScoredRoute } from '../../api/types';
import { clampCategory } from '../../lib/categories';
import { MAP_COLORS } from '../../lib/mapColors';
import { showCheckpointPopup } from './checkpointPopup';
import {
  L_CP, L_CP_HIGHLIGHT, L_CP_HIT, L_CP_RING, L_CP_X, L_CHIP, L_LINE, L_NOTRAVEL,
  SRC_CP, drawXIcon, firstSymbolLayerId, routeLabelFor,
} from './mapStyle';

type ScoredWithLabel = ScoredRoute & { label?: string };

interface LiveProps {
  onSelectRoute: (id: string) => void;
  onHoverRoute: (id: string | null) => void;
}

interface Args {
  mapRef: RefObject<maplibregl.Map | null>;
  readyRef: RefObject<boolean>;
  styleEpoch: number;
  scoredRoutes: ScoredRoute[] | null;
  showCheckpoints: boolean;
  selectedId: string | null;
  hoverCheckpoint: { routeId: string; seq: number } | null;
  propsRef: RefObject<LiveProps>;
}

const zoom4to9 = (a: number, b: number) => ['interpolate', ['linear'], ['zoom'], 4, a, 9, b] as never;

function checkpointsFC(routes: ScoredRoute[]): FeatureCollection<Point, Record<string, string | number>> {
  const feats: Array<Feature<Point, Record<string, string | number>>> = [];
  for (const r of routes) {
    const cps = r.checkpoints ?? [];
    // Only the FIRST worst-category checkpoint per route stays visible at
    // low zoom (flagging every tie would show all checkpoints on an
    // all-Low route).
    const worstCat = cps.reduce((m, cp) => Math.max(m, clampCategory(cp.category)), 0);
    const label = routeLabelFor(r.id, (r as ScoredWithLabel).label);
    let worstFlagged = false;
    for (const cp of cps) {
      const cat = clampCategory(cp.category);
      const isWorst = cat === worstCat && !worstFlagged;
      if (isWorst) worstFlagged = true;
      feats.push({
        type: 'Feature',
        id: `${r.id}:${cp.seq}`,
        geometry: { type: 'Point', coordinates: [cp.lng, cp.lat] },
        properties: {
          route_id: r.id,
          route_label: label,
          seq: cp.seq,
          category: cat,
          worst: isWorst ? 1 : 0,
          mile: cp.mile,
          color: MAP_COLORS.risk[cat],
          beyond: cp.beyond_forecast ? 1 : 0,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features: feats };
}

/**
 * Checkpoint circles (zoom-interpolated radius, risk fill, dark stroke),
 * No-Travel X glyphs, a transparent 12px hit layer for pointers, and the
 * beyond-forecast ring / hover highlight. Below zoom 6 only High+ or the
 * route's worst checkpoint shows (zoomend-swapped filter). Layers insert
 * before the pill layer so pills stay above checkpoints.
 */
export function useCheckpointLayer({ mapRef, readyRef, styleEpoch, scoredRoutes, showCheckpoints, selectedId, hoverCheckpoint, propsRef }: Args) {
  const popupRef = useRef<maplibregl.Popup | null>(null);

  // Ensure source + layers (re-runs after a basemap style reload).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (!map.getSource(SRC_CP)) map.addSource(SRC_CP, { type: 'geojson', data: empty });
    try { drawXIcon(map); } catch { /* icon failures must not abort layer setup */ }
    const before = map.getLayer(L_CHIP) ? L_CHIP : firstSymbolLayerId(map);
    const add = (spec: maplibregl.LayerSpecification) => {
      if (map.getLayer(spec.id)) return;
      try { map.addLayer(spec, before); } catch (err) { console.warn('checkpoint layer failed', spec.id, err); }
    };
    add({
      id: L_CP_RING, type: 'circle', source: SRC_CP,
      filter: ['==', ['get', 'beyond'], 1] as never,
      paint: {
        'circle-radius': zoom4to9(7, 10),
        'circle-color': MAP_COLORS.beyondRing,
        'circle-opacity': 0.18,
        'circle-stroke-color': MAP_COLORS.casing,
        'circle-stroke-width': 2,
        'circle-stroke-opacity': 0.9,
      },
    });
    add({
      id: L_CP, type: 'circle', source: SRC_CP,
      paint: {
        'circle-radius': zoom4to9(4, 7),
        'circle-color': ['get', 'color'] as never,
        'circle-opacity': 0.95,
        'circle-stroke-color': MAP_COLORS.checkpointStroke,
        'circle-stroke-width': 1.5,
      },
    });
    add({
      id: L_CP_X, type: 'symbol', source: SRC_CP,
      filter: ['==', ['get', 'category'], 4] as never,
      layout: { 'icon-image': 'icon-x', 'icon-size': 0.5, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-color': MAP_COLORS.risk[4], 'icon-opacity': 1 },
    });
    add({
      id: L_CP_HIT, type: 'circle', source: SRC_CP,
      paint: {
        'circle-radius': 12,
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': 'rgba(0,0,0,0)',
        'circle-stroke-width': 0,
        'circle-opacity': 0,
      },
    });
    add({
      id: L_CP_HIGHLIGHT, type: 'circle', source: SRC_CP,
      filter: ['==', ['get', 'route_id'], '__none__'] as never,
      paint: {
        'circle-radius': zoom4to9(8, 11),
        'circle-color': 'rgba(0,0,0,0)',
        'circle-opacity': 1,
        'circle-stroke-color': MAP_COLORS.accent,
        'circle-stroke-width': 2.5,
        'circle-stroke-opacity': 0.95,
      },
    });
  }, [styleEpoch, mapRef, readyRef]);

  // Below zoom 6 show only High+ checkpoints or the route's worst one.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    let above: boolean | null = null;
    const apply = () => {
      const isAbove = map.getZoom() >= 6;
      if (isAbove === above) return;
      above = isAbove;
      const filter = (isAbove
        ? ['>=', ['get', 'category'], 0]
        : ['any', ['>=', ['get', 'category'], 2], ['==', ['get', 'worst'], 1]]) as never;
      for (const id of [L_CP, L_CP_HIT]) {
        if (!map.getLayer(id)) continue;
        try { map.setFilter(id, filter); } catch { /* noop */ }
      }
    };
    apply();
    map.on('zoom', apply);
    return () => { map.off('zoom', apply); };
  }, [styleEpoch, mapRef, readyRef]);

  // Data sync.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_CP) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData(scoredRoutes?.length && showCheckpoints ? (checkpointsFC(scoredRoutes) as never) : { type: 'FeatureCollection', features: [] });
  }, [scoredRoutes, showCheckpoints, styleEpoch, mapRef, readyRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const v = showCheckpoints ? 'visible' : 'none';
    for (const id of [L_CP, L_CP_X, L_CP_HIT, L_CP_RING, L_CP_HIGHLIGHT]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
    }
  }, [showCheckpoints, styleEpoch, mapRef, readyRef]);

  // Selected route's checkpoints render larger; card-hover highlight filter.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (map.getLayer(L_CP)) {
      try {
        map.setPaintProperty(L_CP, 'circle-radius', [
          'case', ['==', ['get', 'route_id'], selectedId ?? '__none__'],
          zoom4to9(6, 9),
          zoom4to9(4, 7),
        ] as never);
      } catch { /* noop */ }
    }
    if (map.getLayer(L_CP_HIGHLIGHT)) {
      try {
        map.setFilter(L_CP_HIGHLIGHT, hoverCheckpoint
          ? (['all', ['==', ['get', 'route_id'], hoverCheckpoint.routeId], ['==', ['get', 'seq'], hoverCheckpoint.seq]] as never)
          : (['==', ['get', 'route_id'], '__none__'] as never));
      } catch { /* noop */ }
    }
  }, [selectedId, hoverCheckpoint, styleEpoch, mapRef, readyRef]);

  // Hover / click interactions (rAF-throttled, registered once).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const hoverTimer = { v: null as number | null };
    const rafHover = { v: null as number | null };
    const sticky = { v: false };
    const query = (point: maplibregl.PointLike) => {
      const layers = [L_CP_HIT, L_CP, L_CP_X, L_LINE, L_NOTRAVEL].filter((id) => map.getLayer(id));
      return layers.length ? map.queryRenderedFeatures(point as never, { layers }) : [];
    };
    const pick = (point: maplibregl.PointLike) => {
      const features = query(point);
      const cp = features.find((f) => f.layer.id === L_CP_HIT || f.layer.id === L_CP || f.layer.id === L_CP_X) as maplibregl.MapGeoJSONFeature | undefined;
      const line = features.find((f) => f.layer.id === L_LINE || f.layer.id === L_NOTRAVEL) as maplibregl.MapGeoJSONFeature | undefined;
      return { cp, line };
    };
    const onMove = (e: maplibregl.MapMouseEvent) => {
      if (rafHover.v != null) return;
      rafHover.v = requestAnimationFrame(() => {
        rafHover.v = null;
        const p = propsRef.current;
        if (!p) return;
        const { cp, line } = pick(e.point);
        map.getCanvas().style.cursor = cp || line ? 'pointer' : '';
        if (line) {
          const rid = String((line.properties as Record<string, unknown>)?.route_id ?? '');
          if (rid) p.onHoverRoute(rid);
        } else if (!cp) {
          p.onHoverRoute(null);
        }
        if (cp) {
          if (hoverTimer.v) window.clearTimeout(hoverTimer.v);
          hoverTimer.v = window.setTimeout(() => {
            sticky.v = false;
            showCheckpointPopup(map, cp, popupRef);
          }, 80);
        } else {
          if (hoverTimer.v) { window.clearTimeout(hoverTimer.v); hoverTimer.v = null; }
          // Close hover popups on leave; click-opened (sticky) popups stay
          // until their close button or another selection replaces them.
          if (popupRef.current?.isOpen() && !sticky.v) {
            popupRef.current.remove();
            popupRef.current = null;
          }
        }
      });
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const p = propsRef.current;
      if (!p) return;
      const { cp, line } = pick(e.point);
      if (cp) {
        sticky.v = true;
        showCheckpointPopup(map, cp, popupRef, true);
        const rid = String((cp.properties as Record<string, unknown>)?.route_id ?? '');
        if (rid) p.onSelectRoute(rid);
      } else if (line) {
        const rid = String((line.properties as Record<string, unknown>)?.route_id ?? '');
        if (rid) p.onSelectRoute(rid);
      }
    };
    map.on('mousemove', onMove);
    map.on('click', onClick);
    return () => {
      map.off('mousemove', onMove);
      map.off('click', onClick);
      if (hoverTimer.v) window.clearTimeout(hoverTimer.v);
      if (rafHover.v != null) cancelAnimationFrame(rafHover.v);
      popupRef.current?.remove();
      popupRef.current = null;
    };
  }, [mapRef, propsRef]);
}
