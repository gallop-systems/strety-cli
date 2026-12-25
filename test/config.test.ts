import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("stores tokens with 0600 permissions", async () => {
  process.env.STRETY_CONFIG_DIR = await mkdtemp(join(tmpdir(), "strety-"));
  const { saveTokens, loadTokens, clearTokens } = await import("../src/config.js");
  await saveTokens({ accessToken: "a", refreshToken: "r" });
  expect((await stat(join(process.env.STRETY_CONFIG_DIR, "tokens.json"))).mode & 0o777).toBe(0o600);
  expect(await loadTokens()).toEqual({ accessToken: "a", refreshToken: "r" });
  await clearTokens();
  expect(await loadTokens()).toBeUndefined();
});
