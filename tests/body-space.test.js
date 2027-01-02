// #609: on air a person crouched right against another one who stood behind, Estelita and a second dog pressed
// into the same spot, and the bodies drawn on top of each other read as a pile. The feet were apart; the drawn
// bodies were not. These tests place people in the space a crouching person keeps (scene/body-space.js) and check
// the drawn bodies with the measure of tests/helpers/body-overlap.js, the one the six-hour runs use.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { box, inBox, groundOf, CROUCHING, DOG_X, BOX_X } = require("./helpers/body-overlap.js");

const MARGIN_M = 0.15; // the space a crouching person keeps: their box and this much round it

// Is o's drawn body (half width oHalf) in the space crouching c keeps?
function inSpace(c, o, oHalf = BOX_X) {
  const a = box(c, 1);
  const b = box(o, 0, oHalf);
  return a[0] - MARGIN_M < b[1] && b[0] < a[1] + MARGIN_M && a[2] - MARGIN_M < b[3] && b[2] < a[3] + MARGIN_M;
}

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const STEP = 1 / 15;

// A quiet beach (nobody walks by on their own), the real dune and piles, Estelita awake. options: seed, seconds,
// her ([x, y] to place her at the start), setup(sim), onFrame(sim) (return true to stop).
function beach({ seed = 3, seconds = 120, her = null, waves = 0.4, setup, onFrame }) {
  const random = Math.random;
  Math.random = seeded(seed + 7919);
  try {
    const FM = load(FILES, { beach: true });
    FM.activity = { emit: () => {} };
    const life = FM.life.create({ random: seeded(seed) });
    const dog = FM.estelita.create({ random: seeded(seed + 1) });
    FM.life.setDensity(0);
    const env = { estelita: "watching_sea", waves, bpm: 90, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 22 } };
    const sim = { FM, life, dog, env, t: 0, her: null };
    if (her) {
      dog.update(STEP, 0, env);
      const info = dog.info();
      info.nudge(her[0] - info.x, her[1] - info.y);
    }
    if (setup) setup(sim);
    for (let i = 0; i < seconds / STEP; i++) {
      sim.t = i * STEP * 1000;
      dog.update(STEP, sim.t, env);
      sim.her = dog.info();
      life.update(STEP, sim.t, env, sim.her);
      if (onFrame && onFrame(sim)) break;
    }
    return sim;
  } finally {
    Math.random = random;
  }
}

const people = (life) => life.entities.filter((e) => e.kind === "person");

// Someone to place in the way, brought in when needed: FM.life.trigger("person") the first time it is asked for,
// then the walker it brought (not one of `mine`) once it is on the beach, or null until then.
function newcomer(sim, w, mine) {
  if (!w.asked) {
    w.asked = true;
    w.before = new Set(people(sim.life).map((e) => e.id));
    sim.FM.life.trigger("person");
    return null;
  }
  return people(sim.life).find((e) => !w.before.has(e.id) && !mine(e)) || null;
}

// Someone standing at ground (X, Z), facing `dir`: a passer-by who stopped there to greet Estelita and waits for
// her (a greeting that does not time out), so they do not walk on by themselves.
function standAt(sim, who, X, Z, dir = 1) {
  const [x, y] = sim.FM.space.fromGround(X, Z);
  Object.assign(who, { x, y, lane: y, vx: 0, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined, greet: { state: "waiting", since: Infinity, stopGap: 0 } });
}

// Do two people's drawn boxes overlap, with c crouching as it is?
function drawnOver(FM, c, o) {
  return inBox(groundOf(FM, c), groundOf(FM, o), c.crouch, o.crouch || 0);
}

