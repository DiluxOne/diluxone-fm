// The settings with two writers (#598): the admin and the station both hold the station's row of station_settings.
// refresh() brings in what the other one saved, in order with the store's own queued writes; an admin's save over an
// older document is refused, and the radio's own change (an automatic block) is applied once more over the new one.
import test from "node:test";
import assert from "node:assert/strict";
import { SettingsStore, StaleRevision, type Settings } from "../controller/settings.ts";
import { DEFAULT_STATION, ensureStation } from "../controller/store/migrations.ts";
import type { Db } from "../controller/store/db.ts";
import { openMigratedDb } from "./helpers/pg.mts";

async function twoStores() {
  const db = await openMigratedDb();
  await ensureStation(db, DEFAULT_STATION);
  const open = (d: Db = db) => SettingsStore.open({ db: d, station: DEFAULT_STATION });
  return { db, admin: await open(), station: await open(), open };
}
const settle = async (...stores: SettingsStore[]) => {
  for (const s of stores) await s.flush();
};

test("refresh() brings in a newer revision and announces it once; with nothing new it says nothing", async () => {
  const { admin, station } = await twoStores();
  const heard: Settings[] = [];
  station.on("change", (s: Settings) => heard.push(s));
  assert.equal(await station.refresh(), false);
  await admin.save({ blocks: { blockMinutes: 45 } }, { by: "dilo@example.com" });
  assert.equal(await station.refresh(), true);
  assert.equal(station.get().blocks.blockMinutes, 45);
  assert.equal(station.rev(), admin.rev());
  assert.equal(await station.refresh(), false);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].blocks.blockMinutes, 45);
});

test("a store with no database has nothing to refresh", async () => {
  assert.equal(await new SettingsStore().refresh(), false);
});

test("refresh() goes after the writes already queued and never undoes them", async () => {
  const { admin, station } = await twoStores();
  station.update({ rounds: { repliesPerDay: 50 } });
  const refreshed = station.refresh();
  station.update({ rounds: { repliesPerDay: 60 } });
  assert.equal(await refreshed, false, "a write queued meanwhile finds out by itself");
  await settle(station);
  assert.equal(station.get().rounds.repliesPerDay, 60);
  await admin.refresh();
  assert.equal(admin.get().rounds.repliesPerDay, 60);
});

test("refresh() rejects when the database cannot be read, and the settings stay", async () => {
  const { db, open } = await twoStores();
  let down = false;
  const store = await open({ ...db, one: async (...args: Parameters<Db["one"]>) => (down ? Promise.reject(new Error("down")) : db.one(...args)) } as Db);
  down = true;
  await assert.rejects(store.refresh(), /down/);
  down = false;
  assert.equal(store.get().blocks.blockMinutes, 30);
  assert.equal(await store.refresh(), false, "the queue goes on after a failure");
});

test("an automatic block that meets an admin's save is applied over it, and neither is lost", async () => {
  const { admin, station } = await twoStores();
  await admin.save({ moderation: { blockedChannels: ["UCadmin"] }, blocks: { blockMinutes: 45 } }, { by: "dilo@example.com" });
  // The station has not heard of that save yet: its change was made over the older document.
  station.update((s) => ({ moderation: { blockedChannels: [...s.moderation.blockedChannels, "UCtroll"] } }));
  await settle(station);
  await admin.refresh();
  for (const s of [admin, station]) {
    assert.deepEqual(s.get().moderation.blockedChannels, ["UCadmin", "UCtroll"]);
    assert.equal(s.get().blocks.blockMinutes, 45);
  }
  assert.equal(admin.rev(), station.rev());
});

test("several of the radio's changes queued over an older document all survive, and never put old values back", async () => {
  const { admin, station } = await twoStores();
  await admin.save({ blocks: { blockMinutes: 45 } }, { by: "dilo@example.com" });
  for (const channel of ["UCone", "UCtwo", "UCthree"]) station.update((s) => ({ moderation: { blockedChannels: [...s.moderation.blockedChannels, channel] } }));
  await settle(station);
  await admin.refresh();
  assert.equal(admin.get().blocks.blockMinutes, 45, "the second write, made over the old document, must not undo the admin's save");
  assert.deepEqual([...admin.get().moderation.blockedChannels].sort(), ["UCone", "UCthree", "UCtwo"]);
  assert.deepEqual(station.get(), admin.get());
});

test("an admin's save over a document that moved on is refused, never applied twice", async () => {
  const { admin, station } = await twoStores();
  station.update({ rounds: { repliesPerDay: 50 } });
  await settle(station);
  await assert.rejects(admin.save({ rounds: { repliesPerDay: 70 } }, { rev: admin.rev(), by: "dilo@example.com" }), StaleRevision);
  await settle(admin);
  assert.equal(admin.get().rounds.repliesPerDay, 50);
});
