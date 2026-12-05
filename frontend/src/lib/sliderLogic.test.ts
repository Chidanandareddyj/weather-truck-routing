import { describe, expect, it } from 'vitest';
import { applySliderKey, clampHour, computeP95, nextPlayHour } from './sliderLogic';

describe('slider keyboard logic', () => {
  it('clamps', () => {
    expect(clampHour(-3)).toBe(0);
    expect(clampHour(99)).toBe(48);
  });
  it('arrows +-1', () => {
    expect(applySliderKey(10, 'ArrowRight')).toBe(11);
    expect(applySliderKey(10, 'ArrowLeft')).toBe(9);
  });
  it('page +-6', () => {
    expect(applySliderKey(10, 'PageUp')).toBe(16);
    expect(applySliderKey(10, 'PageDown')).toBe(4);
  });
  it('home/end', () => {
    expect(applySliderKey(10, 'Home')).toBe(0);
    expect(applySliderKey(10, 'End')).toBe(48);
  });
  it('play loops', () => {
    expect(nextPlayHour(48)).toBe(0);
    expect(nextPlayHour(5)).toBe(6);
  });
  it('p95', () => {
    expect(computeP95([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBe(10);
    expect(computeP95([])).toBe(0);
  });
});
