#!/usr/bin/env node
// `npm run data:import -- <file>` (#504): restores an archive of `data:export` into FM_DATA_DIR (data/dev in
// development), which must be empty or missing; anything else is refused with exit 1. Secrets are set on the new
// host, never taken from the archive. infra/README.md, "Moving Dilo Radio to another host".
import path from "node:path";
import { importData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";
import { Storage } from "../controller/storage.ts";
import { databaseConfigured, describeTarget } from "../controller/store/connect.ts";

// npm runs scripts from the repository: a relative path is the caller's, from where npm was run (INIT_CWD).
// `--no-records` leaves the records out on purpose; without it, no database configured is an error (exit 1).
const args = process.argv.slice(2);
const noRecords = args.includes("--no-records");
const arg = args.find((a) => a !== "--no-records");
const archive = arg && path.resolve(process.env.INIT_CWD || process.cwd(), arg);
if (!archive) {
  console.error("usage: npm run data:import -- <file.tar.gz> [--no-records]");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
// The records (#594): the running station's rows in the database that FM_DATABASE_URL (or FM_DATABASE_AUTH=entra) names, as database/<table>.jsonl entries.
let storage;
if (!noRecords) {
  if (!databaseConfigured(process.env)) {
    console.error(`data:import: no database configured (FM_DATABASE_URL or FM_DATABASE_AUTH=entra): set one, or pass --no-records to leave the records out`);
    process.exit(1);
  }
  try {
    storage = await Storage.connect(process.env);
  } catch (err) {
    console.error(`data:import: database unreachable at ${describeTarget(process.env)}: ${err.code || err.name}`);
    process.exit(1);
  }
} else console.error("data:import: --no-records: the records are left out");
try {
  const { files, records, notes } = await importData(archive, dir, { storage });
  for (const note of notes) console.log(`data:import: ${note}`);
  console.log(`data:import: ${files} file(s) restored into ${dir}`);
  for (const [table, n] of Object.entries(records || {})) console.log(`${table}: ${n}`);
} catch (err) {
  console.error(`data:import: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage?.close();
}
