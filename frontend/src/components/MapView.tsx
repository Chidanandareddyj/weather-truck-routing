import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { RouteOption, ScoredRoute } from '../api/types';
import { CATEGORIES, clampCategory } from '../lib/categories';
import { formatLocalDateTime, formatLocalTime } from '../lib/time';
import { midpointCoord } from '../lib/geo';
import {
  buildCellFeatureCollection,
  buildFrameColorExpressions,
  buildFrameOpacityExpressions,
  circleRadiusExpression,
} from '../lib/heatmap';

export interface MapApi {
  setHour: (h: number) => number;
}

interface Props {
  grayRoutes: RouteOption[] | null;
  scoredRoutes: ScoredRoute[] | null;
  recommendedId: string | null;
  selectedId: string | null;
  hoverId: string | null;
  hoverCheckpoint: { routeId: string; seq: number } | null;
  showHeatmap: boolean;
  showCheckpoints: boolean;
  heatmapCells: Array<[number, number]> | null;
  heatmapFrames: number[][] | null;
  cellDeg: number;
  hour: number;
  originPoint: { lat: number; lng: number } | null;
  destPoint: { lat: number; lng: number } | null;
  originLabel?: string;
  destLabel?: string;
  onSelectRoute: (id: string) => void;
  onHoverRoute: (id: string | null) => void;
  onMapReady: (api: MapApi) => void;
  fitSignal: number;
  perfEnabled: boolean;
  onPerf?: (ms: number) => void;
}

const SRC_ROUTES = 'routes';
const SRC_CP = 'checkpoints';
const SRC_CHIPS = 'route-chips';
const SRC_HEAT = 'heat-cells';
const L_HEAT = 'heat-layer';
const L_CASE = 'route-casing';
const L_LINE = 'route-lines';
const L_NOTRAVEL = 'route-notravel';
const L_LINE_SELECTED = 'route-line-selected';
const L_CP_RING = 'checkpoint-beyond-ring';
const L_CP_HIGHLIGHT = 'checkpoint-highlight';
const L_CP = 'checkpoint-layer';
const L_CHIP = 'route-chip-layer';

const STYLE_FALLBACK = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const STYLE_DEFAULT = 'https://tiles.openfreemap.org/styles/positron';

