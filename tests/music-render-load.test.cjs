// The loaded render test (#453): the heaviest genre at the lightest Audio quality, under load, costs well under a
// fixed calibration render that does not use the radio's graph. Its measure is the render's own CPU time
// (`process.cpuUsage`), the load being other processes, and the gate is relative (real against the calibration,
// interleaved under one load), so contention hits both sides alike while a costlier graph does not move the
// reference. The `test` script runs this file alone, in its own `node --test` after every other test file has
// finished (tests/suite-isolation.test.mts), so its load slows no other file. The `.cjs` keeps it out of the parallel
// glob.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HELPER = path.join(__dirname, "helpers", "render-load.js");
// Absent before #453: the test says so on an assertion rather than failing to load.
const load = fs.existsSync(HELPER) ? require(HELPER) : {};
const { label } = require("./helpers/web-audio.js");
const LONG = { timeout: 15 * 60_000 };
const pct = (ratio) => `${(ratio * 100).toFixed(1)}%`;
// The heaviest preset, searched once (the search renders every preset), and one loaded session for both tests: the
// real graph and the doubled stand-in, interleaved with the calibration under the same load (#453, C4).
// The search counts the nodes and the automation each preset's render builds (#475), so the node mix test reads the
// heaviest's own render without rendering it again.
let search = null;
const searched = () =>
  (search ??= (async () => {
    const built = new Map();
    const top = await load.heaviest(async (sheet, options) => {
      const { result, inventory } = await inventoryOf(() => load.realRender(sheet, options));
      built.set(sheet, inventory);
      return result;
    });
    return { top, inventory: built.get(top.sheet) };
  })());
let session = null;
const loaded = () =>
  (session ??= (async () => {
    const { top } = await searched();
    const result = await load.compare(top.sheet, { bpm: top.bpm, candidates: { real: load.realRender, doubled: load.doubledRender } });
    return { top, result };
  })());

