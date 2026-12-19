// The volumes (#529, settings.json's `mix`): the music's trim sits after the tone shaping and before the master, the
// effects' gain on top of their own level, each ramped over a second; the scene takes only valid dB from the socket.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FM, root, withTone } = require("./helpers/music-sandbox.js");
require("../scene/sfx.js");
const messages = require("../scene/messages.js");

test("C4: the music's trim is one gain between the low-pass and the master, at 0 dB by default", () => {
  const { Tone } = withTone();
  const graph = FM.music.buildGraph(Tone);
  assert.deepEqual(graph.air.connected, [graph.trim]);
  assert.deepEqual(graph.trim.connected, [graph.master]);
  assert.equal(graph.trim.gain.value, 1);
  assert.deepEqual(FM.music.MIX_RANGE, [-24, 6]);
  assert.equal(FM.music.MIX_RAMP_SECONDS, 1);
});

test("C4: a music volume is clamped to its range and kept; invalid values change nothing", () => {
  withTone();
  const music = FM.music.create();
  music.setVolume(-6);
  assert.equal(music.volume(), -6);
  music.setVolume(12);
  assert.equal(music.volume(), 6);
  music.setVolume("loud");
  assert.equal(music.volume(), 6);
});

test("C4: the effects volume ramps the effects' level over a second, on top of their own", () => {
  const stub = withTone();
  const sfx = FM.sfx.create({ takes: {} });
  sfx.setVolume(-10);
  assert.equal(sfx.volume(), -10);
  sfx.thunder(1);
  const out = stub.nodes.find((n) => n.type === "Volume");
  assert.ok(out, "the effects' bus");
  assert.equal(out.args[0], FM.sfx.MASTER_DB - 10);
  sfx.setVolume(3);
  assert.deepEqual(out.params.volume.events.at(-1).slice(0, 3), ["rampTo", FM.sfx.MASTER_DB + 3, 1]);
  sfx.setVolume(NaN);
  assert.equal(sfx.volume(), 3);
  root.Tone = undefined;
});

test("C4: the scene takes a mix of two dB from −24 to +6 and drops anything else whole", () => {
  assert.deepEqual(messages.validate({ type: "mix", musicDb: -3, effectsDb: 6 }), { type: "mix", musicDb: -3, effectsDb: 6 });
  for (const bad of [{ musicDb: 7, effectsDb: 0 }, { musicDb: 0, effectsDb: -25 }, { musicDb: "0", effectsDb: 0 }, { musicDb: 0 }]) {
    assert.equal(messages.validate({ type: "mix", ...bad }), null, JSON.stringify(bad));
  }
});
