// The sandbox the behaviour simulations run the scene in (tests/helpers/scene-sandbox.js, #364). In a vm context
// every bare global (Math, Object…) is looked up through the sandbox object's interceptor, about a hundred times
// slower than in a page: tests/life.test.js spent a third of its 7 minutes in space.js's one-line ppm. The helper
// binds those globals once per context, so the scene runs the same code at its real speed.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load } = require("./helpers/scene-sandbox.js");

const TIMING = path.join(__dirname, "helpers", "sandbox-timing.js");

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

test("the timing helper takes the middle value, so one stalled round cannot decide it", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 100, 5, 6]), 5.5);
  assert.equal(median([6, 6, 0.5, 6, 6]), 6);
});

test("C1: scene code in the sandbox looks its globals up at least 4 times faster than through the interceptor", () => {
  // The interceptor side is the same file loaded the way the helper used to: straight into a new context. Measured
  // in a child without coverage (tests/helpers/sandbox-timing.js says why), as the median of short interleaved rounds,
  // so neither coverage nor the other test workers sharing the CPU decide it.
  // Empty, not deleted: node copies NODE_V8_COVERAGE into every child whose env does not set it.
  const env = { ...process.env, NODE_V8_COVERAGE: "" };
  const run = spawnSync(process.execPath, [TIMING], { env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const each = JSON.parse(run.stdout);
  assert.ok(each.length >= 5, "enough rounds");
  const ratio = median(each);
  assert.ok(ratio > 4, `median ${ratio.toFixed(1)}x faster (rounds: ${each.map((r) => r.toFixed(1)).join(", ")})`);
});

test("C1: the scene still shares the test's Math: a stub on it reaches the scene's code", () => {
  const FM = load([]);
  const max = Math.max;
  Math.max = () => 24;
  try {
    assert.equal(FM.space.ppm(500), 10);
  } finally {
    Math.max = max;
  }
  assert.equal(FM.space.ppm(500), (500 - FM.space.HORIZON) / FM.space.CAMERA_HEIGHT_M);
});
