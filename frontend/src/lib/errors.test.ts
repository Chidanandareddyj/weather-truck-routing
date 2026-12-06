import { describe, expect, it } from 'vitest';
import {
  classifyErrorKind,
  classifyNetworkError,
} from '../api/client';
import { ApiError, plainError, plainErrorForKind } from './errors';

describe('classifyNetworkError', () => {
  it('NETWORK_ERROR + health ok-slow => COLD_START', () => {
    expect(classifyNetworkError('NETWORK_ERROR', 'ok-slow')).toBe('COLD_START');
  });
  it('NETWORK_ERROR + health failed => CORS_OR_NETWORK', () => {
    expect(classifyNetworkError('NETWORK_ERROR', 'failed')).toBe('CORS_OR_NETWORK');
  });
  it('NETWORK_ERROR + health ok (fast) => CORS_OR_NETWORK', () => {
    expect(classifyNetworkError('NETWORK_ERROR', 'ok')).toBe('CORS_OR_NETWORK');
  });
  it('WEATHER_RATE_LIMITED code => WEATHER_RATE_LIMITED', () => {
    expect(classifyNetworkError('WEATHER_RATE_LIMITED', 'failed')).toBe('WEATHER_RATE_LIMITED');
    expect(classifyNetworkError('WEATHER_RATE_LIMITED', 'ok-slow')).toBe('WEATHER_RATE_LIMITED');
  });
  it('others => OTHER', () => {
    expect(classifyNetworkError('ROUTES_EXPIRED', 'ok')).toBe('OTHER');
    expect(classifyNetworkError(undefined, 'ok')).toBe('OTHER');
    expect(classifyNetworkError('SOMETHING_ELSE', 'failed')).toBe('OTHER');
  });
});

describe('classifyErrorKind', () => {
  it('maps ApiError NETWORK_ERROR with ok-slow health to COLD_START', () => {
    const err = new ApiError('NETWORK_ERROR', 'Network error', 0);
    expect(classifyErrorKind(err, { healthState: 'ok-slow' })).toBe('COLD_START');
  });
  it('maps ApiError NETWORK_ERROR with failed health to CORS_OR_NETWORK', () => {
    const err = new ApiError('NETWORK_ERROR', 'Network error', 0);
    expect(classifyErrorKind(err, { healthState: 'failed' })).toBe('CORS_OR_NETWORK');
  });
  it('maps ApiError NETWORK_ERROR with no health info to CORS_OR_NETWORK', () => {
    const err = new ApiError('NETWORK_ERROR', 'Network error', 0);
    expect(classifyErrorKind(err)).toBe('CORS_OR_NETWORK');
  });
  it('maps plain objects with a code', () => {
    expect(classifyErrorKind({ code: 'NETWORK_ERROR' }, { healthState: 'ok-slow' })).toBe('COLD_START');
  });
  it('maps WEATHER_RATE_LIMITED ApiError', () => {
    expect(classifyErrorKind(new ApiError('WEATHER_RATE_LIMITED', 'busy', 429))).toBe(
      'WEATHER_RATE_LIMITED',
    );
  });
  it('maps everything else to OTHER', () => {
    expect(classifyErrorKind(new ApiError('INVALID_INPUT', 'bad', 400))).toBe('OTHER');
    expect(classifyErrorKind(new Error('boom'))).toBe('OTHER');
    expect(classifyErrorKind(null)).toBe('OTHER');
    expect(classifyErrorKind(undefined)).toBe('OTHER');
    expect(classifyErrorKind('NETWORK_ERROR')).toBe('OTHER');
  });
});

describe('plainErrorForKind / plainError entries', () => {
  it('CORS_OR_NETWORK copy', () => {
    expect(plainErrorForKind('CORS_OR_NETWORK')).toEqual({
      title: "Can't reach the API from this site",
      detail:
        'Check ALLOWED_ORIGINS on the server — the browser could not reach the API (CORS/network).',
    });
    expect(plainError('CORS_OR_NETWORK').title).toBe("Can't reach the API from this site");
  });
  it('COLD_START copy', () => {
    expect(plainErrorForKind('COLD_START')).toEqual({
      title: 'Server is waking up',
      detail: 'The API responded slowly while starting. Wait a few seconds and retry.',
    });
  });
  it('WEATHER_RATE_LIMITED keeps title, uses backup-provider detail', () => {
    expect(plainErrorForKind('WEATHER_RATE_LIMITED')).toEqual({
      title: 'Weather service is busy',
      detail: 'Weather provider is busy, trying backup…',
    });
    expect(plainError('WEATHER_RATE_LIMITED').detail).toBe('Weather provider is busy, trying backup…');
  });
  it('NO_ROUTE copy', () => {
    expect(plainError('NO_ROUTE')).toEqual({
      title: 'No drivable route',
      detail: 'No drivable route between these places.',
    });
  });
});
