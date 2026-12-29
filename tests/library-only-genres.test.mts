// The library-only genres (#575): reggaetón, salsa, bachata and disco play only approved library tracks. With a
// playable bucket they are offered, counted and scheduled like any genre the library can play (C2); without one, or
// with "Compuesta en tiempo real", they are neither offered, counted nor scheduled, and the composer and the
// generator are never asked for them (C3).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { autopilotState } from "../controller/autopilot.ts";
import { createComposer } from "../controller/composer.ts";
import { eligibleGenres, libraryPlayable, libraryTitle, libraryVibe } from "../controller/library.ts";
import { SettingsStore } from "../controller/settings.ts";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";

const require = createRequire(import.meta.url);
const genres = require("../scene/genres.js");
const sheets = require("../scene/sheet.js");

const MIN = 60_000;
const HOUR = 60 * MIN;
const NEW = ["reggaeton", "salsa", "bachata", "disco"];
const genreCounts = (vote: { fields: { field: string; values: { value: string; votes: number }[] }[] }) =>
  Object.fromEntries((vote.fields.find((f) => f.field === "music.genre")?.values ?? []).map((v) => [v.value, v.votes]));
const optionValues = (vote: { options: { value: string }[] | null }) => (vote.options ?? []).map((o) => o.value);
const settingsWith = (patch: Record<string, unknown>) => new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, ...patch } });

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

test("C3: with no playable salsa bucket salsa is never offered, and asked for in the open vote it counts for nothing", async (t) => {
  // Pending salsa tracks only: the library cannot play them.
  const tracks = [...libraryTracks(["cumbia", "rock", "pop"], ["arriba", "tranqui"], 15), ...libraryTracks(["salsa"], ["arriba", "tranqui"], 15, { status: "pending" })];
  const radio = await sourceRadio(t, { tracks });
  assert.equal(eligibleGenres(radio.library, "upbeat", 15).includes("salsa"), false);
  for (let block = 0; block < 5; block++) {
    assert.equal(optionValues(radio.lastVote()).includes("salsa"), false, `block ${block}: salsa is offered`);
    await radio.clock.advance(30 * MIN);
  }
  radio.settings.update({ vote: { mode: "open" } });
  await radio.clock.advance(30 * MIN); // the next vote opens open
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, "pongan salsa");
  radio.chat.post("@d", "pongan rock");
  await radio.clock.advance(1_500);
  assert.deepEqual(genreCounts(radio.lastVote()), { rock: 1 }, "salsa is not counted, rock is");
  await radio.clock.advance(30 * MIN);
  assert.notEqual(radio.controller.music().genre, "salsa");
  assert.equal(radio.calls.filter((c) => NEW.includes(c.genre)).length, 0);
});

test("C3: with \"Compuesta en tiempo real\" salsa is neither offered, counted nor composed, even with approved tracks", async (t) => {
  const tracks = libraryTracks(["cumbia", "rock", "pop", "salsa"], ["arriba", "tranqui", "de-noche"], 15);
  const radio = await sourceRadio(t, { tracks, settings: settingsWith({ library: { source: "live" } }) });
  for (let block = 0; block < 4; block++) {
    assert.equal(optionValues(radio.lastVote()).includes("salsa"), false, `block ${block}: salsa is offered`);
    for (const a of ["@a", "@b", "@c"]) radio.chat.post(`${a}${block}`, "pongan salsa");
    await radio.clock.advance(1_500);
    assert.equal(genreCounts(radio.lastVote()).salsa, undefined, `block ${block}: salsa is counted`);
    await radio.clock.advance(30 * MIN);
    assert.notEqual(radio.controller.music().genre, "salsa");
  }
  radio.settings.update({ vote: { mode: "open" } });
  await radio.clock.advance(30 * MIN);
  const replies: string[] = [];
  radio.chat.on("reply", (r: { text: string }) => replies.push(r.text));
  for (const a of ["@x", "@y", "@z"]) radio.chat.post(a, "pongan salsa");
  await radio.clock.advance(1_500);
  assert.equal(genreCounts(radio.lastVote()).salsa, undefined, "the open vote does not count it either");
  await radio.clock.advance(5 * MIN); // a pass answers
  assert.match(replies.at(-1) ?? "", /Podés pedir música/, "the reply says what can be asked");
  await radio.clock.advance(30 * MIN);
  assert.notEqual(radio.controller.music().genre, "salsa");
  assert.equal(radio.calls.filter((c) => NEW.includes(c.genre)).length, 0, "the composer is never asked for it");
  assert.equal(radio.of("library_track").length, 0, "the library does not play");
});

test("C3: the schedule never chooses a library-only genre without a playable bucket, and chooses it in its rotation with one", () => {
  const empty = { chill: [], upbeat: [], night: [] };
  const others = { chill: ["cumbia", "rock"], upbeat: ["cumbia", "rock"], night: [] };
  const withSalsa = { chill: ["cumbia", "rock"], upbeat: ["cumbia", "rock", "salsa"], night: [] };
  const start = Date.parse("2026-12-20T00:00:00-03:00");
  const chosen = new Set<string>();
  for (let h = 0; h < 48; h++) {
    const at = start + h * HOUR;
    for (const playable of [undefined, empty, others]) assert.equal(NEW.includes(autopilotState(at, playable).music.genre), false, `hour ${h}`);
    chosen.add(autopilotState(at, withSalsa).music.genre);
  }
  assert.ok(chosen.has("salsa"), "with a playable bucket the schedule's rotation reaches salsa");
});

test("C3: the composer makes no Claude call for a library-only genre and the generator never writes its sheet", async () => {
  let asked = 0;
  const composer = createComposer({
    brain: async () => ((asked++, { ok: false, error: "unused", usageLimit: false, durationMs: 0 }) as never),
    settings: () => ({ composer: "claude", maxCompositionsPerHour: 99, trackMinutes: 2, creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.4 }) as never,
  });
  for (const genre of NEW) {
    const out = await composer.compose({ genre, vibe: "upbeat", bpm: 100 });
    assert.equal(asked, 0, `${genre}: Claude was called`);
    assert.notEqual(out.sheet.genre, genre, `${genre}: a sheet was written for it`);
    assert.ok(genres.composable(out.sheet.genre));
    const generated = sheets.generate({ genre, vibe: "upbeat", bpm: 100, minutes: 1, seed: 1, onAir: { genre: "rock", vibe: "upbeat", bpm: 100 } });
    assert.equal(generated.genre, "rock", `${genre}: the generator writes the music on air's sheet`);
    assert.equal(sheets.validate({ ...generated, genre }, { genre, vibe: "upbeat" }), null, `${genre}: a sheet for it is never played`);
  }
});
