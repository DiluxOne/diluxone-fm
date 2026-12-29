// With no vote, the schedule plays the library (#561): an hour whose scheduled genre has no bucket with
// library.minApproved approved tracks for its vibe plays a genre the library has, rotating hour by hour; the
// scheduled genre keeps its hour when it has one, and an empty library composes the schedule as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import * as lib from "../controller/library.ts";
import { bucketForMusic, Library, libraryBucket } from "../controller/library.ts";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";

const require = createRequire(import.meta.url);
const autopilot = require("../scene/autopilot.js");

const MIN = 6;

type Playable = Record<"chill" | "upbeat" | "night", string[]>;
// What the library plays per vibe (controller/library.ts libraryPlayable).
function playableOf(library: Library | undefined, minApproved = MIN): Playable {
  const fn = (lib as Record<string, unknown>).libraryPlayable;
  assert.equal(typeof fn, "function", "controller/library.ts exports libraryPlayable");
  return (fn as (l: Library | undefined, m: number) => Playable)(library, minApproved);
}

// A library with `count` approved tracks of each genre in each of these vibes.
async function libraryOf(t: { after: (fn: () => void) => void }, genres: string[], vibes: string[], count = MIN): Promise<Library> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-autopilot-library-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return openTestLibrary(dir, genres.flatMap((g) => vibes.flatMap((v) => Array.from({ length: count }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

test("C1: with cumbia, rock and pop approved in arriba and tranqui, all 24 hours play a library bucket", async (t) => {
  const library = await libraryOf(t, ["cumbia", "rock", "pop"], ["arriba", "tranqui"]);
  const playable = playableOf(library);
  assert.deepEqual(playable, { chill: ["cumbia", "rock", "pop"], upbeat: ["cumbia", "rock", "pop"], night: [] });
  for (const h of HOURS.flatMap((h) => [h, h + 0.5])) {
    const music = autopilot.musicAt(h, playable);
    assert.ok(libraryBucket(library, bucketForMusic(music), MIN), `hour ${h} plays ${music.genre} ${music.vibe}, which the library does not have`);
    assert.deepEqual(autopilot.proposal(h, 0, playable).music, music);
  }
  // "de noche" has no track: the night goes to "tranqui".
  assert.equal(autopilot.musicAt(23, playable).vibe, "chill");
});

test("C2: the afternoon plays at least two genres, and no genre plays more than two hours in a row all day", async (t) => {
  const playable = playableOf(await libraryOf(t, ["cumbia", "rock", "pop"], ["arriba", "tranqui"]));
  const afternoon = new Set([12, 13, 14, 15, 16, 17, 18].map((h) => autopilot.musicAt(h, playable).genre));
  assert.ok(afternoon.size >= 2, `the afternoon plays only ${[...afternoon]}`);
  // Each hour of the day (and around midnight, as a loop), never three in a row of the same genre.
  const day = HOURS.map((h) => autopilot.musicAt(h, playable).genre);
  for (let h = 0; h < 24; h++) {
    const run = [day[h], day[(h + 1) % 24], day[(h + 2) % 24]];
    assert.ok(!run.every((g) => g === run[0]), `${run[0]} plays from ${h}:00 for three hours: ${day.join(", ")}`);
  }
});

test("C3: a scheduled genre with minApproved approved tracks for its vibe plays its own hour", async (t) => {
  const playable = playableOf(await libraryOf(t, ["cumbia", "reggae", "rock", "bossa"], ["arriba", "tranqui"]));
  const at = (h: number) => autopilot.musicAt(h, playable);
  assert.deepEqual(at(13), autopilot.musicAt(13));
  assert.equal(at(13).genre, "reggae");
  assert.equal(at(12).genre, "cumbia");
  assert.deepEqual(at(6), { genre: "bossa", vibe: "chill", bpm: autopilot.musicAt(6).bpm });
  // Only a style of the scheduled genre in the library: that style plays the genre's hour.
  const villera = playableOf(await libraryOf(t, ["cumbia-villera"], ["arriba"]));
  assert.deepEqual(villera.upbeat, ["cumbia/villera"]);
  const music = autopilot.musicAt(14, villera);
  assert.equal(music.genre, "cumbia");
  assert.equal(music.style, "villera");
  assert.equal(music.vibe, "upbeat");
});

test("C4: an empty library, or one with every bucket under minApproved, composes the schedule's genre as today", async (t) => {
  const empty = playableOf(await libraryOf(t, [], []));
  const under = playableOf(await libraryOf(t, ["cumbia", "rock", "pop"], ["arriba", "tranqui"], MIN - 1));
  const none = { chill: [], upbeat: [], night: [] };
  assert.deepEqual(empty, none);
  assert.deepEqual(under, none);
  assert.deepEqual(playableOf(undefined), none);
  for (const h of HOURS.flatMap((h) => [h, h + 0.5])) {
    const today = autopilot.musicAt(h);
    assert.deepEqual(autopilot.musicAt(h, empty), today);
    assert.deepEqual(autopilot.musicAt(h, under), today);
    assert.deepEqual(autopilot.proposal(h, 3, under), autopilot.proposal(h, 3));
  }
  assert.equal(autopilot.musicAt(13, under).genre, "reggae");
});

// #605: at a block's close with no votes the schedule avoids the bucket on air.
test("#605: musicAt with `avoid` takes the next value of the vibe's list when the hour picks the bucket on air", () => {
  const playable: Playable = { chill: ["cumbia", "pop"], upbeat: ["cumbia", "pop", "rock"], night: [] };
  const plain = autopilot.musicAt(14, playable); // a cumbia hour
  assert.equal(plain.genre, "cumbia");
  assert.deepEqual(autopilot.musicAt(14, playable, { genre: "pop", vibe: "upbeat" }), plain, "another bucket on air changes nothing");
  assert.deepEqual(autopilot.musicAt(14, playable, { genre: "cumbia", vibe: "chill" }), plain, "the same genre in another vibe is another bucket");
  const avoided = autopilot.musicAt(14, playable, { genre: "cumbia", vibe: "upbeat" });
  assert.equal(avoided.genre, "pop", "the next value after cumbia");
  assert.equal(avoided.vibe, "upbeat");
  assert.equal(autopilot.musicAt(14, { ...playable, upbeat: ["pop", "rock", "cumbia"] }, { genre: "cumbia", vibe: "upbeat" }).genre, "pop", "the list wraps");
});

test("#605: musicAt with `avoid` tries the next closest vibe when the bucket on air is its vibe's only one, else keeps it", () => {
  const alone: Playable = { chill: ["bossa", "pop"], upbeat: ["cumbia"], night: [] };
  const other = autopilot.musicAt(14, alone, { genre: "cumbia", vibe: "upbeat" });
  assert.equal(other.vibe, "chill", "arriba has only cumbia: tranqui");
  assert.ok(["bossa", "pop"].includes(other.genre));
  const only: Playable = { chill: [], upbeat: ["cumbia"], night: [] };
  assert.deepEqual(autopilot.musicAt(14, only, { genre: "cumbia", vibe: "upbeat" }), autopilot.musicAt(14, only), "no other eligible bucket: the one on air");
  const none: Playable = { chill: [], upbeat: [], night: [] };
  assert.deepEqual(autopilot.musicAt(14, none, { genre: "cumbia", vibe: "upbeat" }), autopilot.musicAt(14, none), "no library: the table's genre, composed as today");
});
