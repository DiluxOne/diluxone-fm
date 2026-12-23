// #611: a friend's rest read as a frozen scene on air (two dogs lying on one spot by the pier for up to a minute,
// the owner planted). A rest is short and alive: both dogs pant and one of them does something every few seconds.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { dogMoved, mover } = require("./helpers/stuck-sim.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const STEP = 1 / 30;

// Runs the beach with a friend; onFrame({ FM, life, dog, t, friend }) every frame after it moved.
function beach({ seconds, friend, seed = 11, setup = null, onFrame }) {
  const FM = load(FILES);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  const sim = { FM, life, dog, env };
  if (setup) setup(sim);
  FM.life.trigger("friend", { friend });
  for (let i = 0; i < seconds / STEP; i++) {
    const t = i * STEP * 1000;
    dog.update(STEP, t, env);
    life.update(STEP, t, env, dog.info());
    onFrame({ ...sim, t, friend: life.friend });
  }
  return sim;
}

test("C2: while they rest, one of the dogs makes a visible movement at least every 4 s", () => {
  for (const temperament of ["playful", "shy", "hyper", "puppy"]) {
    for (const seed of [11, 23]) {
      let resting = 0;
      let last = null;
      let longest = 0;
      const her = mover(dogMoved);
      const its = mover(dogMoved);
      beach({
        seconds: 90,
        seed,
        friend: { temperament, plan: ["rest", "bows"] },
        onFrame: ({ t, friend }) => {
          if (!friend || friend.phase !== "play" || friend.routine !== "rest") return;
          const pose = friend.pose;
          assert.ok(pose && pose.her && pose.friend, `${temperament}: the friend's state has no pose signature`);
          resting++;
          const moved = her(pose.her) | its(pose.friend);
          if (moved || last === null) last = t;
          longest = Math.max(longest, t - last);
        },
      });
      assert.ok(resting > 30 * 9, `${temperament} (seed ${seed}): rested ${(resting / 30).toFixed(1)} s`);
      assert.ok(longest <= 4000, `${temperament} (seed ${seed}): ${(longest / 1000).toFixed(1)} s with neither dog moving`);
    }
  }
});
