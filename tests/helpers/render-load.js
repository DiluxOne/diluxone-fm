// The loaded render check (#453, first #428's C2): the heaviest genre at the lightest Audio quality, rendered while
// one busy process per core loads the machine, timed on this process's CPU clock (scene/render-cost.js cpuClock,
// `process.cpuUsage`). It lives here, used only by tests/music-render-load.test.cjs, which the `test` script runs
// alone after every other test file has finished, so its load slows no other file.
"use strict";
const os = require("node:os");
const { spawn } = require("node:child_process");
const { Tone, FM, PRESETS } = require("./web-audio.js");

// The share of real time the heaviest genre may take under load, on the render's own CPU time. Fixed: it never moves
// to get a run through. It was 70% on the wall clock, beside the parallel test files, whose work the wall clock read
// as the render's own (71-72% on docs-only pull requests). The CPU time counts only what this process spends on the
// render, whatever the scheduler does with the busy processes (they are other processes, so their CPU is not
// counted): what the load still adds is what it costs the render itself (caches, shared cores). 30% keeps the real
// graph under it and fails a graph twice as costly (#453, the maintainer's choice).
const LOADED_BUDGET = 0.3;
// A shared runner's own neighbours can still inflate even the CPU time: the least of a few tries, one under the bound
// being enough.
const TRIES = 3;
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

// Renders `sheet` through `render` while every core is busy: the least of up to TRIES, stopping at the first one
// under the bound. The busy processes always stop, whatever the render does.
async function loaded(sheet, { bpm, seconds = FM.renderCost.DEMO_SECONDS, render = realRender, budget = LOADED_BUDGET } = {}) {
  const stop = burn();
  let result = null;
  try {
    for (let i = 0; i < TRIES && !(result && result.ratio < budget); i++) {
      const tried = await render(sheet, { bpm, seconds, quality: LIGHTEST() });
      if (!result || tried.ratio < result.ratio) result = tried;
    }
  } finally {
    await stop();
  }
  return result;
}

// A graph twice as costly, for the test only: the real render run twice back to back, its two times added up over
// the same audio duration.
async function doubledRender(sheet, options) {
  const one = await realRender(sheet, options);
  const two = await realRender(sheet, options);
  const renderSeconds = one.renderSeconds + two.renderSeconds;
  return { ...one, renderSeconds, ratio: renderSeconds / one.seconds };
}

module.exports = { LOADED_BUDGET, TRIES, SEARCH_SECONDS, burn, realRender, heaviest, loaded, doubledRender };
