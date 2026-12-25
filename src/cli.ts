import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Command, Option } from "commander";
import open from "open";
import { AuthError, login, revoke } from "./auth.js";
import { ApiError, makeApi, type Api } from "./client.js";
import {
  DEFAULT_BASE_URL,
  DEFAULT_REDIRECT_URI,
  clearTokens,
  configDir,
  loadClientConfig,
  loadTokens,
  saveClientConfig,
  saveTokens,
} from "./config.js";
import { print } from "./output.js";
import { resources, type ResourceDef } from "./resources.js";

const MAX_PAGE_SIZE = 20;

const collect = (v: string, prev: string[] = []) => [...prev, v];

/** Parse `key=value` pairs; values are JSON when they parse as JSON, else strings. */
export function parsePairs(pairs: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    const i = pair.indexOf("=");
    if (i < 1) throw new Error(`Expected key=value, got "${pair}"`);
    const raw = pair.slice(i + 1);
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      /* plain string */
    }
    out[pair.slice(0, i)] = value;
  }
  return out;
}

async function readAttributes(opts: { data?: string; file?: string; set?: string[] }) {
  let attrs: Record<string, unknown> = {};
  if (opts.file) attrs = JSON.parse(await readFile(opts.file === "-" ? "/dev/stdin" : opts.file, "utf8"));
  if (opts.data) attrs = { ...attrs, ...JSON.parse(opts.data) };
  attrs = { ...attrs, ...parsePairs(opts.set) };
  // Accept a full JSON:API body as well as bare attributes.
  const maybeBody = attrs as { data?: { attributes?: Record<string, unknown> } };
  if (maybeBody.data?.attributes) attrs = maybeBody.data.attributes;
  if (Object.keys(attrs).length === 0) throw new Error("No attributes given. Use --data, --file or --set.");
  return attrs;
}

const tableOf = (cmd: Command): boolean => Boolean(cmd.optsWithGlobals().table);

function addResource(program: Command, name: string, r: ResourceDef, getApi: () => Promise<Api>) {
  const cmd = program.command(name).description(r.description);
  const parentParams = (opts: Record<string, string>): Record<string, string> => {
    if (!r.parent) return {};
    const id = opts[r.parent.flag];
    if (!id) throw new Error(`--${r.parent.flag} <id> is required`);
    return { [r.parent.param]: id };
  };
  const withParent = (c: Command) =>
    r.parent ? c.requiredOption(`--${r.parent.flag} <id>`, `parent ${r.parent.flag} id`) : c;
  const attrOptions = (c: Command) =>
    c
      .option("-d, --data <json>", "attributes as JSON")
      .option("-f, --file <path>", "attributes JSON file (- for stdin)")
      .option("-s, --set <key=value>", "set one attribute (repeatable; JSON values allowed)", collect);

  if (r.list) {
    const path = r.list;
    withParent(cmd.command("list").description(`List ${r.description.toLowerCase()}`))
      .option("--page <n>", "page number", "1")
      .option("--page-size <n>", `page size (max ${MAX_PAGE_SIZE})`, String(MAX_PAGE_SIZE))
      .option("--all", "fetch every page")
      .option("--filter <key=value>", "filter[key]=value (repeatable), e.g. assignee_id=<uuid>", collect)
      .option("--include <list>", "comma-separated related resources to include")
      .option("-q, --query <key=value>", "raw query parameter (repeatable)", collect)
      .action(async (opts, c: Command) => {
        const api = await getApi();
        const query: Record<string, unknown> = { ...parsePairs(opts.query) };
        for (const [k, v] of Object.entries(parsePairs(opts.filter))) {
          query[k === "ids" ? "filter[ids][]" : `filter[${k}]`] = v;
        }
        if (opts.include) query.include = opts.include;
        const size = Math.min(Number(opts.pageSize), MAX_PAGE_SIZE);
        let page = Number(opts.page);
        const all: unknown[] = [];
        let last: { data?: unknown[]; meta?: { total_count?: number } } = {};
        do {
          const { data } = await api.call("get", path, {
            pathParams: parentParams(opts),
            query: { ...query, "page[size]": size, "page[number]": page },
          });
          last = data as typeof last;
          all.push(...(last.data ?? []));
          page++;
        } while (opts.all && (last.data?.length ?? 0) > 0 && all.length < (last.meta?.total_count ?? 0));
        print(opts.all ? { data: all, meta: { total_count: all.length } } : last, tableOf(c));
      });
  }

  if (r.get) {
    const path = r.get;
    withParent(cmd.command("get <id>").description("Get one by id"))
      .option("--include <list>", "comma-separated related resources to include")
      .action(async (id: string, opts, c: Command) => {
        const api = await getApi();
        const { data } = await api.call("get", path, {
          pathParams: { ...parentParams(opts), id },
          query: opts.include ? { include: opts.include } : undefined,
        });
        print(data, tableOf(c));
      });
  }

  if (r.create && r.type) {
    const path = r.create;
    const type = r.type;
    attrOptions(withParent(cmd.command("create").description("Create one")))
      .action(async (opts, c: Command) => {
        const api = await getApi();
        const attributes = await readAttributes(opts);
        const { data } = await api.call("post", path, {
          pathParams: parentParams(opts),
          body: { data: { type, attributes } },
        });
        print(data, tableOf(c));
      });
  }

  if (r.update && r.get && r.type) {
    const [path, getPath, type] = [r.update, r.get, r.type];
    attrOptions(withParent(cmd.command("update <id>").description("Update one (fetches the ETag for If-Match)")))
      .option("--if-match <etag>", "use this ETag instead of fetching the current one")
      .option("--force", "skip the concurrency check (If-Match: *)")
      .action(async (id: string, opts, c: Command) => {
        const api = await getApi();
        const attributes = await readAttributes(opts);
        const pathParams = { ...parentParams(opts), id };
        let etag: string | undefined = opts.force ? "*" : opts.ifMatch;
        if (!etag) {
          const { response } = await api.call("get", getPath, { pathParams });
          etag = response.headers.get("etag") ?? undefined;
          if (!etag) throw new Error("Server sent no ETag; retry with --force to skip the check.");
        }
        const { data } = await api.call("patch", path, {
          pathParams,
          headers: { "If-Match": etag },
          body: { data: { type, id, attributes } },
        });
        print(data, tableOf(c));
      });
  }

  if (r.delete) {
    const path = r.delete;
    withParent(cmd.command("delete <id>").description("Delete one")).action(async (id: string, opts) => {
      const api = await getApi();
      await api.call("delete", path, { pathParams: { ...parentParams(opts), id } });
      print({ deleted: id }, false);
    });
  }

  for (const [actionName, a] of Object.entries(r.actions ?? {})) {
    withParent(cmd.command(`${actionName} <id>`).description(a.description)).action(
      async (id: string, opts, c: Command) => {
        const api = await getApi();
        const pathParams = { ...parentParams(opts), [a.idParam]: id };
        const { data } =
          a.method === "post"
            ? await api.call("post", a.path, { pathParams })
            : await api.call("delete", a.path, { pathParams });
        print(data ?? { ok: true, action: actionName, id }, tableOf(c));
      },
    );
  }
}

