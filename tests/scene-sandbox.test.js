// The sandbox the behaviour simulations run the scene in (tests/helpers/scene-sandbox.js, #364). In a vm context
// every bare global (Math, Object…) is looked up through the sandbox object's interceptor, about a hundred times
// slower than in a page: tests/life.test.js spent a third of its 7 minutes in space.js's one-line ppm. The helper
// binds those globals once per context, so the scene runs the same code at its real speed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load } = require("./helpers/scene-sandbox.js");

const SPACE = path.join(__dirname, "..", "scene", "space.js");
const CALLS = 2e6;

function spin(ppm) {
  const start = process.hrtime.bigint();
  let sum = 0;
  for (let i = 0; i < CALLS; i++) sum += ppm(300 + (i % 400));
  return { ms: Number(process.hrtime.bigint() - start) / 1e6, sum };
}

test("C1: scene code in the sandbox looks its globals up at least 4 times faster than through the interceptor", () => {
  // The same file, loaded the way the helper used to: straight into a new context.
  const plain = { Math, console, FM: {} };
  plain.self = plain;
  vm.runInNewContext(fs.readFileSync(SPACE, "utf8"), plain, { filename: SPACE });
  const FM = load([]);
  // Warm both up, then measure them back to back so a busy machine slows both alike.
  spin(plain.FM.space.ppm);
  spin(FM.space.ppm);
  const before = spin(plain.FM.space.ppm);
  const now = spin(FM.space.ppm);
  assert.equal(now.sum, before.sum, "the same results");
  assert.ok(now.ms * 4 < before.ms, `sandbox ${now.ms.toFixed(0)} ms, through the interceptor ${before.ms.toFixed(0)} ms`);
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
