import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearTokens, loadClientConfig, loadTokens, saveClientConfig, saveTokens } from "../src/config.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "strety-"));
  vi.stubEnv("STRETY_CONFIG_DIR", dir);
  for (const k of ["STRETY_CLIENT_ID", "STRETY_CLIENT_SECRET", "STRETY_REDIRECT_URI", "STRETY_API_BASE"]) vi.stubEnv(k, undefined);
});
afterEach(() => vi.unstubAllEnvs());

it("stores tokens with 0600 permissions", async () => {
  await saveTokens({ accessToken: "a", refreshToken: "r" });
  expect((await stat(join(dir, "tokens.json"))).mode & 0o777).toBe(0o600);
  expect(await loadTokens()).toEqual({ accessToken: "a", refreshToken: "r" });
  await clearTokens();
  expect(await loadTokens()).toBeUndefined();
});

it("reads snake_case client.json, with env overrides", async () => {
  await writeFile(
    join(dir, "client.json"),
    JSON.stringify({ client_id: "id", client_secret: "s", redirect_uri: "http://127.0.0.1:9999/cb", base_url: "https://x.test" }),
  );
  expect(await loadClientConfig()).toEqual({
    clientId: "id",
    clientSecret: "s",
    redirectUri: "http://127.0.0.1:9999/cb",
    baseUrl: "https://x.test",
  });
  vi.stubEnv("STRETY_CLIENT_ID", "env-id");
  expect((await loadClientConfig())?.clientId).toBe("env-id");
});

it("defaults the redirect URI and writes the same file shape it reads", async () => {
  await writeFile(join(dir, "client.json"), JSON.stringify({ client_id: "id", client_secret: "s" }));
  expect((await loadClientConfig())?.redirectUri).toBe("http://127.0.0.1:8888/callback");
  const c = { clientId: "a", clientSecret: "b", redirectUri: "http://127.0.0.1:1/c", baseUrl: "https://y.test" };
  await saveClientConfig(c);
  expect((await stat(join(dir, "client.json"))).mode & 0o777).toBe(0o600);
  expect(await loadClientConfig()).toEqual(c);
});
