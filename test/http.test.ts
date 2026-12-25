import { describe, expect, it, vi } from "vitest";
import { retryDelayMs, withRateLimitRetry } from "../src/http.js";

const res = (status: number, headers: Record<string, string> = {}) => new Response(status === 204 ? null : "{}", { status, headers });
const req = () => new Request("https://example.test/api/v1/todos", { method: "POST", body: '{"a":1}' });

describe("withRateLimitRetry", () => {
  it("waits Retry-After seconds on 429 and retries", async () => {
    const inner = vi.fn().mockResolvedValueOnce(res(429, { "Retry-After": "3" })).mockResolvedValueOnce(res(200));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const out = await withRateLimitRetry(inner, { sleep })(req());
    expect(out.status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it("resends the request body on retry", async () => {
    const bodies: string[] = [];
    const inner = vi.fn(async (r: Request) => {
      bodies.push(await r.text());
      return bodies.length === 1 ? res(429, { "Retry-After": "0" }) : res(201);
    });
    await withRateLimitRetry(inner, { sleep: async () => {} })(req());
    expect(bodies).toEqual(['{"a":1}', '{"a":1}']);
  });

  it("gives up after maxRetries and returns the 429", async () => {
    const inner = vi.fn().mockImplementation(async () => res(429, { "Retry-After": "1" }));
    const out = await withRateLimitRetry(inner, { maxRetries: 2, sleep: async () => {} })(req());
    expect(out.status).toBe(429);
    expect(inner).toHaveBeenCalledTimes(3);
  });

  it("does not retry other statuses", async () => {
    const inner = vi.fn().mockResolvedValue(res(500));
    const sleep = vi.fn();
    expect((await withRateLimitRetry(inner, { sleep })(req())).status).toBe(500);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe("retryDelayMs", () => {
  it("falls back to RateLimit-Reset, then exponential backoff", () => {
    expect(retryDelayMs(res(429, { "RateLimit-Reset": "105" }), 0, 100_000)).toBe(5000);
    expect(retryDelayMs(res(429), 2, 0)).toBe(4000);
  });
  it("accepts an HTTP-date Retry-After", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(retryDelayMs(res(429, { "Retry-After": "Thu, 01 Jan 2026 00:00:07 GMT" }), 0, now)).toBe(7000);
  });
});
