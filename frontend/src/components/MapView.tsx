import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LineString } from 'geojson';
import type { RouteOption, ScoredRoute } from '../api/types';
import { collectBounds } from '../lib/geo';
import { useMapInit, type MapApi } from './map/useMapInit';
import { useHeatmapLayer } from './map/useHeatmapLayer';
import { useRouteLayers } from './map/useRouteLayers';
import { useCheckpointLayer } from './map/useCheckpointLayer';

export type { MapApi };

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
  /** Heatmap paint-transition cue: 150ms while playing, 0ms scrubbing. */
  isPlaying?: boolean;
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
  onFrame?: (ms: number) => void;
}

/**
 * Map orchestrator: useMapInit owns the map/style lifecycle; the layer
 * hooks (heatmap -> routes -> checkpoints, in stacking order) own their
 * sources/layers and re-apply data on every styleEpoch bump. This
 * component keeps the fit-bounds behavior and the A/B DOM markers.
 */
export default function MapView(props: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<{ a?: maplibregl.Marker; b?: maplibregl.Marker }>({});
  // Keep refs current after every commit (handlers read them, never render).
  const propsRef = useRef(props);
  const onMapReadyRef = useRef(props.onMapReady);
  useEffect(() => {
    propsRef.current = props;
    onMapReadyRef.current = props.onMapReady;
  });

  const { mapRef, readyRef, styleEpoch } = useMapInit({ containerRef, onMapReadyRef });

  useHeatmapLayer({
    mapRef, readyRef, styleEpoch,
    cells: props.heatmapCells, frames: props.heatmapFrames,
    show: props.showHeatmap, cellDeg: props.cellDeg, hour: props.hour,
    isPlaying: props.isPlaying, onPerf: props.onPerf, onFrame: props.onFrame,
  });

  useRouteLayers({
    mapRef, readyRef, styleEpoch,
    grayRoutes: props.grayRoutes, scoredRoutes: props.scoredRoutes,
    recommendedId: props.recommendedId, selectedId: props.selectedId, hoverId: props.hoverId,
  });

  useCheckpointLayer({
    mapRef, readyRef, styleEpoch,
    scoredRoutes: props.scoredRoutes, showCheckpoints: props.showCheckpoints,
    selectedId: props.selectedId, hoverCheckpoint: props.hoverCheckpoint, propsRef,
  });

  // Fit bounds to all routes (new trip or explicit Fit button).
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
    const bounds = collectBounds(coordsSeq);
    if (!bounds) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mapWidth = map.getContainer().clientWidth;
    map.fitBounds(bounds, {
      // Desktop padding clears the left panel / legend / dock; mobile
      // keeps a tall bottom inset for the dock sheet.
      padding: mapWidth >= 768
        ? { left: 420, right: 40, top: 70, bottom: 180 }
        : { top: 40, bottom: 200, left: 16, right: 16 },
      duration: reduced ? 0 : 700,
      maxZoom: 9,
    });
  }, [props.fitSignal, props.scoredRoutes, props.grayRoutes, styleEpoch, mapRef, readyRef]);

  // A/B origin/destination pins (DOM markers; styling lives in index.css).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const { a, b } = markersRef.current;
    if (props.originPoint) {
      if (!a) {
        const el = document.createElement('div');
        el.className = 'map-pin pin-a'; el.textContent = 'A'; el.title = 'Origin';
        markersRef.current.a = new maplibregl.Marker({ element: el }).setLngLat([props.originPoint.lng, props.originPoint.lat]).addTo(map);
      } else a.setLngLat([props.originPoint.lng, props.originPoint.lat]);
    } else if (a) { a.remove(); markersRef.current.a = undefined; }
    if (props.destPoint) {
      if (!b) {
        const el = document.createElement('div');
        el.className = 'map-pin pin-b'; el.textContent = 'B'; el.title = 'Destination';
        markersRef.current.b = new maplibregl.Marker({ element: el }).setLngLat([props.destPoint.lng, props.destPoint.lat]).addTo(map);
      } else b.setLngLat([props.destPoint.lng, props.destPoint.lat]);
    } else if (b) { b.remove(); markersRef.current.b = undefined; }
  }, [props.originPoint, props.destPoint, mapRef]);

  return <div ref={containerRef} className="map-canvas" aria-hidden={false} />;
}