// Watches a person `who()` who is about to crouch, from the frame someone is placed in their way: how long their
// drawn bodies overlapped while they crouched, whether they crouched while the other was in their way, and whether
// they crouched at all once free.
function crouchWatch(FM) {
  const w = { over: 0, longest: 0, crouchedInWay: false, crouched: false, wasFree: false, jump: 0 };
  let last = null;
  w.frame = (c, o) => {
    if (!c || !o) return;
    const inWay = inBox(groundOf(FM, c), groundOf(FM, o), 1, o.crouch || 0);
    if (c.crouch > CROUCHING && drawnOver(FM, c, o)) w.over += STEP;
    else w.over = 0;
    w.longest = Math.max(w.longest, w.over);
    if (c.crouch > 0.6) w.crouched = true;
    if (!inWay) w.wasFree = true;
    if (c.crouch > CROUCHING && inWay && !w.wasFree) w.crouchedInWay = true;
    const g = FM.space.toGround(o.x, o.y);
    if (last) w.jump = Math.max(w.jump, Math.hypot(g.X - last.X, g.Z - last.Z) / STEP);
    last = g;
  };
  return w;
}

function checkCrouch(label, w) {
  assert.ok(w.placed, `${label}: nobody was placed in the way`);
  assert.ok(!w.crouchedInWay, `${label}: crouched with someone in their space`);
  assert.ok(w.longest <= 0.5, `${label}: drawn over for ${w.longest.toFixed(2)} s`);
  assert.ok(w.crouched, `${label}: never crouched once the space was free`);
}

// The six-hour runs measure with tests/helpers/body-overlap.js's own copy of the box (so they can measure the base
// scene too): the copy must stay the scene's measure, or the runs would check a different rule.
test("the helper's box measure is the scene's own (scene/body-space.js)", () => {
  const helper = require("./helpers/body-overlap.js");
  const { bodySpace } = load(["body-space.js"]);
  assert.equal(helper.BOX_X, bodySpace.HALF_X.person);
  assert.equal(helper.DOG_X, bodySpace.HALF_X.dog);
  assert.equal(helper.DOG_X, bodySpace.HALF_X.estelita);
  assert.equal(helper.BOX_Z, bodySpace.DEPTH_M);
  for (const k of ["LEAN_M", "CROUCHING", "BEHIND_M", "BEHIND_SIDE_M", "FACING"]) assert.equal(helper[k], bodySpace[k], k);
  assert.equal(MARGIN_M, bodySpace.MARGIN_M);
});

test("C2: a petting visit with someone standing right behind waits standing, and crouches once the space is free", () => {
  for (const seed of [3, 5]) {
    let w = null;
    let visitor = null;
    let other = null;
    beach({
      seed,
      seconds: 60,
      setup: (sim) => {
        sim.FM.life.interaction({ kind: "pet", name: "Ana" });
        w = crouchWatch(sim.FM);
      },
      onFrame: (sim) => {
        visitor = visitor || sim.life.entities.find((e) => e.visit);
        if (!visitor) return false;
        if (!w.placed && visitor.visit.state === "waiting") other = other || newcomer(sim, w, (e) => Boolean(e.visit));
        if (!w.placed && other) {
          // Right behind them, along the beach (away from her), on their row.
          const g = sim.FM.space.toGround(visitor.x, visitor.y);
          standAt(sim, other, g.X - visitor.dir * 0.8, g.Z, visitor.dir);
          w.placed = true;
        }
        if (w.placed) w.frame(visitor, other);
        return w.placed && visitor.visit.state === "leaving";
      },
    });
    checkCrouch(`pet, seed ${seed}`, w);
  }
});

test("C2: a friend's owner with someone in their space clips the leash off only once it is free", () => {
  for (const seed of [3, 6]) {
    let w = null;
    let owner = null;
    let other = null;
    let unclipped = false;
    beach({
      seed,
      seconds: 60,
      setup: (sim) => {
        sim.FM.life.trigger("friend", { friend: { plan: ["rest"] } });
        w = crouchWatch(sim.FM);
      },
      onFrame: (sim) => {
        owner = owner || sim.life.entities.find((e) => e.friendSession);
        if (!owner) return false;
        if (!w.placed && owner.friendState === "walking" && owner.x > 60 && owner.x < 1220) other = other || newcomer(sim, w, (e) => Boolean(e.friendSession));
        if (!w.placed && other && owner.friendState === "standing") {
          // Beside them on their row, a step away: inside the space they keep to crouch.
          const g = sim.FM.space.toGround(owner.x, owner.y);
          standAt(sim, other, g.X + 0.7, g.Z, -1);
          w.placed = true;
        }
        if (w.placed) w.frame(owner, other);
        if (owner.leash && owner.leash.state === "free") unclipped = true;
        return unclipped && w.crouched && owner.crouch < 0.1;
      },
    });
    checkCrouch(`unclipping, seed ${seed}`, w);
    assert.ok(unclipped, `unclipping, seed ${seed}: the leash never came off`);
  }
});

