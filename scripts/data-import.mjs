#!/usr/bin/env node
// `npm run data:import -- <file>` (#504): restores an archive of `data:export` into FM_DATA_DIR (data/dev in
// development), which must be empty or missing, and its records into the PostgreSQL the environment names
// (FM_DATABASE_URL, or FM_DATABASE_AUTH=entra), which must hold no rows; anything else is refused with exit 1. Secrets are set on the new
// host, never taken from the archive. infra/README.md, "Moving DiloFM to another host".
import path from "node:path";
import { importData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";
import { Storage } from "../controller/storage.ts";

// npm runs scripts from the repository: a relative path is the caller's, from where npm was run (INIT_CWD).
const arg = process.argv[2];
const archive = arg && path.resolve(process.env.INIT_CWD || process.cwd(), arg);
if (!archive) {
  console.error("usage: npm run data:import -- <file.tar.gz>");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
let storage;
try {
  // Migrated first, so the tables exist; the station is added when it is new.
  storage = await Storage.connect(process.env);
  const { files, rows, notes } = await importData(archive, dir, { db: storage.db, station: storage.station });
  console.log(`data:import: ${files} file(s) restored into ${dir}`);
  for (const [table, n] of Object.entries(rows || {})) console.log(`data:import: ${table}: ${n}`);
  for (const note of notes) console.log(`data:import: ${note}`);
} catch (err) {
  console.error(`data:import: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage?.close();
}
