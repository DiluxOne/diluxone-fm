// "Temas ya creados" (#569, C2): a music decided for a genre or a vibe the library cannot play is fitted to what it
// can (controller/library.ts fitToLibrary): the same genre in the closest vibe, else another genre the library has.
// The voted bossa tranqui of 2026-12-19 is replaced by a library genre, and the title, the block and the vote name it.
import test from "node:test";
import assert from "node:assert/strict";
import { blockScreen } from "../controller/block.ts";
import { fitToLibrary, libraryTitle, libraryVibe } from "../controller/library.ts";
import { SettingsStore } from "../controller/settings.ts";
import { sourceRadio } from "./helpers/music-source-radio.mts";

const MIN = 60_000;
const playable = { chill: ["cumbia", "pop", "rock"], upbeat: ["cumbia", "pop", "rock"], night: [] };
const plays = (m: { genre: string; vibe: string }) => (playable as Record<string, string[]>)[m.vibe]?.includes(m.genre) ?? false;

test("C2: fitToLibrary keeps a music the library plays, moves the vibe before the genre, and else rotates the genres", () => {
  const cumbia = { genre: "cumbia", vibe: "upbeat", bpm: 99 };
  assert.deepEqual(fitToLibrary(cumbia, playable, plays, 0), cumbia, "a bucket that plays is kept as it is");
  const night = fitToLibrary({ genre: "cumbia", vibe: "night", bpm: 90 }, playable, plays, 0);
  assert.equal(night.genre, "cumbia");
  assert.equal(night.vibe, "chill", "de noche goes to tranqui first");
  assert.equal(typeof night.bpm, "number");
  const bossa = fitToLibrary({ genre: "bossa", vibe: "chill", bpm: 80 }, playable, plays, 0);
  assert.ok(["cumbia", "pop", "rock"].includes(bossa.genre));
  assert.equal(bossa.vibe, "chill");
  const others = new Set([0, 1, 2].map((h) => fitToLibrary({ genre: "bossa", vibe: "chill", bpm: 80 }, playable, plays, h).genre));
  assert.equal(others.size, 3, "the substitute rotates by the hour");
  const empty = { chill: [], upbeat: [], night: [] };
  const lofi = { genre: "lofi", vibe: "night", bpm: 70 };
  assert.deepEqual(fitToLibrary(lofi, empty, () => false, 0), lofi, "nothing playable: untouched (it composes)");
});

test("C2: a music voted as bossa tranqui before turns to a library genre, and the title, the block and the vote name it", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, library: { source: "live" }, vote: { mode: "open" } } });
  const radio = await sourceRadio(t, { settings });
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, "pongan bossa tranqui");
  await radio.clock.advance(30 * MIN);
  assert.equal(radio.controller.music().genre, "bossa", "the vote put bossa on air");
  assert.ok(radio.calls.some((c) => c.genre === "bossa"), "bossa was composed");
  settings.update({ library: { source: "library" }, vote: { mode: "closed" } });
  await radio.clock.advance(1_000);
  const music = radio.controller.music();
  assert.ok(["cumbia", "rock", "pop"].includes(music.genre), `${music.genre} is not a library genre`);
  const track = radio.of("library_track").at(-1);
  assert.ok(track, "the next track is from the library");
  assert.ok(track.id.startsWith(`${music.genre}-`), `${track.id} is not of ${music.genre}`);
  assert.equal(track.title, libraryTitle(music.genre, libraryVibe(music.vibe)!));
  assert.equal(radio.of("track").at(-1).title, track.title, "the title on air is the library track's");
  assert.equal(radio.of("round").at(-1).screen, blockScreen(music), "the block names the genre that plays");
  assert.equal(radio.of("round").at(-1).music.genre, music.genre);
  const now = Object.fromEntries(radio.lastVote().fields.map((f: { field: string; onAir: { value: string } }) => [f.field, f.onAir.value]));
  assert.equal(now["music.genre"], music.genre, "the vote's ahora names it");
  assert.equal(now["music.vibe"], music.vibe);
});

test("C2: a vote for cumbia de noche, which the library has only in tranqui and arriba, closes as cumbia tranqui and plays it", async (t) => {
  const radio = await sourceRadio(t);
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, "cumbia de noche");
  await radio.clock.advance(25 * MIN); // the vote closes
  const vote = radio.lastVote();
  assert.equal(vote.result?.value, "cumbia");
  await radio.clock.advance(5 * MIN); // the boundary
  const music = radio.controller.music();
  assert.deepEqual([music.genre, music.vibe], ["cumbia", "chill"]);
  assert.match(radio.of("library_track").at(-1).id, /^cumbia-tranqui-/);
  assert.equal(radio.of("round").at(-1).screen, blockScreen(music));
  assert.equal(radio.calls.length, 0, "nothing composed");
});
