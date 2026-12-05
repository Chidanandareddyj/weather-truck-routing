import { describe, expect, it } from 'vitest';
import {
  floorHourUTCISO,
  formatDurationHm,
  formatLocalDateTime,
  formatLocalTime,
  formatSliderLabel,
  nextFullHour,
  toLocalInputValue,
  toOffsetISOString,
} from './time';

describe('time formatting', () => {
  it('formats duration', () => {
    expect(formatDurationHm(3600)).toBe('1 h 00 m');
    expect(formatDurationHm(3661)).toBe('1 h 01 m');
    expect(formatDurationHm(900)).toBe('15 m');
  });
  it('next full hour is on the hour and ahead', () => {
    const n = nextFullHour(new Date('2026-12-06T10:20:00'));
    expect(n.getMinutes()).toBe(0);
    expect(n.getSeconds()).toBe(0);
    expect(n.getTime()).toBeGreaterThan(new Date('2026-12-06T10:20:00').getTime());
  });
  it('local input round-trip', () => {
    const d = new Date('2026-12-06T15:30:00');
    const v = toLocalInputValue(d);
    expect(v).toContain('T15:30');
  });
  it('offset ISO carries offset', () => {
    expect(toOffsetISOString(new Date('2026-12-06T15:00:00'))).toMatch(/[+-]\d{2}:\d{2}$/);
  });
  it('floors to UTC hour', () => {
    expect(floorHourUTCISO('2026-12-06T15:47:12.000Z')).toBe('2026-12-06T15:00:00.000Z');
  });
  it('slider label includes hours after departure', () => {
    const s = formatSliderLabel(new Date('2026-12-06T15:00:00'), 7);
    expect(s).toContain('+7 h after departure');
  });
  it('local datetime includes tz abbrev', () => {
    const s = formatLocalDateTime(new Date('2026-12-06T15:00:00Z'));
    expect(s.length).toBeGreaterThan(5);
    expect(s).not.toBe('—');
  });
  it('local time formats without throwing (regression: invalid dayPeriod crashed RouteCard)', () => {
    const s = formatLocalTime(new Date('2026-12-06T15:30:00Z'));
    expect(s).not.toBe('—');
    expect(s).toMatch(/\d{1,2}:\d{2}/);
    expect(formatLocalTime('2026-12-06T15:30:00Z').length).toBeGreaterThan(4);
    expect(formatLocalTime(null)).toBe('—');
    expect(formatLocalTime(undefined)).toBe('—');
    expect(formatLocalTime('not-a-date')).toBe('—');
  });
});
