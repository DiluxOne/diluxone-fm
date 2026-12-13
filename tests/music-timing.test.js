// The music's timing (scene/music-timing.js, #370): Tone's context made for playback with a long lookAhead, the
// late-note counter the scene reports, and the frame budget that keeps the drawing from starving the music's
// scheduling. The engine (scene/music.js) runs on the Tone stub; the loaded main thread is a virtual-time model of
// Tone's scheduler, so 5 minutes of music take a second of CI.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FM, withTone, ROOT } = require("./helpers/music-sandbox.js");

// Loaded here, after the sandbox made `self.FM`, the way the page loads it before music.js.
const TIMING = path.join(ROOT, "scene", "music-timing.js");
if (fs.existsSync(TIMING)) require(TIMING);
const timing = () => FM.musicTiming || {};

test.beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] }));
test.afterEach((t) => t.mock.timers.reset());

test("C1: when the music starts, Tone's context is made for playback, with a lookAhead of 0.3 s or more, before any node", async () => {
  const stub = withTone();
  const before = stub.nodes.length; // the stub's own destination
  const music = FM.music.create();
  await music.start();
  const contexts = stub.contexts || {}; // (the stub before #370 had none)
  const ctx = contexts.set;
  assert.ok(ctx, "the engine sets its own context");
  assert.equal(ctx.latencyHint, "playback");
  assert.ok(ctx.lookAhead >= 0.3, `lookAhead ${ctx.lookAhead}`);
  assert.equal(contexts.nodesBefore, before, "set before any node is made");
  // Tone makes its own "interactive" context when it loads: left open, the page would run two audio contexts (two
  // audio threads, two tickers) on the busy main thread this change gives room to.
  assert.equal(contexts.disposedOld, true, "Tone's default context is disposed, not left running beside it");
  assert.ok(stub.nodes.length > before, "the graph is built after it");
  assert.equal(timing().CONTEXT_OPTIONS.latencyHint, "playback");
});

test("the late-note counter: a step whose time has passed is late, counted over the last minute", () => {
  assert.equal(typeof timing().lateCounter, "function", "scene/music-timing.js has the counter");
  const late = timing().lateCounter();
  assert.equal(late.noteAt(10, 9.8), false, "ahead of the clock: on time");
  assert.equal(late.noteAt(10, 10), false, "right on it: on time");
  assert.equal(late.noteAt(10, 10.05), true, "behind the clock: late");
  late.noteAt(30, 30.2);
  assert.equal(late.perMinute(31), 2);
  assert.equal(late.perMinute(71), 1, "the first one left the minute");
  assert.equal(late.perMinute(), 1, "with no time, at the last time it saw");
  assert.equal(late.perMinute(200), 0);
  late.noteAt(NaN, 3);
  assert.equal(late.perMinute(200), 0, "a bad time is not counted");
});

test("the late-note counter forgets a clock that was replaced: on reset, and when the time goes back", () => {
  const late = timing().lateCounter();
  late.noteAt(5000, 5000.5);
  late.noteAt(5001, 5001.5);
  late.reset();
  assert.equal(late.perMinute(5010), 0, "after a reset the old clock's notes are gone");
  const rewound = timing().lateCounter();
  rewound.noteAt(5000, 5000.5);
  assert.equal(rewound.perMinute(2), 0, "a new clock near 0");
  assert.equal(rewound.perMinute(5010), 0, "and they do not come back when it reaches the old times");
  rewound.noteAt(3, 3.5);
  assert.equal(rewound.noteAt(6000, 6000.5), true);
  assert.equal(rewound.perMinute(6001), 1, "it counts the new clock's notes as before");
});

