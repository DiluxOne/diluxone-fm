// A throwaway PostgreSQL for the tests (#594): PGlite in process, one fresh database per call, never a shared one.
// The first call migrates a template once per test file (process); every database after starts as a copy of it.
import { PGlite } from "@electric-sql/pglite";
import { migrate, NUMERIC_TYPES, pgliteDb, type Db } from "../../controller/store/db.ts";
import { Storage, type StorageOptions } from "../../controller/storage.ts";

const parsers = { [NUMERIC_TYPES.int8]: Number, [NUMERIC_TYPES.numeric]: Number };

// An empty database, no migration applied.
export function freshDb(): Db {
  return pgliteDb(new PGlite({ parsers }) as any, "pglite");
}

let template: Promise<Blob> | null = null;
function migratedTemplate(): Promise<Blob> {
  template ??= (async () => {
    const pg = new PGlite({ parsers });
    await migrate(pgliteDb(pg as any));
    const blob = await pg.dumpDataDir("none");
    await pg.close();
    return blob;
  })();
  return template;
}

// A database with every migration applied.
export async function openTestDb(): Promise<Db> {
  const pg = new PGlite({ parsers, loadDataDir: await migratedTemplate() });
  const db = pgliteDb(pg as any, "pglite");
  await migrate(db); // a no-op on the template's copy: it holds every migration
  return db;
}

// The radio's Storage over a fresh database (the station mar-de-ajo unless named). Close it with storage.close().
export async function openTestStorage(station?: string, o: StorageOptions = {}): Promise<Storage> {
  return Storage.fromDb(await openTestDb(), station, o);
}
