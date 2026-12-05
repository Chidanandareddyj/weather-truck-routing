// Risk category mapping. Backend may send labels ("Low", "No Travel", ...)
// or numbers 0-4; everything downstream uses the numeric index 0-4.

export type CategoryIndex = 0 | 1 | 2 | 3 | 4;

export interface CategoryDef {
  index: CategoryIndex;
  label: string;
  color: string;
  shape: 'circle' | 'square' | 'diamond' | 'triangle' | 'octagon-x';
  lineWidth: number;
  dashed: boolean;
  chipText: string;
  thresholdWords: string;
}

export const CATEGORIES: CategoryDef[] = [
  {
    index: 0,
    label: 'Low',
    color: '#2C7FB8',
    shape: 'circle',
    lineWidth: 4,
    dashed: false,
    // WCAG AA (>=4.5:1) on this chip background: white is only 4.34:1, black 4.83:1.
    chipText: '#000000',
    thresholdWords: 'Wind <25 mph · Rain <0.10 in/hr · Snow <0.5 in/hr',
  },
  {
    index: 1,
    label: 'Moderate',
    color: '#FEC44F',
    shape: 'square',
    lineWidth: 4,
    dashed: false,
    chipText: '#1B2733',
    thresholdWords: 'Wind 25–34 mph · Rain 0.10–0.25 · Snow 0.5–1.0',
  },
  {
    index: 2,
    label: 'High',
    color: '#F58220',
    shape: 'diamond',
    lineWidth: 5,
    dashed: false,
    // White on #F58220 is 2.6:1; navy gives 5.9:1.
    chipText: '#12263A',
    thresholdWords: 'Wind 35–44 · Rain 0.25–0.50 · Snow 1.0–2.0, or heavy-load rule',
  },
  {
    index: 3,
    label: 'Severe',
    color: '#C0262D',
    shape: 'triangle',
    lineWidth: 6,
    dashed: false,
    chipText: '#FFFFFF',
    thresholdWords: 'Wind 45–54 · Rain 0.50–1.00 · Snow 2.0–3.0',
  },
  {
    index: 4,
    label: 'No Travel',
    color: '#2B1B4D',
    shape: 'octagon-x',
    lineWidth: 6,
    dashed: true,
    chipText: '#FFFFFF',
    thresholdWords: 'Wind ≥55 · Rain >1.00 · Snow >3.0, or load rule',
  },
];

const LABEL_TO_INDEX: Record<string, CategoryIndex> = {
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
  notravel: 4,
  'no travel': 4,
  'no-travel': 4,
  no_travel: 4,
};

/** Normalize any backend category representation to 0-4, or null if unknown. */
export function toCategoryIndex(input: unknown): CategoryIndex | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    const rounded = Math.round(input);
    return rounded >= 0 && rounded <= 4 ? (rounded as CategoryIndex) : null;
  }
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (key === '') return null;
    if (/^[0-4]$/.test(key)) return Number(key) as CategoryIndex;
    const hit = LABEL_TO_INDEX[key];
    return hit !== undefined ? hit : null;
  }
  return null;
}

export function clampCategory(input: unknown): CategoryIndex {
  return toCategoryIndex(input) ?? 0;
}

export function categoryDef(input: unknown): CategoryDef {
  return CATEGORIES[clampCategory(input)];
}

export function categoryLabel(input: unknown): string {
  return categoryDef(input).label;
}

export function categoryColor(input: unknown): string {
  return categoryDef(input).color;
}

/** Nearest level word for an average-risk score in [0,4]. */
export function nearestLevelWord(averageRisk: number): string {
  if (!Number.isFinite(averageRisk)) return 'Low';
  const clamped = Math.min(4, Math.max(0, averageRisk));
  return CATEGORIES[Math.round(clamped)].label;
}
