// What the music costs to render (#428): every genre and style's demo sheet (scene/render-cost.js demoSheet, a fixed
// seed, 30 s) played through the radio's real graph (scene/music.js buildGraph) on the real Tone.js and a real Web
// Audio engine (tests/helpers/web-audio.js), rendered offline at the scene's settings (scene/music-timing.js
// CONTEXT_OPTIONS), and timed on the process's CPU clock against the sheet's duration. On air, a graph that costs
// more than real time is silence while the page believes it plays (the night of 2026-12-13).
const test = require("node:test");
const assert = require("node:assert/strict");
const { Tone, FM, PRESETS, label } = require("./helpers/web-audio.js");

// The share of the sheet's duration a render may take (the PRD's C1).
const BUDGET = 0.35;
// The unit tests run four files at a time on a runner with few cores: the other files' work inflates even the CPU
// time a render takes (the audio thread's caches and switches). A render's own cost is the least of a few tries;
// one under the budget is enough.
const TRIES = 3;
async function cost(sheet, bpm) {
  let best = null;
  for (let i = 0; i < TRIES && !(best && best.ratio <= BUDGET); i++) {
    const result = await FM.renderCost.measure(Tone, sheet, { bpm });
    if (!best || result.ratio < best.ratio) best = result;
  }
  return best;
}

test("C1: every genre and style's demo sheet renders offline at the scene's settings in at most 35% of its duration", async (t) => {
  assert.equal(typeof FM.renderCost?.measure, "function", "scene/render-cost.js measures a render");
  assert.equal(typeof FM.music.buildGraph, "function", "scene/music.js builds its graph on a given context");
  const rate = FM.musicTiming.CONTEXT_OPTIONS.sampleRate;
  assert.ok(Number.isFinite(rate), "the scene's context names its sample rate");
  const costs = [];
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const result = await cost(sheet, bpm);
    assert.equal(result.sampleRate, rate, `${label(preset)} renders at the scene's rate`);
    assert.equal(result.seconds, FM.renderCost.DEMO_SECONDS);
    assert.ok(result.peak > 0.01, `${label(preset)} sounds (peak ${result.peak})`);
    t.diagnostic(`${label(preset)}: ${(result.ratio * 100).toFixed(1)}% of real time`);
    costs.push([label(preset), result.ratio]);
  }
  const over = costs.filter(([, ratio]) => !(ratio <= BUDGET)).map(([name, ratio]) => `${name} ${(ratio * 100).toFixed(1)}%`);
  assert.deepEqual(over, [], `over the ${BUDGET * 100}% budget`);

  // What each of the graph's costs is worth on the heaviest one: the render with that setting back at what it was
  // before #428. Printed, never asserted: it says which cut pays when the budget is tight again.
  const [heaviest] = costs.sort((a, b) => b[1] - a[1]);
  const preset = PRESETS.find((p) => label(p) === heaviest[0]);
  const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
  const BEFORE = { rate: { rate: 44100 }, roomSeconds: { cost: { roomSeconds: 2.4 } }, oversample: { cost: { oversample: "4x" } }, shaperPoints: { cost: { shaperPoints: 2048 } } };
  for (const [name, change] of Object.entries(BEFORE)) {
    const result = await FM.renderCost.measure(Tone, sheet, { bpm, ...change, cost: { ...FM.music.COST, ...change.cost } });
    t.diagnostic(`${heaviest[0]} with the old ${name}: ${(result.ratio * 100).toFixed(1)}% (now ${(heaviest[1] * 100).toFixed(1)}%)`);
  }
});

// The load the kiosk plays under (C2: a load average of 10 to 15 on 12 cores at home): one busy thread per core
// the machine has, at the same priority as the render.
function burn() {
  const { Worker } = require("node:worker_threads");
  const workers = Array.from({ length: require("node:os").availableParallelism() }, () => new Worker("for (;;) {}", { eval: true }));
  return () => Promise.all(workers.map((w) => w.terminate()));
}

test("C2: the heaviest genre still renders well under real time while every core is busy", async (t) => {
  assert.equal(typeof FM.renderCost?.measure, "function", "scene/render-cost.js measures a render");
  // The heaviest preset on a short render, then its whole demo under load, on the wall clock (the load is ours).
  let heaviest = null;
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const { ratio } = await FM.renderCost.measure(Tone, sheet, { bpm, seconds: 8 });
    if (!heaviest || ratio > heaviest.ratio) heaviest = { preset, ratio };
  }
  const { sheet, bpm } = FM.renderCost.demoSheet(heaviest.preset.genre, heaviest.preset.style);
  const stop = burn();
  let result;
  try {
    result = await FM.renderCost.measure(Tone, sheet, { bpm, now: () => performance.now() });
  } finally {
    await stop();
  }
  t.diagnostic(`${label(heaviest.preset)} under load: ${(result.ratio * 100).toFixed(1)}% of real time`);
  assert.ok(result.ratio < 0.7, `${label(heaviest.preset)} under load takes ${(result.ratio * 100).toFixed(1)}% of real time`);
});
