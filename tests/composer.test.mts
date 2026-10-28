import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MUSIC_DEFAULTS, validateMusicSettings } from "../controller/music-settings.ts";
import { createComposer, composerInput } from "../controller/composer.ts";
import type { BrainResult } from "../controller/brain.ts";

const require = createRequire(import.meta.url);
const sheet = require("../scene/sheet.js");
const trackSchema = require("../schema/track.schema.json");

const context = { genre: "cumbia", vibe: "upbeat", bpm: 94 };
const good = (input: any) => sheet.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 42 });
const usage = { inputTokens: 300, cacheCreationTokens: 1800, cacheReadTokens: 0, outputTokens: 900, costUsd: 0.004 };

test("music settings: defaults, ranges and validation", () => {
  assert.equal(validateMusicSettings({}).ok, true);
  const ok = validateMusicSettings({ creativity: 0.9, trackMinutes: 6, model: "sonnet" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.settings.creativity, 0.9);
    assert.equal(ok.settings.repetition, MUSIC_DEFAULTS.repetition);
    assert.equal(ok.settings.model, "sonnet");
  }
  for (const bad of [{ creativity: 2 }, { complexity: -1 }, { trackMinutes: 0.2 }, { trackMinutes: 60 }, { composer: "gpt" }, { model: "opus-max" }, { surprises: "lots" }]) {
    assert.equal(validateMusicSettings(bad).ok, false, JSON.stringify(bad));
  }
});

test("the composer's input carries the controls, the palette, the genre's rules and what not to repeat", () => {
  const previous = sheet.summary(good(context));
  const input = composerInput(context, { ...MUSIC_DEFAULTS, creativity: 0.8 }, [previous], "Cumbia de la espuma");
  assert.equal(input.genre, "cumbia");
  assert.equal(input.vibe, "upbeat");
  assert.equal(input.controls.creativity, 0.8);
  assert.deepEqual(input.palette, sheet.PALETTES.cumbia);
  // The preset's rules: grooves by id and name, the defining lanes, modes, the bible's progressions, cells.
  assert.equal(input.rules.grooves.length, sheet.GROOVES.cumbia);
  assert.deepEqual(input.rules.grooves[0], { id: 0, name: "clásica" });
  assert.deepEqual(input.rules.defining, ["guiroLong", "guiroShort"]);
  assert.ok(input.rules.modes.includes("minor"));
  assert.ok(input.rules.progressions.some((p: string) => p.startsWith("i – iv – V7")));
  assert.ok(input.rules.melody.cells.length > 0);
  assert.equal(composerInput({ genre: "jazz", vibe: "night", bpm: 80 }, MUSIC_DEFAULTS, []).rules.grooves[0].walking_bass, true);
  assert.ok(input.target_bars > 40);
  assert.deepEqual(input.previous, [previous]);
  assert.equal(input.title_hint, "Cumbia de la espuma");
});

test("the composer knows the new genres: palette inside the track schema, their rules and the folklore grid", () => {
  const props = trackSchema.properties;
  for (const genre of ["rock", "pop", "cuarteto", "chacarera", "zamba"]) {
    assert.ok(props.genre.enum.includes(genre), genre);
    const input = composerInput({ genre, vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []);
    for (const role of ["comp", "lead", "bass"] as const) for (const name of input.palette[role]) assert.ok(props.instruments.properties[role].enum.includes(name), `${genre} ${role} ${name}`);
    assert.ok(input.rules.grooves.length >= 4, genre);
  }
  assert.equal(composerInput({ genre: "rock", vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []).palette.comp[0], "drive");
  const folk = composerInput({ genre: "chacarera", vibe: "chill", bpm: 94 }, MUSIC_DEFAULTS, []).rules;
  assert.equal(folk.swing, "triplet");
  assert.equal(folk.meter.engine_beat, "dotted_quarter");
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "prompts", "track.md"), "utf8"), /"triplet"/);
});

