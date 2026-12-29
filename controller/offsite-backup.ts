// The off-site backup (#596): the hook storage.backup() calls with each daily copy of the records (one JSON line per
// row). It uploads that copy without its security_events to the storage's `backups` container as
// db/<argentina-day>.jsonl.gz, and the station's settings (station_settings since #597, or a settings.json) as settings/<argentina-day>.json. The container's lifecycle rule
// (infrastructure) deletes backups 30 days after their upload, so a security event (a handle, a channel id, an
// excerpt; 30 days at most) in one would outlive its limit: they never leave the machine, and a restore from the
// off-site copy starts with an empty security log. For the same reason the settings copy leaves out the blocklist's
// handles and channel ids (moderation.blockedAuthors, blockedSince, blockedChannels, blockedChannelsSince, emptied):
// a block lasts up to 30 days, and its id would live 30 more in each day's blob. A restore from it starts with no
// blocked channel; the blocked words and the rest of the settings are kept as they are. A failure is a `warn` event (offsite_backup_failed, a fixed reason only, never the storage's message) shown on Inicio,
// and never stops the radio: the hook never throws.
import fs from "node:fs";
import zlib from "node:zlib";
import { BACKUPS_CONTAINER, type BlobStore } from "./blob-store.ts";
import { recordSecurityEvent } from "./store/events.ts";
import type { SecurityInput } from "./security.ts";
import { argentinaDate } from "./usage.ts";

export type OffsiteOptions = {
  blobs: BlobStore;
  // The station's settings document (#597, read from the store), or the older settings.json.
  settings?: () => unknown;
  settingsFile?: string;
  now?: () => number;
  report?: (e: SecurityInput) => void;
};

export function offsiteUpload(o: OffsiteOptions): (file: string) => Promise<void> {
  const now = o.now ?? Date.now;
  const report = o.report ?? recordSecurityEvent;
  return async (file: string) => {
    const day = argentinaDate(now());
    const offsite = `${file}.offsite.tmp`;
    const settings = `${file}.settings.tmp`;
    let step = "database";
    try {
      writeWithoutSecurity(file, offsite);
      await o.blobs.upload(BACKUPS_CONTAINER, `db/${day}.jsonl.gz`, offsite);
      step = "settings";
      if (o.settings) writeSettingsDocument(o.settings(), settings);
      else writeSettingsWithoutBlocklist(o.settingsFile!, settings);
      await o.blobs.upload(BACKUPS_CONTAINER, `settings/${day}.json`, settings);
    } catch {
      report({ type: "offsite_backup_failed", severity: "warn", details: { reason: `the ${step} copy could not be uploaded`, day } });
    } finally {
      fs.rmSync(offsite, { force: true });
      fs.rmSync(settings, { force: true });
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

// settings.json with the blocklist's handles and channel ids emptied, written to `to` (mode 600, removed after the
// upload); the local file is never touched.
export function writeSettingsWithoutBlocklist(from: string, to: string): void {
  writeSettingsDocument(JSON.parse(fs.readFileSync(from, "utf8")), to);
}

// A settings document with the blocklist's handles and channel ids emptied, written to `to` (mode 600).
export function writeSettingsDocument(doc: unknown, to: string): void {
  const settings = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  const moderation = settings.moderation;
  if (moderation && typeof moderation === "object" && !Array.isArray(moderation)) {
    settings.moderation = { ...moderation, blockedAuthors: [], blockedSince: {}, blockedChannels: [], blockedChannelsSince: {} };
  }
  fs.writeFileSync(to, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
}
