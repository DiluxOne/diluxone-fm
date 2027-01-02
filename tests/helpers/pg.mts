// A throwaway PostgreSQL for the tests (@electric-sql/pglite, in process): never a shared database. The first call
// starts one instance per test process and keeps it as a template; every database after it is a clone (a fresh,
// empty PostgreSQL) of about 200 MB. One a test opens is closed once that test ended, its cleanup included, when the
// next one is opened; one opened outside a test, when the test file ends.
import { after, getTestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { wrapDb, type Db } from "../../controller/store/db.ts";
import { DEFAULT_STATION, ensureStation, migrate } from "../../controller/store/migrations.ts";
import { Storage } from "../../controller/storage.ts";

let template: Promise<PGlite> | null = null;
let migrated: Promise<PGlite> | null = null; // the template with every migration applied
const open = new Set<PGlite>();
const ended = new Set<PGlite>(); // the ones whose test is over

// Numbers come back as numbers, like the pool's (controller/store/db.ts PG_TYPES): bigint (20) and numeric (1700).
const parsers = { 20: Number, 1700: Number };

function track(pg: PGlite): PGlite {
  open.add(pg);
  // Only marked here: the test's cleanup may come after this hook and still write (a radio that stops).
  getTestContext()?.after(() => void (open.has(pg) && ended.add(pg)));
  return pg;
}

async function closeEnded() {
  const done = [...ended];
  ended.clear();
  for (const pg of done) {
    open.delete(pg);
    await pg.close().catch(() => {});
  }
}

after(async () => {
  for (const pg of open) await pg.close().catch(() => {});
  open.clear();
  ended.clear();
  for (const t of [template, migrated]) if (t) await (await t).close().catch(() => {});
  template = migrated = null;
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
      ended.delete(pg);
      await pg.close();
    },
  });
}

// An empty PostgreSQL database, with nothing created in it.
export async function openTestDb(): Promise<Db> {
  await closeEnded();
  template ??= PGlite.create({ parsers });
  const pg = track(await (await template).clone());
  return pgliteDb(pg);
}

// A fresh database with every migration applied (a clone of a migrated template: no migration runs per test).
export async function openMigratedDb(): Promise<Db> {
  await closeEnded();
  migrated ??= (async () => {
    const pg = await PGlite.create({ parsers });
    await migrate(pgliteDb(pg));
    open.delete(pg);
    return pg;
  })();
  return pgliteDb(track(await (await migrated).clone()));
}

// The records of `station` on a fresh throwaway database, as Storage.connect gives them to the radio.
export async function openTestStorage(station = DEFAULT_STATION): Promise<Storage> {
  const db = await openMigratedDb();
  await ensureStation(db, station);
  return Storage.fromDb(db, station);
}
