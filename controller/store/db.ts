// The PostgreSQL database behind the records. All SQL lives in controller/store/*: the repositories talk to a `Db`,
// built from a node-postgres pool in the radio (controller/store/connect.ts) or from PGlite in process in the tests,
// so the same SQL runs on both. Numbers come back as numbers (bigint and numeric included: ids, epoch ms and sums all
// fit a double), jsonb as parsed values.
import { MIGRATIONS } from "./migrations.ts";

export type Row = Record<string, any>;
export type Result = { rows: Row[]; rowCount: number };

export interface Db {
  // The host it talks to, never a user, password or token (controller/store/connect.ts describeTarget).
  readonly target: string;
  query(sql: string, params?: unknown[]): Promise<Result>;
  one<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  many<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  // Several statements, no parameters (the migrations).
  exec(sql: string): Promise<void>;
  // One transaction on one connection: committed when fn resolves, rolled back when it throws.
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// PostgreSQL's type ids that come back as text by default and are numbers here.
export const NUMERIC_TYPES = { int8: 20, numeric: 1700 } as const;

type Querier = { query(sql: string, params?: unknown[]): Promise<Result>; exec(sql: string): Promise<void> };

function build(target: string, q: Querier, tx: Db["tx"], close: () => Promise<void>): Db {
  return {
    target,
    query: (sql, params) => q.query(sql, params),
    one: async (sql, params) => (await q.query(sql, params)).rows[0] as any,
    many: async (sql, params) => (await q.query(sql, params)).rows as any[],
    exec: (sql) => q.exec(sql),
    tx,
    close,
  };
}

// A node-postgres pool (or anything shaped like one: pg.Pool's query and connect).
export type PoolLike = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }>;
  connect(): Promise<{ query(sql: string, params?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }>; release(err?: unknown): void }>;
  end(): Promise<void>;
};

const fromPg = (r: { rows: Row[]; rowCount: number | null }): Result => ({ rows: r.rows, rowCount: r.rowCount ?? 0 });

export function poolDb(pool: PoolLike, target: string): Db {
  const tx: Db["tx"] = async (fn) => {
    const client = await pool.connect();
    const inner: Querier = {
      query: async (sql, params) => fromPg(await client.query(sql, params)),
      exec: async (sql) => void (await client.query(sql)),
    };
    const nested: Db["tx"] = (f) => f(build(target, inner, nested, async () => {}));
    try {
      await client.query("BEGIN");
      const out = await fn(build(target, inner, nested, async () => {}));
      await client.query("COMMIT");
      client.release();
      return out;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
        client.release();
      } catch (e) {
        client.release(e); // a broken connection leaves the pool
      }
      throw err;
    }
  };
  return build(
    target,
    { query: async (sql, params) => fromPg(await pool.query(sql, params)), exec: async (sql) => void (await pool.query(sql)) },
    tx,
    () => pool.end(),
  );
}

// PGlite (in process, the tests and the one-off tools): its query, exec and transaction.
export type PgliteLike = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
  transaction<T>(fn: (t: { query: PgliteLike["query"]; exec: PgliteLike["exec"] }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

function pgliteQuerier(p: { query: PgliteLike["query"]; exec: PgliteLike["exec"] }): Querier {
  return {
    query: async (sql, params) => {
      const r = await p.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    exec: async (sql) => void (await p.exec(sql)),
  };
}

export function pgliteDb(pg: PgliteLike, target = "pglite"): Db {
  const tx: Db["tx"] = (fn) =>
    pg.transaction(async (t) => {
      const inner = pgliteQuerier(t);
      const nested: Db["tx"] = (f) => f(build(target, inner, nested, async () => {}));
      return fn(build(target, inner, nested, async () => {}));
    });
  return build(target, pgliteQuerier(pg), tx, () => pg.close());
}

// Applies every migration not yet in schema_migrations, in order, each in its own transaction under an advisory
// lock (two processes starting at once never apply one twice). Returns the versions it applied.
export const MIGRATION_LOCK = 594_001;
export async function migrate(db: Db, now = Date.now): Promise<number[]> {
  await db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at bigint NOT NULL)");
  const applied: number[] = [];
  for (let i = 0; i < MIGRATIONS.length; i++) {
    const version = i + 1;
    const done = await db.tx(async (t) => {
      await t.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
      if (await t.one("SELECT 1 FROM schema_migrations WHERE version = $1", [version])) return false;
      await t.exec(MIGRATIONS[i]);
      await t.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [version, now()]);
      return true;
    });
    if (done) applied.push(version);
  }
  return applied;
}

export async function version(db: Db): Promise<number> {
  const row = await db.one<{ v: number | null }>("SELECT MAX(version) AS v FROM schema_migrations");
  return row?.v ?? 0;
}

// The station a radio's rows belong to: its id names it in every row (FM_STATION_ID, `mar-de-ajo` by default).
export const DEFAULT_STATION = "mar-de-ajo";
export const STATION_ID = /^[a-z0-9-]{1,40}$/;
export function stationId(env: Record<string, string | undefined>): string {
  const id = env.FM_STATION_ID?.trim() || DEFAULT_STATION;
  if (!STATION_ID.test(id)) throw new RangeError("FM_STATION_ID: 1 to 40 lowercase letters, digits or dashes");
  return id;
}

// A station that is not in `stations` yet is added with its id as its name, so a second radio needs no manual step.
export async function ensureStation(db: Db, id: string, now = Date.now()): Promise<void> {
  if (!STATION_ID.test(id)) throw new RangeError("station: 1 to 40 lowercase letters, digits or dashes");
  await db.query("INSERT INTO stations (id, name, created_at) VALUES ($1, $1, $2) ON CONFLICT (id) DO NOTHING", [id, now]);
}

// The database's size in bytes.
export async function sizeOnDisk(db: Db): Promise<number> {
  const row = await db.one<{ n: number }>("SELECT pg_database_size(current_database()) AS n");
  return Number(row?.n ?? 0);
}
