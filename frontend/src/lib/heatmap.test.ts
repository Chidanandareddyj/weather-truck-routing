import { describe, expect, it } from 'vitest';
import { buildCellFeatureCollection, buildFrameColorExpressions, buildFrameOpacityExpressions } from './heatmap';

describe('heatmap expressions', () => {
  it('builds 49 color expressions referencing rN', () => {
    const exprs = buildFrameColorExpressions();
    expect(exprs.length).toBe(49);
    expect(exprs[0][1]).toEqual(['get', 'r0']);
    expect(exprs[17][1]).toEqual(['get', 'r17']);
    expect(exprs[48][1]).toEqual(['get', 'r48']);
    // contains all palette colors
    const flat = JSON.stringify(exprs[0]);
    expect(flat).toContain('#2C7FB8');
    expect(flat).toContain('#2B1B4D');
  });
  it('builds 49 opacity expressions with Low faintest, No Travel strongest', () => {
    const exprs = buildFrameOpacityExpressions();
    expect(exprs.length).toBe(49);
    // ['match', ['get','rN'], 0,0.18, 1,0.5, 2,0.62, 3,0.72, 4,0.85, 0]
    expect(exprs[17]).toEqual(['match', ['get', 'r17'], 0, 0.18, 1, 0.5, 2, 0.62, 3, 0.72, 4, 0.85, 0]);
    expect(exprs[48][1]).toEqual(['get', 'r48']);
  });
  it('builds feature collection with -1 for nodata', () => {
    const fc = buildCellFeatureCollection(
      [[41.8, -87.6]],
      Array.from({ length: 49 }, () => [255]),
    );
    expect(fc.features.length).toBe(1);
    expect(fc.features[0].properties?.r0).toBe(-1);
    expect(fc.features[0].geometry.coordinates).toEqual([-87.6, 41.8]);
  });
});
