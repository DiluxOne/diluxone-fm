// The barks (scene/sfx.js) on a Tone stub: under the music, each voice its own size, farther is softer and
// darker, and every node is freed afterwards.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FM, root, withTone } = require("./helpers/music-sandbox.js");
require("../scene/sfx.js");

test.beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout"] }));
test.afterEach((t) => t.mock.timers.reset());

test("no bark before the audio runs, or without Tone", () => {
  const saved = root.Tone;
  root.Tone = undefined;
  FM.sfx.create().bark("estelita");
  const stub = withTone({ contextState: "suspended" });
  FM.sfx.create().bark("estelita");
  assert.equal(stub.nodes.filter((n) => n.type !== "Destination").length, 0);
  root.Tone = saved;
});

test("a bark: under the music, a voiced burst with breath, panned, and freed when it ends", (t) => {
  const stub = withTone();
  const sfx = FM.sfx.create();
  sfx.bark("estelita", { pan: 2, distance: 0 });
  const of = (type) => stub.nodes.filter((n) => n.type === type);
  assert.deepEqual(of("Volume")[0].args, [-13], "under the music");
  assert.deepEqual(of("Panner")[0].args, [1], "the pan is clamped");
  const osc = of("Oscillator")[0];
  assert.equal(osc.params.frequency.events.length, 2, "the pitch jumps up and falls");
  assert.ok(stub.log.some((e) => e.type === "AmplitudeEnvelope" && e.method === "triggerAttackRelease"));
  t.mock.timers.tick(1000);
  assert.ok(osc.disposed && of("Noise")[0].disposed && of("Panner")[0].disposed);
  // The master volume is made once.
  sfx.bark("small");
  assert.equal(of("Volume").length, 1);
});

test("farther is softer and darker; an unknown voice barks like a medium dog", () => {
  const stub = withTone();
  const sfx = FM.sfx.create();
  sfx.bark("big", { distance: 0 });
  sfx.bark("big", { distance: 5 });
  sfx.bark("nobody");
  const gains = stub.nodes.filter((n) => n.type === "Gain").map((g) => g.args[0]);
  assert.ok(gains[1] < gains[0], "farther is softer");
  assert.equal(gains[1], FM.sfx.VOICES.big.level * 0.25, "distance is clamped to 1");
  assert.equal(gains[2], FM.sfx.VOICES.medium.level);
  const air = stub.nodes.filter((n) => n.type === "Filter" && typeof n.args[0] === "number").map((f) => f.args[0]);
  assert.ok(air[1] < air[0], "farther is darker");
});
