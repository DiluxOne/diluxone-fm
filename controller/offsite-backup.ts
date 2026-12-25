// The off-site backup (#596): the hook storage.backup() calls with each daily copy of the records (one JSON line per
// row, every table, the shared library and security events included). It uploads that copy to the storage's `backups`
// container as db/<argentina-day>.jsonl.gz and settings.json as settings/<argentina-day>.json. The container's
// lifecycle rule (infrastructure) deletes backups after 30 days, which keeps security events within their limit. A
// failure is a `warn` event (offsite_backup_failed, a fixed reason only, never the storage's message) shown on Inicio,
// and never stops the radio: the hook never throws.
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
    let step = "database";
    try {
      await o.blobs.upload(BACKUPS_CONTAINER, `db/${day}.jsonl.gz`, file);
      step = "settings";
      await o.blobs.upload(BACKUPS_CONTAINER, `settings/${day}.json`, o.settingsFile);
    } catch {
      report({ type: "offsite_backup_failed", severity: "warn", details: { reason: `the ${step} copy could not be uploaded`, day } });
    }
  };
}
