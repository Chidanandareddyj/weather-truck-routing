import { describe, expect, it } from 'vitest';
import { computeHourStats } from './dockHistogram';

describe('computeHourStats', () => {
  it('returns 49 zero bars for missing frames', () => {
    const stats = computeHourStats(null);
    expect(stats).toHaveLength(49);
    expect(stats.every((s) => s.share === 0 && s.worst === 0)).toBe(true);
    expect(computeHourStats(undefined)).toHaveLength(49);
    expect(computeHourStats([])).toHaveLength(49);
  });

  it('computes share >= High(2) and worst level per hour', () => {
    const frames = [
      [0, 1, 2, 3], // 2 of 4 >= 2 -> 0.5, worst 3
      [0, 0, 1, 1], // 0 -> 0, worst 1
      [4, 4, 4, 4], // 1, worst 4
      [-1, 255, 0, 2], // 1 of 4 cells (nodata still in denominator) -> 0.25, worst 2
    ];
    const stats = computeHourStats(frames);
    expect(stats).toHaveLength(49);
    expect(stats[0]).toEqual({ share: 0.5, worst: 3 });
    expect(stats[1]).toEqual({ share: 0, worst: 1 });
    expect(stats[2]).toEqual({ share: 1, worst: 4 });
    expect(stats[3]).toEqual({ share: 0.25, worst: 2 });
    // Hours beyond the supplied frames pad with zeros.
    expect(stats[4]).toEqual({ share: 0, worst: 0 });
    expect(stats[48]).toEqual({ share: 0, worst: 0 });
  });

  it('treats an all-nodata hour as zero share / worst 0', () => {
    const stats = computeHourStats([[-1, -1], [255, 255]]);
    expect(stats[0]).toEqual({ share: 0, worst: 0 });
    expect(stats[1]).toEqual({ share: 0, worst: 0 });
  });
});
