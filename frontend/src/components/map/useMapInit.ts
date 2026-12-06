import { useEffect, useRef, useState, type RefObject } from 'react';
import maplibregl from 'maplibre-gl';
import { buildFrameColorExpressions, buildFrameOpacityExpressions } from '../../lib/heatmap';
import { L_HEAT, STYLE_DEFAULT, STYLE_FALLBACK, muteBasemap } from './mapStyle';

export interface MapApi {
  setHour: (h: number) => number;
  zoomIn: () => void;
  zoomOut: () => void;
}

interface Args {
  containerRef: RefObject<HTMLDivElement | null>;
  onMapReadyRef: RefObject<((api: MapApi) => void) | undefined>;
}

/**
 * Creates the map once. On every style.load (initial, or the basemap
 * fallback below) the basemap is muted and styleEpoch is bumped; the
 * layer hooks depend on styleEpoch so sources/layers recreated by a
 * style reload get their data re-applied instead of staying empty.
 */
export function useMapInit({ containerRef, onMapReadyRef }: Args) {
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const [styleEpoch, setStyleEpoch] = useState(0);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const styleUrl = import.meta.env.VITE_MAP_STYLE_URL || STYLE_DEFAULT;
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

    const colorExprs = buildFrameColorExpressions();
    const opacityExprs = buildFrameOpacityExpressions();

    map.on('style.load', () => {
      try { muteBasemap(map); } catch (err) { console.warn('muteBasemap failed', err); }
      readyRef.current = true;
      setStyleEpoch((e) => e + 1);
      onMapReadyRef.current?.({
        setHour: (h: number) => {
          const t0 = performance.now();
          if (map.getLayer(L_HEAT)) {
            map.setPaintProperty(L_HEAT, 'fill-color', colorExprs[h] as never);
            map.setPaintProperty(L_HEAT, 'fill-opacity', opacityExprs[h] as never);
          }
          return performance.now() - t0;
        },
        zoomIn: () => map.zoomIn(),
        zoomOut: () => map.zoomOut(),
      });
    });

    return () => {
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, [containerRef, onMapReadyRef]);

  return { mapRef, readyRef, styleEpoch };
}
