// What the music costs to render (#428): every genre and style's demo sheet (scene/render-cost.js demoSheet, a fixed
// seed, 30 s) played through the radio's real graph (scene/music.js buildGraph) on the real Tone.js and a real Web
// Audio engine (tests/helpers/web-audio.js), rendered offline at the Audio quality setting's profiles
// (scene/music-timing.js): the audio's render (not the engine's scheduling, which runs on the page's main thread)
// timed on the process's CPU clock against the sheet's duration. On air, a graph that costs more than real time is
// silence while the page believes it plays (the night of 2026-12-13).
const test = require("node:test");
const assert = require("node:assert/strict");
const { Tone, FM, PRESETS, label } = require("./helpers/web-audio.js");

// The share of the sheet's duration a render may take (the PRD's C1).
const BUDGET = 0.35;
// The unit tests run four files at a time on a runner with few cores: the other files' work inflates even the CPU
// time a render takes (the audio thread's caches and switches). A render's own cost is the least of a few tries;
// one under the budget is enough.
const TRIES = 3;
async function cost(sheet, bpm, quality, budget = BUDGET, seconds = FM.renderCost?.DEMO_SECONDS) {
  let best = null;
  for (let i = 0; i < TRIES && !(best && best.ratio <= budget); i++) {
    const result = await FM.renderCost.measure(Tone, sheet, { bpm, quality, seconds });
    if (!best || result.ratio < best.ratio) best = result;
  }
  return best;
}

// The Audio quality setting's profiles (scene/music-timing.js): every choice at its cheapest, and the defaults (the
// sound as it always was). The budget holds at the lightest; the default is reported, under real time.
const LIGHTEST = () => FM.musicTiming.QUALITY_LIGHTEST;
// The defaults, but for the plucked strings: Tone's comb filter is an AudioWorklet, and this engine runs a worklet's
// JavaScript through Node's event loop (it throws on Tone's processor and renders silence, at several times real
// time), nothing like the browser's audio thread. Its cost is the browser's to show (the page's render load).
const DEFAULTS = () => ({ ...FM.musicTiming.QUALITY_DEFAULTS, plucked: "synth" });
const DEFAULT_BUDGET = 1;
const pct = (ratio) => `${(ratio * 100).toFixed(1)}%`;
// The report's renders: 8 s of each sheet, enough to time it, short enough for the unit tests.
const REPORT_SECONDS = 8;
// Rendering every preset takes minutes on a runner: longer than the test-first check's default per-test timeout.
const LONG = { timeout: 15 * 60_000 };
// The C1 budget's test may also wait for a quiet machine before it measures again.
const QUIET_WAIT_MS = 10 * 60_000;
const LONGER = { timeout: LONG.timeout + QUIET_WAIT_MS };

// Waits until the machine's load (the last minute's average) is under its cores, at most `limitMs`; this process
// sleeps meanwhile, so its own share is out of it. Says how long it waited.
async function quiet(limitMs = QUIET_WAIT_MS) {
  const os = require("node:os");
  const cores = os.availableParallelism();
  const from = Date.now();
  while (os.loadavg()[0] >= cores && Date.now() - from < limitMs) await new Promise((r) => setTimeout(r, 5000));
  return Date.now() - from;
}

test("C1: every genre and style's demo sheet renders offline at the lightest Audio quality in at most 35% of its duration", LONGER, async (t) => {
  assert.equal(typeof FM.renderCost?.measure, "function", "scene/render-cost.js measures a render");
  assert.equal(typeof FM.music.buildGraph, "function", "scene/music.js builds its graph on a given context");
  assert.ok(FM.musicTiming.QUALITY_LIGHTEST, "the Audio quality setting has a lightest profile");
  const quality = LIGHTEST();
  const costs = [];
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const result = await cost(sheet, bpm, quality);
    assert.equal(result.sampleRate, quality.sampleRate, `${label(preset)} renders at the profile's rate`);
    assert.equal(result.seconds, FM.renderCost.DEMO_SECONDS);
    assert.ok(result.peak > 0.01, `${label(preset)} sounds (peak ${result.peak})`);
    t.diagnostic(`${label(preset)}: ${pct(result.ratio)} of real time at the lightest`);
    costs.push({ preset, sheet, bpm, ratio: result.ratio });
  }
  // A preset over the budget is measured again at the end, once the suite's other files (which share the runner's
  // few cores with this one, and inflate even its CPU time: twice its cost alone on a 2-core runner beside the beach
  // simulations) have let the machine go quiet, or QUIET_WAIT_MS has passed. The budget never moves.
  const again = costs.filter((c) => !(c.ratio <= BUDGET));
  if (again.length) t.diagnostic(`waited ${Math.round((await quiet()) / 1000)} s for a quiet machine`);
  for (const entry of again) {
    const again = await cost(entry.sheet, entry.bpm, quality);
    t.diagnostic(`${label(entry.preset)} again: ${pct(again.ratio)} of real time at the lightest`);
    entry.ratio = Math.min(entry.ratio, again.ratio);
  }
  const over = costs.filter((c) => !(c.ratio <= BUDGET)).map((c) => `${label(c.preset)} ${pct(c.ratio)}`);
  assert.deepEqual(over, [], `over the ${BUDGET * 100}% budget`);
});

