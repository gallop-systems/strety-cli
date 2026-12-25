import { describe, expect, it, vi } from "vitest";
import { AuthError, TokenManager } from "../src/auth.js";
import type { StoredTokens } from "../src/config.js";

const client = {
  clientId: "cid",
  clientSecret: "csecret",
  redirectUri: "http://127.0.0.1:8888/callback",
  baseUrl: "https://strety.test",
};

function memoryStore(initial?: StoredTokens) {
  let tokens = initial;
  return { load: vi.fn(async () => tokens), save: vi.fn(async (t: StoredTokens) => void (tokens = t)), get: () => tokens };
}

const tokenResponse = (n: number) =>
  new Response(JSON.stringify({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 7200 }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("TokenManager", () => {
  it("returns the stored token while it is fresh", async () => {
    const store = memoryStore({ accessToken: "a0", refreshToken: "r0", expiresAt: 10_000_000 });
    const fetchFn = vi.fn();
    const tm = new TokenManager(client, store, fetchFn, () => 0);
    expect(await tm.getAccessToken()).toBe("a0");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refreshes an expired token and persists the rotated refresh token", async () => {
    const store = memoryStore({ accessToken: "a0", refreshToken: "r0", expiresAt: 1000 });
    let sent: URLSearchParams | undefined;
    const fetchFn = vi.fn(async (r: Request) => {
      sent = new URLSearchParams(await r.text());
      return tokenResponse(1);
    });
    const tm = new TokenManager(client, store, fetchFn, () => 5000);
    expect(await tm.getAccessToken()).toBe("access-1");
    expect(sent?.get("grant_type")).toBe("refresh_token");
    expect(sent?.get("refresh_token")).toBe("r0");
    expect(sent?.get("client_id")).toBe("cid");
    expect(store.get()).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: 5000 + 7_200_000 });
  });

  it("refreshes shortly before expiry", async () => {
    const store = memoryStore({ accessToken: "a0", refreshToken: "r0", expiresAt: 30_000 });
    const tm = new TokenManager(client, store, async () => tokenResponse(1), () => 0);
    expect(await tm.getAccessToken()).toBe("access-1");
  });

  it("shares one refresh between concurrent callers", async () => {
    const store = memoryStore({ accessToken: "a0", refreshToken: "r0", expiresAt: 0 });
    const fetchFn = vi.fn(async () => tokenResponse(1));
    const tm = new TokenManager(client, store, fetchFn, () => 1);
    await Promise.all([tm.getAccessToken(), tm.getAccessToken(), tm.getAccessToken()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("errors when not logged in", async () => {
    const tm = new TokenManager(client, memoryStore(), vi.fn());
    await expect(tm.getAccessToken()).rejects.toBeInstanceOf(AuthError);
  });

  it("reports a failed refresh", async () => {
    const store = memoryStore({ accessToken: "a0", refreshToken: "r0", expiresAt: 0 });
    const tm = new TokenManager(client, store, async () => new Response("invalid_grant", { status: 400 }), () => 1);
    await expect(tm.getAccessToken()).rejects.toThrow(/400/);
  });

  describe("authedFetch", () => {
    it("adds the bearer token", async () => {
      const store = memoryStore({ accessToken: "a0", refreshToken: "r0" });
      const inner = vi.fn(async (_r: Request) => new Response("{}", { status: 200 }));
      await new TokenManager(client, store, vi.fn()).authedFetch(inner)(new Request("https://x.test/"));
      expect(inner.mock.calls[0]![0].headers.get("authorization")).toBe("Bearer a0");
    });

    it("refreshes and retries once on 401", async () => {
      const store = memoryStore({ accessToken: "a0", refreshToken: "r0" });
      const inner = vi
        .fn(async (_r: Request) => new Response("{}", { status: 200 }))
        .mockResolvedValueOnce(new Response("{}", { status: 401 }));
      const tm = new TokenManager(client, store, async () => tokenResponse(2));
      const out = await tm.authedFetch(inner)(new Request("https://x.test/"));
      expect(out.status).toBe(200);
      expect(inner).toHaveBeenCalledTimes(2);
      expect(inner.mock.calls[1]![0].headers.get("authorization")).toBe("Bearer access-2");
    });

    it("does not loop when the refreshed token is also rejected", async () => {
      const store = memoryStore({ accessToken: "a0", refreshToken: "r0" });
      const inner = vi.fn(async () => new Response("{}", { status: 401 }));
      const tm = new TokenManager(client, store, async () => tokenResponse(2));
      expect((await tm.authedFetch(inner)(new Request("https://x.test/"))).status).toBe(401);
      expect(inner).toHaveBeenCalledTimes(2);
    });
  });
});

describe("login", () => {
  it("listens on the redirect URI's host, port and path, then exchanges the code", async () => {
    const { login } = await import("../src/auth.js");
    const loopback = { ...client, redirectUri: "http://127.0.0.1:18888/strety-cb" };
    const realFetch = globalThis.fetch;
    let tokenBody: URLSearchParams | undefined;
    vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
      const r = new Request(input, init);
      if (r.url.endsWith("/oauth/token")) {
        tokenBody = new URLSearchParams(await r.text());
        return tokenResponse(9);
      }
      return realFetch(r);
    });
    try {
      const tokens = await login(
        loopback,
        async (url) => {
          const u = new URL(url);
          expect(u.searchParams.get("redirect_uri")).toBe(loopback.redirectUri);
          expect(u.searchParams.get("scope")).toBe("read write");
          await realFetch(`http://127.0.0.1:18888/strety-cb?code=abc&state=${u.searchParams.get("state")}`);
        },
        () => {},
      );
      expect(tokens.accessToken).toBe("access-9");
      expect(tokenBody?.get("code")).toBe("abc");
      expect(tokenBody?.get("redirect_uri")).toBe(loopback.redirectUri);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
