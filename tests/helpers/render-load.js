// The loaded render check (#453, first #428's C2): the heaviest genre at the lightest Audio quality, rendered while
// one busy process per core loads the machine, timed on this process's CPU clock (scene/render-cost.js cpuClock,
// `process.cpuUsage`) against the same graph twice as costly. It lives here, used only by
// tests/music-render-load.test.cjs, which the `test` script runs alone after every other test file has finished, so
// its load slows no other file.
"use strict";
const os = require("node:os");
const { spawn } = require("node:child_process");
const { Tone, FM, PRESETS } = require("./web-audio.js");

// The gate is relative (#453, the maintainer's answer): CPU time still moved with a shared runner's contention (31.0%
// against a fixed 30% bound in run 49231835812), so no fixed share of real time decides it. Under one load, in this
// process, the real graph and the doubled-cost stand-in are rendered interleaved, the least of TRIES each, and the
// real one must take under RELATIVE_BOUND of the doubled one's CPU time: contention hits both sides alike, the real
// graph sits near 50% and a graph twice as costly near 100%. Fixed: neither bound moves to get a run through.
const RELATIVE_BOUND = 0.7;
// A loose absolute sanity bound on the real render alone: well under real time even under load.
const SANITY_BUDGET = 0.5;
// The least of a few renders on each side, interleaved so both meet the same moments of the runner.
const TRIES = 3;
// The length of each loaded render: the relative measure is the same on 10 s as on the whole demo (0.50 real against
// doubled, 1.00 doubled against doubled, locally), at a third of the time the whole demo takes (#453, C4).
const LOADED_SECONDS = 10;
// The short render that finds the heaviest preset.
const SEARCH_SECONDS = 8;
const LIGHTEST = () => FM.musicTiming.QUALITY_LIGHTEST;

// The load the kiosk plays under (a load average of 10 to 15 on 12 cores at home): one busy process per core the
// machine has, at the same priority as the render. Child processes, not worker threads: `process.cpuUsage` counts
// every thread of this process, and would read a worker's loop as the render's cost. Resolves a function that stops
// them.
function burn(cores = os.availableParallelism()) {
  const children = Array.from({ length: cores }, () =>
    spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore", env: {} }),
  );
  return () =>
    Promise.all(
      children.map(
        (child) =>
          new Promise((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) return resolve();
            child.once("exit", resolve);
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

// Renders `sheet` through `candidate` and through `reference` while every core is busy, interleaved, TRIES times
// each, and keeps the least of each side: `relative` is the candidate's CPU time over the reference's. The busy
// processes always stop, whatever the render does.
async function compare(sheet, { bpm, seconds = LOADED_SECONDS, candidate = realRender, reference = doubledRender } = {}) {
  const options = { bpm, seconds, quality: LIGHTEST() };
  const least = (best, tried) => (!best || tried.ratio < best.ratio ? tried : best);
  const stop = burn();
  let mine = null;
  let theirs = null;
  try {
    for (let i = 0; i < TRIES; i++) {
      mine = least(mine, await candidate(sheet, options));
      theirs = least(theirs, await reference(sheet, options));
    }
  } finally {
    await stop();
  }
  return { candidate: mine, reference: theirs, relative: mine.renderSeconds / theirs.renderSeconds };
}

// A graph twice as costly, for the test only: the real render run twice back to back, its two times added up over
// the same audio duration.
async function doubledRender(sheet, options) {
  const one = await realRender(sheet, options);
  const two = await realRender(sheet, options);
  const renderSeconds = one.renderSeconds + two.renderSeconds;
  return { ...one, renderSeconds, ratio: renderSeconds / one.seconds };
}

module.exports = { RELATIVE_BOUND, SANITY_BUDGET, TRIES, LOADED_SECONDS, SEARCH_SECONDS, burn, realRender, heaviest, compare, doubledRender };
