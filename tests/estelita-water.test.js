// #398: chasing the foam is play, never a dog drinking sea water. She runs after the foam, snaps at it with
// her mouth open and backs off, and no routine keeps her muzzle down at the water line for more than a moment.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FPS = 30;
const FRAME = 1000 / FPS;
const HOLD_MAX_MS = 500; // the longest her muzzle may stay down at the water
const DRINKING = 0.5; // headDown above this, at the water line, reads as drinking

// Runs her for `seconds` and measures the longest run of muzzle-down-at-the-water frames, how far she went along
// the shore (meters) and how many snaps she made with her jaw open. `each` may act on her every frame.
function run(FM, { state, waves, seed, seconds, each }) {
  const dog = FM.estelita.create({ random: seeded(seed) });
  const ctx = fakeContext();
  const env = { estelita: state, waves, bpm: 90, light: 1, period: "day" };
  let longest = 0;
  let held = 0;
  let along = 0;
  let snaps = 0;
  let inSnap = false;
  let prev = null;
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i * FRAME;
    dog.update(1 / FPS, t, env);
    dog.draw(ctx, t, env);
    const s = dog.sample();
    assert.equal(typeof s.headDown, "number", "sample() says how far her head is down (headDown)");
    assert.equal(typeof s.atWater, "boolean", "sample() says whether her nose is at the water line (atWater)");
    assert.ok(s.headDown >= 0 && s.headDown <= 1, `headDown out of 0..1: ${s.headDown}`);
    if (s.headDown > DRINKING && s.atWater) {
      held += FRAME;
      longest = Math.max(longest, held);
    } else held = 0;
    if (prev) along += Math.abs(s.x - prev.x) / FM.space.ppm(s.y);
    const snapping = s.snap > 0.45 && s.jaw > 6;
    if (snapping && !inSnap) snaps++;
    inSnap = snapping;
    prev = s;
    if (each) each(dog, s, t);
  }
  return { longest, along, snaps };
}

test("C1: chasing the foam she follows it along the shore and snaps at it, never holding her head down at the water", () => {
  const FM = load(["estelita.js"]);
  for (const waves of [0.2, 0.5, 0.9]) {
    let snaps = 0;
    for (const seed of [5, 6, 7, 8]) {
      const r = run(FM, { state: "chasing_foam", waves, seed, seconds: 60 });
      assert.ok(r.along >= 3, `waves ${waves}, seed ${seed}: only ${r.along.toFixed(1)} m along the shore`);
      assert.ok(r.longest <= HOLD_MAX_MS, `waves ${waves}, seed ${seed}: muzzle down at the water for ${r.longest.toFixed(0)} ms`);
      snaps += r.snaps;
    }
    assert.ok(snaps >= 1, `waves ${waves}: no snap with the jaw open`);
  }
});

test("C2: no routine keeps her muzzle down at the water, a sniff asked at the water line included", () => {
  const FM = load(["estelita.js"]);
  const routines = ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping", "playing_with_friend"];
  for (const state of routines) {
    for (const seed of [3, 9]) {
      // A sniff asked every few seconds, wherever she is.
      let next = 5000;
      const r = run(FM, {
        state, waves: 0.5, seed, seconds: 120,
        each(dog, s, t) {
          if (t > next) {
            FM.estelita.act("sniff");
            next = t + 7000;
          }
        },
      });
      assert.ok(r.longest <= HOLD_MAX_MS, `${state}, seed ${seed}: muzzle down at the water for ${r.longest.toFixed(0)} ms`);
    }
  }
  // The sniff asked right when she stands at the water line: she steps up the beach and sniffs the sand there.
  for (const seed of [3, 9, 12]) {
    let asked = 0;
    let done = 0;
    let next = 0;
    let waiting = 0;
    const r = run(FM, {
      state: "chasing_foam", waves: 0.5, seed, seconds: 120,
      each(dog, s, t) {
        if (waiting && t < waiting && s.headDown > 0.4 && s.jaw === 0 && !s.atWater) {
          done++;
          waiting = 0;
        }
        if (t > next && s.atWater && dog.info().speed < 20) {
          FM.estelita.act("sniff");
          asked++;
          waiting = t + 12000;
          next = t + 15000;
        }
      },
    });
    assert.ok(asked > 0, `seed ${seed}: she never stood at the water line`);
    assert.equal(done, asked, `seed ${seed}: sniffed the sand for ${done} of the ${asked} sniffs asked at the water`);
    assert.ok(r.longest <= HOLD_MAX_MS, `sniff at the water, seed ${seed}: muzzle down at the water for ${r.longest.toFixed(0)} ms`);
  }
});

test("a zero-length frame mid-snap leaves her pose finite (the snap's follow never divides by zero)", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(5) });
  const ctx = fakeContext();
  const env = { estelita: "chasing_foam", waves: 0.5, bpm: 90, light: 1, period: "day" };
  let quickFrames = 0;
  for (let i = 0; i < 40 * FPS; i++) {
    const t = i * FRAME;
    dog.update(1 / FPS, t, env);
    dog.update(0, t, env); // a repeated timestamp: dt = 0
    dog.draw(ctx, t, env);
    const s = dog.sample();
    if (s.snap > 0) quickFrames++;
    for (const [key, value] of Object.entries(s)) {
      if (typeof value === "number") assert.ok(Number.isFinite(value), `${key} is ${value} at ${t.toFixed(0)} ms`);
    }
  }
  assert.ok(quickFrames > 0, "she snapped at least once, so the quick follow ran");
});
