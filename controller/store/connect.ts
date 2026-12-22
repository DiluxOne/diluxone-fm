// Where the records live (#594): the PostgreSQL that FM_DATABASE_URL names (a postgres:// URL, in secrets.env). TLS
// with the certificate checked is required off loopback. The URL holds a password: no log line, error, status or
// event ever carries it; describeTarget() names the host only.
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

export function stationId(env: Env): string {
  return checkStationId(env.FM_STATION_ID || DEFAULT_STATION);
}

// The host (and port and database) the configuration points at, never the user, password, query or token. Throws
// when there is no database configured.
export function databaseTarget(env: Env): Target {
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

// The pool's configuration: the URL's parts, TLS required (certificate checked) unless the host is loopback.
export function poolConfig(env: Env): pg.PoolConfig {
  const target = databaseTarget(env);
  const url = new URL(env.FM_DATABASE_URL!);
  return {
    ...POOL,
    max: poolMax(env),
    host: target.host,
    port: target.port,
    database: target.database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: isLoopback(target.host) ? false : { rejectUnauthorized: true },
    types: PG_TYPES,
  };
}

// The Db over a new pool. Nothing connects until the first query.
export function openDatabase(env: Env): Db {
  const pool = new pg.Pool(poolConfig(env));
  // An idle client's error (the server restarted) must never crash the radio: the pool drops it and opens another.
  pool.on("error", (err) => console.error(JSON.stringify({ database_error: (err as { code?: string }).code || err.name })));
  return poolDb(pool);
}
