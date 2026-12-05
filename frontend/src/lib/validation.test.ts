import { describe, expect, it } from 'vitest';
import { validateDeparture, validateInterval, validateLoad, validatePlace, validateTrip } from './validation';
import { toLocalInputValue, nextFullHour } from './time';

describe('validation', () => {
  it('place required', () => {
    expect(validatePlace({ label: '' }, 'Origin')).toBeTruthy();
    expect(validatePlace({ label: 'Chicago', lat: 41.8, lng: -87.6 }, 'Origin')).toBeNull();
  });
  it('load bounds', () => {
    expect(validateLoad(0)).toBeTruthy();
    expect(validateLoad(200001)).toBeTruthy();
    expect(validateLoad(40000)).toBeNull();
    expect(validateLoad(1.5)).toBeTruthy();
    expect(validateLoad(1)).toBeNull();
    expect(validateLoad(200000)).toBeNull();
    expect(validateLoad(Number.NaN)).toBeTruthy();
  });
  it('interval must be 10/25/50', () => {
    expect(validateInterval(10)).toBeNull();
    expect(validateInterval(25)).toBeNull();
    expect(validateInterval(50)).toBeNull();
    expect(validateInterval(7)).toBeTruthy();
    expect(validateInterval(0)).toBeTruthy();
  });
  it('place rejects out-of-range coordinates', () => {
    expect(validatePlace({ label: 'X', lat: 91, lng: 0 }, 'Origin')).toBeTruthy();
    expect(validatePlace({ label: 'X', lat: 0, lng: -181 }, 'Origin')).toBeTruthy();
    expect(validatePlace({ label: '   ' }, 'Origin')).toBeTruthy();
  });
  it('departure window', () => {
    const now = new Date('2026-12-06T12:00:00');
    expect(validateDeparture(toLocalInputValue(new Date('2026-12-01T12:00:00')), now)).toBeTruthy();
    expect(validateDeparture(toLocalInputValue(new Date('2026-12-30T12:00:00')), now)).toBeTruthy();
    expect(validateDeparture(toLocalInputValue(nextFullHour(now)), now)).toBeNull();
  });
  it('trip validation aggregates', () => {
    const errs = validateTrip({
      origin: { label: 'Chicago', lat: 41.8, lng: -87.6 },
      destination: { label: 'Denver', lat: 39.7, lng: -104.9 },
      departureLocal: toLocalInputValue(nextFullHour()),
      loadWeightLb: 40000,
      sampleIntervalMiles: 25,
    });
    expect(errs.origin).toBeUndefined();
    expect(errs.load).toBeUndefined();
  });
});
