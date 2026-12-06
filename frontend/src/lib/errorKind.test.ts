import { describe, expect, it } from 'vitest';
import { errorKindFor } from './errorKind';

describe('errorKindFor', () => {
  it('maps NETWORK_ERROR to COLD_START only when the health signal was slow', () => {
    expect(errorKindFor({ code: 'NETWORK_ERROR' }, true)).toBe('COLD_START');
    expect(errorKindFor({ code: 'NETWORK_ERROR' }, false)).toBe('CORS_OR_NETWORK');
    expect(errorKindFor({ code: 'NETWORK_ERROR' })).toBe('CORS_OR_NETWORK');
  });

  it('passes first-class codes through', () => {
    expect(errorKindFor({ code: 'COLD_START' })).toBe('COLD_START');
    expect(errorKindFor({ code: 'CORS_OR_NETWORK' })).toBe('CORS_OR_NETWORK');
    expect(errorKindFor({ code: 'WEATHER_RATE_LIMITED' })).toBe('WEATHER_RATE_LIMITED');
  });

  it('keeps WEATHER_RATE_LIMITED even when the request was slow', () => {
    expect(errorKindFor({ code: 'WEATHER_RATE_LIMITED' }, true)).toBe('WEATHER_RATE_LIMITED');
  });

  it('maps everything else to OTHER', () => {
    expect(errorKindFor({ code: 'GEOCODE_NOT_FOUND' })).toBe('OTHER');
    expect(errorKindFor({ code: 'ROUTING_FAILED' }, true)).toBe('OTHER');
    expect(errorKindFor(null)).toBe('OTHER');
    expect(errorKindFor(undefined, true)).toBe('OTHER');
    expect(errorKindFor({})).toBe('OTHER');
  });

  it('accepts a bare code string', () => {
    expect(errorKindFor('NETWORK_ERROR', true)).toBe('COLD_START');
    expect(errorKindFor('NETWORK_ERROR', false)).toBe('CORS_OR_NETWORK');
  });
});
