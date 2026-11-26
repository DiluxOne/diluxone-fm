// The sound effects (scene/sfx.js) on a Tone stub. A bark is a recorded take (scene/samples/barks/), never a
// synth: under the music, each voice its own size, farther is softer and darker, never the same take at the same
// pitch twice in a row, nothing before the takes load, and every node is freed afterwards.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FM, root, withTone, played, ROOT } = require("./helpers/music-sandbox.js");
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

// The recorded takes the scene ships (scene/samples/samples.js, built by scripts/build-samples.js).
const TAKES = () => FM.samples.barks || {};
const takeFiles = () => Object.values(TAKES()).flat();
const loads = () => new Promise((resolve) => setImmediate(resolve));
const of = (stub, type) => stub.nodes.filter((n) => n.type === type);

test("a bark plays a recorded take from scene/samples, never an oscillator, panned and freed when it ends (C1)", async (t) => {
  const stub = withTone();
  const sfx = FM.sfx.create();
  await loads();
  sfx.bark("estelita", { pan: 2, distance: 0 });
  const takes = played(stub);
  assert.equal(takes.length, 1, "one take plays");
  const file = takes[0].url.replace(/^samples\//, "");
  assert.ok(takes[0].url.startsWith("samples/barks/"), `${takes[0].url}: served from scene/samples`);
  assert.ok(takeFiles().includes(file), `${file} is one of the takes`);
  assert.ok(fs.existsSync(path.join(ROOT, "scene", "samples", file)), `${file} is shipped`);
  for (const type of ["Oscillator", "Noise", "Distortion", "AmplitudeEnvelope"]) assert.equal(of(stub, type).length, 0, `no ${type}`);
  assert.deepEqual(of(stub, "Volume")[0].args, [-13], "under the music");
  assert.deepEqual(of(stub, "Panner")[0].args, [1], "the pan is clamped");
  const [air] = of(stub, "Filter");
  assert.equal(air.args[1], "lowpass");
  assert.ok(air.args[0] <= 5000, "nothing harsh above 5 kHz");
  t.mock.timers.tick(5000);
  assert.ok(takes[0].node.disposed && of(stub, "Panner")[0].disposed && air.disposed, "freed when it ends");
  // The master volume is made once.
  sfx.bark("small");
  assert.equal(of(stub, "Volume").length, 1);
});

test("the takes: singles and a double, a playful yip and a soft one for the night, each from its own set (C1)", async () => {
  const takes = TAKES();
  assert.ok(takes.single && takes.single.length >= 2, "at least two single barks");
  for (const set of ["double", "yip", "soft"]) assert.ok(takes[set] && takes[set].length >= 1, set);
  const stub = withTone();
  const sfx = FM.sfx.create({ baseUrl: "fm/" });
  await loads();
  sfx.bark("estelita", { mood: "play" });
  sfx.bark("estelita", { mood: "night" });
  for (let i = 0; i < 12; i++) sfx.bark("estelita");
  const urls = played(stub).map((p) => p.url.replace(/^fm\//, ""));
  assert.ok(takes.yip.includes(urls[0]), "at play, the yip");
  assert.ok(takes.soft.includes(urls[1]), "at night, the soft one");
  for (const url of urls.slice(2)) assert.ok([...takes.single, ...takes.double].includes(url), `${url}: a single or a double`);
});

test("farther is softer and darker; an unknown voice barks like a medium dog; the size shifts the pitch", async () => {
  const stub = withTone();
  const sfx = FM.sfx.create({ random: () => 0.5 });
  await loads();
  sfx.bark("big", { distance: 0 });
  sfx.bark("big", { distance: 5 });
  sfx.bark("nobody");
  const gains = of(stub, "Gain").map((g) => g.args[0]);
  assert.ok(gains[1] < gains[0], "farther is softer");
  assert.ok(Math.abs(gains[1] - FM.sfx.VOICES.big.level * 0.25) < 1e-9, "distance is clamped to 1");
  assert.ok(Math.abs(gains[2] - FM.sfx.VOICES.medium.level) < 1e-9);
  for (const g of gains) assert.ok(g <= 1, "never over the bus");
  const air = of(stub, "Filter").map((f) => f.args[0]);
  assert.ok(air[1] < air[0], "farther is darker");
  const rates = played(stub).map((p) => p.node.options.playbackRate);
  assert.ok(rates[0] < 1 && rates[2] > rates[0], "a big dog sounds lower");
  assert.ok(FM.sfx.VOICES.small.semitones > 0 && FM.sfx.VOICES.big.semitones < 0);
});

test("until the takes load, a bark is skipped: no node, no synth, and a set that has not loaded is skipped alone (C3)", async () => {
  // Nothing loads (a slow network, or the files fail): no bark at all, not even the bus.
  let stub = withTone({ loads: false });
  let sfx = FM.sfx.create();
  sfx.bark("estelita");
  sfx.bark("estelita", { mood: "night" });
  await loads();
  sfx.bark("big", { distance: 0.5 });
  assert.equal(played(stub).length, 0, "nothing plays");
  assert.deepEqual(stub.nodes.filter((n) => n.type !== "Destination"), [], "no node is made");
  // Due before the files arrive: skipped, then the next one plays.
  stub = withTone();
  sfx = FM.sfx.create();
  sfx.bark("estelita");
  assert.equal(played(stub).length, 0, "too early: skipped");
  await loads();
  sfx.bark("estelita");
  assert.equal(played(stub).length, 1, "loaded: it plays");
  // Only the singles have loaded: a yip (at play) or a soft bark (at night) waits for its own take.
  stub = withTone({ loads: (url) => /single/.test(url) });
  sfx = FM.sfx.create();
  await loads();
  sfx.bark("estelita", { mood: "play" });
  sfx.bark("estelita", { mood: "night" });
  assert.equal(played(stub).length, 0, "its set has not loaded");
  sfx.bark("estelita");
  assert.equal(played(stub).length, 1);
  assert.match(played(stub)[0].url, /barks\/single/);
  for (const type of ["Oscillator", "Noise"]) assert.equal(of(stub, type).length, 0, `never a synth: ${type}`);
});

test("ten barks in a row: never the same take at the same pitch twice, each within ±1 semitone and about ±2 dB (C4)", async () => {
  let seed = 7;
  const seeded = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  // A seeded random, a stuck one and one that always lands on the same take and step.
  for (const random of [seeded, () => 0, () => 0.5, () => 0.999]) {
    const stub = withTone();
    const sfx = FM.sfx.create({ random });
    await loads();
    for (let i = 0; i < 10; i++) sfx.bark("estelita");
    const takes = played(stub).map((p) => ({ url: p.url, rate: p.node.options.playbackRate }));
    assert.equal(takes.length, 10, "ten barks play");
    for (let i = 1; i < takes.length; i++) {
      const same = takes[i].url === takes[i - 1].url && Math.abs(takes[i].rate - takes[i - 1].rate) < 1e-9;
      assert.ok(!same, `bark ${i + 1} repeats bark ${i}: ${takes[i].url} at ${takes[i].rate}`);
    }
    for (const { rate } of takes) assert.ok(rate >= 2 ** (-1 / 12) - 1e-9 && rate <= 2 ** (1 / 12) + 1e-9, `pitch within ±1 semitone: ${rate}`);
    const level = FM.sfx.VOICES.estelita.level;
    for (const g of of(stub, "Gain")) {
      const db = 20 * Math.log10(g.args[0] / level);
      assert.ok(db >= -2 - 1e-9 && db <= 2 + 1e-9, `gain within ±2 dB: ${db}`);
    }
  }
  // With a fair random, the barks vary: several takes and several pitches.
  seed = 3;
  const stub = withTone();
  const sfx = FM.sfx.create({ random: seeded });
  await loads();
  for (let i = 0; i < 10; i++) sfx.bark("estelita");
  assert.ok(new Set(played(stub).map((p) => p.url)).size >= 2, "more than one take");
  assert.ok(new Set(played(stub).map((p) => p.node.options.playbackRate)).size >= 2, "more than one pitch");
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
