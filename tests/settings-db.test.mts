// C1 (#597): the settings live in station_settings. A first start with an empty table imports settings.json once for
// mar-de-ajo, and the file is never read again after that (it stays on disk, untouched).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SettingsStore } from "../controller/settings.ts";
import { SettingsRepo } from "../controller/store/settings-repo.ts";
import { DEFAULT_STATION } from "../controller/store/migrations.ts";
import { openMigratedDb } from "./helpers/pg.mts";

const tmpFile = (content: unknown) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-db-"));
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, JSON.stringify(content));
  return file;
};

test("C1: an empty station_settings imports settings.json once for mar-de-ajo, and the file is not read again", async () => {
  const db = await openMigratedDb();
  const repo = new SettingsRepo(db, DEFAULT_STATION);
  assert.equal(await repo.read(), null, "the table starts empty");
  const file = tmpFile({ version: 1, rounds: { repliesPerDay: 123 }, library: { minApproved: 9 } });

  const first = await SettingsStore.open({ db, station: DEFAULT_STATION, legacyFile: file });
  assert.equal(first.get().rounds.repliesPerDay, 123);
  assert.equal(first.get().library.minApproved, 9);
  assert.equal(first.rev(), 1);
  const row = await repo.read();
  assert.ok(row, "the row was written");
  assert.equal(row!.version, 1);
  assert.equal(row!.updatedBy, "system");
  assert.equal((row!.data as any).rounds.repliesPerDay, 123);

  // The file changes on disk (or is broken): the next start reads the database only.
  fs.writeFileSync(file, JSON.stringify({ version: 1, rounds: { repliesPerDay: 7 } }));
  const second = await SettingsStore.open({ db, station: DEFAULT_STATION, legacyFile: file });
  assert.equal(second.get().rounds.repliesPerDay, 123, "the file is not read again");
  assert.equal(second.rev(), 1, "nothing was imported a second time");
  fs.writeFileSync(file, "{ not json");
  const third = await SettingsStore.open({ db, station: DEFAULT_STATION, legacyFile: file, log: (line) => assert.doesNotMatch(line, /ignored/) });
  assert.equal(third.get().library.minApproved, 9);
  assert.ok(fs.existsSync(file), "the old file stays on disk");
});

test("C1: with no file the defaults are written once, and a save is kept in the database", async () => {
  const db = await openMigratedDb();
  const missing = path.join(os.tmpdir(), `fm-settings-none-${process.pid}-${Date.now()}.json`);
  const store = await SettingsStore.open({ db, station: DEFAULT_STATION, legacyFile: missing });
  assert.equal(store.get().rounds.repliesPerDay, 300);
  assert.equal(store.rev(), 1);
  const saved = await store.save({ rounds: { repliesPerDay: 42 } }, { rev: 1, by: "admin@example.com" });
  assert.equal(saved.rounds.repliesPerDay, 42);
  assert.equal(store.rev(), 2);
  const row = await new SettingsRepo(db, DEFAULT_STATION).read();
  assert.equal(row!.version, 2);
  assert.equal(row!.updatedBy, "admin@example.com");
  const again = await SettingsStore.open({ db, station: DEFAULT_STATION, legacyFile: missing });
  assert.equal(again.get().rounds.repliesPerDay, 42);
  assert.equal(fs.existsSync(missing), false, "no file is written");
});

test("C1: an internal write (no rev) is kept in the database at the next version", async () => {
  const db = await openMigratedDb();
  const store = await SettingsStore.open({ db, station: DEFAULT_STATION });
  store.update({ moderation: { blockedWords: ["spam"] } });
  await store.flush();
  const row = await new SettingsRepo(db, DEFAULT_STATION).read();
  assert.equal(row!.version, 2);
  assert.deepEqual((row!.data as any).moderation.blockedWords, ["spam"]);
});

test("#597: data:export carries the station's saved settings as settings.json, never an old file left on the volume", async () => {
  const { exportData, readArchive } = await import("../controller/data-archive.ts");
  const { openTestStorage } = await import("./helpers/pg.mts");
  const storage = await openTestStorage();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-export-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, rounds: { repliesPerDay: 7 } }));
  const store = await SettingsStore.open({ db: storage.db, station: storage.station, legacyFile: path.join(dir, "settings.json") });
  await store.save({ rounds: { repliesPerDay: 55 } }, { rev: store.rev() });
  const archive = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-archive-")), "out.tar.gz");
  await exportData(dir, archive, {}, { storage });
  const entry = (await readArchive(archive)).find((e) => e.name === "settings.json");
  assert.ok(entry?.data, "settings.json is in the archive");
  assert.equal(JSON.parse(entry!.data!.toString("utf8")).rounds.repliesPerDay, 55);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).rounds.repliesPerDay, 7, "the volume's file is untouched");
});
