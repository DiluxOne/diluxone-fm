// The library-only genres (#575): reggaetón, salsa, bachata and disco play only approved library tracks. With a
// playable bucket they are offered, counted and scheduled like any genre the library can play (C2); without one, or
// with "Compuesta en tiempo real", they are neither offered, counted nor scheduled, and the composer and the
// generator are never asked for them (C3).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { eligibleGenres, libraryPlayable, libraryTitle, libraryVibe } from "../controller/library.ts";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";

const require = createRequire(import.meta.url);
const genres = require("../scene/genres.js");

const MIN = 60_000;
const NEW = ["reggaeton", "salsa", "bachata", "disco"];
const genreCounts = (vote: { fields: { field: string; values: { value: string; votes: number }[] }[] }) =>
  Object.fromEntries((vote.fields.find((f) => f.field === "music.genre")?.values ?? []).map((v) => [v.value, v.votes]));
const optionValues = (vote: { options: { value: string }[] | null }) => (vote.options ?? []).map((o) => o.value);

test("the four library-only genres are in the catalog, never composable, with the PRD's tempos and labels", () => {
  for (const id of NEW) {
    assert.ok(genres.ORDER.includes(id), id);
    assert.ok(genres.LIBRARY_ONLY.has(id), id);
    assert.equal(genres.composable(id), false, id);
  }
  assert.deepEqual(NEW.map((id) => genres.get(id).name), ["reggaetón", "salsa", "bachata", "disco"]);
  const bpm = (id: string) => ["upbeat", "chill", "night"].map((v) => genres.get(id).vibes[v].bpm);
  assert.deepEqual(bpm("reggaeton"), [94, 90, 88]);
  assert.deepEqual(bpm("salsa"), [100, 90, 86]);
  assert.deepEqual(bpm("bachata"), [130, 124, 120], "bachata arriba's 132 is kept at the schema's limit, 130");
  assert.deepEqual(bpm("disco"), [120, 114, 112]);
  for (const id of ["cumbia", "reggae", "rock", "pop", "bossa"]) assert.equal(genres.composable(id), true, id);
});

test("C2: with approved salsa tracks for a vibe, salsa is eligible for it and playable", (t) => {
  const tracks = libraryTracks(["cumbia", "rock", "pop", "salsa"], ["arriba"], 15);
  return sourceRadio(t, { tracks }).then((radio) => {
    assert.ok(eligibleGenres(radio.library, "upbeat", 15).includes("salsa"));
    assert.equal(eligibleGenres(radio.library, "chill", 15).includes("salsa"), false, "not for a vibe it has no bucket of");
    assert.ok(libraryPlayable(radio.library, 15).upbeat.includes("salsa"));
  });
});

test("C2: the vote offers salsa as it opens again for its vibe, and a vote for it wins a block that plays its tracks with its title", async (t) => {
  const tracks = libraryTracks(["cumbia", "rock", "pop", "salsa"], ["arriba", "tranqui"], 15);
  const radio = await sourceRadio(t, { tracks });
  let offered = false;
  for (let block = 0; block < 6 && !offered; block++) {
    offered = optionValues(radio.lastVote()).includes("salsa");
    if (!offered) await radio.clock.advance(30 * MIN);
  }
  assert.ok(offered, "salsa comes up among the options");
  const option = radio.lastVote().options.find((o: { value: string }) => o.value === "salsa");
  assert.equal(option.label, "Salsa");
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, String(option.n));
  await radio.clock.advance(1_500);
  assert.deepEqual(genreCounts(radio.lastVote()), { salsa: 3 });
  // To the boundary: the close, then the next block.
  const vote = radio.lastVote();
  await radio.clock.advance(Math.max(0, vote.closesAt - radio.clock.now()) + 1_000);
  assert.equal(radio.lastVote().result?.value, "salsa", "salsa wins the vote");
  await radio.clock.advance(Math.max(0, vote.endsAt - radio.clock.now()) + 1_000);
  const music = radio.controller.music();
  assert.equal(music.genre, "salsa");
  const track = radio.of("library_track").at(-1);
  assert.match(track.id, /^salsa-/);
  assert.ok(track.title.startsWith(libraryTitle("salsa", libraryVibe(music.vibe)!)), track.title);
  assert.match(track.title, /^Salsa /);
  assert.equal(radio.of("track").at(-1).title, track.title, "the title on air is the library track's");
  assert.equal(radio.calls.filter((c) => c.genre === "salsa").length, 0, "salsa is never composed");
});
