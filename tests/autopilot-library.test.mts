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
import { libraryTrack, writeLibrary } from "./helpers/library-fixtures.mjs";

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
function libraryOf(t: { after: (fn: () => void) => void }, genres: string[], vibes: string[], count = MIN): Library {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-autopilot-library-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(dir, genres.flatMap((g) => vibes.flatMap((v) => Array.from({ length: count }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
  return new Library({ dir });
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

test("C1: with cumbia, rock and pop approved in arriba and tranqui, all 24 hours play a library bucket", (t) => {
  const library = libraryOf(t, ["cumbia", "rock", "pop"], ["arriba", "tranqui"]);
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