function drawIcons(map: maplibregl.Map) {
  const defs: Array<{ name: string; draw: (ctx: CanvasRenderingContext2D, s: number) => void }> = [
    {
      name: 'icon-circle',
      draw: (c, s) => { c.beginPath(); c.arc(s / 2, s / 2, s / 2 - 1, 0, Math.PI * 2); c.fill(); },
    },
    {
      name: 'icon-square',
      draw: (c, s) => { c.fillRect(1, 1, s - 2, s - 2); },
    },
    {
      name: 'icon-diamond',
      draw: (c, s) => { c.beginPath(); c.moveTo(s / 2, 1); c.lineTo(s - 1, s / 2); c.lineTo(s / 2, s - 1); c.lineTo(1, s / 2); c.closePath(); c.fill(); },
    },
    {
      name: 'icon-triangle',
      draw: (c, s) => { c.beginPath(); c.moveTo(s / 2, 1); c.lineTo(s - 1, s - 1); c.lineTo(1, s - 1); c.closePath(); c.fill(); },
    },
    {
      name: 'icon-octagon-x',
      draw: (c, s) => {
        c.beginPath();
        const cx = s / 2, cy = s / 2, r = s / 2 - 1;
        for (let i = 0; i < 8; i++) {
          const a = (Math.PI / 4) * i + Math.PI / 8;
          const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
          if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.closePath(); c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = 2;
        c.beginPath();
        c.moveTo(cx - r * 0.45, cy - r * 0.45); c.lineTo(cx + r * 0.45, cy + r * 0.45);
        c.moveTo(cx + r * 0.45, cy - r * 0.45); c.lineTo(cx - r * 0.45, cy + r * 0.45);
        c.stroke();
      },
    },
  ];
  for (const d of defs) {
    if (map.hasImage(d.name)) continue;
    const s = 28;
    const canvas = document.createElement('canvas');
    canvas.width = s; canvas.height = s;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.fillStyle = '#fff';
    d.draw(ctx, s);
    const img = ctx.getImageData(0, 0, s, s);
    map.addImage(d.name, img, { sdf: true });
  }
  // Route chip images (numbers + star). NOTE: with pixelRatio: 2 the
  // ImageData must be at 2x pixel size (72x72 for a 36x36 logical icon) —
  // passing 36x36 throws "mismatched image size" inside addImage.
  for (const label of ['1', '2', '3', '1-star', '2-star', '3-star']) {
    const name = `chip-${label}`;
    if (map.hasImage(name)) continue;
    const s = 36;
    const canvas = document.createElement('canvas');
    canvas.width = s * 2; canvas.height = s * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.scale(2, 2);
    const isStar = label.includes('star');
    const num = label[0];
    ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#12263A'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '800 17px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(num, s / 2 - (isStar ? 3 : 0), s / 2 + 1);
    if (isStar) {
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillStyle = '#FEC44F';
      ctx.fillText('★', s / 2 + 9, s / 2 - 8);
    }
    const img = ctx.getImageData(0, 0, s * 2, s * 2);
    map.addImage(name, img, { pixelRatio: 2 });
  }
}

function grayFC(routes: RouteOption[]): FeatureCollection<LineString, Record<string, string | number>> {
  return {
    type: 'FeatureCollection',
    features: routes.map(
      (r): Feature<LineString, Record<string, string | number>> => ({
        type: 'Feature',
        id: Number(r.id) || r.id,
        geometry: r.geometry,
        properties: { route_id: String(r.id), category: -1 },
      }),
    ),
  };
}

function segmentsFC(routes: ScoredRoute[]): FeatureCollection<LineString, Record<string, string | number>> {
  const feats: Array<Feature<LineString, Record<string, string | number>>> = [];
  for (const r of routes) {
    const fc = r.segments;
    if (!fc?.features) continue;
    fc.features.forEach((f, i) => {
      const props = (f.properties ?? {}) as unknown as Record<string, unknown>;
      const cat = clampCategory(props.category);
      const routeId = String(props.route_id ?? r.id);
      feats.push({
        type: 'Feature',
        id: `${routeId}:${i}`,
        geometry: f.geometry as LineString,
        properties: { route_id: routeId, category: cat, index: i },
      });
    });
  }
  return { type: 'FeatureCollection', features: feats };
}

function checkpointsFC(routes: ScoredRoute[]): FeatureCollection<Point, Record<string, string | number | boolean>> {
  const feats: Array<Feature<Point, Record<string, string | number | boolean>>> = [];
  for (const r of routes) {
    for (const cp of r.checkpoints ?? []) {
      const cat = clampCategory(cp.category);
      const def = CATEGORIES[cat];
      feats.push({
        type: 'Feature',
        id: `${r.id}:${cp.seq}`,
        geometry: { type: 'Point', coordinates: [cp.lng, cp.lat] },
        properties: {
          route_id: r.id,
          seq: cp.seq,
          category: cat,
          shape: def.shape,
          mile: cp.mile,
          color: def.color,
          beyond: cp.beyond_forecast ? 1 : 0,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features: feats };
}

export default function MapView(props: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const rafHover = useRef<number | null>(null);
  const lastFeature = useRef<maplibregl.MapGeoJSONFeature | null>(null);
  const markersRef = useRef<{ a?: maplibregl.Marker; b?: maplibregl.Marker }>({});
  const frameColorExprs = useMemo(() => buildFrameColorExpressions(), []);
  const frameOpacityExprs = useMemo(() => buildFrameOpacityExpressions(), []);
  const propsRef = useRef(props);
  // Keep the ref current after every commit (handlers read it, never render).
  useEffect(() => {
    propsRef.current = props;
  });
  // Bumped on every style.load (initial + basemap fallback). Data-sync
  // effects depend on it so sources recreated by a style reload get their
  // data re-applied instead of staying empty forever.
  const [styleEpoch, setStyleEpoch] = useState(0);
  // Feature-id registries (routeId -> feature ids) built whenever sources
  // are (re)loaded, so feature-state updates touch only affected features.
  const routeFeatureIds = useRef<Map<string, Array<string | number>>>(new Map());
  const cpFeatureIds = useRef<Array<string | number>>([]);
  // True while a click-opened (sticky) popup is showing.
  const popupSticky = useRef(false);
  const prevSelectionRef = useRef<{ hover: string | null; selected: string | null }>({ hover: null, selected: null });
  const prevCheckpointRef = useRef<{ routeId: string; seq: number } | null>(null);

  // --- create map once ---
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const styleUrl = import.meta.env.VITE_MAP_STYLE_URL || STYLE_DEFAULT;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: [-98.5, 39.8],
      zoom: 3.5,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    // Dev-only handle for debugging/inspecting live layers (tree-shaken in prod).
    if (import.meta.env.DEV) {
      (window as unknown as { __truckMap?: maplibregl.Map }).__truckMap = map;
    }
    // Fallback basemap ONLY if the primary style never became ready.
    // (After ready, a stray tile error must not wipe our custom layers.)
    let fellBack = false;
    map.on('error', () => {
      if (fellBack || readyRef.current) return;
      fellBack = true;
      try { map.setStyle(STYLE_FALLBACK); } catch { /* ignore */ }
    });

    map.on('style.load', () => {
      readyRef.current = true;
      setStyleEpoch((e) => e + 1);
      // Icon failures must never abort source/layer setup below.
      try { drawIcons(map); } catch (err) { console.warn('drawIcons failed', err); }
      const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
      if (!map.getSource(SRC_HEAT)) map.addSource(SRC_HEAT, { type: 'geojson', data: empty });
      // No promoteId: features carry their own GeoJSON `id`, which is what
      // setFeatureState addresses. (A promoteId naming a missing property
      // would leave every feature id-less.)
      if (!map.getSource(SRC_ROUTES)) map.addSource(SRC_ROUTES, { type: 'geojson', data: empty });
      if (!map.getSource(SRC_CP)) map.addSource(SRC_CP, { type: 'geojson', data: empty });
      if (!map.getSource(SRC_CHIPS)) map.addSource(SRC_CHIPS, { type: 'geojson', data: empty });

      // Heat layer first (below routes), inserted before first label layer if present
      const firstSymbol = (map.getStyle().layers ?? []).find((l) => l.type === 'symbol')?.id;
      if (!map.getLayer(L_HEAT)) {
        map.addLayer({
          id: L_HEAT,
          type: 'circle',
          source: SRC_HEAT,
          layout: { 'circle-sort-key': ['get', `r${propsRef.current.hour}`] as unknown as number },
          paint: {
            'circle-radius': circleRadiusExpression(0.25) as never,
            'circle-blur': 0.9,
            // Start from the current hour's real expression, never a flat blue.
            'circle-opacity': buildFrameOpacityExpressions()[propsRef.current.hour] as never,
            'circle-color': buildFrameColorExpressions()[propsRef.current.hour] as never,
          },
          minzoom: 2,
        }, firstSymbol);
      }
      if (!map.getLayer(L_CASE)) {
        map.addLayer({
          id: L_CASE,
          type: 'line',
          source: SRC_ROUTES,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 11, 8] as never,
            'line-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false], 0.95,
              ['boolean', ['feature-state', 'hover'], false], 0.95,
              0.45,
            ] as never,
          },
        });
      }
      if (!map.getLayer(L_LINE)) {
        map.addLayer({
          id: L_LINE,
          type: 'line',
          source: SRC_ROUTES,
          // Category 4 is drawn only by the dashed L_NOTRAVEL layer below —
          // a solid underlay would fill the dash gaps and negate the cue.
          filter: ['!=', ['get', 'category'], 4] as never,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': [
              'match', ['get', 'category'],
              0, CATEGORIES[0].color,
              1, CATEGORIES[1].color,
              2, CATEGORIES[2].color,
              3, CATEGORIES[3].color,
              4, CATEGORIES[4].color,
              '#7A8794',
            ] as never,
            'line-width': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              ['match', ['get', 'category'], 0, 6, 1, 6, 2, 7, 3, 8, 4, 8, 6] as never,
              ['match', ['get', 'category'], 0, 4, 1, 4, 2, 5, 3, 6, 4, 6, 4] as never,
            ] as never,
            'line-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false], 1,
              ['boolean', ['feature-state', 'hover'], false], 0.95,
              0.45,
            ] as never,
          },
        });
      }
      if (!map.getLayer(L_NOTRAVEL)) {
        map.addLayer({
          id: L_NOTRAVEL,
          type: 'line',
          source: SRC_ROUTES,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          filter: ['==', ['get', 'category'], 4],
          paint: {
            'line-color': CATEGORIES[4].color,
            'line-width': [
              'case',
              ['boolean', ['feature-state', 'selected'], false], 8,
              ['boolean', ['feature-state', 'hover'], false], 8,
              6,
            ] as never,
            'line-dasharray': [6, 4],
            'line-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false], 0.95,
              ['boolean', ['feature-state', 'hover'], false], 0.95,
              0.45,
            ] as never,
          },
        });
      }
      if (!map.getLayer(L_LINE_SELECTED)) {
        // Selected route redrawn above the others (z-order), incl. dashes.
        map.addLayer({
          id: L_LINE_SELECTED,
          type: 'line',
          source: SRC_ROUTES,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          // Non-4 only (dashes aren't expression-capable); the dashed
          // L_NOTRAVEL layer already widens/dims via feature-state.
          filter: ['all', ['==', ['get', 'route_id'], '__none__'], ['!=', ['get', 'category'], 4]] as never,
          paint: {
            'line-color': [
              'match', ['get', 'category'],
              0, CATEGORIES[0].color,
              1, CATEGORIES[1].color,
              2, CATEGORIES[2].color,
              3, CATEGORIES[3].color,
              '#7A8794',
            ] as never,
            'line-width': ['match', ['get', 'category'], 0, 6, 1, 6, 2, 7, 3, 8, 6] as never,
            'line-opacity': 0.95,
          },
        });
      }
      if (!map.getLayer(L_CP_RING)) {
        // Distinct ring for beyond-forecast checkpoints.
        map.addLayer({
          id: L_CP_RING,
          type: 'circle',
          source: SRC_CP,
          filter: ['==', ['get', 'beyond'], 1] as never,
          paint: {
            'circle-radius': 11,
            'circle-color': '#FFFFFF',
            'circle-opacity': 0.35,
            'circle-stroke-color': '#1B2733',
            'circle-stroke-width': 2,
            'circle-stroke-opacity': 0.9,
          },
        });
      }
      if (!map.getLayer(L_CP)) {
        map.addLayer({
          id: L_CP,
          type: 'symbol',
          source: SRC_CP,
          layout: {
            'icon-image': ['match', ['get', 'shape'],
              'circle', 'icon-circle',
              'square', 'icon-square',
              'diamond', 'icon-diamond',
              'triangle', 'icon-triangle',
              'octagon-x', 'icon-octagon-x',
              'icon-circle'] as never,
            // NOTE: no feature-state in layout expressions (icon-size) —
            // MapLibre rejects the whole layer. Hover emphasis uses the
            // separate L_CP_HIGHLIGHT layer + filter instead.
            'icon-size': ['match', ['get', 'route_id'], '__none__', 1.0, 0.6] as never,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: {
            'icon-color': ['get', 'color'] as never,
            'icon-opacity': 0.85,
            'icon-halo-color': '#FFFFFF',
            'icon-halo-width': 1.5,
          },
        });
      }
      if (!map.getLayer(L_CP_HIGHLIGHT)) {
        // Hovered checkpoint (from the card table) drawn large on top.
        map.addLayer({
          id: L_CP_HIGHLIGHT,
          type: 'symbol',
          source: SRC_CP,
          filter: ['==', ['get', 'route_id'], '__none__'] as never,
          layout: {
            'icon-image': ['match', ['get', 'shape'],
              'circle', 'icon-circle',
              'square', 'icon-square',
              'diamond', 'icon-diamond',
              'triangle', 'icon-triangle',
              'octagon-x', 'icon-octagon-x',
              'icon-circle'] as never,
            'icon-size': 1.3,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: {
            'icon-color': ['get', 'color'] as never,
            'icon-opacity': 1,
            'icon-halo-color': '#1B2733',
            'icon-halo-width': 2,
          },
        });
      }
      if (!map.getLayer(L_CHIP)) {
        map.addLayer({
          id: L_CHIP,
          type: 'symbol',
          source: SRC_CHIPS,
          layout: {
            'icon-image': ['get', 'chipImage'] as never,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'text-allow-overlap': true,
          },
          paint: {},
        });
      }
      props.onMapReady({
        setHour: (h: number) => {
          const t0 = performance.now();
          const key = L_HEAT;
          if (map.getLayer(key)) {
            map.setPaintProperty(key, 'circle-color', frameColorExprs[h] as never);
            map.setPaintProperty(key, 'circle-opacity', frameOpacityExprs[h] as never);
            try { map.setLayoutProperty(key, 'circle-sort-key', ['get', `r${h}`]); } catch { /* noop */ }
          }
          return performance.now() - t0;
        },
      });
      void reduced;
    });

    // --- hover / click interactions (rAF throttled) ---
    const onMove = (e: maplibregl.MapMouseEvent) => {
      if (rafHover.current != null) return;
      rafHover.current = requestAnimationFrame(() => {
        rafHover.current = null;
        const p = propsRef.current;
        const features = map.queryRenderedFeatures(e.point, { layers: [L_CP, L_LINE, L_NOTRAVEL] });
        const cp = features.find((f) => f.layer.id === L_CP) as maplibregl.MapGeoJSONFeature | undefined;
        const line = features.find((f) => f.layer.id === L_LINE || f.layer.id === L_NOTRAVEL) as maplibregl.MapGeoJSONFeature | undefined;
        map.getCanvas().style.cursor = cp || line ? 'pointer' : '';

        if (line) {
          const rid = String((line.properties as Record<string, unknown>)?.route_id ?? '');
          if (rid) p.onHoverRoute(rid);
        } else if (!cp) {
          p.onHoverRoute(null);
        }

        if (cp) {
          lastFeature.current = cp;
          if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
          hoverTimer.current = window.setTimeout(() => {
            popupSticky.current = false;
            showCheckpointPopup(map, cp, popupRef);
          }, 80);
        } else {
          if (hoverTimer.current) { window.clearTimeout(hoverTimer.current); hoverTimer.current = null; }
          // Close hover popups on leave; click-opened (sticky) popups stay
          // until their close button or another selection replaces them.
          if (popupRef.current && popupRef.current.isOpen() && !popupSticky.current) {
            popupRef.current.remove();
            popupRef.current = null;
          }
        }
      });
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const p = propsRef.current;
      const features = map.queryRenderedFeatures(e.point, { layers: [L_CP, L_LINE, L_NOTRAVEL] });
      const cp = features.find((f) => f.layer.id === L_CP) as maplibregl.MapGeoJSONFeature | undefined;
      const line = features.find((f) => f.layer.id === L_LINE || f.layer.id === L_NOTRAVEL) as maplibregl.MapGeoJSONFeature | undefined;
      if (cp) {
        popupSticky.current = true;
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
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- data sync ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_ROUTES) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const fc = props.scoredRoutes && props.scoredRoutes.length
      ? segmentsFC(props.scoredRoutes)
      : props.grayRoutes && props.grayRoutes.length
        ? grayFC(props.grayRoutes)
        : { type: 'FeatureCollection', features: [] } as FeatureCollection<LineString, Record<string, string | number>>;
    src.setData(fc as never);
    const registry = new Map<string, Array<string | number>>();
    for (const f of fc.features) {
      const rid = String(f.properties.route_id ?? '');
      const fid = f.id as string | number | undefined;
      if (fid === undefined || !rid) continue;
      const arr = registry.get(rid) ?? [];
      arr.push(fid);
      registry.set(rid, arr);
    }
    routeFeatureIds.current = registry;
  }, [props.scoredRoutes, props.grayRoutes, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_CP) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (props.scoredRoutes?.length && props.showCheckpoints) {
      const fcp = checkpointsFC(props.scoredRoutes);
      src.setData(fcp as never);
      cpFeatureIds.current = fcp.features.map((f) => f.id as string | number);
    } else {
      src.setData({ type: 'FeatureCollection', features: [] });
      cpFeatureIds.current = [];
    }
    // after data set, re-apply selection feature-state below
  }, [props.scoredRoutes, props.showCheckpoints, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const routes = props.scoredRoutes ?? [];
    const src = map.getSource(SRC_CHIPS) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const feats = [];
    const gray = props.grayRoutes;
    const rankOf = (id: string) => {
      const s = routes.find((r) => r.id === id);
      if (s?.rank) return s.rank;
      const idx = gray?.findIndex((g) => g.id === id) ?? -1;
      return idx >= 0 ? idx + 1 : 1;
    };
    const coordsFor = (id: string): Array<[number, number]> => {
      const s = routes.find((r) => r.id === id);
      if (s) {
        const fc = s.segments;
        const first = fc?.features?.[0];
        // stitch segment coords for midpoint approx: use first segment fallback + all points
        const all: Array<[number, number]> = [];
        for (const f of fc?.features ?? []) {
          const cs = (f.geometry as LineString).coordinates as Array<[number, number]>;
          for (const c of cs) all.push(c);
        }
        void first;
        return all;
      }
      return (gray?.find((g) => g.id === id)?.geometry.coordinates ?? []) as Array<[number, number]>;
    };
    const ids = routes.length ? routes.map((r) => r.id) : (gray ?? []).map((g) => g.id);
    for (const id of ids) {
      const mid = midpointCoord(coordsFor(id));
      if (!mid) continue;
      const rank = rankOf(id);
      const isRec = props.recommendedId === id || routes.find((r) => r.id === id)?.recommended;
      feats.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: mid },
        properties: { chipImage: `chip-${rank}${isRec ? '-star' : ''}` },
      });
    }
    src.setData({ type: 'FeatureCollection', features: feats } as never);
  }, [props.scoredRoutes, props.grayRoutes, props.recommendedId, styleEpoch]);

  // heatmap data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_HEAT) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (props.heatmapCells && props.heatmapFrames && props.showHeatmap) {
      src.setData(buildCellFeatureCollection(props.heatmapCells, props.heatmapFrames) as never);
      if (map.getLayer(L_HEAT)) {
        try {
          map.setPaintProperty(L_HEAT, 'circle-radius', circleRadiusExpression(props.cellDeg) as never);
          // Paint the CURRENT hour immediately — otherwise a first trip at
          // hour 0 keeps the layer's initial flat color until first scrub.
          map.setPaintProperty(L_HEAT, 'circle-color', frameColorExprs[props.hour] as never);
          map.setPaintProperty(L_HEAT, 'circle-opacity', frameOpacityExprs[props.hour] as never);
        } catch { /* noop */ }
      }
    } else {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [props.heatmapCells, props.heatmapFrames, props.showHeatmap, props.cellDeg, styleEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  // hour -> paint only
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getLayer(L_HEAT)) return;
    const t0 = performance.now();
    map.setPaintProperty(L_HEAT, 'circle-color', frameColorExprs[props.hour] as never);
    map.setPaintProperty(L_HEAT, 'circle-opacity', frameOpacityExprs[props.hour] as never);
    props.onPerf?.(performance.now() - t0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.hour, styleEpoch]);

  // visibility toggles via layout (no rebuild)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (map.getLayer(L_HEAT)) map.setLayoutProperty(L_HEAT, 'visibility', props.showHeatmap ? 'visible' : 'none');
    if (map.getLayer(L_CP)) map.setLayoutProperty(L_CP, 'visibility', props.showCheckpoints ? 'visible' : 'none');
    if (map.getLayer(L_CP_RING)) map.setLayoutProperty(L_CP_RING, 'visibility', props.showCheckpoints ? 'visible' : 'none');
    if (map.getLayer(L_CP_HIGHLIGHT)) map.setLayoutProperty(L_CP_HIGHLIGHT, 'visibility', props.showCheckpoints ? 'visible' : 'none');
  }, [props.showHeatmap, props.showCheckpoints, styleEpoch]);

  // selection / hover feature-state (registry-based: only affected routes'
  // features are touched — no querySourceFeatures sweep per hover)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const setRouteState = (routeId: string | null, stateKey: string, value: boolean) => {
      for (const [rid, ids] of routeFeatureIds.current) {
        if (rid !== routeId) continue;
        for (const id of ids) {
          try { map.setFeatureState({ source: SRC_ROUTES, id }, { [stateKey]: value }); } catch { /* noop */ }
        }
      }
    };
    // Clear previous hover/selection via refs kept across renders.
    const prev = prevSelectionRef.current;
    if (prev.hover && prev.hover !== props.hoverId) setRouteState(prev.hover, 'hover', false);
    if (prev.selected && prev.selected !== props.selectedId) setRouteState(prev.selected, 'selected', false);
    if (props.hoverId) setRouteState(props.hoverId, 'hover', true);
    if (props.selectedId) setRouteState(props.selectedId, 'selected', true);
    prevSelectionRef.current = { hover: props.hoverId, selected: props.selectedId };
    // Selected route redrawn on top (non-No-Travel segments).
    if (map.getLayer(L_LINE_SELECTED)) {
      try {
        map.setFilter(L_LINE_SELECTED, [
          'all',
          ['==', ['get', 'route_id'], props.selectedId ?? '__none__'],
          ['!=', ['get', 'category'], 4],
        ] as never);
      } catch { /* noop */ }
    }
    // Selected route's checkpoints render larger than other routes'.
    if (map.getLayer(L_CP)) {
      try {
        map.setLayoutProperty(L_CP, 'icon-size', [
          'match', ['get', 'route_id'], props.selectedId ?? '__none__', 1.0, 0.6,
        ] as never);
      } catch { /* noop */ }
    }
    // Checkpoint row hover: highlight layer filter (no feature-state needed).
    if (map.getLayer(L_CP_HIGHLIGHT)) {
      try {
        map.setFilter(L_CP_HIGHLIGHT, props.hoverCheckpoint
          ? (['all', ['==', ['get', 'route_id'], props.hoverCheckpoint.routeId], ['==', ['get', 'seq'], props.hoverCheckpoint.seq]] as never)
          : (['==', ['get', 'route_id'], '__none__'] as never));
      } catch { /* noop */ }
    }
    prevCheckpointRef.current = props.hoverCheckpoint;
  }, [props.selectedId, props.hoverId, props.hoverCheckpoint, props.scoredRoutes, styleEpoch]);

  // fit bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || props.fitSignal === 0) return;
    const coordsSeq: Array<[number, number]>[] = [];
    if (props.scoredRoutes?.length) {
      for (const r of props.scoredRoutes) {
        const all: Array<[number, number]> = [];
        for (const f of r.segments?.features ?? []) all.push(...((f.geometry as LineString).coordinates as Array<[number, number]>));
        if (all.length) coordsSeq.push(all);
      }
    } else if (props.grayRoutes?.length) {
      for (const r of props.grayRoutes) coordsSeq.push(r.geometry.coordinates as Array<[number, number]>);
    }
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    let found = false;
    for (const seq of coordsSeq) for (const c of seq) {
      found = true;
      minLng = Math.min(minLng, c[0]); minLat = Math.min(minLat, c[1]);
      maxLng = Math.max(maxLng, c[0]); maxLat = Math.max(maxLat, c[1]);
    }
    if (!found) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mapWidth = map.getContainer().clientWidth;
    map.fitBounds([[minLng, minLat], [maxLng, maxLat]], {
      // Right inset clears the legend card on wide maps so the eastern
      // endpoint (and its A marker) isn't hidden underneath it; on narrow
      // (mobile) maps the legend is collapsed/overlaid, so keep padding small.
      padding: mapWidth >= 700
        ? { top: 60, bottom: 140, left: 60, right: 270 }
        : { top: 40, bottom: 60, left: 16, right: 16 },
      duration: reduced ? 0 : 400,
      maxZoom: 9,
    });
  }, [props.fitSignal, props.scoredRoutes, props.grayRoutes]);

  // A/B markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const { a, b } = markersRef.current;
    if (props.originPoint) {
      if (!a) {
        const el = document.createElement('div');
        el.className = 'ab-marker'; el.textContent = 'A'; el.title = 'Origin';
        markersRef.current.a = new maplibregl.Marker({ element: el }).setLngLat([props.originPoint.lng, props.originPoint.lat]).addTo(map);
      } else a.setLngLat([props.originPoint.lng, props.originPoint.lat]);
    } else if (a) { a.remove(); markersRef.current.a = undefined; }
    if (props.destPoint) {
      if (!b) {
        const el = document.createElement('div');
        el.className = 'ab-marker'; el.textContent = 'B'; el.title = 'Destination';
        markersRef.current.b = new maplibregl.Marker({ element: el }).setLngLat([props.destPoint.lng, props.destPoint.lat]).addTo(map);
      } else b.setLngLat([props.destPoint.lng, props.destPoint.lat]);
    } else if (b) { b.remove(); markersRef.current.b = undefined; }
  }, [props.originPoint, props.destPoint]);

  return <div ref={containerRef} className="map-canvas" aria-hidden={false} />;
}

