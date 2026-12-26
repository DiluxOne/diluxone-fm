// The off-site backup (#596, C5): after the day's local copy of the records, the `backups` container receives that copy
// as db/<argentina-day>.jsonl.gz and settings.json as settings/<argentina-day>.json; a failure is a `warn` event
// (offsite_backup_failed, the reason only) and never stops the radio. The copy holds every table but security_events,
// the shared library included, and the settings copy holds no blocked handle or channel id: the container keeps a blob
// 30 days after its upload, so an event or an id in it would outlive its 30-day limit.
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
  assert.deepEqual(JSON.parse(container.get("settings/2026-12-24.json")!.toString("utf8")), JSON.parse(fs.readFileSync(settingsFile, "utf8")));
  // Every table but security_events, the library included; the rows are the local copy's otherwise.
  const lines = (buf: Buffer) => zlib.gunzipSync(buf).toString("utf8").split("\n").filter(Boolean);
  const remote = lines(container.get("db/2026-12-24.jsonl.gz")!);
  const local = lines(fs.readFileSync(backup!.file));
  const tables = new Set(remote.map((l) => JSON.parse(l).table));
  for (const table of ["library_tracks", "library_station"]) assert.ok(tables.has(table), table);
  assert.deepEqual(remote, local.filter((l) => JSON.parse(l).table !== "security_events"));
  assert.ok(local.some((l) => JSON.parse(l).table === "security_events"), "the local copy keeps them");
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

test("an uploaded copy holds no security event, so none outlives 30 days while its blob lives 30 more", async (t) => {
  const dir = tmp(t);
  const settingsFile = path.join(dir, "settings.json");
  fs.writeFileSync(settingsFile, "{}");
  const storage = await openTestStorage();
  // An event of today and one 16 days old: the local copy (keep 14) holds both; neither may go off-site.
  await storage.security.record({ at: NOON - 3_600_000, type: "harm", author: "@troll", excerpt: "texto" });
  await storage.security.record({ at: NOON - 16 * 86_400_000 + 3_600_000, type: "harm", author: "@viejo", excerpt: "otro" });
  const blobs = memoryBlobStore();
  const upload = offsiteUpload({ blobs, settingsFile, now: () => NOON, report: () => {} });
  const backup = await storage.backup({ dir: path.join(dir, "backups"), keep: 14, at: NOON, upload });
  const remote = zlib.gunzipSync(blobs.containers.get("backups")!.get("db/2026-12-24.jsonl.gz")!).toString("utf8");
  assert.ok(!remote.includes("security_events"));
  assert.ok(!remote.includes("@troll") && !remote.includes("@viejo"));
  assert.ok(zlib.gunzipSync(fs.readFileSync(backup.file)).toString("utf8").includes("@troll"), "the local copy keeps today's");
  // No temporary file is left beside the backups.
  assert.deepEqual(fs.readdirSync(path.join(dir, "backups")).filter((f) => !f.endsWith(".jsonl.gz")), []);
});

test("the uploaded settings copy holds no blocked channel or author, so none outlives its 30-day block in a blob kept 30 more", async (t) => {
  const dir = tmp(t);
  const settingsFile = path.join(dir, "settings.json");
  const settings = {
    version: 1,
    library: { minApproved: 6 },
    moderation: {
      blockedAuthors: ["@troll"],
      blockedSince: { "@troll": NOON },
      blockedChannels: ["UCabcdefghijklmnopqrstuv"],
      blockedChannelsSince: { UCabcdefghijklmnopqrstuv: NOON },
      blockedWords: ["spam"],
      strikesToBlock: 3,
    },
  };
  fs.writeFileSync(settingsFile, JSON.stringify(settings));
  const storage = await openTestStorage();
  const blobs = memoryBlobStore();
  const reports: unknown[] = [];
  const upload = offsiteUpload({ blobs, settingsFile, now: () => NOON, report: (e) => reports.push(e) });
  await storage.backup({ dir: path.join(dir, "backups"), keep: 7, at: NOON, upload });
  const remote = blobs.containers.get("backups")!.get("settings/2026-12-24.json")!.toString("utf8");
  assert.ok(!remote.includes("UCabcdefghijklmnopqrstuv") && !remote.includes("@troll"), "no channel id or handle off the machine");
  const parsed = JSON.parse(remote);
  assert.deepEqual(parsed.moderation, { blockedAuthors: [], blockedSince: {}, blockedChannels: [], blockedChannelsSince: {}, blockedWords: ["spam"], strikesToBlock: 3 });
  assert.deepEqual(parsed.library, settings.library, "the rest of the settings as they are");
  assert.equal(fs.readFileSync(settingsFile, "utf8"), JSON.stringify(settings), "the local file untouched");
  assert.deepEqual(reports, []);
  assert.deepEqual(fs.readdirSync(path.join(dir, "backups")).filter((f) => !f.endsWith(".jsonl.gz")), []);
});
