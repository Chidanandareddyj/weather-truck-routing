import type { ErrorKind } from '../api/client';

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

const PLAIN: Record<string, { title: string; detail: string }> = {
  GEOCODE_NOT_FOUND: {
    title: 'That place could not be found',
    detail: 'Check the spelling of the origin and destination, or pick a suggestion from the list.',
  },
  ROUTING_FAILED: {
    title: 'Routing failed',
    detail: 'We could not find driving routes between those points. Try different start or end places.',
  },
  ROUTES_EXPIRED: {
    title: 'Routes expired',
    detail: 'The saved routes timed out. We will fetch fresh routes automatically.',
  },
  INVALID_INPUT: {
    title: 'Check the form',
    detail: 'One of the values is not valid. Look for the highlighted field and fix it.',
  },
  DEPARTURE_OUT_OF_RANGE: {
    title: 'That departure time is out of range',
    detail: 'Departure must be within the next 14 days so the forecast covers the trip plus 48 hours.',
  },
  WEATHER_RATE_LIMITED: {
    title: 'Weather service is busy',
    detail: 'Weather provider is busy, trying backup…',
  },
  WEATHER_UNAVAILABLE: {
    title: 'Weather data is unavailable',
    detail: 'We could not get forecast weather for that area right now. Please try again shortly.',
  },
  UPSTREAM_TIMEOUT: {
    title: 'Request timed out',
    detail: 'The service took too long to reply. Check your connection and try again.',
  },
  NETWORK_ERROR: {
    title: 'Could not reach the server',
    detail: 'The backend may still be waking up (about 1 minute on the free tier). Wait a moment, then retry.',
  },
  CORS_OR_NETWORK: {
    title: "Can't reach the API from this site",
    detail: 'Check ALLOWED_ORIGINS on the server — the browser could not reach the API (CORS/network).',
  },
  COLD_START: {
    title: 'Server is waking up',
    detail: 'The API responded slowly while starting. Wait a few seconds and retry.',
  },
  NO_ROUTE: {
    title: 'No drivable route',
    detail: 'No drivable route between these places.',
  },
};

export function plainError(code: string, fallback?: string): { title: string; detail: string } {
  return (
    PLAIN[code] ?? {
      title: 'Something went wrong',
      detail: fallback ?? 'Please try again. If it keeps failing, try a different trip.',
    }
  );
}

const KIND_TO_CODE: Record<ErrorKind, string> = {
  CORS_OR_NETWORK: 'CORS_OR_NETWORK',
  COLD_START: 'COLD_START',
  WEATHER_RATE_LIMITED: 'WEATHER_RATE_LIMITED',
  OTHER: 'OTHER',
};

/** Plain-language copy for a classified ErrorKind (see api/client classify fns). */
export function plainErrorForKind(
  kind: ErrorKind,
  fallbackOrOpts?: string | { fallback?: string; weatherFallbackActive?: boolean },
): { title: string; detail: string } {
  const fallback = typeof fallbackOrOpts === 'string' ? fallbackOrOpts : fallbackOrOpts?.fallback;
  // WEATHER_RATE_LIMITED's PLAIN detail is already the backup-provider copy.
  return plainError(KIND_TO_CODE[kind], fallback);
}

export function isRoutesExpired(err: unknown): boolean {
  return err instanceof ApiError && (err.code === 'ROUTES_EXPIRED' || err.status === 410);
}
