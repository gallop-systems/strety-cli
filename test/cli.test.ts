import { expect, it, vi } from "vitest";
import { buildProgram, parsePairs } from "../src/cli.js";
import type { Api } from "../src/client.js";

it("update fetches the ETag and sends it as If-Match", async () => {
  const call = vi.fn(async (method: string) => ({
    data: method === "patch" ? { data: { id: "t1" } } : {},
    response: new Response(null, { headers: { ETag: '"v7"' } }),
  }));
  const api = { call, raw: vi.fn(), me: vi.fn() } as unknown as Api;
  vi.spyOn(console, "log").mockImplementation(() => {});
  await buildProgram(async () => api).parseAsync(["node", "strety", "todos", "update", "t1", "--set", "completed=true"]);
  expect(call).toHaveBeenNthCalledWith(1, "get", "/api/v1/todos/{id}", { pathParams: { id: "t1" } });
  expect(call).toHaveBeenNthCalledWith(2, "patch", "/api/v1/todos/{id}", {
    pathParams: { id: "t1" },
    headers: { "If-Match": '"v7"' },
    body: { data: { type: "todo", id: "t1", attributes: { completed: true } } },
  });
});

it("parsePairs parses JSON values and keeps strings", () => {
  expect(parsePairs(["a=1", "b=hello", "c=null", "d=x=y"])).toEqual({ a: 1, b: "hello", c: null, d: "x=y" });
});
