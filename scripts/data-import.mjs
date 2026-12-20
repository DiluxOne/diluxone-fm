#!/usr/bin/env node
// `npm run data:import -- <file>` (#504): restores an archive of `data:export` into FM_DATA_DIR (data/dev in
// development), which must be empty or missing; anything else is refused with exit 1. Secrets are set on the new
// host, never taken from the archive. infra/README.md, "Moving Dilo Radio to another host".
import path from "node:path";
import { importData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";

// npm runs scripts from the repository: a relative path is the caller's, from where npm was run (INIT_CWD).
const arg = process.argv[2];
const archive = arg && path.resolve(process.env.INIT_CWD || process.cwd(), arg);
if (!archive) {
  console.error("usage: npm run data:import -- <file.tar.gz>");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
try {
  const { files } = await importData(archive, dir);
  console.log(`data:import: ${files} file(s) restored into ${dir}`);
} catch (err) {
  console.error(`data:import: ${err.message}`);
  process.exit(1);
}
