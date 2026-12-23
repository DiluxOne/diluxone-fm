#!/usr/bin/env node
// `npm run data:export -- <file>` (#504): one archive (.tar.gz) of the data volume, FM_DATA_DIR (data/dev in
// development), with the records of the running station (FM_STATION_ID) from its PostgreSQL (FM_DATABASE_URL, or
// FM_DATABASE_AUTH=entra) as database/<table>.jsonl, read in one consistent view while the radio writes. It never holds a secret: secret
// files are left out, and a file holding a secret's value stops it with no archive written. infra/README.md, "Moving
// DiloFM to another host".
import path from "node:path";
import { exportData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";
import { openDatabase } from "../controller/store/connect.ts";
import { stationId } from "../controller/store/db.ts";

// npm runs scripts from the repository: a relative path is the caller's, from where npm was run (INIT_CWD).
const arg = process.argv[2];
const archive = arg && path.resolve(process.env.INIT_CWD || process.cwd(), arg);
if (!archive) {
  console.error("usage: npm run data:export -- <file.tar.gz>");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
let db;
try {
  db = await openDatabase(process.env);
  const { files, bytes, rows } = await exportData(dir, archive, process.env, { db, station: stationId(process.env) });
  console.log(`data:export: ${files} file(s), ${bytes} bytes, from ${dir} and ${db.target} to ${archive}`);
  for (const [table, n] of Object.entries(rows || {})) console.log(`data:export: ${table}: ${n}`);
} catch (err) {
  console.error(`data:export: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db?.close();
}