test("C2: a friend's owner calling their dog back clips the leash on only once nobody is in their space", () => {
  for (const seed of [3, 4]) {
    let w = null;
    let owner = null;
    let other = null;
    let away = false;
    beach({
      seed,
      seconds: 120,
      setup: (sim) => {
        sim.FM.life.trigger("friend", { friend: { plan: ["rest"] } });
        w = crouchWatch(sim.FM);
      },
      onFrame: (sim) => {
        owner = owner || sim.life.entities.find((e) => e.friendSession);
        if (!owner) return false;
        const s = owner.friendSession;
        if (s.phase === "play") s.leaveEarly = true; // the game ends at once: they call the dog back
        if (!w.placed && owner.leash && owner.leash.state === "calling") other = other || newcomer(sim, w, (e) => Boolean(e.friendSession));
        if (!w.placed && other) {
          const g = sim.FM.space.toGround(owner.x, owner.y);
          standAt(sim, other, g.X - 0.7, g.Z, 1);
          w.placed = true;
        }
        if (w.placed) w.frame(owner, other);
        if (owner.leash && owner.leash.state === "away") away = true;
        return away;
      },
    });
    checkCrouch(`clipping, seed ${seed}`, w);
    assert.ok(away, `clipping, seed ${seed}: they never clipped the leash on and left`);
  }
});

test("C2: picking up the fetch ball with someone standing over it, they wait standing and pick it up once free", () => {
  for (const seed of [3, 8]) {
    let w = null;
    let visitor = null;
    let other = null;
    let picked = false;
    beach({
      seed,
      seconds: 120,
      setup: (sim) => {
        sim.FM.life.interaction({ kind: "play", name: "Leo" });
        w = crouchWatch(sim.FM);
      },
      onFrame: (sim) => {
        visitor = visitor || sim.life.entities.find((e) => e.visit);
        if (!visitor) return false;
        if (!w.placed && visitor.visit.state === "pickup" && visitor.crouch < 0.1) other = other || newcomer(sim, w, (e) => Boolean(e.visit));
        if (!w.placed && other) {
          const g = sim.FM.space.toGround(visitor.x, visitor.y);
          standAt(sim, other, g.X + 0.75 * Math.sign(Math.cos(visitor.heading) || 1), g.Z, -1);
          w.placed = true;
        }
        if (w.placed) w.frame(visitor, other);
        if (w.placed && visitor.visit.throws > 0 && visitor.ball) picked = true;
        return picked && visitor.visit.state !== "pickup";
      },
    });
    checkCrouch(`ball, seed ${seed}`, w);
    assert.ok(picked, `ball, seed ${seed}: the ball was never picked up`);
  }
});


// A walker (style "walk" or "leash") brought in and put on `row` at ground X, walking `dir`.
function walkerAt(sim, who, X, row, dir) {
  const Z = sim.FM.space.toGround(640, row).Z;
  const [x, y] = sim.FM.space.fromGround(X, Z);
  Object.assign(who, { x, y, lane: y, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined, greet: null, sitAt: null });
  const dog = sim.life.entities.find((e) => e.kind === "dog" && e.owner === who);
  if (dog) {
    const [dx, dy] = sim.FM.space.fromGround(X + dir * 0.9, sim.FM.space.toGround(640, Math.min(y + 8, sim.FM.life.LANE_BOTTOM)).Z);
    Object.assign(dog, { x: dx, y: dy, lane: dy, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined });
  }
}

