// The pre-deploy backups (#584): `npm run data:backup` writes FM_DATA_DIR/backups/pre-<sha>.tar.gz before each deploy.
// They hold the records' security events (handles, channel ids, excerpts), which are kept 30 days at most, backups
// included, so they follow the daily copies' rule (`Storage.backup()`): an archive lives MAX_DAYS at most and keeps
// only the last SECURITY_DAYS of events, pruned inside the export before the archive is written, and carries none of
// the daily copies (`DAILY_COPY` in controller/data-archive.ts), so no event in one is
// older than 30 days while it exists. Expiry runs both in the backup script and in the controller's daily job, so a
// quiet main (no deploy for weeks) never leaves an old archive on disk; the job runs once a day, hence the day left
// between MAX_DAYS and the events' window.
import fs from "node:fs";
import path from "node:path";

const DAY_MS = 86_400_000;
const SECURITY_MAX_DAYS = 30; // SECURITY_MAX_DAYS in controller/storage.ts
export const PRE_DEPLOY_KEEP = 5;
export const PRE_DEPLOY_MAX_DAYS = 14;
export const PRE_DEPLOY_SECURITY_DAYS = SECURITY_MAX_DAYS - PRE_DEPLOY_MAX_DAYS - 1;
const ARCHIVE = /^pre-[0-9a-f]{7,40}\.tar\.gz$/;
const PARTIAL = /^\.pre-[0-9a-f]{7,40}\.tar\.gz\.tmp$/;
const PARTIAL_MAX_MS = 3_600_000; // a write in progress takes seconds; an hour-old temp is a crashed run's

// The time before which a pre-deploy archive taken at `now` keeps no security event.
export function preDeploySecurityCutoff(now: number): number {
  return now - PRE_DEPLOY_SECURITY_DAYS * DAY_MS;
}

// Removes, in `dir`, the pre-deploy archives past the newest PRE_DEPLOY_KEEP or older than PRE_DEPLOY_MAX_DAYS, and
// the temporary files a crashed backup left; `keep` (the archive just written) always stays. Never touches anything
// else (the daily copies are Storage's). Returns how many files went; a missing folder is nothing to do.
export function expirePreDeployBackups(dir: string, now = Date.now(), keep?: string): number {
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  const archives: { f: string; at: number }[] = [];
  for (const f of fs.readdirSync(dir)) {
    const file = path.join(dir, f);
    const st = fs.lstatSync(file);
    if (!st.isFile()) continue;
    if (ARCHIVE.test(f)) archives.push({ f, at: st.mtimeMs });
    else if (PARTIAL.test(f) && now - st.mtimeMs > PARTIAL_MAX_MS) {
      fs.rmSync(file, { force: true });
      removed++;
    }
  }
  archives.sort((a, b) => b.at - a.at);
  for (const [i, { f, at }] of archives.entries()) {
    if (f === keep) continue;
    if (i >= PRE_DEPLOY_KEEP || now - at > PRE_DEPLOY_MAX_DAYS * DAY_MS) {
      fs.rmSync(path.join(dir, f), { force: true });
      removed++;
    }
  }
  return removed;
}
