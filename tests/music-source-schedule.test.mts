// "Qué música suena" (#569, C1): saved settings without library.source read as "Temas ya creados", and with a library
// of approved cumbia, rock and pop in arriba and tranqui, a whole day with no vote plays only library tracks and never
// calls the composer. The floor: with no bucket reaching library.minApproved, a bucket with one playable track plays.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { libraryFloor } from "../controller/library.ts";
import { DEFAULTS, SettingsStore, factoryDefaults, validateSettings } from "../controller/settings.ts";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";

const HOUR = 3_600_000;
const MIDNIGHT = Date.parse("2026-12-19T00:00:00-03:00");

function savedWithoutSource(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-source-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  // A radio's file from before #569: its library section has no source.
  fs.writeFileSync(file, JSON.stringify({ version: 1, blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, library: { minApproved: 6, repeatHours: 3, crossfadeSeconds: 4 } }));
  return new SettingsStore({ file });
}

test("C1: the setting is library or live, library by default and for a saved file without it", (t) => {
  assert.equal(DEFAULTS.library.source, "library");
  assert.equal(factoryDefaults().library.source, "library");
  assert.equal(savedWithoutSource(t).get().library.source, "library");
  const store = new SettingsStore({});
  assert.equal(store.update({ library: { source: "live" } }).library.source, "live");
  assert.throws(() => store.update({ library: { source: "radio" as never } }), /library\.source/);
  assert.equal(validateSettings({ ...structuredClone(DEFAULTS), library: { ...DEFAULTS.library, source: undefined } }).ok, false);
});

async function playDay(t: { after: (fn: () => void) => void }, perBucket: number) {
  const radio = await sourceRadio(t, { settings: savedWithoutSource(t), start: MIDNIGHT, tracks: libraryTracks(["cumbia", "rock", "pop"], ["arriba", "tranqui"], perBucket) });
  const hours: string[] = [];
  for (let h = 0; h < 24; h++) {
    await radio.clock.advance(HOUR);
    const music = radio.controller.music();
    hours.push(`${h + 1}:${music.genre}`);
    assert.ok(["cumbia", "rock", "pop"].includes(music.genre), `hour ${h + 1} plays ${music.genre}, which the library does not have`);
  }
  return { ...radio, hours };
}

test("C1: a day with no vote and the setting left unsaved plays only library tracks and never calls the composer", async (t) => {
  const { calls, of, hours } = await playDay(t, 15);
  assert.equal(calls.length, 0, `the composer was called: ${JSON.stringify(calls)}`);
  assert.equal(of("track_sheet").length, 0, "no composed sheet went on air");
  const tracks = of("library_track");
  assert.ok(tracks.length > 24 * 10, `a day of library tracks (${tracks.length})`);
  assert.ok(tracks.every((m) => /^(cumbia|rock|pop)-(arriba|tranqui)-\d+$/.test(m.id)));
  // Every track the scene heard about is a library one: the "track" messages carry the library titles.
  const titles = new Set(tracks.map((m) => m.title));
  for (const m of of("track").slice(1)) assert.ok(titles.has(m.title), `${m.title} is not a library title`);
  assert.ok(new Set(hours.map((h) => h.split(":")[1])).size >= 2, `the schedule rotates: ${hours}`);
});

test("C1: with no bucket reaching minApproved, the buckets that have tracks still play (the floor is 1)", async (t) => {
  const { calls, of } = await playDay(t, 4);
  assert.equal(calls.length, 0, `the composer was called: ${JSON.stringify(calls)}`);
  assert.equal(of("track_sheet").length, 0);
  assert.ok(of("library_track").length > 0);
});

test("C1: the floor is minApproved while any bucket reaches it, else 1", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-source-floor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tracks = [...libraryTracks(["cumbia"], ["tranqui"], 6), ...libraryTracks(["rock"], ["tranqui"], 2)];
  const library = await openTestLibrary(path.join(dir, "a"), tracks);
  assert.equal(libraryFloor(library, 6), 6);
  assert.equal(libraryFloor(library, 7), 1);
  // A track approved whose file is gone does not count toward the floor.
  fs.rmSync(path.join(dir, "a", `${tracks[5].sha256}.mp3`));
  assert.equal(libraryFloor(library, 6), 1);
  // Pending tracks never count.
  assert.equal(libraryFloor(await openTestLibrary(path.join(dir, "b"), [libraryTrack("pop-arriba-01", { status: "pending" })]), 6), 1);
  assert.equal(libraryFloor(undefined, 6), 1);
});
