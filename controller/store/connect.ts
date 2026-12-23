// Where the records live (#594): the PostgreSQL that FM_DATABASE_URL names (a postgres:// URL, in secrets.env), or,
// with FM_DATABASE_AUTH=entra, FM_DATABASE_HOST, FM_DATABASE_NAME and FM_DATABASE_USER (the managed identity's role)
// with a Microsoft Entra token from the machine's managed identity as the password, cached and asked again before it
// expires. TLS with the certificate checked is required off loopback. The URL holds a password and the token is one:
// no log line, error, status or event ever carries them; describeTarget() names the host only.
import pg from "pg";
import { PG_TYPES, poolDb, type Db } from "./db.ts";
import { DEFAULT_STATION, checkStationId } from "./migrations.ts";

type Env = Record<string, string | undefined>;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
// A bounded pool: a lost database never piles connections up, and no statement holds one forever.
const POOL = { max: 10, connectionTimeoutMillis: 10_000, statement_timeout: 15_000, idleTimeoutMillis: 30_000 };

// FM_DATABASE_POOL_MAX: the pool's size, 1 to 50 (10 by default).
export function poolMax(env: Env): number {
  const n = Number(env.FM_DATABASE_POOL_MAX);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : POOL.max;
}

export type Target = { host: string; port: number; database: string };
// What a token comes from: DefaultAzureCredential (@azure/identity) on the machine, a fake in the tests.
export type TokenCredential = { getToken(scopes: string | string[]): Promise<{ token: string; expiresOnTimestamp: number } | null> };
export type ConnectOptions = { credential?: TokenCredential; now?: () => number };
export const ENTRA_SCOPE = "https://ossrdbms-aad.database.windows.net/.default";
const REFRESH_BEFORE_MS = 5 * 60_000;

function auth(env: Env): "password" | "entra" {
  const a = env.FM_DATABASE_AUTH || "password";
  if (a !== "password" && a !== "entra") throw new Error("FM_DATABASE_AUTH: password (FM_DATABASE_URL) or entra");
  return a;
}

// "host" or "host:port" (FM_DATABASE_HOST).
function hostPort(value: string): { host: string; port: number } {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(value);
  if (!m) throw new Error("FM_DATABASE_HOST: a host name, optionally with :port");
  return { host: m[1], port: Number(m[2]) || 5432 };
}

function required(env: Env, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`no database: FM_DATABASE_AUTH=entra needs ${name}`);
  return v;
}

export function stationId(env: Env): string {
  return checkStationId(env.FM_STATION_ID || DEFAULT_STATION);
}

// The host (and port and database) the configuration points at, never the user, password, query or token. Throws
// when there is no database configured.
export function databaseTarget(env: Env): Target {
  if (auth(env) === "entra") return { ...hostPort(required(env, "FM_DATABASE_HOST")), database: required(env, "FM_DATABASE_NAME") };
  if (!env.FM_DATABASE_URL) throw new Error("no database: set FM_DATABASE_URL (a postgres:// URL) in the environment");
  let url: URL;
  try {
    url = new URL(env.FM_DATABASE_URL);
  } catch {
    throw new Error("FM_DATABASE_URL is not a URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new Error("FM_DATABASE_URL: not a postgres:// URL");
  return { host: url.hostname || "localhost", port: Number(url.port) || 5432, database: decodeURIComponent(url.pathname.replace(/^\//, "")) };
}

// Whether a database is configured at all: FM_DATABASE_URL, or FM_DATABASE_AUTH=entra (whose own variables
// databaseTarget() checks when it connects). Every entry point asks this, never FM_DATABASE_URL alone.
export function databaseConfigured(env: Env): boolean {
  return Boolean(env.FM_DATABASE_URL) || env.FM_DATABASE_AUTH === "entra";
}

// "host:port/database": what an error or a log line may say about the database.
export function describeTarget(env: Env): string {
  try {
    const t = databaseTarget(env);
    return `${t.host}:${t.port}/${t.database}`;
  } catch {
    return "(no database configured)";
  }
}

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

// The Entra password: a token for ENTRA_SCOPE, kept until it is within 5 minutes of its expiry, then asked again
// (the pool asks for it at every new connection). Calls at once share one request.
export function entraPassword(credential: TokenCredential | undefined, now: () => number = Date.now): () => Promise<string> {
  let cached: { token: string; expires: number } | null = null;
  let pending: Promise<string> | null = null;
  const source = async (): Promise<TokenCredential> => {
    if (credential) return credential;
    const { DefaultAzureCredential } = await import("@azure/identity");
    credential = new DefaultAzureCredential() as unknown as TokenCredential;
    return credential;
  };
  return async () => {
    if (cached && cached.expires - now() > REFRESH_BEFORE_MS) return cached.token;
    pending ??= (async () => {
      try {
        const t = await (await source()).getToken(ENTRA_SCOPE);
        if (!t?.token) throw new Error("the managed identity gave no token");
        cached = { token: t.token, expires: t.expiresOnTimestamp };
        return t.token;
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}

// The pool's configuration: the URL's parts (or Entra's host, database, user and token), TLS required (certificate
// checked) unless the host is loopback.
export function poolConfig(env: Env, o: ConnectOptions = {}): pg.PoolConfig {
  const target = databaseTarget(env);
  const common = { ...POOL, max: poolMax(env), host: target.host, port: target.port, database: target.database, ssl: isLoopback(target.host) ? false : { rejectUnauthorized: true }, types: PG_TYPES };
  if (auth(env) === "entra") return { ...common, user: required(env, "FM_DATABASE_USER"), password: entraPassword(o.credential, o.now) };
  const url = new URL(env.FM_DATABASE_URL!);
  return { ...common, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
}

// The Db over a new pool. Nothing connects until the first query.
export function openDatabase(env: Env, o: ConnectOptions = {}): Db {
  const pool = new pg.Pool(poolConfig(env, o));
  // An idle client's error (the server restarted) must never crash the radio: the pool drops it and opens another.
  pool.on("error", (err) => console.error(JSON.stringify({ database_error: (err as { code?: string }).code || err.name })));
  return poolDb(pool);
}