// A petting visit crouched over Estelita on a narrow strip of dry sand (big waves: no lane beside them to go round
// by), and a walker of `style` coming to them along the beach from `side` (-1: from the left, 1: from the right),
// 3.2 m off on their row. Returns how long the walker's drawn body (or its dog's) was in the space the crouching
// person keeps, and how near it came.
function reach(seed, style, side) {
  let visitor = null;
  let walker = null;
  let placed = false;
  let over = 0;
  let longest = 0;
  let nearest = Infinity;
  let after = 0;
  const w = {};
  beach({
    seed,
    seconds: 40,
    waves: 1.25,
    setup: (sim) => sim.FM.life.interaction({ kind: "pet", name: "Ana" }),
    onFrame: (sim) => {
      visitor = visitor || sim.life.entities.find((e) => e.visit);
      if (!visitor) return false;
      if (!placed && visitor.visit.state === "with" && visitor.crouch > 0.6) {
        if (!w.asked) {
          w.asked = true;
          w.before = new Set(people(sim.life).map((e) => e.id));
          sim.FM.life.trigger(style);
          return false;
        }
        walker = people(sim.life).find((e) => !w.before.has(e.id));
        if (!walker) return false;
        const g = sim.FM.space.toGround(visitor.x, visitor.y);
        walkerAt(sim, walker, g.X + side * 3.2, visitor.y, -side);
        placed = true;
      }
      if (!placed) return false;
      after += STEP;
      const c = groundOf(sim.FM, visitor);
      const o = groundOf(sim.FM, walker);
      const dog = sim.life.entities.find((e) => e.kind === "dog" && e.owner === walker);
      nearest = Math.min(nearest, Math.hypot(c.X - o.X, c.Z - o.Z));
      const inWay = inSpace(c, o) || Boolean(dog && inSpace(c, groundOf(sim.FM, dog), DOG_X));
      if (visitor.crouch > CROUCHING && inWay) over += STEP;
      else over = 0;
      longest = Math.max(longest, over);
      return after > 12 || visitor.visit.state === "bye";
    },
  });
  return { placed, longest, nearest, after };
}

for (const [style, who] of [["person", "a walker"], ["jogger", "a jogger"], ["person_toward", "a walker sent straight at her (#554)"], ["leash", "a person walking a dog on the leash"]]) {
  test(`C3: ${who} reaching a crouching person from either side goes round or stops outside their space`, () => {
    for (const seed of [3, 5, 9]) {
      for (const side of [-1, 1]) {
        const out = reach(seed, style, side);
        const label = `seed ${seed}, from the ${side < 0 ? "left" : "right"}`;
        assert.ok(out.placed, `${label}: the walker never came`);
        assert.ok(out.nearest < 3, `${label}: the walker never got near (${out.nearest.toFixed(2)} m)`);
        assert.ok(out.longest <= 0.1, `${label}: in the crouching person's space for ${out.longest.toFixed(2)} s`);
      }
    }
  });
}

// #609: on air it happened by the pier at the left of the beach. Estelita by the pier's first piles, a viewer's
// visit, a friend's dog and walkers passing both ways: at most two people within 1.5 m of her at once, and the
// visit and the friend meet her away from the piles and the screen's left edge, further into the beach.
const CROWD_M = 1.5;
const CROWD_MAX = 2;
const PILE_MEET_M = 0.9 + 1.5; // from a pile's side to where they meet her
const LEFT_EDGE_PX = 180;
const WALKERS = [[2, "person"], [10, "leash"], [18, "person"], [28, "jogger"], [38, "person"], [50, "leash"], [62, "person"], [75, "jogger"], [90, "person"], [105, "leash"], [120, "person"]];

