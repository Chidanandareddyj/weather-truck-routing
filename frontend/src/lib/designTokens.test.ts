// @ts-expect-error -- @types/node is not installed (tsconfig types is restricted); vitest runs in node so this resolves at runtime.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from './categories';
import { MAP_COLORS, RISK_HEX } from './mapColors';

// Vitest (node env) returns '' for ?raw CSS imports, so read the file directly.
const tokensCss: string = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

const EXPECTED_RISK = ['#3FB8AF', '#E9B949', '#F2862B', '#E5484D', '#C93FD6'];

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

describe('tokens.css spec tokens', () => {
  const required: Array<[string, string]> = [
    ['--bg', '#0A0E13'],
    ['--surface-1', '#10161D'],
    ['--surface-2', '#161E27'],
    ['--surface-3', '#1D2732'],
    ['--line', '#25313E'],
    ['--line-strong', '#34424F'],
    ['--text', '#E7ECF2'],
    ['--text-2', '#A3AFBD'],
    ['--text-3', '#6E7C8C'],
    ['--accent', '#C8F03C'],
    ['--accent-ink', '#0A0E13'],
    ['--accent-soft', 'rgba(200,240,60,0.14)'],
    ['--info', '#7CC4FF'],
    ['--risk-0', '#3FB8AF'],
    ['--risk-1', '#E9B949'],
    ['--risk-2', '#F2862B'],
    ['--risk-3', '#E5484D'],
    ['--risk-4', '#C93FD6'],
    ['--nodata', '#4A5664'],
    ['--radius-chip', '6px'],
    ['--radius-card', '10px'],
    ['--radius-panel', '14px'],
    ['--topbar-h', '52px'],
    ['--panel-w', '400px'],
    ['--dur-hover', '120ms'],
    ['--dur-panel', '200ms'],
    ['--dur-fit', '700ms'],
    ['--dur-shimmer', '1.2s'],
    ['--ease', 'cubic-bezier(0.2,0.8,0.2,1)'],
    ['--glass-bg', 'rgba(16,22,29,0.86)'],
  ];

  it('contains every spec color/spacing token with exact value', () => {
    const css = tokensCss as unknown as string;
    for (const [name, value] of required) {
      expect(css, `${name}: ${value}`).toContain(`${name}: ${value}`);
    }
  });

  it('keeps legacy aliases', () => {
    const css = tokensCss as unknown as string;
    expect(css).toContain('--panel: var(--surface-1)');
    expect(css).toContain('--text-muted: var(--text-2)');
    expect(css).toContain('--border: var(--line)');
    expect(css).toContain('--border-strong: var(--line-strong)');
  });

  it('zeroes motion under prefers-reduced-motion', () => {
    const css = tokensCss as unknown as string;
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('--dur-hover: 0ms');
    expect(css).toContain('--dur-panel: 0ms');
    expect(css).toContain('--dur-fit: 0ms');
    expect(css).toContain('--dur-shimmer: 0s');
  });
});

describe('mapColors / categories palette', () => {
  it('mapColors risk hexes equal the new palette', () => {
    expect([...RISK_HEX]).toEqual(EXPECTED_RISK);
    expect([MAP_COLORS.risk0, MAP_COLORS.risk1, MAP_COLORS.risk2, MAP_COLORS.risk3, MAP_COLORS.risk4]).toEqual(
      EXPECTED_RISK,
    );
    expect(MAP_COLORS.casing).toBe('#05080B');
    expect(MAP_COLORS.basemap.bg).toBe('#0A0E13');
    expect(MAP_COLORS.basemap.motorway).toBe('#2A3541');
    expect(MAP_COLORS.basemap.road).toBe('#1E2731');
    expect(MAP_COLORS.basemap.boundaries).toBe('#33404D');
    expect(MAP_COLORS.basemap.nodata).toBe('#4A5664');
    expect(MAP_COLORS.nodata).toBe('#4A5664');
    expect(MAP_COLORS.accent).toBe('#C8F03C');
  });

  it('categories colors equal the new palette', () => {
    expect(CATEGORIES.map((c) => c.color)).toEqual(EXPECTED_RISK);
  });

  it('chipText (#0A0E13) meets WCAG AA 4.5:1 on every new color', () => {
    for (const c of CATEGORIES) {
      expect(c.chipText).toBe('#0A0E13');
      expect(wcagRatio(c.chipText, c.color), `${c.label} chipText on ${c.color}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
