// The loaded render check (#453, first #428's C2): the heaviest genre at the lightest Audio quality, rendered on the
// wall clock while one busy thread per core loads the machine. It lives here, used only by
// tests/music-render-load.test.cjs, which the `test` script runs alone after every other test file has finished: the
// busy threads would slow the parallel files, and the parallel files would inflate this wall-clock measure.
"use strict";
const os = require("node:os");
const { Worker } = require("node:worker_threads");
const { Tone, FM, PRESETS } = require("./web-audio.js");

// The share of real time the heaviest genre may take under load. Fixed: it never moves to get a run through. It was
// 70% while the check ran beside the parallel test files, whose work it read as its own (71-72% on docs-only pull
// requests). Alone, the same measure under the same load puts the heaviest demo near 35% and a graph twice as costly
// near 68%: 70% would no longer tell them apart. 45% keeps the margin of the real graph and fails the doubled one
// (#453, the maintainer's choice).
const LOADED_BUDGET = 0.45;
// A shared runner's own neighbours add to our load: the least of a few tries, one under the bound being enough.
const TRIES = 3;
// The short render that finds the heaviest preset.
const SEARCH_SECONDS = 8;
const LIGHTEST = () => FM.musicTiming.QUALITY_LIGHTEST;
const wallClock = () => performance.now();

// The load the kiosk plays under (a load average of 10 to 15 on 12 cores at home): one busy thread per core the
// machine has, at the same priority as the render. Resolves a function that stops them.
function burn(cores = os.availableParallelism()) {
  const workers = Array.from({ length: cores }, () => new Worker("for (;;) {}", { eval: true }));
  return () => Promise.all(workers.map((w) => w.terminate()));
}

// The real render: scene/render-cost.js measure.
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

// Renders `sheet` through `render` on the wall clock while every core is busy: the least of up to TRIES, stopping at
// the first one under the bound. The busy threads always stop, whatever the render does.
async function loaded(sheet, { bpm, seconds = FM.renderCost.DEMO_SECONDS, render = realRender, budget = LOADED_BUDGET } = {}) {
  const stop = burn();
  let result = null;
  try {
    for (let i = 0; i < TRIES && !(result && result.ratio < budget); i++) {
      const tried = await render(sheet, { bpm, seconds, quality: LIGHTEST(), now: wallClock });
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
