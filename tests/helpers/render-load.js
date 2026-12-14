// The loaded render check (#453, first #428's C2): the heaviest genre at the lightest Audio quality, rendered while
// one busy process per core loads the machine, timed on this process's CPU clock (scene/render-cost.js cpuClock,
// `process.cpuUsage`) against a fixed calibration render that does not use the radio's graph. It lives here, used
// only by tests/music-render-load.test.cjs, which the `test` script runs alone after every other test file has
// finished, so its load slows no other file.
"use strict";
const os = require("node:os");
const { spawn } = require("node:child_process");
const { Tone, FM, PRESETS } = require("./web-audio.js");

// The gate is relative (#453, the maintainer's answer): CPU time still moved with a shared runner's contention (31.0%
// against a fixed 30% bound in run 49231835812), so no fixed share of real time decides it. Under one load, in this
// process, the real graph and a fixed calibration render (calibrationRender below: raw Web Audio nodes on the same
// engine, never scene/music.js) are rendered interleaved, the least of TRIES each, and the real one must take under
// RELATIVE_BOUND of the calibration's CPU time. Contention hits both sides alike, and the reference does not move
// with the graph: the real graph sits near 50% of it and a graph twice as costly near 100%. Fixed: neither bound
// moves to get a run through.
const RELATIVE_BOUND = 0.7;
// A loose absolute sanity bound on the real render alone: well under real time even under load.
const SANITY_BUDGET = 0.5;
// The least of a few renders on each side, interleaved so both meet the same moments of the runner.
const TRIES = 3;
// The length of each loaded render (#453, C4: the serial render files must not lengthen the `test` job). Both tests'
// renders share one loaded session (compare's `candidates`), so the load is up once. Shorter renders read the
// sheets' lighter first seconds: at 4 s the real graph fell to about 35% of the calibration and the doubled one to
// 70%, on the bound; at 8 s they sit near 47% and 94%.
const LOADED_SECONDS = 8;
// The calibration's size: voices of oscillator, filter, envelope and panner into one bus, a 1.2 s convolver (the
// lightest profile's room) and a 1024-point wave shaper (its shapers). Sized so the heaviest real graph costs about
// half of it on the same machine.
const CALIBRATION_VOICES = 384;
// The render, without load, that finds the heaviest preset (shorter ones pick a preset whose first seconds are busy).
const SEARCH_SECONDS = 8;
// The length of tests/music-render-cost.test.cjs's renders (#453, C4): its budget's at the lightest profile and its
// report's at the defaults, the first seconds of each demo sheet.
const BUDGET_SECONDS = 10;
const REPORT_SECONDS = 4;
const LIGHTEST = () => FM.musicTiming.QUALITY_LIGHTEST;

// The load the kiosk plays under (a load average of 10 to 15 on 12 cores at home): one busy process per core the
// machine has, at the same priority as the render. Child processes, not worker threads: `process.cpuUsage` counts
// every thread of this process, and would read a worker's loop as the render's cost. Resolves a function that stops
// them.
function burn(cores = os.availableParallelism(), command = process.execPath) {
  const children = Array.from({ length: cores }, () => {
    const child = spawn(command, ["-e", "for (;;) {}"], { stdio: "ignore", env: {} });
    // A child that fails to start (or to be killed) emits `error`: unhandled, it would end the test process.
    child.on("error", () => {});
    return child;
  });
  return () =>
    Promise.all(
      children.map(
        (child) =>
          new Promise((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return resolve();
            child.once("exit", resolve);
            child.once("error", resolve);
            child.kill("SIGKILL");
          }),
      ),
    );
}

// The real render: scene/render-cost.js measure, on its CPU clock.
const realRender = (sheet, options) => FM.renderCost.measure(Tone, sheet, options);

// The heaviest preset at the lightest profile on short renders (no load), with its demo sheet.
async function heaviest(render = realRender) {
  let top = null;
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const { ratio } = await render(sheet, { bpm, seconds: SEARCH_SECONDS, quality: LIGHTEST() });
    if (!top || ratio > top.ratio) top = { preset, sheet, bpm, ratio };
  }
  return top;
}

