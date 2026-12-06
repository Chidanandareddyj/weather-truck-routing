// Local error-kind classification for the panel error card.
//
// The API client throws ApiError with code 'NETWORK_ERROR' for any fetch
// failure (CORS, DNS, server asleep, ...). The design/backend work may also
// surface first-class 'CORS_OR_NETWORK' / 'COLD_START' codes via plainError.
// This pure helper normalises all of those so the UI can show the right
// title/detail and retry affordance:
//
//   NETWORK_ERROR + slow-but-reachable health signal -> COLD_START
//   NETWORK_ERROR otherwise                          -> CORS_OR_NETWORK
//   WEATHER_RATE_LIMITED / CORS_OR_NETWORK / COLD_START pass through
//   anything else                                    -> OTHER
//
// "Slow" is supplied by the caller (the trip runner passes "the request had
// already been running >4s when it failed", which is the cold-start smell on
// the free tier). Keeping it a parameter makes this function pure/testable.

export type ErrorKind = 'COLD_START' | 'CORS_OR_NETWORK' | 'WEATHER_RATE_LIMITED' | 'OTHER';

type CodeLike = { code?: unknown } | string | null | undefined;

function codeOf(err: CodeLike): string {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  return typeof err.code === 'string' ? err.code : '';
}

export function errorKindFor(err: CodeLike, coldSlow = false): ErrorKind {
  const code = codeOf(err);
  switch (code) {
    case 'WEATHER_RATE_LIMITED':
      return 'WEATHER_RATE_LIMITED';
    case 'COLD_START':
      return 'COLD_START';
    case 'CORS_OR_NETWORK':
      return 'CORS_OR_NETWORK';
    case 'NETWORK_ERROR':
      return coldSlow ? 'COLD_START' : 'CORS_OR_NETWORK';
    default:
      return 'OTHER';
  }
}

/** Local copy for kinds whose plainError entries may not have landed yet. */
export const ERROR_KIND_COPY: Record<ErrorKind, { title: string; detail: string }> = {
  COLD_START: {
    title: 'Server is waking up',
    detail: 'The backend was still starting (about 1 minute on the free tier). Wait a moment, then retry — your trip details are kept.',
  },
  CORS_OR_NETWORK: {
    title: 'Could not reach the server',
    detail: 'Check your connection (or that the API is allowed from this origin), then retry.',
  },
  WEATHER_RATE_LIMITED: {
    title: 'Weather service is busy',
    detail: 'The free weather service has hit its limit for now. Wait a few minutes and try again.',
  },
  OTHER: {
    title: 'Something went wrong',
    detail: 'Please try again. If it keeps failing, try a different trip.',
  },
};
