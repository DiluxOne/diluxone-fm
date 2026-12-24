#!/usr/bin/env node
// `npm run data:migrate-sqlite -- <path to diluxone.db>` (#594): copies every row of the old SQLite records into the
// PostgreSQL database FM_DATABASE_URL names, under FM_STATION_ID (mar-de-ajo), in one transaction; it refuses a
// database that already holds records and never writes the source. It prints `table: n` per table, never a row.
// `--replace` first deletes the running station's rows in the same transaction: what the controller wrote when it
// started on the new database before the old file was moved (infra/README.md, "Moving the old SQLite records").
import { importSqlite } from "../controller/sqlite-import.ts";
import { Storage } from "../controller/storage.ts";
import { describeTarget } from "../controller/store/connect.ts";
import { replaceableRows } from "../controller/store/dump.ts";

const args = process.argv.slice(2);
const replace = args[0] === "--replace";
const file = replace ? args[1] : args[0];
if (!file || args.length > (replace ? 2 : 1)) {
  console.error("usage: npm run data:migrate-sqlite -- [--replace] <path to diluxone.db>");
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
  const counts = await importSqlite(file, storage.db, storage.station, { replace });
  for (const [table, n] of Object.entries(counts)) console.log(`${table}: ${n}`);
} catch (err) {
  console.error(`data:migrate-sqlite: ${err.message}`);
  // --replace is only hinted when it would work: every row is the running station's, as after its first start.
  const rows = !replace && /already holds records/.test(err.message) ? await replaceableRows(storage.db, storage.station).catch(() => null) : null;
  if (rows && rows.own > 0 && rows.other === 0) {
    console.error(
      `data:migrate-sqlite: the database holds ${rows.own} rows of ${storage.station} only; if they are what the controller wrote on its first start, stop fm-round, back up first (npm run data:export) and run it again with --replace to delete them first, in the same transaction`,
    );
  }
  process.exitCode = 1;
} finally {
  await storage.close();
}
