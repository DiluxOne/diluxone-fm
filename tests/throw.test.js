// A visitor throws the ball with the whole body (#553): a throw plan (FM.human.throwPlan) picks an underarm toss or
// an overarm throw, and the pose (legs, arms) moves the hand, the torso, the other arm and the front foot along it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const FM = load(["estelita.js", "human.js"]);
const HEIGHTS_M = [1.5, 1.75, 1.95];
const STYLES = { underarm: 2, overarm: 9 }; // a short toss and a long throw, in meters to the landing spot

function person(heightM, seed) {
  const look = FM.human.randomLook(seeded(seed), false);
  look.H = heightM / FM.estelita.UNIT_M;
  return FM.human.create(look);
}

// A few plans of each style, each drawn from its own stream (the person's own luck).
function plans(style) {
  assert.equal(typeof FM.human.throwPlan, "function", "FM.human.throwPlan");
  const out = [];
  for (let seed = 1; out.length < 3 && seed < 100; seed++) {
    const plan = FM.human.throwPlan(seeded(seed), { distM: STYLES[style] });
    if (plan.style === style) out.push(plan);
  }
  assert.equal(out.length, 3, `three ${style} plans`);
  return out;
}

// The arm chain in the shoulders' frame, turned into the body's own frame (f toward the target, l lateral, h up).
const toBody = ([f, l, h], yaw) => [f * Math.cos(yaw) - l * Math.sin(yaw), f * Math.sin(yaw) + l * Math.cos(yaw), h];

function pose(man, plan, k) {
  const o = { heading: 0, ball: true, throwK: k, throwPlan: plan };
  const legs = man.legs(o);
  const arms = man.arms(o).map((a) => ({ side: a.side, holds: a.holds, S: toBody(a.S, legs.shoulderYaw), E: toBody(a.E, legs.shoulderYaw), W: toBody(a.W, legs.shoulderYaw) }));
  return { legs, arms, hand: arms.find((a) => a.side === 1) };
}

test("C1: at the release the hand is in front of the shoulder, moving toward the target at about its fastest", () => {
  for (const style of Object.keys(STYLES)) {
    for (const plan of plans(style)) {
      assert.ok(plan.release > 0.2 && plan.release < 0.8, `release ${plan.release}`);
      assert.ok(plan.durMs > 600 && plan.durMs < 2000, `duration ${plan.durMs}`);
      for (const [i, heightM] of HEIGHTS_M.entries()) {
        const man = person(heightM, 10 + i);
        const H = man.look.H;
        const dk = 0.002;
        const forward = (k) => pose(man, plan, k).hand.W[0];
        let fastest = 0;
        for (let k = dk; k <= 1 - dk; k += dk) fastest = Math.max(fastest, (forward(k + dk) - forward(k - dk)) / (2 * dk));
        const r = plan.release;
        const atRelease = (forward(r + dk) - forward(r - dk)) / (2 * dk);
        const at = pose(man, plan, r).hand;
        const label = `${style} ${heightM} m`;
        assert.ok(at.W[0] - at.S[0] > 0.05 * H, `${label}: hand ${((at.W[0] - at.S[0]) / H).toFixed(3)} H in front of the shoulder`);
        assert.ok(fastest > 0, `${label}: the hand moves toward the target`);
        assert.ok(atRelease >= 0.8 * fastest, `${label}: at the release ${atRelease.toFixed(1)} of the swing's fastest ${fastest.toFixed(1)}`);
        assert.equal(pose(man, plan, r - 0.01).hand.holds, "ball", `${label}: the ball is in the hand before the release`);
        assert.equal(pose(man, plan, r + 0.01).hand.holds, null, `${label}: and gone after it`);
      }
    }
  }
});

test("C1: the style comes from the distance, the person's own stream varies timing and height", () => {
  assert.equal(typeof FM.human.throwPlan, "function", "FM.human.throwPlan");
  for (let seed = 1; seed < 40; seed++) {
    assert.equal(FM.human.throwPlan(seeded(seed), { distM: 2 }).style, "underarm");
    assert.equal(FM.human.throwPlan(seeded(seed), { distM: 9 }).style, "overarm");
  }
  const durations = new Set();
  const lifts = new Set();
  for (let seed = 1; seed < 10; seed++) {
    const plan = FM.human.throwPlan(seeded(seed), { distM: 9 });
    durations.add(Math.round(plan.durMs));
    lifts.add(plan.lift.toFixed(3));
    assert.ok(Math.abs(plan.lift) <= 0.08, `hand height within 8% of H: ${plan.lift}`);
  }
  assert.ok(durations.size > 3 && lifts.size > 3, "each person throws a little differently");
  const a = FM.human.throwPlan(seeded(7), { distM: 5 });
  const b = FM.human.throwPlan(seeded(7), { distM: 5 });
  assert.deepEqual(a, b, "the same stream gives the same throw");
});