test("Claude's sheet is validated and used, with its usage", async () => {
  let calls = 0;
  const composer = createComposer({
    brain: async (input: any): Promise<BrainResult> => (calls++, { ok: true, decision: good(input), durationMs: 8000, usage }),
    settings: () => MUSIC_DEFAULTS,
  });
  const r = await composer.compose(context);
  assert.equal(calls, 1);
  assert.equal(r.source, "claude");
  assert.equal(r.sheet.genre, "cumbia");
  assert.deepEqual(r.usage, usage);
  assert.equal(r.durationMs, 8000);
});

test("falls back to the procedural generator when Claude fails, is off, or writes nonsense", async () => {
  const failing = createComposer({ brain: async () => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 60000 }), settings: () => MUSIC_DEFAULTS });
  const a = await failing.compose(context);
  assert.equal(a.source, "procedural");
  assert.equal(a.error, "timeout");
  assert.deepEqual(sheet.validate(a.sheet, context), a.sheet);

  const nonsense = createComposer({ brain: async () => ({ ok: true, decision: { title: "x" }, durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const b = await nonsense.compose(context);
  assert.equal(b.source, "procedural");
  assert.match(b.error || "", /invalid/);

  let called = false;
  const off = createComposer({ brain: async () => ((called = true), { ok: false, error: "x", usageLimit: false, durationMs: 1 }), settings: () => ({ ...MUSIC_DEFAULTS, composer: "procedural" }) });
  const c = await off.compose(context);
  assert.equal(called, false);
  assert.equal(c.source, "procedural");
});

test("the composer works inside the current genre and vibe, and remembers what it played", async () => {
  const inputs: any[] = [];
  const composer = createComposer({
    brain: async (input: any) => (inputs.push(input), { ok: true, decision: { ...good(input), genre: "jazz", vibe: "night" }, durationMs: 5 }),
    settings: () => MUSIC_DEFAULTS,
  });
  const first = await composer.compose(context);
  assert.equal(first.sheet.genre, "cumbia");
  assert.equal(first.sheet.vibe, "upbeat");
  await composer.compose(context);
  assert.equal(inputs[1].previous.length, 1);
  assert.equal(inputs[1].previous[0].title, first.sheet.title);
});

test("an hourly cap keeps the plan safe", async () => {
  let calls = 0;
  let now = 0;
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => ({ ...MUSIC_DEFAULTS, maxCompositionsPerHour: 2 }),
    now: () => now,
  });
  for (let i = 0; i < 4; i++) await composer.compose(context);
  assert.equal(calls, 2);
  now += 3600_001;
  await composer.compose(context);
  assert.equal(calls, 3);
});

