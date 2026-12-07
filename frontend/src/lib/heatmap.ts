import type { FeatureCollection, Point } from 'geojson';
import { MAP_COLORS } from './mapColors';

/** Per-category fill opacity for square heatmap cells (Low is invisible). */
export const HEAT_OPACITIES = [0, 0.26, 0.36, 0.46, 0.56] as const;

export const HEATMAP_HOURS = 48;
export const FRAME_COUNT = 49;

/**
 * Build one FeatureCollection of cell centers with properties r0..r48
 * (category 0-4, or -1 for no data / 255 from backend).
 * frames[k][cellIndex] aligned with cells array.
 */
export function buildCellFeatureCollection(
  cells: Array<[number, number] | number[]>,
  frames: number[][],
): FeatureCollection<Point, Record<string, number>> {
  const features = cells.map((cell, i) => {
    const lat = Number(cell[0]);
    const lng = Number(cell[1]);
    const props: Record<string, number> = {};
    for (let h = 0; h < FRAME_COUNT; h++) {
      const raw = frames[h]?.[i];
      props[`r${h}`] = typeof raw === 'number' && raw !== 255 && raw >= 0 && raw <= 4 ? raw : -1;
    }
    return {
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [lng, lat] as [number, number] },
      properties: props,
    };
  });
  return { type: 'FeatureCollection', features };
}

/** Precompute all 49 fill-color expressions: match on ["get","rN"]. */
export function buildFrameColorExpressions(): unknown[][] {
  const transparent = 'rgba(0,0,0,0)';
  return Array.from({ length: FRAME_COUNT }, (_, h) => {
    const expr: unknown[] = ['match', ['get', `r${h}`]];
    MAP_COLORS.risk.forEach((color, i) => expr.push(i, color));
    expr.push(transparent);
    return expr;
  });
}

export function buildFrameOpacityExpressions(): unknown[][] {
  return Array.from({ length: FRAME_COUNT }, (_, h) => [
    'match',
    ['get', `r${h}`],
    0, HEAT_OPACITIES[0],
    1, HEAT_OPACITIES[1],
    2, HEAT_OPACITIES[2],
    3, HEAT_OPACITIES[3],
    4, HEAT_OPACITIES[4],
    0,
  ]);
}

/** Circle radius (px) by zoom for a cell of `cellDeg` degrees. */
export function circleRadiusExpression(cellDeg: number): unknown[] {
  // ~0.75 cell width on screen. At zoom 7 a 0.25° cell is ~23px wide in
  // a 512px tile world; scale generously and clamp.
  const base = Math.max(8, cellDeg * 90);
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    3, base * 0.35,
    6, base * 0.7,
    9, base * 1.25,
    12, base * 2.2,
  ];
}
