#!/usr/bin/env node
// `npm run data:export -- <file>` (#504): one archive (.tar.gz) of the data volume, FM_DATA_DIR (data/dev in
// development), with a consistent copy of the database taken while the radio writes. It never holds a secret: secret
// files are left out, and a file holding a secret's value stops it with no archive written. infra/README.md, "Moving
// Dilo Radio to another host".
import path from "node:path";
import { exportData } from "../controller/data-archive.ts";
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
  console.error("usage: npm run data:export -- <file.tar.gz> [--no-records]");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
// The records (#594): the running station's rows in the database that FM_DATABASE_URL (or FM_DATABASE_AUTH=entra) names, as database/<table>.jsonl entries.
let storage;
if (!noRecords) {
  if (!databaseConfigured(process.env)) {
    console.error(`data:export: no database configured (FM_DATABASE_URL or FM_DATABASE_AUTH=entra): set one, or pass --no-records to leave the records out`);
    process.exit(1);
  }
  try {
    storage = await Storage.connect(process.env);
  } catch (err) {
    console.error(`data:export: database unreachable at ${describeTarget(process.env)}: ${err.code || err.name}`);
    process.exit(1);
  }
} else console.error("data:export: --no-records: the records are left out");
try {
  const { files, bytes } = await exportData(dir, archive, process.env, { storage });
  console.log(`data:export: ${files} file(s), ${bytes} bytes, from ${dir} to ${archive}`);
} catch (err) {
  console.error(`data:export: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage?.close();
}
