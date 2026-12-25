// The off-site backup (#596): the hook storage.backup() calls with each daily copy of the records (one JSON line per
// row). It uploads that copy without its security_events to the storage's `backups` container as
// db/<argentina-day>.jsonl.gz, and settings.json as settings/<argentina-day>.json. The container's lifecycle rule
// (infrastructure) deletes backups 30 days after their upload, so a security event (a handle, a channel id, an
// excerpt; 30 days at most) in one would outlive its limit: they never leave the machine, and a restore from the
// off-site copy starts with an empty security log. A failure is a `warn` event (offsite_backup_failed, a fixed reason only, never the storage's message) shown on Inicio,
// and never stops the radio: the hook never throws.
import fs from "node:fs";
import zlib from "node:zlib";
import { BACKUPS_CONTAINER, type BlobStore } from "./blob-store.ts";
import { recordSecurityEvent } from "./store/events.ts";
import type { SecurityInput } from "./security.ts";
import { argentinaDate } from "./usage.ts";

export type OffsiteOptions = {
  blobs: BlobStore;
  settingsFile: string;
  now?: () => number;
  report?: (e: SecurityInput) => void;
};

export function offsiteUpload(o: OffsiteOptions): (file: string) => Promise<void> {
  const now = o.now ?? Date.now;
  const report = o.report ?? recordSecurityEvent;
  return async (file: string) => {
    const day = argentinaDate(now());
    const offsite = `${file}.offsite.tmp`;
    let step = "database";
    try {
      writeWithoutSecurity(file, offsite);
      await o.blobs.upload(BACKUPS_CONTAINER, `db/${day}.jsonl.gz`, offsite);
      step = "settings";
      await o.blobs.upload(BACKUPS_CONTAINER, `settings/${day}.json`, o.settingsFile);
    } catch {
      report({ type: "offsite_backup_failed", severity: "warn", details: { reason: `the ${step} copy could not be uploaded`, day } });
    } finally {
      fs.rmSync(offsite, { force: true });
    }
  };
}

// The backup's lines but those of security_events, gzipped to `to` (mode 600, removed after the upload).
export function writeWithoutSecurity(from: string, to: string): void {
  const kept = zlib
    .gunzipSync(fs.readFileSync(from))
    .toString("utf8")
    .split("\n")
    .filter((line) => line !== "" && (JSON.parse(line) as { table?: unknown }).table !== "security_events");
  fs.writeFileSync(to, zlib.gzipSync(kept.map((l) => l + "\n").join("")), { mode: 0o600 });
}
