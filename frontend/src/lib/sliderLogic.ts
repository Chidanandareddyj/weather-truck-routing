export const SLIDER_MIN = 0;
export const SLIDER_MAX = 48;
export const SLIDER_PAGE_STEP = 6;

export function clampHour(h: number): number {
  if (!Number.isFinite(h)) return 0;
  return Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, Math.round(h)));
}

export type SliderKeyAction = 'increment' | 'decrement' | 'pageUp' | 'pageDown' | 'home' | 'end' | null;

/** Map a keyboard key to a slider action (native range already handles arrows/Home/End). */
export function sliderKeyAction(key: string): SliderKeyAction {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return 'increment';
    case 'ArrowLeft':
    case 'ArrowDown':
      return 'decrement';
    case 'PageUp':
      return 'pageUp';
    case 'PageDown':
      return 'pageDown';
    case 'Home':
      return 'home';
    case 'End':
      return 'end';
    default:
      return null;
  }
}

export function applySliderKey(current: number, key: string): number {
  const a = sliderKeyAction(key);
  if (!a) return clampHour(current);
  switch (a) {
    case 'increment': return clampHour(current + 1);
    case 'decrement': return clampHour(current - 1);
    case 'pageUp': return clampHour(current + SLIDER_PAGE_STEP);
    case 'pageDown': return clampHour(current - SLIDER_PAGE_STEP);
    case 'home': return SLIDER_MIN;
    case 'end': return SLIDER_MAX;
  }
}

export function nextPlayHour(current: number): number {
  const n = clampHour(current) + 1;
  return n > SLIDER_MAX ? SLIDER_MIN : n;
}

/** Performance stats for ?perf=1 readout. */
export function computeP95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}
