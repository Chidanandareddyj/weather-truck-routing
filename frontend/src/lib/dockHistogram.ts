// Pure helper for the forecast dock histogram.
//
// Input: heatmap frames — 49 hourly frames, each an array of per-cell risk
// values (-1 / 255 = no data, otherwise 0..4).
// Output: exactly 49 bars, one per slider hour. Each bar carries:
//   share — fraction of cells at High or worse (>= 2) that hour
//   worst — worst category present that hour (0 when no usable cells)

export interface HourStat {
  share: number;
  worst: number;
}

export const HISTOGRAM_HOURS = 49;
export const HIGH_MIN = 2;

function clampLevel(v: number): number {
  return Math.min(4, Math.max(0, Math.round(v)));
}

export function computeHourStats(frames: number[][] | null | undefined): HourStat[] {
  const out: HourStat[] = [];
  for (let h = 0; h < HISTOGRAM_HOURS; h++) {
    const frame = frames?.[h];
    if (!frame || frame.length === 0) {
      out.push({ share: 0, worst: 0 });
      continue;
    }
    let highOrWorse = 0;
    let worst = 0;
    for (const raw of frame) {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw === 255 || raw < 0) continue;
      const level = clampLevel(raw);
      if (level >= HIGH_MIN) highOrWorse += 1;
      if (level > worst) worst = level;
    }
    out.push({ share: highOrWorse / frame.length, worst });
  }
  return out;
}

/** Alias matching the dock prop name. */
export const computeDockHistogram = computeHourStats;
