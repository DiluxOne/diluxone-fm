// #611: a friend's rest read as a frozen scene on air (two dogs lying on one spot by the pier for up to a minute,
// the owner planted). A rest is short and alive: both dogs pant and one of them does something every few seconds.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { dogMoved, ownerMoved, mover } = require("./helpers/stuck-sim.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const STEP = 1 / 30;

// Runs the beach with a friend; onFrame({ FM, life, dog, t, friend }) every frame after it moved.
function beach({ seconds, friend, seed = 11, setup = null, onFrame }) {
  const FM = load(FILES, { random: seeded(seed + 7919) }); // scene/human.js's few unseeded draws too: a run repeats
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

// On air (#611) the two lay against the pier's piles, one drawn over the other. A rest that starts with Estelita
// by the pier's pile on the sand, near the frame's left edge: once both are down, each lies on open sand, apart.
test("C3: lying at rest, the dogs' outlines are apart, 1.5 m from every pile and inside the edge bands", () => {
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const ctx = fakeContext();
  const EDGE_X = 130;
  for (const [breed, seed] of [["golden", 5], ["shepherd", 9], ["terrier", 14]]) {
    let down = 0;
    let started = null;
    beach({
      seconds: 80,
      seed,
      friend: { temperament: "playful", breed, plan: ["rest", "bows"] },
      onFrame: ({ FM, life, dog, t, friend }) => {
        // Until the rest starts, she stays a step right of the pier's pile on the sand, the friend coming to her there.
        if (started === null && !(friend && friend.phase === "play")) {
          const piles = FM.pier.near();
          const pile = piles[piles.length - 1];
          const her = dog.info();
          her.nudge(pile.x + 40 - her.x, pile.y + 10 - her.y);
        }
        life.draw(ctx, t, { light: 1, period: "day", waves: 0.5, life }, "back", dog.info().y);
        dog.draw(ctx, t, { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life });
        if (!friend || friend.phase !== "play" || friend.routine !== "rest") return;
        if (started === null) {
          started = t;
          // The rest starts by the pier: near a pile and the frame's left edge.
          const at = FM.space.toGround(dog.info().x, dog.info().y);
          const near = Math.min(...FM.pier.near().map((p) => Math.hypot(at.X - FM.space.toGround(p.x, p.y).X, at.Z - FM.space.toGround(p.x, p.y).Z) - p.r));
          assert.ok(near < 1.5 && dog.info().x < 400, `${breed}: the rest starts ${near.toFixed(2)} m from a pile at x ${dog.info().x.toFixed(0)}`);
        }
        const fd = life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
        const her = dog.info();
        if (!fd || her.still !== "down" || fd.rig.still !== "down") return;
        down++;
        const extent = (x, y, head, withers) => {
          const half = Math.max(Math.abs(head[0] - x), 0.8 * withers * FM.space.ppm(y));
          return [x - half, x + half];
        };
        const a = extent(her.x, her.y, her.head, FM.space.SIZE.estelitaWithers);
        const b = extent(fd.x, fd.y, fd.head || [fd.x, fd.y], fd.breed.withers);
        assert.ok(a[1] <= b[0] || b[1] <= a[0], `${breed}: her outline ${a.map(Math.round)} and the friend's ${b.map(Math.round)} overlap`);
        for (const [who, d] of [["her", her], ["friend", fd]]) {
          const g = FM.space.toGround(d.x, d.y);
          for (const pile of FM.pier.near()) {
            const c = FM.space.toGround(pile.x, pile.y);
            const side = Math.hypot(g.X - c.X, g.Z - c.Z) - pile.r;
            assert.ok(side >= 1.5, `${breed}: ${who} lies ${side.toFixed(2)} m from ${pile.id}`);
          }
          assert.ok(d.x >= EDGE_X && d.x <= 1280 - EDGE_X, `${breed}: ${who} lies at x ${d.x.toFixed(0)}, in an edge band`);
        }
      },
    });
    assert.ok(started !== null, `${breed}: no rest`);
    assert.ok(down > 30 * 4, `${breed}: both down ${(down / 30).toFixed(1)} s`);
  }
});

// On air (#611) the owner stood planted with the leash in hand through the dogs' whole rest. Through the whole
// visit, the owner makes a visible change of place or posture at least every 8 s, except while they handle the ball
// (in hand, picking it up) or the leash (unclipping, calling, clipping it back on).
test("C4: through a whole visit, the owner moves or changes posture at least every 8 s", () => {
  for (const [plan, seed, temperament] of [[["ball", "rest", "bows"], 31, "playful"], [["rest", "tug", "rest"], 37, "shy"]]) {
    let watched = 0;
    let last = null;
    let longest = 0;
    let at = 0;
    let gone = false;
    let owner = mover(ownerMoved);
    beach({
      seconds: 480,
      seed,
      friend: { temperament, plan },
      onFrame: ({ life, t, friend }) => {
        if (!friend) {
          if (watched) gone = true;
          return;
        }
        const pose = friend.pose;
        assert.ok(pose && pose.owner, "the friend's state has no owner's pose signature");
        const o = life.entities.find((e) => e.kind === "person" && e.friendSession);
        if (pose.owner.handling || !o || o.x < 0 || o.x > 1280) {
          last = null; // handling the ball or the leash (or off the frame): the count starts over after it
          owner = mover(ownerMoved);
          return;
        }
        watched++;
        if (owner(pose.owner) || last === null) last = t;
        if (t - last > longest) {
          longest = t - last;
          at = t;
        }
      },
    });
    assert.ok(gone, `${plan}: the visit did not end in 8 minutes`);
    assert.ok(watched > 30 * 60, `${plan}: watched the owner ${(watched / 30).toFixed(0)} s`);
    assert.ok(longest <= 8000, `${plan}: the owner showed no change for ${(longest / 1000).toFixed(1)} s (to ${(at / 1000).toFixed(0)} s)`);
  }
});
