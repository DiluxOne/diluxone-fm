import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { MUSIC_DEFAULTS, validateMusicSettings } from "../controller/music-settings.ts";
import { createComposer, composerInput } from "../controller/composer.ts";
import { parseOutput } from "../controller/brain.ts";
import type { BrainResult } from "../controller/brain.ts";

const require = createRequire(import.meta.url);
const sheet = require("../scene/sheet.js");

const context = { genre: "cumbia", vibe: "upbeat", bpm: 94 };
const good = (input: any) => sheet.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 42 });
const usage = { input_tokens: 2100, output_tokens: 900, cost_usd: 0.004 };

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

test("the composer's input carries the controls, the palette and what not to repeat", () => {
  const previous = sheet.summary(good(context));
  const input = composerInput(context, { ...MUSIC_DEFAULTS, creativity: 0.8 }, [previous], "Cumbia de la espuma");
  assert.equal(input.genre, "cumbia");
  assert.equal(input.vibe, "upbeat");
  assert.equal(input.controls.creativity, 0.8);
  assert.deepEqual(input.palette, sheet.PALETTES.cumbia);
  assert.equal(input.grooves, sheet.GROOVES.cumbia);
  assert.ok(input.target_bars > 40);
  assert.deepEqual(input.previous, [previous]);
  assert.equal(input.title_hint, "Cumbia de la espuma");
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

test("the CLI's usage and cost come back with the result", () => {
  const out = JSON.stringify({ is_error: false, structured_output: { a: 1 }, total_cost_usd: 0.0123, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 } });
  const r = parseOutput(out, "");
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.usage, { input_tokens: 15, output_tokens: 20, cost_usd: 0.0123 });
});
