import { LexioRateLimitError, LexioNetworkError } from './errors.js';

const BACKOFF_DELAYS_MS = [250, 500, 1000];

export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: Error = new Error('unreachable');

  for (let attempt = 0; attempt <= BACKOFF_DELAYS_MS.length; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;

      if (err instanceof LexioRateLimitError) {
        if (attempt >= BACKOFF_DELAYS_MS.length) break;
        const retryAfterMs = err.retryAfterMs;
        const backoffMs = BACKOFF_DELAYS_MS[attempt];
        await sleep(Math.max(retryAfterMs, backoffMs));
        continue;
      }

      if (err instanceof LexioNetworkError) {
        if (attempt >= BACKOFF_DELAYS_MS.length) break;
        await sleep(BACKOFF_DELAYS_MS[attempt]);
        continue;
      }

      throw err;
    }
  }

  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function retryAfterFromHeaders(headers: Headers): number {
  const value = headers.get('retry-after');
  if (!value) return 0;
  const seconds = parseFloat(value);
  return isNaN(seconds) ? 0 : seconds * 1000;
}
