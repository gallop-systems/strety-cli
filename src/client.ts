import createClient from "openapi-fetch";
import { DEFAULT_BASE_URL, loadClientConfig, loadTokens, saveTokens } from "./config.js";
import type { paths } from "./generated/strety.js";
import { TokenManager } from "./auth.js";
import { withRateLimitRetry, type FetchFn } from "./http.js";
import type { Method, PathWith } from "./resources.js";

const JSONAPI = "application/vnd.api+json";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`Strety API returned ${status}`);
  }
}

export interface CallOptions {
  pathParams?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface CallResult {
  data: unknown;
  response: Response;
}

export type Api = Awaited<ReturnType<typeof makeApi>>;

export async function makeApi(baseFetch: FetchFn = (r) => fetch(r)) {
  const clientConfig = await loadClientConfig();
  const API_BASE = clientConfig?.baseUrl ?? process.env.STRETY_API_BASE ?? DEFAULT_BASE_URL;
  const tokens = new TokenManager(clientConfig, { load: loadTokens, save: saveTokens });
  const fetchFn = tokens.authedFetch(
    withRateLimitRetry(baseFetch, {
      onWait: (ms, n) => process.stderr.write(`Rate limited; retry ${n} in ${Math.ceil(ms / 1000)}s\n`),
    }),
  );
  const client = createClient<paths>({ baseUrl: API_BASE, fetch: fetchFn, headers: { Accept: JSONAPI } });

  /**
   * One typed entry point for every registry-driven call. Paths are constrained to those
   * the spec defines for the method; per-operation params are built dynamically from CLI flags.
   */
  async function call<M extends Method>(method: M, path: PathWith<M>, opts: CallOptions = {}): Promise<CallResult> {
    const headers = { ...opts.headers, ...(opts.body !== undefined ? { "Content-Type": JSONAPI } : {}) };
    const init = { params: { path: opts.pathParams, query: opts.query }, body: opts.body, headers };
    const { data, error, response } = await client.request(
      method,
      path as never,
      init as never,
    );
    if (!response.ok) throw new ApiError(response.status, error);
    return { data, response };
  }

  /** Escape hatch for paths outside the registry (e.g. `strety api GET /api/v1/me`). */
  async function raw(method: string, path: string, body?: unknown): Promise<CallResult> {
    const headers: Record<string, string> = { Accept: JSONAPI };
    if (body !== undefined) headers["Content-Type"] = JSONAPI;
    const response = await fetchFn(
      new Request(new URL(path, API_BASE), {
        method: method.toUpperCase(),
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await response.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body: return as text */
    }
    if (!response.ok) throw new ApiError(response.status, data);
    return { data, response };
  }

  const me = async () => (await client.GET("/api/v1/me")).data;

  return { call, raw, me };
}
