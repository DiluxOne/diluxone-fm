import test from "node:test";
import assert from "node:assert/strict";
import { validateSceneReport } from "../controller/scene-report.ts";

test("accepts the scene's activity lines and its control state, nothing else", () => {
  assert.deepEqual(validateSceneReport({ type: "activity", kind: "dog", text: "Pasa un perro suelto (labrador) →", extra: 1 }), {
    type: "activity",
    kind: "dog",
    text: "Pasa un perro suelto (labrador) →",
  });
  const state = {
    type: "scene_state",
    estelita: { manual: true, state: "sleeping" },
    music: { manual: false, genre: "cumbia", vibe: "upbeat", bpm: 90 },
    clock: { forced: true, hour: 21.5, speed: 60 },
    mode: "off",
  };
  assert.deepEqual(validateSceneReport(state), state);
  assert.equal(validateSceneReport({ type: "activity", kind: "dog", text: "x".repeat(200) }), null);
  assert.equal(validateSceneReport({ type: "activity", kind: "dog" }), null);
  assert.equal(validateSceneReport({ type: "scene_state", estelita: { manual: "yes" } }), null);
  // Her pose comes along when the scene knows it.
  const withPose = { ...state, estelita: { ...state.estelita, pose: "asleep" } };
  assert.deepEqual(validateSceneReport(withPose), withPose);
  assert.equal(validateSceneReport({ ...state, estelita: { ...state.estelita, pose: 3 } }), null);
  // A track line says which track it is about.
  assert.deepEqual(validateSceneReport({ type: "activity", kind: "track_started", text: "Empezó el tema 5", track: 5 }), { type: "activity", kind: "track_started", text: "Empezó el tema 5", track: 5 });
  assert.equal(validateSceneReport({ type: "activity", kind: "track_started", text: "x", track: "5" }), null);
  assert.equal(validateSceneReport({ type: "round" }), null);
  assert.equal(validateSceneReport("hola"), null);
});

test("a watchdog line carries which scene, where it is embedded, the level it measured and whether its audio ran", () => {
  const line = { type: "activity", kind: "watchdog", text: "Sin música por 2 s en el Monitor (escena a3f9): arranca el generador con rock tranqui" };
  const full = { ...line, scene: { id: "a3f9", embed: "monitor" }, db: -84.2, running: true };
  assert.deepEqual(validateSceneReport(full), full);
  assert.deepEqual(validateSceneReport({ ...full, db: null, running: false }), { ...full, db: null, running: false });
  for (const embed of ["preview", "lab", "standalone"]) assert.deepEqual(validateSceneReport({ ...full, scene: { id: "b7", embed } }), { ...full, scene: { id: "b7", embed } });
  // Each field is optional: an older scene sends the line alone.
  assert.deepEqual(validateSceneReport(line), line);
  assert.deepEqual(validateSceneReport({ ...line, running: false }), { ...line, running: false });
  // Extra keys inside scene are not passed along.
  assert.deepEqual(validateSceneReport({ ...full, scene: { id: "a3f9", embed: "lab", extra: 1 } }), { ...full, scene: { id: "a3f9", embed: "lab" } });
  // A malformed one is dropped whole.
  for (const bad of [
    { scene: "a3f9" },
    { scene: { id: "a3f9" } },
    { scene: { id: "a3f9", embed: "tv" } },
    { scene: { id: "", embed: "lab" } },
    { scene: { id: "a3f9-<b>", embed: "lab" } },
    { scene: { id: "x".repeat(20), embed: "lab" } },
    { scene: { id: 7, embed: "lab" } },
    { db: Infinity },
    { db: "-80" },
    { running: "yes" },
  ]) assert.equal(validateSceneReport({ ...full, ...bad }), null, JSON.stringify(bad));
});