// The reference the loaded check measures against: a fixed Web Audio graph built directly on the engine's
// OfflineAudioContext (no Tone, no scene/music.js), so a costlier radio graph never makes it costlier. `sheet` is
// ignored; it renders `seconds` at the quality's sample rate, timed on the same CPU clock as the real render.
async function calibrationRender(_sheet, { seconds = LOADED_SECONDS, quality = LIGHTEST(), voices = CALIBRATION_VOICES } = {}) {
  const rate = FM.renderCost.sampleRate(quality);
  const context = new OfflineAudioContext(2, Math.round(seconds * rate), rate);
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const impulse = context.createBuffer(2, Math.round(1.2 * rate), rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] = noise() * Math.exp((-4 * i) / data.length);
  }
  const room = context.createConvolver();
  room.buffer = impulse;
  room.connect(context.destination);
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(2 * ((2 * i) / (curve.length - 1) - 1));
  const shaper = context.createWaveShaper();
  shaper.curve = curve;
  shaper.connect(context.destination);
  const bus = context.createGain();
  bus.gain.value = 0.05;
  bus.connect(shaper);
  bus.connect(room);
  for (let v = 0; v < voices; v++) {
    const osc = context.createOscillator();
    osc.type = ["sawtooth", "square", "triangle"][v % 3];
    osc.frequency.value = 110 * (1 + v / 7);
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 800 + (v % 32) * 50;
    filter.Q.value = 2;
    const env = context.createGain();
    env.gain.setValueAtTime(0, 0);
    for (let t = 0; t < seconds; t += 0.25) {
      env.gain.linearRampToValueAtTime(0.5, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.01, t + 0.24);
    }
    const pan = context.createStereoPanner();
    pan.pan.value = (v % 5) / 2.5 - 1;
    osc.connect(filter).connect(env).connect(pan).connect(bus);
    osc.start(0);
  }
  const started = FM.renderCost.cpuClock();
  const buffer = await context.startRendering();
  const renderSeconds = (FM.renderCost.cpuClock() - started) / 1000;
  return { ratio: renderSeconds / seconds, renderSeconds, seconds, sampleRate: buffer.sampleRate };
}

// Renders `sheet` through every one of `candidates` (named render functions) and through `reference` while every core
// is busy, interleaved, TRIES times each, and keeps the least of each: each candidate's `relative` is its CPU time over
// the reference's. One loaded session serves every candidate, so the load is started once. The busy processes always
// stop, whatever the render does.
async function compare(sheet, { bpm, seconds = LOADED_SECONDS, candidates = { real: realRender }, reference = calibrationRender } = {}) {
  const options = { bpm, seconds, quality: LIGHTEST() };
  const least = (best, tried) => (!best || tried.ratio < best.ratio ? tried : best);
  const names = Object.keys(candidates);
  const best = {};
  let theirs = null;
  const stop = burn();
  try {
    for (let i = 0; i < TRIES; i++) {
      for (const name of names) best[name] = least(best[name], await candidates[name](sheet, options));
      theirs = least(theirs, await reference(sheet, options));
    }
  } finally {
    await stop();
  }
  const results = {};
  for (const name of names) results[name] = { ...best[name], relative: best[name].renderSeconds / theirs.renderSeconds };
  return { reference: theirs, candidates: results };
}

// The audio seconds the two serial render files render (#453, C4), from their lengths: what tests/suite-isolation
// holds under a budget so they cannot grow back into the `test` job's time. `presets`: how many presets there are.
function plannedSeconds(presets) {
  const search = presets * SEARCH_SECONDS;
  // Per try: the real graph, the doubled stand-in (two real renders) and the calibration.
  const loaded = TRIES * LOADED_SECONDS * (1 + 2 + 1);
  // The budget: every preset once (a retry only when one is over it); the report: every preset, the heaviest again
  // and once per quality key but the plucked strings.
  const budget = presets * BUDGET_SECONDS;
  const report = (presets + 1 + FM.musicTiming.QUALITY_KEYS.length - 1) * REPORT_SECONDS;
  return { load: search + loaded, cost: budget + report, total: search + loaded + budget + report };
}

// A graph twice as costly, for the test only: the real render run twice back to back, its two times added up over
// the same audio duration.
async function doubledRender(sheet, options) {
  const one = await realRender(sheet, options);
  const two = await realRender(sheet, options);
  const renderSeconds = one.renderSeconds + two.renderSeconds;
  return { ...one, renderSeconds, ratio: renderSeconds / one.seconds };
}

module.exports = {
  RELATIVE_BOUND,
  SANITY_BUDGET,
  TRIES,
  LOADED_SECONDS,
  SEARCH_SECONDS,
  BUDGET_SECONDS,
  REPORT_SECONDS,
  CALIBRATION_VOICES,
  burn,
  realRender,
  heaviest,
  calibrationRender,
  compare,
  doubledRender,
  plannedSeconds,
};