// The report at the defaults: every preset on a shorter render, then what each choice of the setting saves on the
// heaviest, one at a time at its cheapest. Only the whole default profile is held to a budget (under real time on
// the runner's CPU): the rest says what each choice costs, for the admin picking one on a loaded machine. The plucked
// strings render with their native synths here (DEFAULTS above).
test("C1: at the default Audio quality every preset renders under real time, and each choice's saving is reported", LONG, async (t) => {
  assert.ok(FM.musicTiming.QUALITY_DEFAULTS, "the Audio quality setting has defaults");
  const quality = DEFAULTS();
  let heaviest = null;
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const result = await FM.renderCost.measure(Tone, sheet, { bpm, quality, seconds: REPORT_SECONDS });
    assert.equal(result.sampleRate, 44100, "the default runs at 44.1 kHz");
    assert.ok(result.peak > 0.01, `${label(preset)} sounds at the defaults (peak ${result.peak})`);
    t.diagnostic(`${label(preset)}: ${pct(result.ratio)} of real time at the defaults`);
    if (!heaviest || result.ratio > heaviest.ratio) heaviest = { preset, ratio: result.ratio };
  }
  const { sheet, bpm } = FM.renderCost.demoSheet(heaviest.preset.genre, heaviest.preset.style);
  const whole = await cost(sheet, bpm, quality, DEFAULT_BUDGET, REPORT_SECONDS);
  t.diagnostic(`${label(heaviest.preset)}, the heaviest: ${pct(whole.ratio)} at the defaults`);
  assert.ok(whole.ratio < DEFAULT_BUDGET, `${label(heaviest.preset)} at the defaults takes ${pct(whole.ratio)} of real time`);
  for (const key of FM.musicTiming.QUALITY_KEYS.filter((k) => k !== "plucked")) {
    const one = { ...quality, [key]: LIGHTEST()[key] };
    const result = await FM.renderCost.measure(Tone, sheet, { bpm, quality: one, seconds: REPORT_SECONDS });
    t.diagnostic(`${label(heaviest.preset)} with ${key} at ${LIGHTEST()[key]}: ${pct(result.ratio)} (defaults ${pct(whole.ratio)})`);
  }
});

// The load the kiosk plays under (C2: a load average of 10 to 15 on 12 cores at home): one busy thread per core
// the machine has, at the same priority as the render.
const LOADED_BUDGET = 0.7;
function burn() {
  const { Worker } = require("node:worker_threads");
  const workers = Array.from({ length: require("node:os").availableParallelism() }, () => new Worker("for (;;) {}", { eval: true }));
  return () => Promise.all(workers.map((w) => w.terminate()));
}

test("C2: at the lightest Audio quality the heaviest genre still renders well under real time while every core is busy", LONG, async (t) => {
  assert.equal(typeof FM.renderCost?.measure, "function", "scene/render-cost.js measures a render");
  // The heaviest preset on a short render, then its whole demo under load, on the wall clock (the load is ours).
  let heaviest = null;
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const { ratio } = await FM.renderCost.measure(Tone, sheet, { bpm, seconds: 8, quality: LIGHTEST() });
    if (!heaviest || ratio > heaviest.ratio) heaviest = { preset, ratio };
  }
  const { sheet, bpm } = FM.renderCost.demoSheet(heaviest.preset.genre, heaviest.preset.style);
  // On the wall clock a shared runner's own neighbours add to our load: the least of a few tries, as in cost() above,
  // one under the bound being enough (the bound itself never moves).
  const stop = burn();
  let result = null;
  try {
    for (let i = 0; i < TRIES && !(result && result.ratio < LOADED_BUDGET); i++) {
      const tried = await FM.renderCost.measure(Tone, sheet, { bpm, quality: LIGHTEST(), now: () => performance.now() });
      if (!result || tried.ratio < result.ratio) result = tried;
    }
  } finally {
    await stop();
  }
  t.diagnostic(`${label(heaviest.preset)} under load: ${(result.ratio * 100).toFixed(1)}% of real time`);
  assert.ok(result.ratio < LOADED_BUDGET, `${label(heaviest.preset)} under load takes ${(result.ratio * 100).toFixed(1)}% of real time`);
});
