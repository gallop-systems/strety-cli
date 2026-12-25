import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { SCOPES, type ClientConfig, type StoredTokens } from "./config.js";
import type { FetchFn } from "./http.js";

/** Refresh this long before the stated expiry to avoid racing it. */
const EXPIRY_SKEW_MS = 60_000;

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

export class AuthError extends Error {}

export interface TokenStore {
  load(): Promise<StoredTokens | undefined>;
  save(tokens: StoredTokens): Promise<void>;
}

export async function requestToken(
  client: ClientConfig,
  params: Record<string, string>,
  fetchFn: FetchFn = (r) => fetch(r),
  now = Date.now(),
): Promise<StoredTokens> {
  const body = new URLSearchParams({
    ...params,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });
  const res = await fetchFn(
    new Request(`${client.baseUrl}/api/v1/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
    }),
  );
  if (!res.ok) {
    throw new AuthError(`Token request failed (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as TokenResponse;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? params.refresh_token,
    expiresAt: json.expires_in !== undefined ? now + json.expires_in * 1000 : undefined,
    scope: json.scope,
  };
}

/** Hands out a valid access token, refreshing (and persisting the rotated refresh token) as needed. */
export class TokenManager {
  private inflight?: Promise<StoredTokens>;

  constructor(
    private client: ClientConfig | undefined,
    private store: TokenStore,
    private fetchFn: FetchFn = (r) => fetch(r),
    private now: () => number = Date.now,
  ) {}

  async getAccessToken(): Promise<string> {
    const tokens = await this.store.load();
    if (!tokens) throw new AuthError("Not logged in. Run `strety auth login`.");
    if (tokens.expiresAt !== undefined && tokens.expiresAt - EXPIRY_SKEW_MS <= this.now()) {
      return (await this.refresh()).accessToken;
    }
    return tokens.accessToken;
  }

  /** Refresh once even if several requests ask concurrently (refresh tokens rotate on use). */
  refresh(): Promise<StoredTokens> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<StoredTokens> {
    const tokens = await this.store.load();
    if (!tokens?.refreshToken) throw new AuthError("Session expired. Run `strety auth login`.");
    if (!this.client) throw new AuthError("No client credentials. Run `strety auth setup`.");
    const fresh = await requestToken(
      this.client,
      { grant_type: "refresh_token", refresh_token: tokens.refreshToken },
      this.fetchFn,
      this.now(),
    );
    await this.store.save(fresh);
    return fresh;
  }

  /** fetch wrapper: adds the bearer token and retries once with a refreshed token on 401. */
  authedFetch(inner: FetchFn): FetchFn {
    return async (request) => {
      const withToken = (token: string) => {
        const r = request.clone();
        r.headers.set("Authorization", `Bearer ${token}`);
        return r;
      };
      const res = await inner(withToken(await this.getAccessToken()));
      if (res.status !== 401) return res;
      const tokens = await this.store.load();
      if (!tokens?.refreshToken || !this.client) return res;
      return inner(withToken((await this.refresh()).accessToken));
    };
  }
}

export function authorizeUrl(client: ClientConfig, state: string): string {
  const url = new URL(`${client.baseUrl}/api/v1/oauth/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    scope: SCOPES,
    state,
  }).toString();
  return url.toString();
}

/** Run the authorization-code flow: open the browser, catch the callback, exchange the code. */
export async function login(
  client: ClientConfig,
  openUrl: (url: string) => Promise<unknown>,
  log: (msg: string) => void,
): Promise<StoredTokens> {
  const state = randomBytes(16).toString("hex");
  const redirect = new URL(client.redirectUri);
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", redirect);
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404).end();
        return;
      }
      const finish = (status: number, msg: string, result: () => void) => {
        res.writeHead(status, { "Content-Type": "text/plain" }).end(msg);
        server.close();
        result();
      };
      const error = url.searchParams.get("error");
      if (error) return finish(400, `Authorization failed: ${error}`, () => reject(new AuthError(error)));
      if (url.searchParams.get("state") !== state) {
        return finish(400, "State mismatch.", () => reject(new AuthError("OAuth state mismatch")));
      }
      const c = url.searchParams.get("code");
      if (!c) return finish(400, "Missing code.", () => reject(new AuthError("No code in callback")));
      finish(200, "Strety CLI is authorized. You can close this tab.", () => resolve(c));
    });
    server.on("error", reject);
    // Listen exactly where the registered redirect URI points (e.g. 127.0.0.1:8888).
    server.listen(Number(redirect.port || 80), redirect.hostname.replace(/^\[|\]$/g, ""), () => {
      const url = authorizeUrl(client, state);
      log(`Opening browser to authorize. If it doesn't open, visit:\n${url}`);
      openUrl(url).catch(() => undefined);
    });
    setTimeout(() => {
      server.close();
      reject(new AuthError("Timed out waiting for authorization (5 min)."));
    }, 5 * 60_000).unref();
  });
  return requestToken(client, { grant_type: "authorization_code", code, redirect_uri: client.redirectUri });
}

export async function revoke(client: ClientConfig, token: string): Promise<void> {
  const body = new URLSearchParams({ token, client_id: client.clientId, client_secret: client.clientSecret });
  await fetch(`${client.baseUrl}/api/v1/oauth/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
}
