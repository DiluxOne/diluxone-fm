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
  assert.ok(stub.nodes.length > before, "the graph is built after it");
  assert.equal(timing().CONTEXT_OPTIONS.latencyHint, "playback");
});