function showCheckpointPopup(
  map: maplibregl.Map,
  feature: maplibregl.MapGeoJSONFeature,
  popupRef: React.MutableRefObject<maplibregl.Popup | null>,
  sticky = false,
) {
  const p = propsRefGlobal(feature);
  void p;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const routeId = String(props.route_id ?? '');
  const seq = Number(props.seq ?? 0);
  // Find checkpoint detail from global lookup set by parent via window key (set in App effect through data attr)
  const lookup = (window as unknown as { __cpLookup?: Map<string, unknown> }).__cpLookup;
  const cp = (lookup?.get(`${routeId}:${seq}`) ?? null) as {
    mile?: number; eta?: string; forecast_time?: string; wind_mph?: number; rain_in_hr?: number; snow_in_hr?: number;
    category?: string | number; reasons?: string[]; beyond_forecast?: boolean; distance_mi?: number;
  } | null;
  const geom = feature.geometry as Point;
  const lngLat = geom.coordinates;
  const cat = clampCategory(cp?.category ?? props.category);
  const def = CATEGORIES[cat];
  const total = cp?.distance_mi;
  const html = `
    <div><strong>Mile ${cp ? Math.round(cp.mile ?? 0) : '?'}${total ? ` of ${Math.round(total)}` : ''}</strong></div>
    <div>ETA ${cp?.eta ? formatLocalDateTime(cp.eta) : '—'}</div>
    <div style="margin:4px 0"><span class="cat-chip" style="background:${def.color};color:${def.chipText}">${['●', '■', '◆', '▲', '⬢✕'][cat]} ${def.label}</span></div>
    <div>Wind ${cp?.wind_mph ?? '—'} mph · Rain ${cp?.rain_in_hr ?? '—'} in/hr · Snow ${cp?.snow_in_hr ?? '—'} in/hr</div>
    ${(cp?.reasons ?? []).map((r) => `<div class="reason-line">${escapeHtml(r)}</div>`).join('')}
    ${cp?.forecast_time ? `<div class="reason-line">Forecast ${formatLocalTime(cp.forecast_time)} (${escapeHtml(cp.forecast_time)})</div>` : ''}
    ${cp?.beyond_forecast ? `<div style="color:#8f1d23;font-weight:700">Beyond forecast: last available hour used.</div>` : ''}
  `;
  if (popupRef.current) popupRef.current.remove();
  popupRef.current = new maplibregl.Popup({
    closeButton: sticky,
    closeOnClick: false,
    className: 'cp-popup',
    maxWidth: '320px',
  })
    .setLngLat([lngLat[0], lngLat[1]])
    .setHTML(html)
    .addTo(map);
}

function propsRefGlobal(_f: unknown) { return _f; }

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