test("the frame budget: a long frame turns the effects off until the frames are back under it for a while", () => {
  assert.equal(typeof timing().frameBudget, "function", "scene/music-timing.js has the frame budget");
  const budget = timing().frameBudget({ budgetMs: 20, hold: 3 });
  assert.equal(budget.lean(), false);
  budget.frame(12);
  assert.equal(budget.lean(), false);
  budget.frame(45);
  assert.equal(budget.lean(), true, "after a long frame");
  budget.frame(10);
  budget.frame(10);
  assert.equal(budget.lean(), true, "still within the hold");
  budget.frame(10);
  assert.equal(budget.lean(), false, "three frames under the budget: back to full");
  budget.frame(NaN);
  assert.equal(budget.lean(), false, "a bad measure changes nothing");
  assert.equal(timing().frameBudget().budgetMs, timing().FRAME_BUDGET_MS);
});

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// A real sheet played for `minutes` on a main thread loaded by a busy scene. Tone's ticker (a worker, every
// lookAhead / 2) only gets the main thread between tasks; each wake schedules every step up to now + lookAhead, so a
// step is late when the thread was busy for longer than the lookAhead. The frames cost 25–60 ms (less while the frame
// budget skips the effects), at most 30 a second, and a 150 ms stall comes every 3 to 6 seconds.
async function loadedRun({ lookAhead, minutes = 5, seed = 11 }) {
  const genre = "cumbia";
  const vibe = "upbeat";
  const bpm = FM.genres.get(genre).vibes[vibe].bpm;
  const stub = withTone({ bpm });
  const music = FM.music.create();
  music.set({ genre, vibe, bpm });
  await music.start();
  music.playSheet(FM.sheet.generate({ genre, vibe, bpm, minutes: 4, seed: 7, history: [] }));
  const rnd = seeded(seed);
  const budget = timing().frameBudget({ budgetMs: timing().FRAME_BUDGET_MS });
  const sixteenth = 60 / stub.transport.bpm.value / 4;
  const interval = lookAhead / 2;
  const end = minutes * 60;
  let busyUntil = 0;
  let nextFrame = 0;
  let nextTick = 0;
  let nextStall = 3 + rnd() * 3;
  let nextStep = 0;
  let nextSample = 5;
  let leanFrames = 0;
  let frames = 0;
  const peaks = [];
  function wake(now) {
    stub.clock.immediate = now;
    while (nextStep < now + lookAhead) {
      stub.step(1, nextStep);
      nextStep += sixteenth;
    }
    if (now >= nextSample) {
      peaks.push(music.lateNotes());
      nextSample += 5;
    }
  }
  while (busyUntil < end) {
    const frameAt = Math.max(busyUntil, nextFrame);
    if (nextTick <= frameAt) {
      // A tick posted before the next frame runs first (the task queue is in order).
      wake(Math.max(busyUntil, nextTick));
      nextTick += interval;
      continue;
    }
    let cost = 25 + rnd() * 35;
    if (budget.lean()) {
      cost *= 0.6; // the effects skipped
      leanFrames++;
    }
    budget.frame(cost);
    if (frameAt >= nextStall) {
      cost += 150;
      nextStall = frameAt + 3 + rnd() * 3;
    }
    frames++;
    busyUntil = frameAt + cost / 1000;
    nextFrame = frameAt + 1 / 30;
  }
  return { peak: Math.max(...peaks), samples: peaks.length, leanFrames, frames, steps: Math.round(nextStep / sixteenth) };
}

test("C2: 5 minutes of music under a busy scene keep the late notes under the threshold", async () => {
  const { CONTEXT_OPTIONS, LATE_NOTES_MAX_PER_MINUTE } = timing();
  assert.ok(CONTEXT_OPTIONS, "scene/music-timing.js holds the context's options");
  assert.equal(typeof LATE_NOTES_MAX_PER_MINUTE, "number", "and the threshold");
  assert.equal(typeof timing().frameBudget, "function", "and the frame budget");
  const run = await loadedRun({ lookAhead: CONTEXT_OPTIONS.lookAhead });
  assert.ok(run.samples >= 59, "sampled every 5 s for 5 minutes");
  assert.ok(run.steps > 2000, "the sheet's steps ran");
  assert.ok(run.leanFrames > 0, "the frame budget skipped the effects");
  assert.ok(run.peak < LATE_NOTES_MAX_PER_MINUTE, `late notes per minute: ${run.peak}`);
  // The control: the old defaults ("interactive", 0.1 s) drop notes under the same load.
  const old = await loadedRun({ lookAhead: 0.1 });
  assert.ok(old.peak > LATE_NOTES_MAX_PER_MINUTE, `the old lookAhead: ${old.peak} late notes per minute`);
});