function byThePiles(seed) {
  const out = { crowd: 0, crowdAt: null, spots: [], visited: false, friended: false, called: false };
  let pile = null;
  let visitor = null;
  let owner = null;
  beach({
    seed,
    seconds: 180,
    setup: (sim) => {
      const piles = sim.FM.pier.near();
      pile = piles[piles.length - 1];
      sim.dog.update(STEP, 0, sim.env);
      const her = sim.dog.info();
      her.nudge(pile.x + 40 - her.x, pile.y + 10 - her.y);
      sim.FM.life.interaction({ kind: "pet", name: "Ana" });
    },
    onFrame: (sim) => {
      const s = sim.t / 1000;
      // The friend comes after the visit, and finds her by the piles again.
      if (visitor && visitor.visit.state === "leaving" && !out.called) {
        out.called = true;
        sim.her.nudge(pile.x + 40 - sim.her.x, pile.y + 10 - sim.her.y);
        sim.FM.life.trigger("friend");
      }
      // Walkers passing both ways, one at a time, a little more often than the beach brings them by itself.
      WALKERS.forEach(([at, kind]) => Math.abs(s - at) < STEP / 2 && sim.FM.life.trigger(kind));
      const her = sim.FM.space.toGround(sim.her.x, sim.her.y);
      const near = people(sim.life).filter((e) => {
        const g = sim.FM.space.toGround(e.x, e.y);
        return Math.hypot(g.X - her.X, g.Z - her.Z) < CROWD_M;
      });
      if (near.length > out.crowd) {
        out.crowd = near.length;
        out.crowdAt = { s: Math.round(s), who: near.map((e) => (e.visit ? `visit:${e.visit.state}` : e.friendSession ? `owner:${e.friendState}` : `walker:${e.style}`)) };
      }
      visitor = visitor || sim.life.entities.find((e) => e.visit);
      owner = owner || sim.life.entities.find((e) => e.friendSession);
      const spot = (label, e) => {
        const g = sim.FM.space.toGround(e.x, e.y);
        const gap = Math.min(...sim.FM.pier.near().map((p) => {
          const q = sim.FM.space.toGround(p.x, p.y);
          return Math.hypot(g.X - q.X, g.Z - q.Z) - p.r;
        }));
        out.spots.push({ label, x: Math.round(e.x), gap: Math.round(gap * 100) / 100 });
      };
      if (visitor && visitor.visit.state === "with" && !out.visited) {
        out.visited = true;
        spot("visit", visitor);
      }
      if (owner && owner.friendState === "standing" && !out.friended) {
        out.friended = true;
        spot("friend's owner", owner);
      }
      return false;
    },
  });
  return out;
}

test("C4: Estelita by the pier's first piles, a visit, a friend's dog and walkers: at most two people near her, the meeting away from the piles", () => {
  for (const seed of [3, 4, 7]) {
    const out = byThePiles(seed);
    assert.ok(out.visited && out.friended, `seed ${seed}: the visit or the friend never met her (${JSON.stringify(out.spots)})`);
    assert.ok(out.crowd <= CROWD_MAX, `seed ${seed}: ${out.crowd} people within ${CROWD_M} m of her (${JSON.stringify(out.crowdAt)})`);
    for (const s of out.spots) {
      assert.ok(s.gap >= PILE_MEET_M - 0.05, `seed ${seed}: the ${s.label} met her ${s.gap} m from a pile`);
      assert.ok(s.x >= LEFT_EDGE_PX, `seed ${seed}: the ${s.label} met her at x ${s.x}, by the screen's left edge`);
    }
  }
});

// #609: if a pile still forms, it comes apart by itself, walking. A petting visit crouched over Estelita and three
// people put down on the very spot where the visitor crouches: within 3 s nobody's footprint overlaps another's and
// nobody is drawn over the one crouching; nobody moves more than a quick step in a frame (no jump); and all of them
// go on: the walkers walk on, the visit ends.
const SETTLE_S = 3;
const STEP_MS = 2.5; // m/s: a brisk walking step, never a jump

