import { describe, expect, it } from 'vitest';
import { CATEGORIES, categoryColor, categoryLabel, nearestLevelWord, toCategoryIndex } from './categories';

describe('toCategoryIndex', () => {
  it('maps labels case-insensitively', () => {
    expect(toCategoryIndex('Low')).toBe(0);
    expect(toCategoryIndex('moderate')).toBe(1);
    expect(toCategoryIndex('HIGH')).toBe(2);
    expect(toCategoryIndex('Severe')).toBe(3);
    expect(toCategoryIndex('No Travel')).toBe(4);
    expect(toCategoryIndex('no travel')).toBe(4);
    expect(toCategoryIndex('NO_TRAVEL')).toBe(4);
  });
  it('maps numbers', () => {
    expect(toCategoryIndex(0)).toBe(0);
    expect(toCategoryIndex(4)).toBe(4);
    expect(toCategoryIndex(2.4)).toBe(2);
  });
  it('returns null for unknown', () => {
    expect(toCategoryIndex('bogus')).toBeNull();
    expect(toCategoryIndex(9)).toBeNull();
    expect(toCategoryIndex(null)).toBeNull();
    expect(toCategoryIndex(undefined)).toBeNull();
  });
});

function wcagRatio(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => {
      const x = parseInt(hex.slice(i, i + 2), 16) / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

describe('category defs', () => {
  it('has 5 distinct colors', () => {
    expect(new Set(CATEGORIES.map((c) => c.color)).size).toBe(5);
  });
  it('matches the spec palette/shapes/widths exactly', () => {
    expect(CATEGORIES.map((c) => c.color)).toEqual(['#3FB8AF', '#E9B949', '#F2862B', '#E5484D', '#C93FD6']);
    expect(CATEGORIES.map((c) => c.label)).toEqual(['Low', 'Moderate', 'High', 'Severe', 'No Travel']);
    expect(CATEGORIES.map((c) => c.shape)).toEqual(['circle', 'square', 'diamond', 'triangle', 'octagon-x']);
    expect(CATEGORIES.map((c) => c.lineWidth)).toEqual([4, 4, 5, 6, 6]);
    expect(CATEGORIES.map((c) => c.dashed)).toEqual([false, false, false, false, true]);
  });
  it('chip text meets WCAG AA (4.5:1) on every category color', () => {
    for (const c of CATEGORIES) {
      expect(wcagRatio(c.chipText, c.color), `${c.label} chipText ${c.chipText} on ${c.color}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('label/color helpers', () => {
    expect(categoryLabel('Severe')).toBe('Severe');
    expect(categoryColor(4)).toBe('#C93FD6');
  });
  it('nearest level word', () => {
    expect(nearestLevelWord(0.2)).toBe('Low');
    expect(nearestLevelWord(1.4)).toBe('Moderate');
    expect(nearestLevelWord(1.6)).toBe('High');
    expect(nearestLevelWord(3.8)).toBe('No Travel');
  });
});