test("with Claude switched off by the control center, the generator writes the sheet", async () => {
  let called = false;
  const composer = createComposer({ brain: async (input: any) => ((called = true), { ok: true, decision: good(input), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const r = await composer.compose(context, undefined, { claude: false });
  assert.equal(called, false);
  assert.equal(r.source, "procedural");
});

test("compositions go to the daily usage summary", async () => {
  const { UsageLog } = await import("../controller/usage.ts");
  const log = new UsageLog({ now: () => Date.parse("2026-10-25T15:00:00Z") });
  log.composition({ at: Date.parse("2026-10-25T15:00:00Z"), source: "claude", durationMs: 21000, usage, failed: false });
  log.composition({ at: Date.parse("2026-10-25T15:05:00Z"), source: "procedural", durationMs: 60000, failed: true });
  const day = log.today();
  assert.equal(day.compositions, 2);
  assert.equal(day.compositionsByClaude, 1);
  assert.equal(day.compositionErrors, 1);
  assert.equal(day.composerMs, 81000);
  assert.equal(day.outputTokens, 900);
  assert.equal(day.cacheCreationTokens, 1800);
  assert.equal(day.costUsd, 0.004);
});

test("C4: the composer's input carries the best-rated sheets as references and the worst traits as avoid, for that genre and vibe only", async () => {
  const best = { ...sheet.summary(good({ genre: "cumbia", vibe: "upbeat", bpm: 94 })), bpm: 94 };
  const worst = { key: "C", mode: "minor", progression: "Cm Fm G7 Cm", grooves: [1], instruments: { comp: "piano", lead: "flute", bass: "synth" } };
  const asked: string[] = [];
  const inputs: any[] = [];
  const composer = createComposer({
    brain: async (input: any): Promise<BrainResult> => (inputs.push(input), { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => MUSIC_DEFAULTS,
    ratings: (genre: string, vibe: string) => (asked.push(`${genre}/${vibe}`), genre === "cumbia" && vibe === "upbeat" ? { references: [best], avoid: [worst] } : { references: [], avoid: [] }),
  });
  await composer.compose(context);
  assert.deepEqual(inputs[0].references, [best]);
  assert.deepEqual(inputs[0].avoid, [worst]);
  await composer.compose({ genre: "cumbia", vibe: "chill", bpm: 94 });
  assert.equal("references" in inputs[1], false, "nothing rated for cumbia tranqui: the input stays as it was");
  assert.equal("avoid" in inputs[1], false);
  assert.deepEqual(asked, ["cumbia/upbeat", "cumbia/chill"]);
  // The brief kept for the Listening room leaves them out.
  const r = await composer.compose(context);
  assert.equal("references" in r.brief, false);
});

test("C4: the procedural generator gets the same lists", async () => {
  const ref = { ...sheet.summary(sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed: 5 })), bpm: 94 };
  const composer = createComposer({
    brain: async () => ({ ok: false, error: "off", usageLimit: false, durationMs: 1 }),
    settings: () => ({ ...MUSIC_DEFAULTS, composer: "procedural", creativity: 0 }),
    ratings: () => ({ references: [ref], avoid: [] }),
  });
  for (let i = 0; i < 5; i++) {
    const r = await composer.compose(context);
    if (r.sheet.key !== ref.key) continue; // the last tracks' keys stay away
    assert.equal(r.sheet.mode, ref.mode);
    return;
  }
  assert.fail("no track leaned on the reference");
});

test("C4: the ratings come from the tracks: up to 3 rated 4 or 5 as references, up to 3 rated 1 or 2 as avoid", async () => {
  const { Storage } = await import("../controller/storage.ts");
  const s = Storage.open(":memory:");
  const add = (genre: string, vibe: string, rating: number | null, seed: number) => {
    const sh = sheet.generate({ genre, vibe, bpm: 90, minutes: 3, seed });
    const id = s.recordTrack({ at: 10_000 - seed, number: seed, title: sh.title, genre, vibe, bpm: 90, source: "procedural", sheet: sh });
    if (rating !== null) s.rateTrack(id, rating);
    return sh;
  };
  const five = add("cumbia", "upbeat", 5, 1);
  const fourA = add("cumbia", "upbeat", 4, 2);
  const fourB = add("cumbia", "upbeat", 4, 3);
  add("cumbia", "upbeat", 4, 4); // older than the other 4s: the fourth best is left out
  add("cumbia", "upbeat", 3, 5);
  add("cumbia", "upbeat", null, 6);
  const one = add("cumbia", "upbeat", 1, 7);
  const two = add("cumbia", "upbeat", 2, 8);
  add("bossa", "chill", 5, 9);
  add("cumbia", "chill", 1, 10);
  const r = s.trackRatings("cumbia", "upbeat");
  // The best first, the newest first among equals (a lower seed played later here).
  assert.deepEqual(r.references, [five, fourA, fourB].map((x) => ({ ...sheet.summary(x), bpm: 90 })));
  const t = (x: any) => {
    const { key, mode, progression, grooves, instruments } = sheet.summary(x);
    return { key, mode, progression, grooves, instruments };
  };
  assert.deepEqual(r.avoid, [t(one), t(two)]);
  assert.deepEqual(s.trackRatings("lofi", "night"), { references: [], avoid: [] });
});
