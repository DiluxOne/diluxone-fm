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
