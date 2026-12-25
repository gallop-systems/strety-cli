# strety

A command-line client for the [Strety REST API](https://2.strety.com/api/docs/v1). It prints JSON by default, so Claude Code and scripts can call it from a shell. Add `--table` for a readable view.

Endpoint types are generated from Strety's OpenAPI spec (`spec/openapi.yaml`) with `openapi-typescript`, and every command's path is checked against them at compile time.

## Install

```bash
npm install
npm run build
ln -sf "$PWD/dist/bin.js" ~/.local/bin/strety   # or `npm link` if your global npm prefix is writable
```

Requires Node 20+.

## Setup

1. In Strety, go to **Developers → My apps** and register an app with this redirect URI:

   ```
   http://127.0.0.1:8888/callback
   ```

   The login listener binds to exactly the host, port and path of the configured redirect URI, so another URI works as long as it matches what's registered.

2. Save the app's client id and secret:

   ```bash
   strety auth setup
   ```

   This writes `~/.config/strety/client.json`:

   ```json
   { "client_id": "...", "client_secret": "...", "redirect_uri": "http://127.0.0.1:8888/callback", "base_url": "https://2.strety.com" }
   ```

   Env vars override each key: `STRETY_CLIENT_ID`, `STRETY_CLIENT_SECRET`, `STRETY_REDIRECT_URI`, `STRETY_API_BASE`.

3. Log in. This opens the browser and requests the `read write` scopes:

   ```bash
   strety auth login
   ```

Credentials and tokens live in `~/.config/strety/` (`client.json`, `tokens.json`, mode 0600; `$XDG_CONFIG_HOME` or `$STRETY_CONFIG_DIR` override the location). Access tokens last 2 hours and are refreshed automatically; refresh tokens rotate on every refresh.

```bash
strety auth status    # login state and the authenticated person
strety auth logout    # revoke and delete tokens
```

## Usage

```bash
strety me
strety todos list --filter completed=false --table
strety todos list --all --filter assignee_id=<uuid>
strety todos get <id>
strety todos create --set title="Send proposal" --set due_date=2027-01-15
strety todos update <id> --set completed=true
strety todos delete <id>

strety goals list --include assignee,latest_check_ins
strety goals archive <id>
strety milestones list --goal <goal-id>
strety metric-check-ins create --metric <metric-id> --data '{"value": 42, "date": "2026-12-21"}'
strety issues list --filter archive_status=archived

strety api GET /api/v1/meetings/<id>   # raw request for anything not covered
```

Resources: `todos`, `goals`, `goal-check-ins`, `milestones`, `metrics`, `metric-check-ins`, `issues`, `headlines`, `meetings`, `messages`, `docs`, `doc-folders`, `people`, `projects`, `shoutouts`, `teams`, `reviews`, `roles-charts`, `roles`, `visions`. Each has the subcommands the API supports (`list`, `get`, `create`, `update`, `delete`, plus actions like `archive`/`unarchive`, `backlog`, `deactivate`/`restore`). Run `strety <resource> --help` to see them.

- **Attributes** for `create`/`update` come from `--data '<json>'`, `--file attrs.json` (`-` for stdin) and repeatable `--set key=value` (values parse as JSON when they can, so `--set completed=true` sends a boolean). See the spec for each resource's attribute names.
- **Lists** default to page size 20 (the API maximum). `--all` walks every page. `--filter key=value` becomes `filter[key]=value`; `-q key=value` passes a raw query parameter.
- **Updates** need an `If-Match` header. `update` fetches the resource's current `ETag` first and sends it. A `412` means someone changed it in between: run it again. `--if-match <etag>` uses your own, and `--force` sends `If-Match: *`.
- **Rate limits** (10 requests per 10 s per token): on `429` the CLI waits for `Retry-After` and retries, up to 5 times.
- **Errors** print the API's JSON error body to stderr and exit with code 1.

## Development

```bash
npm test              # vitest
npm run typecheck
npm run spec:update   # re-download the spec and regenerate src/generated/strety.d.ts
```