function pile(seed) {
  const out = { placed: false, settled: null, fastest: 0, fastestWho: null, walkedOn: 0, visitEnded: false, overlaps: [] };
  let visitor = null;
  let others = [];
  let at = 0;
  const w = {};
  const last = new Map();
  beach({
    seed,
    seconds: 60,
    setup: (sim) => sim.FM.life.interaction({ kind: "pet", name: "Ana" }),
    onFrame: (sim) => {
      visitor = visitor || sim.life.entities.find((e) => e.visit);
      if (!visitor) return false;
      if (!out.placed && visitor.visit.state === "with" && visitor.crouch > 0.6) {
        if (!w.asked) {
          w.asked = true;
          w.before = new Set(people(sim.life).map((e) => e.id));
          ["person", "person", "person"].forEach((k) => sim.FM.life.trigger(k));
          return false;
        }
        others = people(sim.life).filter((e) => !w.before.has(e.id));
        if (others.length < 3) return false;
        // All three on the very spot where the visitor crouches, each walking its way.
        for (const o of others) Object.assign(o, { x: visitor.x, y: visitor.y, lane: visitor.y, avoidY: undefined, heading: o.dir === 1 ? 0 : Math.PI });
        out.placed = true;
        at = sim.t;
        for (const e of [visitor, ...others]) last.set(e, sim.FM.space.toGround(e.x, e.y));
        return false;
      }
      if (!out.placed) return false;
      const s = (sim.t - at) / 1000;
      for (const e of [visitor, ...others]) {
        if (!sim.life.entities.includes(e)) continue;
        const g = sim.FM.space.toGround(e.x, e.y);
        const v = Math.hypot(g.X - last.get(e).X, g.Z - last.get(e).Z) / STEP;
        if (v > out.fastest) {
          out.fastest = v;
          out.fastestWho = { s: Math.round(s * 10) / 10, who: e.visit ? "visit" : "walker" };
        }
        last.set(e, g);
      }
      const four = [visitor, ...others].filter((e) => sim.life.entities.includes(e));
      const overlaps = [];
      for (let i = 0; i < four.length; i++) {
        for (let j = i + 1; j < four.length; j++) {
          const a = four[i];
          const b = four[j];
          const ga = sim.FM.space.toGround(a.x, a.y);
          const gb = sim.FM.space.toGround(b.x, b.y);
          const feet = Math.hypot(ga.X - gb.X, ga.Z - gb.Z) < sim.FM.space.FOOTPRINT.person * 2;
          const drawn = (a.crouch > CROUCHING && drawnOver(sim.FM, a, b)) || (b.crouch > CROUCHING && drawnOver(sim.FM, b, a));
          if (feet || drawn) overlaps.push(`${a.id}-${b.id}${feet ? " feet" : ""}${drawn ? " drawn" : ""}`);
        }
      }
      if (overlaps.length) out.settled = null;
      else if (out.settled === null) out.settled = s;
      if (s >= SETTLE_S && s < SETTLE_S + STEP) out.overlaps = overlaps;
      if (visitor.visit.state === "leaving") out.visitEnded = true;
      out.walkedOn = others.filter((o) => !sim.life.entities.includes(o) || Math.abs(sim.FM.space.toGround(o.x, o.y).X - sim.FM.space.toGround(visitor.x, visitor.y).X) > 3).length;
      return s > 25 && out.visitEnded && out.walkedOn === others.length;
    },
  });
  return out;
}

test("C5: four bodies put on one spot come apart within 3 s, walking, never in a jump, and all go on", () => {
  for (const seed of [3, 5, 8]) {
    const out = pile(seed);
    assert.ok(out.placed, `seed ${seed}: the pile was never made`);
    assert.deepEqual(out.overlaps, [], `seed ${seed}: still piled ${SETTLE_S} s later`);
    assert.ok(out.settled !== null && out.settled <= SETTLE_S, `seed ${seed}: apart only after ${out.settled} s`);
    assert.ok(out.fastest <= STEP_MS, `seed ${seed}: someone moved ${out.fastest.toFixed(2)} m/s in a frame (${JSON.stringify(out.fastestWho)})`);
    assert.ok(out.visitEnded, `seed ${seed}: the visit never ended`);
    assert.equal(out.walkedOn, 3, `seed ${seed}: only ${out.walkedOn} of the 3 walked on`);
  }
});