async function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export function buildProgram(getApi: () => Promise<Api> = () => makeApi()): Command {
  const program = new Command("strety")
    .description("Command-line client for the Strety API. Prints JSON unless --table is given.")
    .addOption(new Option("--table", "print a table instead of JSON"))
    .showHelpAfterError();

  const auth = program.command("auth").description("Manage authentication");
  auth
    .command("setup")
    .description("Save the OAuth client id/secret of your Strety app")
    .option("--client-id <id>")
    .option("--client-secret <secret>")
    .option("--redirect-uri <uri>", "redirect URI registered on the app", DEFAULT_REDIRECT_URI)
    .option("--base-url <url>", "Strety base URL", DEFAULT_BASE_URL)
    .action(async (opts) => {
      console.error(`Register an app under Strety → Developers → My apps with redirect URI:\n  ${opts.redirectUri}\n`);
      const clientId = opts.clientId ?? (await prompt("Client ID: "));
      const clientSecret = opts.clientSecret ?? (await prompt("Client secret: "));
      if (!clientId || !clientSecret) throw new Error("Client id and secret are required.");
      await saveClientConfig({ clientId, clientSecret, redirectUri: opts.redirectUri, baseUrl: opts.baseUrl });
      console.error(`Saved to ${configDir()}/client.json. Next: strety auth login`);
    });
  auth
    .command("login")
    .description("Authorize in the browser and store tokens")
    .action(async () => {
      const client = await loadClientConfig();
      if (!client) throw new AuthError("No client credentials. Run `strety auth setup` or set STRETY_CLIENT_ID/SECRET.");
      const tokens = await login(client, (u) => open(u), (m) => console.error(m));
      await saveTokens(tokens);
      console.error(`Logged in. Tokens saved to ${configDir()}/tokens.json`);
    });
  auth
    .command("status")
    .description("Show login state")
    .action(async () => {
      const [client, tokens] = await Promise.all([loadClientConfig(), loadTokens()]);
      const status: Record<string, unknown> = {
        configDir: configDir(),
        clientConfigured: Boolean(client),
        redirectUri: client?.redirectUri,
        baseUrl: client?.baseUrl,
        loggedIn: Boolean(tokens),
        scope: tokens?.scope,
        accessTokenExpiresAt: tokens?.expiresAt ? new Date(tokens.expiresAt).toISOString() : undefined,
      };
      if (tokens) {
        try {
          status.me = await (await getApi()).me();
        } catch (err) {
          status.error = err instanceof Error ? err.message : String(err);
        }
      }
      print(status, false);
    });
  auth
    .command("logout")
    .description("Revoke and delete stored tokens")
    .action(async () => {
      const [client, tokens] = await Promise.all([loadClientConfig(), loadTokens()]);
      if (tokens && client) {
        await Promise.allSettled(
          [tokens.refreshToken, tokens.accessToken].filter(Boolean).map((t) => revoke(client, t!)),
        );
      }
      await clearTokens();
      console.error("Logged out.");
    });

  program
    .command("me")
    .description("Show the authenticated person")
    .action(async (_o, c: Command) => print(await (await getApi()).me(), tableOf(c)));

  program
    .command("api <method> <path>")
    .description("Raw request, e.g. `strety api GET /api/v1/me`")
    .option("-d, --data <json>", "request body (full JSON:API document)")
    .action(async (method: string, path: string, opts, c: Command) => {
      const { data } = await (await getApi()).raw(method, path, opts.data ? JSON.parse(opts.data) : undefined);
      print(data, tableOf(c));
    });

  for (const [name, r] of Object.entries(resources)) addResource(program, name, r, getApi);
  return program;
}

export async function main() {
  let apiPromise: Promise<Api> | undefined;
  const program = buildProgram(() => (apiPromise ??= makeApi()));
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof ApiError) {
      console.error(JSON.stringify({ status: err.status, error: err.body }, null, 2));
    } else {
      console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    process.exitCode = 1;
  }
}

