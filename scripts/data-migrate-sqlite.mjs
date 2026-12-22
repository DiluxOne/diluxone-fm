#!/usr/bin/env node
// `npm run data:migrate-sqlite -- <path to diluxone.db>` (#594): copies every row of the old SQLite records into the
// PostgreSQL database FM_DATABASE_URL names, under FM_STATION_ID (mar-de-ajo), in one transaction; it refuses a
// database that already holds records and never writes the source. It prints `table: n` per table, never a row.
import { importSqlite } from "../controller/sqlite-import.ts";
import { Storage } from "../controller/storage.ts";
import { describeTarget } from "../controller/store/connect.ts";

const file = process.argv[2];
if (!file) {
  console.error("usage: npm run data:migrate-sqlite -- <path to diluxone.db>");
  process.exit(2);
}
let storage;
try {
  storage = await Storage.connect(process.env);
} catch (err) {
  console.error(`database unreachable at ${describeTarget(process.env)}: ${err.code || err.name}`);
  process.exit(1);
}
try {
  const counts = await importSqlite(file, storage.db, storage.station);
  for (const [table, n] of Object.entries(counts)) console.log(`${table}: ${n}`);
} catch (err) {
  console.error(`data:migrate-sqlite: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage.close();
}
