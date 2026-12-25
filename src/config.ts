import { mkdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const SCOPES = "read write";
export const DEFAULT_BASE_URL = "https://2.strety.com";
export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8888/callback";

export interface ClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  baseUrl: string;
}

/** On-disk shape of client.json. */
interface ClientFile {
  client_id?: string;
  client_secret?: string;
  redirect_uri?: string;
  base_url?: string;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when the access token expires. */
  expiresAt?: number;
  scope?: string;
}

export function configDir(): string {
  if (process.env.STRETY_CONFIG_DIR) return process.env.STRETY_CONFIG_DIR;
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "strety");
}

const clientFile = () => join(configDir(), "client.json");
const tokenFile = () => join(configDir(), "tokens.json");

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

async function writeSecret(file: string, data: unknown): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  // writeFile's mode only applies on create; enforce it for existing files too.
  await chmod(file, 0o600);
}

/** Client settings from client.json, each overridable by an env var. */
export async function loadClientConfig(): Promise<ClientConfig | undefined> {
  const file = (await readJson<ClientFile>(clientFile())) ?? {};
  const env = process.env;
  const clientId = env.STRETY_CLIENT_ID ?? file.client_id;
  const clientSecret = env.STRETY_CLIENT_SECRET ?? file.client_secret;
  if (!clientId || !clientSecret) return undefined;
  return {
    clientId,
    clientSecret,
    redirectUri: env.STRETY_REDIRECT_URI ?? file.redirect_uri ?? DEFAULT_REDIRECT_URI,
    baseUrl: env.STRETY_API_BASE ?? file.base_url ?? DEFAULT_BASE_URL,
  };
}

export const saveClientConfig = (c: ClientConfig) =>
  writeSecret(clientFile(), {
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: c.redirectUri,
    base_url: c.baseUrl,
  } satisfies ClientFile);
export const loadTokens = () => readJson<StoredTokens>(tokenFile());
export const saveTokens = (t: StoredTokens) => writeSecret(tokenFile(), t);
export const clearTokens = () => rm(tokenFile(), { force: true });
