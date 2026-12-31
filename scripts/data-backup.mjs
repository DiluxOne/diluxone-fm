#!/usr/bin/env node
// `npm run data:backup -- <short sha>` (#584): the backup infra/deploy.sh takes before it deploys a commit, run as the
// service user with the services' secrets in its environment (the same check as data:export). It exports the data
// volume to a temporary file outside it (an export never writes inside the volume), moves the archive to
// FM_DATA_DIR/backups/pre-<sha>.tar.gz (600) and keeps the newest 5, none older than 14 days. The records (#594) come
// from the database FM_DATABASE_URL (or FM_DATABASE_AUTH=entra) names, as in data:export; with none configured or
// none reachable, it writes nothing and exits 1, so the deploy never goes ahead without its rollback's records. The
// archive keeps only the last 15 days of the records' security events, left out of its dump, so none in it is older
// than 30 days while it exists, and leaves out the daily copies of the records, whose own events would outlive that; the controller's daily job expires these archives too (controller/pre-deploy-backups.ts). Exports leave
// these archives out.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportData } from "../controller/data-archive.ts";
import { dataDir } from "../controller/paths.ts";
import { expirePreDeployBackups, preDeploySecurityCutoff } from "../controller/pre-deploy-backups.ts";
import { Storage } from "../controller/storage.ts";
import { databaseConfigured, describeTarget } from "../controller/store/connect.ts";

const sha = process.argv[2] || "";
if (!/^[0-9a-f]{7,40}$/.test(sha)) {
  console.error("usage: npm run data:backup -- <short sha>");
  process.exit(2);
}
const dir = dataDir(process.env, path.join(import.meta.dirname, "..", "data", "dev"));
const backups = path.join(dir, "backups");
if (!databaseConfigured(process.env)) {
  console.error("data:backup: no database configured (FM_DATABASE_URL or FM_DATABASE_AUTH=entra): no backup written");
  process.exit(1);
}
let storage;
try {
  storage = await Storage.connect(process.env);
} catch (err) {
  console.error(`data:backup: database unreachable at ${describeTarget(process.env)}: ${err.code || err.name}`);
  process.exit(1);
}
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "fm-backup-"));
try {
  const temp = path.join(staging, "backup.tar.gz");
  const { files, bytes } = await exportData(dir, temp, process.env, { storage, securityBefore: preDeploySecurityCutoff(Date.now()) });
  fs.chmodSync(temp, 0o600);
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const target = path.join(backups, `pre-${sha}.tar.gz`);
  // Copied next to its place under a temporary name, then renamed: a reader never sees half an archive.
  const next = path.join(backups, `.pre-${sha}.tar.gz.tmp`);
  fs.copyFileSync(temp, next);
  fs.chmodSync(next, 0o600);
  fs.renameSync(next, target);
  const removed = expirePreDeployBackups(backups, Date.now(), path.basename(target));
  console.log(`data:backup: ${files} file(s), ${bytes} bytes, to backups/pre-${sha}.tar.gz; ${removed} older backup(s) removed`);
} catch (err) {
  fs.rmSync(path.join(backups, `.pre-${sha}.tar.gz.tmp`), { force: true }); // never half an archive left behind
  console.error(`data:backup: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage.close();
  fs.rmSync(staging, { recursive: true, force: true });
}
