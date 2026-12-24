// The PostgreSQL database behind the records (#594). All SQL lives in controller/store/*: the repositories speak
// to this small Db interface, built from a pg.Pool in the radio (controller/store/connect.ts) or from an in-process
// PostgreSQL in the tests (tests/helpers/pg.mts), so they run unchanged on both. Every query takes $n parameters.
import pg from "pg";

export type Result = { rows: Record<string, any>[]; rowCount: number };
export type Db = {
  query(sql: string, params?: unknown[]): Promise<Result>;
  one<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  many<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  // Several statements with no parameters (the migrations).
  exec(sql: string): Promise<void>;
  // fn runs in one transaction on one connection: committed when it resolves, rolled back when it throws.
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};
export type DbBase = Pick<Db, "query" | "exec" | "tx" | "close">;

export function wrapDb(base: DbBase): Db {
  return {
    ...base,
    one: async (sql, params) => (await base.query(sql, params)).rows[0] as any,
    many: async (sql, params) => (await base.query(sql, params)).rows as any,
  };
}

// bigint (20) and numeric (1700, what SUM over bigint gives) come back as numbers: ids, times in epoch ms and
// counts all fit in a double.
export const PG_TYPES = {
  getTypeParser(oid: number, format?: any) {
    if (oid === 20 || oid === 1700) return (v: string) => (v === null ? null : Number(v));
    return (pg.types.getTypeParser as any)(oid, format);
  },
};

type Queryable = { query(sql: string, params?: unknown[]): Promise<pg.QueryResult> };
const run = (q: Queryable) => async (sql: string, params?: unknown[]): Promise<Result> => {
  const r = await q.query(sql, params);
  return { rows: r.rows, rowCount: r.rowCount ?? 0 };
};

// The Db over a pool: a transaction takes one client from it for its whole length.
export function poolDb(pool: pg.Pool): Db {
  return wrapDb({
    query: run(pool),
    exec: async (sql) => {
      await pool.query(sql);
    },
    tx: async (fn) => {
      const client = await pool.connect();
      const inner: Db = wrapDb({ query: run(client), exec: async (sql) => void (await client.query(sql)), tx: (f) => f(inner), close: async () => {} });
      try {
        await client.query("BEGIN");
        const out = await fn(inner);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
}

// What a LIKE pattern needs escaped, with ESCAPE '\'.
export const likeText = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// The whole database's size in bytes (every station's).
export async function databaseSize(db: Db): Promise<number> {
  return (await db.one<{ n: number }>("SELECT pg_database_size(current_database()) AS n"))!.n;
}
