#!/usr/bin/env node
// `npm run data:backup -- <short sha>` (#584): the backup infra/deploy.sh takes before it deploys a commit, run as the
// service user with the services' secrets in its environment (the same check as data:export). It exports the data
// volume to a temporary file outside it (an export never writes inside the volume), moves the archive to
// FM_DATA_DIR/backups/pre-<sha>.tar.gz (600) and keeps the newest 5, none older than 30 days: the archive holds the
// records' security events, which are kept 30 days at most. Exports leave these archives out.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";

const KEEP = 5;
const MAX_AGE_MS = 30 * 86_400_000;

const sha = process.argv[2] || "";
if (!/^[0-9a-f]{7,40}$/.test(sha)) {
  console.error("usage: npm run data:backup -- <short sha>");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
const backups = path.join(dir, "backups");
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "fm-backup-"));
try {
  const temp = path.join(staging, "backup.tar.gz");
  const { files, bytes } = await exportData(dir, temp, process.env);
  fs.chmodSync(temp, 0o600);
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const target = path.join(backups, `pre-${sha}.tar.gz`);
  // Copied next to its place under a temporary name, then renamed: a reader never sees half an archive.
  const next = path.join(backups, `.pre-${sha}.tar.gz.tmp`);
  fs.copyFileSync(temp, next);
  fs.chmodSync(next, 0o600);
  fs.renameSync(next, target);
  const now = Date.now();
  const kept = fs
    .readdirSync(backups)
    .filter((f) => /^pre-[0-9a-f]{7,40}\.tar\.gz$/.test(f))
    .map((f) => ({ f, at: fs.statSync(path.join(backups, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  let removed = 0;
  for (const [i, { f, at }] of kept.entries()) {
    if (f === path.basename(target)) continue;
    if (i >= KEEP || now - at > MAX_AGE_MS) {
      fs.rmSync(path.join(backups, f), { force: true });
      removed++;
    }
  }
  console.log(`data:backup: ${files} file(s), ${bytes} bytes, to backups/pre-${sha}.tar.gz; ${removed} older backup(s) removed`);
} catch (err) {
  console.error(`data:backup: ${err.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
