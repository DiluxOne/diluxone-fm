// A throwaway PostgreSQL for the tests (#594): PGlite in process, one fresh database each call, never a shared one.
import { PGlite } from "@electric-sql/pglite";
import { migrate, NUMERIC_TYPES, pgliteDb, type Db } from "../../controller/store/db.ts";

export function freshDb(): Db {
  const pg = new PGlite({ parsers: { [NUMERIC_TYPES.int8]: Number, [NUMERIC_TYPES.numeric]: Number } });
  return pgliteDb(pg as any, "pglite");
}

export async function openTestDb(): Promise<Db> {
  const db = freshDb();
  await migrate(db);
  return db;
}
