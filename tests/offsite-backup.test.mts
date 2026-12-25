// The off-site backup (#596, C5): after the day's local copy of the records, the `backups` container receives that copy
// as db/<argentina-day>.jsonl.gz and settings.json as settings/<argentina-day>.json; a failure is a `warn` event
// (offsite_backup_failed, the reason only) and never stops the radio. The copy holds every table, the shared library
// and security events included.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { memoryBlobStore } from "../controller/blob-store.ts";
import { offsiteUpload } from "../controller/offsite-backup.ts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
import { seedLibrary } from "./helpers/library-db.mts";
import { openTestStorage } from "./helpers/pg.mts";

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-offsite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const NOON = Date.parse("2026-12-24T12:00:00-03:00");

test("C5: a day passing, the backups container receives one database backup and one settings copy for that day", async (t) => {
  const dir = tmp(t);
  const settingsFile = path.join(dir, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ version: 1, library: { minApproved: 6 } }));
  const storage = await openTestStorage();
  await storage.security.record({ at: NOON - 3_600_000, type: "harm", author: "@troll", excerpt: "texto" });
  await seedLibrary(storage.db, path.join(dir, "library"), [libraryTrack("cumbia-tranqui-01", { status: "approved", rating: 5 })]);
  const blobs = memoryBlobStore();
  const reports: unknown[] = [];
  const upload = offsiteUpload({ blobs, settingsFile, now: () => NOON, report: (e) => reports.push(e) });

  const backup = await storage.dailyBackup({ dir: path.join(dir, "backups"), keep: 7, now: NOON, upload });
  assert.ok(backup);
  const container = blobs.containers.get("backups")!;
  assert.deepEqual([...container.keys()].sort(), ["db/2026-12-24.jsonl.gz", "settings/2026-12-24.json"]);
  assert.deepEqual(container.get("db/2026-12-24.jsonl.gz"), fs.readFileSync(backup!.file));
  assert.deepEqual(container.get("settings/2026-12-24.json"), fs.readFileSync(settingsFile));
  // Every table, the library and the security events included.
  const tables = new Set(zlib.gunzipSync(container.get("db/2026-12-24.jsonl.gz")!).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).table));
  for (const table of ["library_tracks", "library_station", "security_events"]) assert.ok(tables.has(table), table);
  assert.deepEqual(reports, []);

  // The same day again: no second copy (the daily one is once a day).
  assert.equal(await storage.dailyBackup({ dir: path.join(dir, "backups"), keep: 7, now: NOON + 3_600_000, upload }), null);
  assert.equal(container.size, 2);
});

test("C5: a failed upload records a warn event with the reason only, and the local backup stands", async (t) => {
  const dir = tmp(t);
  const settingsFile = path.join(dir, "settings.json");
  fs.writeFileSync(settingsFile, "{}");
  const storage = await openTestStorage();
  const blobs = {
    ...memoryBlobStore(),
    async upload() {
      throw new Error("AuthorizationFailure https://secret.blob.core.windows.net/?sig=abc");
    },
  };
  const reports: { type: string; severity: string; details: Record<string, unknown> }[] = [];
  const upload = offsiteUpload({ blobs, settingsFile, now: () => NOON, report: (e) => reports.push(e as never) });
  const backup = await storage.dailyBackup({ dir: path.join(dir, "backups"), keep: 7, now: NOON, upload });
  assert.ok(backup && fs.existsSync(backup.file), "the local copy is kept");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].type, "offsite_backup_failed");
  assert.equal(reports[0].severity, "warn");
  assert.ok(!JSON.stringify(reports[0]).includes("sig="), "never the storage's message");
});
