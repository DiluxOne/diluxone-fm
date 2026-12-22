// A throwaway PostgreSQL for the tests (@electric-sql/pglite, in process): never a shared database. The first call
// starts one instance per test process and keeps it as a template; every database after it is a clone (a fresh,
// empty PostgreSQL), closed when the test file ends.
import { after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { wrapDb, type Db } from "../../controller/store/db.ts";

let template: Promise<PGlite> | null = null;
const open = new Set<PGlite>();

// Numbers come back as numbers, like the pool's (controller/store/db.ts PG_TYPES): bigint (20) and numeric (1700).
const parsers = { 20: Number, 1700: Number };

function track(pg: PGlite): PGlite {
  open.add(pg);
  return pg;
}

after(async () => {
  for (const pg of open) await pg.close().catch(() => {});
  open.clear();
  if (template) await (await template).close().catch(() => {});
  template = null;
});

type Querier = { query: PGlite["query"]; exec: PGlite["exec"] };
const run = (q: Querier) => async (sql: string, params?: unknown[]) => {
  const r = await q.query<Record<string, any>>(sql, params as any[]);
  return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
};

// Inside a transaction: a nested tx runs on the same one.
function inTx(t: Querier): Db {
  const db: Db = wrapDb({ query: run(t), exec: async (sql) => void (await t.exec(sql)), tx: (fn) => fn(db), close: async () => {} });
  return db;
}

// The Db interface (controller/store/db.ts) over a PGlite instance.
export function pgliteDb(pg: PGlite): Db {
  return wrapDb({
    query: run(pg),
    exec: async (sql) => void (await pg.exec(sql)),
    tx: (fn) => pg.transaction(async (t) => fn(inTx(t))),
    close: async () => {
      open.delete(pg);
      await pg.close();
    },
  });
}

// An empty PostgreSQL database, with nothing created in it.
export async function openTestDb(): Promise<Db> {
  template ??= PGlite.create({ parsers });
  const pg = track(await (await template).clone());
  return pgliteDb(pg);
}
