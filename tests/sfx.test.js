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

test("a thunder: louder with a stronger flash, never over the bus under the music, and freed when it ends", (t) => {
  const stub = withTone();
  const sfx = FM.sfx.create();
  sfx.thunder(0.6);
  sfx.thunder(1);
  sfx.thunder(7);
  const of = (type) => stub.nodes.filter((n) => n.type === type);
  const [bus] = of("Volume");
  assert.equal(of("Volume").length, 1, "one bus");
  assert.deepEqual(bus.args, [-13], "under the music");
  const gains = of("Gain");
  const levels = gains.map((g) => g.args[0]);
  assert.ok(levels[0] < levels[1], "a stronger flash is louder");
  assert.equal(levels[2], levels[1], "strength above 1 is clamped");
  for (const g of gains) {
    assert.ok(g.args[0] <= 1);
    assert.deepEqual(g.connected, [bus], "straight onto the sfx bus");
  }
  assert.equal(of("Noise")[0].args[0], "brown");
  assert.equal(stub.log.filter((e) => e.type === "AmplitudeEnvelope" && e.method === "triggerAttackRelease").length, 3);
  t.mock.timers.tick(7000);
  for (const type of ["Noise", "AmplitudeEnvelope", "Filter", "Gain"]) assert.ok(of(type).every((n) => n.disposed), type);
});

test("no thunder before the audio runs, or without Tone, and nothing throws", () => {
  const saved = root.Tone;
  root.Tone = undefined;
  assert.doesNotThrow(() => FM.sfx.create().thunder(0.8));
  const stub = withTone({ contextState: "suspended" });
  assert.doesNotThrow(() => FM.sfx.create().thunder(0.8));
  assert.equal(stub.nodes.filter((n) => n.type !== "Destination").length, 0);
  root.Tone = saved;
});

test("a thunder goes through a low-pass that never rises above 5 kHz", () => {
  const stub = withTone();
  FM.sfx.create().thunder(1);
  const filters = stub.nodes.filter((n) => n.type === "Filter");
  assert.equal(filters.length, 1);
  const [lowpass] = filters;
  assert.equal(lowpass.args[1], "lowpass");
  assert.ok(lowpass.args[0] <= 5000);
  const ramps = (lowpass.params.frequency || { events: [] }).events;
  assert.ok(ramps.length > 0, "it darkens as it rolls away");
  for (const [, target] of ramps) assert.ok(target <= 5000);
  // Everything the noise makes passes through it.
  const env = stub.nodes.find((n) => n.type === "AmplitudeEnvelope");
  assert.deepEqual(env.connected, [lowpass]);
});
