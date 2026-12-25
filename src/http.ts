export type FetchFn = (input: Request) => Promise<Response>;

export interface RetryOptions {
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onWait?: (ms: number, attempt: number) => void;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** How long to wait after a 429, from Retry-After (seconds or HTTP date) or RateLimit-Reset. */
export function retryDelayMs(res: Response, attempt: number, now: number): number {
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  const reset = Number(res.headers.get("ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now);
  return Math.min(1000 * 2 ** attempt, 10_000);
}

/** Wrap fetch so 429 responses wait and retry (the API allows 10 req / 10 s per token). */
export function withRateLimitRetry(fetchFn: FetchFn, opts: RetryOptions = {}): FetchFn {
  const { maxRetries = 5, sleep = defaultSleep, now = Date.now, onWait } = opts;
  return async (request) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchFn(request.clone());
      if (res.status !== 429 || attempt >= maxRetries) return res;
      const ms = retryDelayMs(res, attempt, now());
      onWait?.(ms, attempt + 1);
      await sleep(ms);
    }
  };
}