// What a render builds (#475): every audio node, by its kind (its class), made through the context's `create*`
// methods, and every automation call on an AudioParam, by its method. The methods are wrapped while `render` runs
// and put back after, whatever it does.
const AUTOMATION = ["setValueAtTime", "linearRampToValueAtTime", "exponentialRampToValueAtTime", "setTargetAtTime", "setValueCurveAtTime", "cancelScheduledValues", "cancelAndHoldAtTime"];
async function inventoryOf(render) {
  const nodes = {};
  const automation = {};
  const restore = [];
  const wrap = (owner, name, count) => {
    const original = Object.getOwnPropertyDescriptor(owner, name);
    if (!original || typeof original.value !== "function") return;
    owner[name] = function (...args) {
      const made = original.value.apply(this, args);
      count(made);
      return made;
    };
    restore.push(() => Object.defineProperty(owner, name, original));
  };
  for (let proto = OfflineAudioContext.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
    for (const name of Object.getOwnPropertyNames(proto))
      if (name.startsWith("create"))
        wrap(proto, name, (made) => {
          if (made instanceof AudioNode) nodes[made.constructor.name] = (nodes[made.constructor.name] || 0) + 1;
        });
  for (const name of AUTOMATION) wrap(AudioParam.prototype, name, () => (automation[name] = (automation[name] || 0) + 1));
  try {
    return { result: await render(), inventory: { nodes, automation } };
  } finally {
    for (const put of restore.reverse()) put();
  }
}
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const shares = (counts) => Object.fromEntries(Object.entries(counts).map(([kind, n]) => [kind, n / total(counts)]));

// C4 (#453): the two serial render files ran ahead of the end-to-end suite long enough to push the `test` job past its
// 30-minute limit (run 49250453098). What they render, in seconds of audio, stays under a budget: about half of what
// they rendered then (934 s, now 474 s), so a longer render, another try or another loaded session shows here first.
const PLANNED_BUDGET_SECONDS = 480;
test("C4: the serial render files render at most 480 s of audio in all", () => {
  assert.equal(typeof load.plannedSeconds, "function", "tests/helpers/render-load.js says what the render files render");
  const { PRESETS } = require("./helpers/web-audio.js");
  const planned = load.plannedSeconds(PRESETS.length);
  // The calibration's short checks (#475: the one that counts what it builds, and the one that shows it does not use
  // the radio's graph) are counted too, and the calibration renders no longer than the real graph.
  assert.equal(typeof load.CHECK_SECONDS, "number", "tests/helpers/render-load.js says how long the calibration's short checks render");
  assert.equal(planned.load, PRESETS.length * load.SEARCH_SECONDS + 2 * load.CHECK_SECONDS + load.TRIES * load.LOADED_SECONDS * 4, "the loaded file's renders are all counted");
  assert.ok(planned.total <= PLANNED_BUDGET_SECONDS, `the render files render ${planned.total} s of audio (load ${planned.load} s, cost ${planned.cost} s)`);
});

// The load is other processes: while it is up, this process's CPU clock (the one the render is timed on) barely
// moves, so the busy loops are never read as the render's cost.
test("C1: the busy loops run in other processes, outside the CPU time the render is measured on", async () => {
  assert.equal(typeof load.burn, "function", "tests/helpers/render-load.js loads the machine");
  const stop = load.burn(2);
  const from = process.cpuUsage();
  try {
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    await stop();
  }
  const { user, system } = process.cpuUsage(from);
  const ms = (user + system) / 1000;
  assert.ok(ms < 300, `this process spent ${ms.toFixed(0)} ms of CPU in 1 s while the machine was loaded`);
});

// A child that cannot start emits `error`: burn() handles it, and its stop still resolves.
test("C1: the busy loops survive a child that fails to start", async () => {
  const stop = load.burn(1, "/nonexistent/node-for-the-render-load-test");
  await new Promise((r) => setTimeout(r, 200));
  await stop();
});

// The reference never depends on the graph under test (#453's review): with the radio's graph and render out of
// reach, the calibration still renders, so a costlier graph cannot make the reference costlier too.
test("C3: the calibration render does not use the radio's graph", LONG, async () => {
  assert.equal(typeof load.calibrationRender, "function", "tests/helpers/render-load.js has a fixed calibration render");
  const { FM } = require("./helpers/web-audio.js");
  const { buildGraph, sheetEngine } = FM.music;
  const { measure } = FM.renderCost;
  const away = () => {
    throw new Error("the calibration used the radio's graph");
  };
  FM.music.buildGraph = FM.music.sheetEngine = FM.renderCost.measure = away;
  try {
    const result = await load.calibrationRender(null, { seconds: load.CHECK_SECONDS });
    assert.equal(result.seconds, load.CHECK_SECONDS);
    assert.ok(result.renderSeconds > 0, "the calibration takes CPU time");
  } finally {
    Object.assign(FM.music, { buildGraph, sheetEngine });
    FM.renderCost.measure = measure;
  }
});

// The calibration is made of what the radio's graph is made of (#475): a fixed graph of oscillators and filters ran
// each kind of node at its own speed on each CPU family, so the real graph measured 19% of it on one runner and 46% on
// another, and no fixed bound told today's graph from a graph twice as costly on both. Built from the same kinds of
// node, in the same shares, with the same automation per node, as the heaviest preset's render at the lightest Audio
// quality, the calibration speeds up or slows down with the hardware the way the graph does.
// The search's heaviest moves among a few presets, whose mixes differ (rock's oscillators are 9% of its nodes,
// cumbia/pop's 2%), and the inventory is their average: each kind's share within 5 points of the graph's, the
// automation per node within a factor of 1.4. The graph of #453 missed by 20 points and by a factor of 7.
const SHARE_TOLERANCE = 0.05;
const AUTOMATION_FACTOR = 1.4;
test("C1: the calibration builds the heaviest graph's kinds of node, in its shares", LONG, async (t) => {
  assert.equal(typeof load.calibrationRender, "function", "tests/helpers/render-load.js has a fixed calibration render");
  const { top, inventory: real } = await searched();
  const { inventory: calibration } = await inventoryOf(() => load.calibrationRender(null, { seconds: load.CHECK_SECONDS }));
  const realShares = shares(real.nodes);
  const calibrationShares = shares(calibration.nodes);
  t.diagnostic(`${label(top.preset)} builds ${JSON.stringify(real.nodes)}; the calibration ${JSON.stringify(calibration.nodes)}`);
  const kinds = [...new Set([...Object.keys(realShares), ...Object.keys(calibrationShares)])].sort();
  for (const kind of kinds) {
    // Every kind the graph builds is in the calibration; one only some of the heaviest presets build (cumbia/pop's
    // channel merger) may be in the calibration alone, its share within the tolerance.
    if (real.nodes[kind] > 0) assert.ok(calibration.nodes[kind] > 0, `${kind}: ${real.nodes[kind] || 0} in ${label(top.preset)}'s graph, ${calibration.nodes[kind] || 0} in the calibration`);
    const gap = Math.abs((realShares[kind] || 0) - (calibrationShares[kind] || 0));
    assert.ok(gap <= SHARE_TOLERANCE, `${kind}: ${pct(realShares[kind] || 0)} of ${label(top.preset)}'s nodes, ${pct(calibrationShares[kind] || 0)} of the calibration's`);
  }
  const perNode = (built) => total(built.automation) / total(built.nodes);
  const density = perNode(calibration) / perNode(real);
  t.diagnostic(`automation per node: ${perNode(real).toFixed(2)} in ${label(top.preset)}'s graph, ${perNode(calibration).toFixed(2)} in the calibration`);
  assert.ok(Math.max(density, 1 / density) <= AUTOMATION_FACTOR, `the calibration automates ${pct(density)} of what ${label(top.preset)}'s graph does per node`);
});

// The maintainer's measure (#453): CPU time still moves with a shared runner's contention (31.0% against a fixed 30%),
// so the gate is relative. Under one load, in this process, the real graph and the fixed calibration are rendered
// interleaved, the least of TRIES each; the real one must take under RELATIVE_BOUND of the calibration's time.
// Contention hits both sides alike. A loose absolute bound only says the real render stays well under real time.
test("C1: under load the heaviest genre at the lightest Audio quality costs well under the calibration", LONG, async (t) => {
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with the calibration under load");
  assert.equal(load.RELATIVE_BOUND, 0.7, "the real graph takes under 70% of the calibration's CPU time");
  assert.equal(load.SANITY_BUDGET, 0.5, "the loose absolute bound is 50% of real time");
  const { top, result } = await loaded();
  const real = result.candidates.real;
  const cpus = os.cpus();
  t.diagnostic(`runner: ${cpus.length ? cpus[0].model.trim() : "unknown CPU"}, ${os.availableParallelism()} cores`);
  result.tries.forEach((tried, i) => {
    const seconds = (s) => (typeof s === "number" ? `${s.toFixed(3)} s` : "none");
    const relative = (s) => (typeof s === "number" ? pct(s / tried.reference) : "none");
    t.diagnostic(`try ${i + 1}: real ${seconds(tried.real)}, doubled ${seconds(tried.doubled)}, calibration ${seconds(tried.reference)}; relative real ${relative(tried.real)}, doubled ${relative(tried.doubled)}`);
  });
  t.diagnostic(`${label(top.preset)} under load: ${pct(real.ratio)} of real time, calibration ${pct(result.reference.ratio)}, relative ${pct(real.relative)}`);
  assert.ok(real.relative < load.RELATIVE_BOUND, `${label(top.preset)} takes ${pct(real.relative)} of the calibration's time under load`);
  assert.ok(real.ratio < load.SANITY_BUDGET, `${label(top.preset)} under load takes ${pct(real.ratio)} of real time`);
});

// C3 (#453): the loaded check tells a costlier graph apart. The heaviest sheet rendered through a stand-in twice as
// costly (the real render run twice back to back, for the test only), against the same fixed calibration in the same
// loaded session, is reported over the relative bound.
test("C3: a music graph twice as costly fails the loaded check", LONG, async (t) => {
  assert.equal(typeof load.doubledRender, "function", "tests/helpers/render-load.js has a doubled-cost stand-in");
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with the calibration under load");
  // Against the calibration made of the graph's own kinds of node (#475), not #453's oscillator voices, whose share
  // of the graph moved 2.4 times from one CPU family to another.
  assert.equal(typeof load.NODE_INVENTORY, "object", "the calibration is built from the graph's frozen node inventory");
  assert.equal(load.RELATIVE_BOUND, 0.7, "a doubled graph takes at least 70% of the calibration's CPU time");
  const { top, result } = await loaded();
  const doubled = result.candidates.doubled;
  t.diagnostic(`${label(top.preset)} at twice the cost under load: ${pct(doubled.ratio)} of real time, relative ${pct(doubled.relative)}`);
  assert.ok(doubled.relative >= load.RELATIVE_BOUND, `a doubled graph passes the loaded check at ${pct(doubled.relative)} of the calibration`);
});
