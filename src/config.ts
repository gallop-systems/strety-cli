import { mkdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const API_BASE = process.env.STRETY_API_BASE ?? "https://2.strety.com";
export const SCOPES = "read write";
export const REDIRECT_PORT = Number(process.env.STRETY_REDIRECT_PORT ?? 8765);
export const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

export interface ClientConfig {
  clientId: string;
  clientSecret: string;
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

/** Client credentials: env vars win over the stored file. */
export async function loadClientConfig(): Promise<ClientConfig | undefined> {
  const { STRETY_CLIENT_ID: id, STRETY_CLIENT_SECRET: secret } = process.env;
  if (id && secret) return { clientId: id, clientSecret: secret };
  return readJson<ClientConfig>(clientFile());
}

export const saveClientConfig = (c: ClientConfig) => writeSecret(clientFile(), c);
export const loadTokens = () => readJson<StoredTokens>(tokenFile());
export const saveTokens = (t: StoredTokens) => writeSecret(tokenFile(), t);
export const clearTokens = () => rm(tokenFile(), { force: true });
