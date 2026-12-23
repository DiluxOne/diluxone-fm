// The connection to the records' PostgreSQL (#594). Either FM_DATABASE_URL (a postgres:// URL in secrets.env), or,
// with FM_DATABASE_AUTH=entra, FM_DATABASE_HOST, FM_DATABASE_NAME and FM_DATABASE_USER (the managed identity's role)
// with a Microsoft Entra token from the machine's managed identity as the password, asked again before it expires.
// TLS with certificate checks is required unless the host is the machine itself. The URL, the password and the token
// never reach a log line, an error or the status: describeTarget() keeps the host only.
import pg from "pg";
import { NUMERIC_TYPES, poolDb, type Db, type PoolLike } from "./db.ts";

export const ENTRA_SCOPE = "https://ossrdbms-aad.database.windows.net/.default";
// A token that expires within this is asked for again before the next connection.
export const REFRESH_MS = 5 * 60_000;
export const POOL = { max: 10, connectionTimeoutMillis: 10_000, statementTimeoutMs: 15_000 } as const;

export type AccessToken = { token: string; expiresOnTimestamp: number };
export type TokenCredential = { getToken(scope: string | string[]): Promise<AccessToken | null> };
type Env = Record<string, string | undefined>;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
export const isLoopback = (host: string) => LOOPBACK.has(host.toLowerCase());

export class DatabaseConfigError extends Error {
  code = "config";
}

export type Target = { host: string; port: number; database: string; user: string; password?: string | (() => Promise<string>) };

// The host of a URL or a host name, and nothing else: no user, password, query or path.
export function describeTarget(target: string | { host: string } | undefined | null): string {
  if (!target) return "unknown";
  if (typeof target !== "string") return describeTarget(target.host);
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return new URL(target).hostname || "unknown";
  } catch {
    return "unknown";
  }
  return target.replace(/^.*@/, "").replace(/[/?#:].*$/, "") || "unknown";
}

// Any text with the URL, its password or a token taken out (an error from the driver, before it is logged).
export function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("[redacted]");
  return out.replace(/postgres(ql)?:\/\/[^\s'"]+/gi, (url) => `postgres://${describeTarget(url)}`);
}

// The password function of an Entra connection: the cached token while it has more than REFRESH_MS left.
export function entraPassword(credential: TokenCredential, now: () => number = Date.now): () => Promise<string> {
  let cached: AccessToken | null = null;
  return async () => {
    if (!cached || cached.expiresOnTimestamp - now() <= REFRESH_MS) {
      const token = await credential.getToken(ENTRA_SCOPE);
      if (!token?.token) throw new DatabaseConfigError("the managed identity gave no token");
      cached = token;
    }
    return cached.token;
  };
}

async function defaultCredential(): Promise<TokenCredential> {
  const { DefaultAzureCredential } = await import("@azure/identity");
  return new DefaultAzureCredential();
}

// Where to connect and how to sign in, from the environment; nothing is opened.
export async function databaseTarget(env: Env, o: { credential?: TokenCredential; now?: () => number } = {}): Promise<Target> {
  if (env.FM_DATABASE_AUTH === "entra") {
    const host = env.FM_DATABASE_HOST?.trim();
    const database = env.FM_DATABASE_NAME?.trim();
    const user = env.FM_DATABASE_USER?.trim();
    if (!host || !database || !user) throw new DatabaseConfigError("FM_DATABASE_AUTH=entra needs FM_DATABASE_HOST, FM_DATABASE_NAME and FM_DATABASE_USER");
    return { host, port: Number(env.FM_DATABASE_PORT) || 5432, database, user, password: entraPassword(o.credential ?? (await defaultCredential()), o.now) };
  }
  if (env.FM_DATABASE_AUTH && env.FM_DATABASE_AUTH !== "password") throw new DatabaseConfigError("FM_DATABASE_AUTH: entra, or unset for FM_DATABASE_URL");
  const raw = env.FM_DATABASE_URL?.trim();
  if (!raw) throw new DatabaseConfigError("FM_DATABASE_URL is not set (infra/README.md, \"The records' database\")");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DatabaseConfigError("FM_DATABASE_URL is not a URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new DatabaseConfigError("FM_DATABASE_URL must be a postgres:// URL");
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!url.hostname || !database) throw new DatabaseConfigError(`FM_DATABASE_URL needs a host and a database (${describeTarget(url.hostname)})`);
  return {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port) || 5432,
    database,
    user: decodeURIComponent(url.username),
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

// node-postgres' settings for a target: numbers as numbers, TLS off loopback, the bounds of the pool.
// FM_DATABASE_POOL_MAX (1 to 10, 10 by default) bounds the pool; the E2E stack's one-session server needs 1.
export function poolMax(env: Env): number {
  const n = Number(env.FM_DATABASE_POOL_MAX);
  return Number.isInteger(n) && n >= 1 && n <= POOL.max ? n : POOL.max;
}

export function poolConfig(t: Target, max: number = POOL.max): pg.PoolConfig {
  return {
    host: t.host,
    port: t.port,
    database: t.database,
    user: t.user,
    password: t.password as pg.PoolConfig["password"],
    ssl: isLoopback(t.host) ? false : { rejectUnauthorized: true, servername: t.host },
    max,
    connectionTimeoutMillis: POOL.connectionTimeoutMillis,
    statement_timeout: POOL.statementTimeoutMs,
    application_name: "dilofm",
    types: {
      getTypeParser: ((oid: number, format?: string) =>
        oid === NUMERIC_TYPES.int8 || oid === NUMERIC_TYPES.numeric ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format as any)) as any,
    },
  };
}

export type OpenOptions = { credential?: TokenCredential; now?: () => number; pool?: (config: pg.PoolConfig) => PoolLike & { on?(event: "error", fn: (err: Error) => void): unknown }; log?: (line: string) => void };

// A pool to the environment's database (nothing is connected until the first query).
export async function openDatabase(env: Env, o: OpenOptions = {}): Promise<Db> {
  const target = await databaseTarget(env, o);
  const config = poolConfig(target, poolMax(env));
  const pool = o.pool ? o.pool(config) : new pg.Pool(config);
  const host = describeTarget(target.host);
  const log = o.log ?? ((line: string) => console.error(line));
  // An idle connection the server drops: logged with the host and the code only; the next query opens another.
  pool.on?.("error", (err: Error) => log(JSON.stringify({ database: "connection_lost", host, code: (err as { code?: string }).code || "error" })));
  return poolDb(pool, host);
}