// The beach log (#332): a kind and one of that kind's template lines (scene/activity.js), in every mode.
test("a beach-log line passes when it is one of its kind's templates, alone", () => {
  assert.deepEqual(validateSceneReport({ type: "beach_log", kind: "person", text: "Pasa alguien con el mate →", extra: "x" }), { type: "beach_log", kind: "person", text: "Pasa alguien con el mate →" });
  assert.deepEqual(validateSceneReport({ type: "beach_log", kind: "track_started", text: "Empezó un tema nuevo (jazz de noche)" }), { type: "beach_log", kind: "track_started", text: "Empezó un tema nuevo (jazz de noche)" });
  assert.equal(validateSceneReport({ type: "beach_log", kind: "person", text: "Aterrizan gaviotas" }), null, "another kind's line");
  assert.equal(validateSceneReport({ type: "beach_log", kind: "watchdog", text: "Sin música por 2 s" }), null, "a dev-only kind");
  assert.equal(validateSceneReport({ type: "beach_log", kind: "person" }), null);
  // track_ended (#485): the manifest id, and the track number from a current scene; nothing else.
  assert.deepEqual(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03" }), { type: "track_ended", id: "jazz-tranqui-03" });
  assert.deepEqual(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", number: 9 }), { type: "track_ended", id: "jazz-tranqui-03", number: 9 });
  assert.equal(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", number: -1 }), null);
  assert.equal(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", number: 1.5 }), null);
  assert.equal(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", number: "9" }), null);
  assert.equal(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", number: 9, extra: 1 }), null);
  assert.equal(validateSceneReport({ type: "track_ended", id: "jazz-tranqui-03", extra: 1 }), null);
});

test("C2: a viewer's visit is accepted only as the fixed anonymous line; a line with a name or words is refused", () => {
  assert.deepEqual(validateSceneReport({ type: "beach_log", kind: "visit", text: "Alguien del chat saludó a Estelita" }), { type: "beach_log", kind: "visit", text: "Alguien del chat saludó a Estelita" });
  for (const text of ["Ana entra a la playa para saludarla", "Ana está con Estelita", "Alguien del chat saludó a Estelita: hola estelita", "alguien del chat saludó a Estelita "]) {
    assert.equal(validateSceneReport({ type: "beach_log", kind: "visit", text }), null, text);
  }
});

// #462: `music_state` names what the current sheet played lately, catalog ids only, in every mode.
test("C1: a music report keeps a well-formed `instruments` list and is dropped whole when it is malformed", () => {
  const base = { type: "music_state", scene: { id: "a3f9", embed: "standalone" }, running: true, transport: "started", db: -20, playing: true };
  const instruments = [
    { part: "bass", instrument: "upright", source: "synth" },
    { part: "comp", instrument: "nylon", source: "samples" },
    { part: "lead", instrument: "flute", source: "synth" },
    { part: "perc", instrument: "bombo", source: "samples" },
  ];
  assert.deepEqual(validateSceneReport({ ...base, instruments }), { ...base, instruments });
  // A library track, or no music yet: an empty list.
  assert.deepEqual(validateSceneReport({ ...base, instruments: [] }), { ...base, instruments: [] });
  // An older page sends none.
  assert.deepEqual(validateSceneReport(base), base);
  const entry = { part: "comp", instrument: "nylon", source: "synth" };
  for (const bad of [
    "nylon",
    { 0: entry },
    Array.from({ length: 25 }, () => entry),
    [{ ...entry, part: "drums" }],
    [{ ...entry, instrument: "Nylon" }],
    [{ ...entry, instrument: "nylon guitar" }],
    [{ ...entry, instrument: "<b>" }],
    [{ ...entry, instrument: "a".repeat(25) }],
    [{ ...entry, instrument: 3 }],
    [{ ...entry, extra: 1 }],
    [{ part: "comp", instrument: "nylon" }],
    [null],
  ]) assert.equal(validateSceneReport({ ...base, instruments: bad }), null, JSON.stringify(bad));
});

test("C3: music_state names the music that plays, catalog genre, style and vibe and a bounded bpm, and a report with anything else is dropped", () => {
  const base = { type: "music_state", scene: { id: "ab12", embed: "lab" }, running: true, transport: "started", db: -20, playing: true };
  const named = { ...base, genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 96 };
  assert.deepEqual(validateSceneReport(named), named);
  // A genre without styles names none; an older page names nothing at all.
  assert.deepEqual(validateSceneReport({ ...base, genre: "reggae", vibe: "night", bpm: 80 }), { ...base, genre: "reggae", vibe: "night", bpm: 80 });
  assert.deepEqual(validateSceneReport(base), base);
  for (const bad of [
    { genre: "tango" }, // not in the catalog
    { genre: "Cumbia" },
    { genre: "reggae", style: "villera" }, // another genre's style
    { style: "villera" }, // a style with no genre
    { genre: "cumbia", style: "<b>x</b>" },
    { vibe: "fiesta" },
    { vibe: 3 },
    { bpm: 500 },
    { bpm: "90" },
    { bpm: Number.NaN },
  ]) assert.equal(validateSceneReport({ ...base, ...bad }), null, JSON.stringify(bad));
  // Nothing else rides along.
  assert.deepEqual(validateSceneReport({ ...named, title: "un tema", author: "@x" }), named);
});

test("C3: scene_state may say the style held by hand, a catalog style of its genre only", () => {
  const state = { type: "scene_state", estelita: { manual: false, state: "sitting" }, music: { manual: true, genre: "cumbia", style: "santafesina", vibe: "chill", bpm: 90 }, clock: { forced: false, hour: null, speed: 1 }, mode: "normal" };
  assert.deepEqual(validateSceneReport(state), state);
  assert.equal(validateSceneReport({ ...state, music: { ...state.music, genre: "jazz" } }), null);
});
