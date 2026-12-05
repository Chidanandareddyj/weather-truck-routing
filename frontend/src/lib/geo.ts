export type LngLat = [number, number];

export function isLngLat(v: unknown): v is LngLat {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}

/** Point at ~fraction (0..1) of total polyline length. */
export function pointAtFraction(coords: LngLat[], fraction = 0.5): LngLat | null {
  const pts = coords.filter(isLngLat);
  if (pts.length === 0) return null;
  if (pts.length === 1) return pts[0];
  const f = Math.min(1, Math.max(0, fraction));
  let total = 0;
  const lens: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    lens.push(len);
    total += len;
  }
  if (total === 0) return pts[Math.floor(pts.length / 2)];
  let target = total * f;
  for (let i = 0; i < lens.length; i++) {
    if (target <= lens[i]) {
      const t = lens[i] === 0 ? 0 : target / lens[i];
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
    }
    target -= lens[i];
  }
  return pts[pts.length - 1];
}

export function midpointCoord(coords: LngLat[]): LngLat | null {
  return pointAtFraction(coords, 0.5);
}

export function collectBounds(coordsSeq: LngLat[][]): [[number, number], [number, number]] | null {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  let found = false;
  for (const coords of coordsSeq) {
    for (const c of coords) {
      if (!isLngLat(c)) continue;
      found = true;
      if (c[0] < minLng) minLng = c[0];
      if (c[1] < minLat) minLat = c[1];
      if (c[0] > maxLng) maxLng = c[0];
      if (c[1] > maxLat) maxLat = c[1];
    }
  }
  return found ? [[minLng, minLat], [maxLng, maxLat]] : null;
}
