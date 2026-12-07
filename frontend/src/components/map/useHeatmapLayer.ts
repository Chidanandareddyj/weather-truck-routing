import { useEffect, useMemo, type RefObject } from 'react';
import type maplibregl from 'maplibre-gl';
import type { FeatureCollection, Polygon } from 'geojson';
import {
  buildCellFeatureCollection,
  buildFrameColorExpressions,
  buildFrameOpacityExpressions,
} from '../../lib/heatmap';
import { L_HEAT, SRC_HEAT, firstLineLayerId, firstSymbolLayerId } from './mapStyle';

interface Args {
  mapRef: RefObject<maplibregl.Map | null>;
  readyRef: RefObject<boolean>;
  styleEpoch: number;
  cells: Array<[number, number]> | null;
  frames: number[][] | null;
  show: boolean;
  cellDeg: number;
  hour: number;
  isPlaying?: boolean;
  /** JS paint-call time only: the two setPaintProperty calls below. */
  onPerf?: (ms: number) => void;
  /** Full frame time: from the hour change until the map's next render
   *  event (includes style diffing + rasterisation; under headless
   *  SwiftShader this is CPU software-raster bound, not JS cost). */
  onFrame?: (ms: number) => void;
}

/**
 * Square-cell heatmap: one polygon per cell (built once from cells +
 * cellDeg, properties r0..r48), scrubbed by swapping fill paint
 * expressions per hour. Inserted before the first basemap road layer so
 * roads/boundaries draw over the cells (see mapStyle layer-order note).
 */
export function useHeatmapLayer({ mapRef, readyRef, styleEpoch, cells, frames, show, cellDeg, hour, isPlaying, onPerf, onFrame }: Args) {
  const colorExprs = useMemo(() => buildFrameColorExpressions(), []);
  const opacityExprs = useMemo(() => buildFrameOpacityExpressions(), []);

  // Ensure source + fill layer (re-runs after a basemap style reload).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
    if (!map.getSource(SRC_HEAT)) map.addSource(SRC_HEAT, { type: 'geojson', data: empty });
    if (!map.getLayer(L_HEAT)) {
      map.addLayer({
        id: L_HEAT,
        type: 'fill',
        source: SRC_HEAT,
        layout: { visibility: show ? 'visible' : 'none' },
        paint: {
          'fill-color': colorExprs[hour] as never,
          'fill-opacity': opacityExprs[hour] as never,
          'fill-antialias': true,
          'fill-outline-color': 'rgba(0,0,0,0)',
          'fill-color-transition': { duration: 0, delay: 0 },
          'fill-opacity-transition': { duration: 0, delay: 0 },
        },
        minzoom: 2,
      } as never, firstLineLayerId(map) ?? firstSymbolLayerId(map));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleEpoch]);

  // Cell polygons: built once per cells/cellDeg change, not per hour.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource(SRC_HEAT) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (cells && frames && show) {
      const half = cellDeg / 2;
      const base = buildCellFeatureCollection(cells, frames);
      const polys: FeatureCollection<Polygon, Record<string, number>> = {
        type: 'FeatureCollection',
        features: base.features.map((f) => {
          const [lng, lat] = f.geometry.coordinates as [number, number];
          return {
            type: 'Feature' as const,
            properties: f.properties ?? {},
            geometry: {
              type: 'Polygon' as const,
              coordinates: [[
                [lng - half, lat - half],
                [lng + half, lat - half],
                [lng + half, lat + half],
                [lng - half, lat + half],
                [lng - half, lat - half],
              ]],
            },
          };
        }),
      };
      src.setData(polys as never);
      // Paint the CURRENT hour immediately — otherwise a first trip at
      // hour 0 keeps the layer's initial expression until first scrub.
      if (map.getLayer(L_HEAT)) {
        try {
          map.setPaintProperty(L_HEAT, 'fill-color', colorExprs[hour] as never);
          map.setPaintProperty(L_HEAT, 'fill-opacity', opacityExprs[hour] as never);
        } catch { /* noop */ }
      }
    } else {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, frames, show, cellDeg, styleEpoch]);

  // Hour scrub: paint only (single paint path, timed for ?perf=1).
  // Two separate measurements (review fix, 7 Dec 2026): onPerf reports the
  // JS paint-call time (just the two setPaintProperty calls, timed inside
  // this effect — so it excludes input->effect latency); onFrame reports
  // hour-change -> next map render, which additionally includes style
  // diffing and rasterisation. The old single readout was labelled
  // "slider input -> paint", which neither number alone actually is:
  // the budget sits between the paint-call cost and the full frame cost,
  // so both are now reported separately.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getLayer(L_HEAT)) return;
    const t0 = performance.now();
    map.setPaintProperty(L_HEAT, 'fill-color', colorExprs[hour] as never);
    map.setPaintProperty(L_HEAT, 'fill-opacity', opacityExprs[hour] as never);
    onPerf?.(performance.now() - t0);
    if (onFrame) {
      try {
        map.once('render', () => onFrame(performance.now() - t0));
      } catch { /* noop */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hour, styleEpoch]);

  // 0ms while dragging/scrubbing, 150ms while playing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getLayer(L_HEAT)) return;
    const d = isPlaying ? 150 : 0;
    try {
      map.setPaintProperty(L_HEAT, 'fill-color-transition', { duration: d, delay: 0 } as never);
      map.setPaintProperty(L_HEAT, 'fill-opacity-transition', { duration: d, delay: 0 } as never);
    } catch { /* noop */ }
  }, [isPlaying, styleEpoch, mapRef, readyRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (map.getLayer(L_HEAT)) map.setLayoutProperty(L_HEAT, 'visibility', show ? 'visible' : 'none');
  }, [show, styleEpoch, mapRef, readyRef]);
}
