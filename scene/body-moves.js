// What a body does while someone plays (#650): each move as a pose of the whole figure, in shares of their height, and
// how the body gets from one to the next. It only knows poses: no canvas, no ground, no groups. scene/families.js
// decides who does which move and when; scene/human.js draws the body (its `body` option, whose keys these are). A ball
// is caught or missed (#668); the castle is dug, and the sea waded, splashed, jumped and floated in (#670).
//
// - create({ seed, child }) gives someone's own body: step(dt, { move, k, t, at }) moves it a frame toward the move's
//   pose and returns it. move: one of MOVES (another one, or none, is standing); k: 0..1 of the move; t: the time in
//   ms; at: the point that matters to it, { f, l, h } in shares of H from the ground under them, or null.
//   A dig's k is the phase of its cycle, a wade's how far up the arms are.
// - goal(move, { child, k, at, own }) is the pose the body goes to, before any easing.
//
// The body eases from the last one, never over 0.12 H a frame at 30 fps, and `amount` says how much of it shows over
// the figure's own pose: at rest it is 0, and the figure stands and walks as it always did.
//
// Pure and seeded (a stream of its own, never the beach's): the same seed and steps give the same bodies.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // The wrists of someone standing with their arms down, as scene/human.js hangs them.
  const STAND = { 1: [0.026, 0.122, 0.477], "-1": [0.026, -0.122, 0.477] };
  const EASE = 14; // per second: how fast the body goes to its pose
  const HAND_SPEED = 2.1; // H per second, at most (0.07 H a frame at 30 fps)
  const AMOUNT_SPEED = 4; // per second: from none of the body to all of it in a quarter of a second
  const LEAN_SPEED = 3.4; // rad per second, at most: the neck stays under 0.12 H a frame
  const UPRIGHT = 0.02; // lying this little (of 1), someone is up
  const LIE_SPEED = 2; // per second, at most: from lying to standing in half a second

  // Where a hand's shoulder is, in shares of H, for a trunk that leans or lies (as scene/human.js poses it): 0.3 along it
  // from the hips. A hand on its way goes round it, SHOULDER_R away at least (or as near as the pose it goes to has it),
  // never past it: there the elbow would flip over.
  const HIPS = [0.49, 0.07]; // over the ground, standing and lying
  const SHOULDER_R = 0.17;
  function clearOfShoulder(p, to, side, { lean, knees, lie }) {
    const a = lean - (lie * Math.PI) / 2;
    const s = [0.3 * Math.sin(a), side * 0.112, HIPS[0] + (HIPS[1] - HIPS[0]) * lie - knees + 0.3 * Math.cos(a)];
    const off = p.map((v, i) => v - s[i]);
    const long = Math.hypot(...off);
    const room = Math.min(SHOULDER_R, Math.hypot(...to.map((v, i) => v - s[i])));
    return long >= room || long < 1e-6 ? p : s.map((v, i) => v + (off[i] / long) * room);
  }

  // A small seeded stream (mulberry32).
  function stream(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let x = Math.imul(s ^ (s >>> 15), s | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  // The hands up in front of the chest for a ball, and what they do with it.
  const FRONT = { f: 0.2, l: 0.045, h: 0.66 };
  const CONTACT = 0.64; // the k at which the ball reaches a catch, or passes a miss: the hands are up well before
  const UP = 0.4; // ... from this k on
  const DRAW_IN = [0.05, 0.04]; // then it is taken in toward the chest, and a little down
  const MISS_F = [0.1, 0.25]; // how far ahead, and how high, a miss may take the hands to keep clear of the ball
  const MISS_H = [0.54, 1];

  const smooth = (k) => {
    const x = clamp(k, 0, 1);
    return x * x * (3 - 2 * x);
  };

  const standing = () => ({ hands: { 1: STAND[1].slice(), "-1": STAND[-1].slice() }, lean: 0, knees: 0, lie: 0, amount: 0 });

  // Both hands at (f, ±l, h), or as far there from hanging as `up` says.
  function handsAt(f, l, h, up = 1) {
    const hands = {};
    for (const side of [1, -1]) hands[side] = [f, side * l, h].map((v, i) => STAND[side][i] + (v - STAND[side][i]) * up);
    return hands;
  }
  // Where a path of [k, f, h] points is at k, eased from each one to the next.
  function along(path, k) {
    const i = Math.max(1, path.findIndex((p) => k <= p[0]));
    const [a, b] = [path[i - 1], path[i]];
    const u = smooth((k - a[0]) / (b[0] - a[0]));
    return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  }

  // Both hands from hanging to (f, ±l, h) as `up` goes 0..1, leaning and giving at the knees a little.
  function reaching(up, f, l, h, child) {
    return { hands: handsAt(f, l, h, up), lean: 0.05 * up, knees: (child ? 0.035 : 0.02) * up, lie: 0, amount: up > 0 ? 1 : 0 };
  }

  // Up, take it at CONTACT, and in toward the chest. A child holds the arms a little lower and wider.
  function catching({ child, k, own }) {
    const taken = smooth((k - CONTACT) / (1 - CONTACT));
    const f = FRONT.f + 0.015 * own.reach - DRAW_IN[0] * taken;
    const l = FRONT.l + 0.01 * own.spread + (child ? 0.015 : 0);
    const h = FRONT.h + 0.015 * own.lift - (child ? 0.03 : 0) - DRAW_IN[1] * taken;
    return reaching(smooth(k / UP), f, l, h, child);
  }

  // Up as for a catch, but to where the ball is not: `at`, the point the caller found clear of its path, as far as it is
  // in front of the chest or over it.
  function missing({ child, k, at }) {
    const [f, h] = at ? [clamp(at.f, ...MISS_F), clamp(at.h, ...MISS_H)] : [FRONT.f, FRONT.h];
    return reaching(smooth(k / UP), f, FRONT.l + 0.02, h, child);
  }

  // ---- the castle and the sea (#670) -----------------------------------------------------------------------
  // Their own k: a dig's is the phase of a cycle that ends as it begins; a wade's, how far up the arms are; a splash's,
  // a jump's and a float's, the time of the act.

  // Crouched at the castle: both hands down into the sand, up with it, and two pats on the castle, whose near side is
  // `at` (as far as the arms go, h its height there); with none, the sand in front.
  const DIG = { lean: 1.3, knees: 0.05, f: [0.18, 0.36], h: [0.05, 0.2], lift: 0.24 };
  function digging({ k, at, own }) {
    const f = clamp(at ? at.f : 0.28, ...DIG.f);
    const top = clamp(at ? at.h : 0.1, ...DIG.h); // the palms on it
    const [df, h] = along([[0, 0, top + 0.09], [0.2, -0.05, 0.01], [0.3, 0.02, 0.01], [0.48, 0, DIG.lift], [0.6, 0, top], [0.7, 0, top + 0.09], [0.82, 0, top], [1, 0, top + 0.09]], k);
    return { hands: handsAt(f + df, 0.07 + 0.01 * own.spread, h), lean: DIG.lean, knees: DIG.knees, lie: 0, amount: 1 };
  }

  // Walking in the water: both arms out to the sides, the hands a little over its surface (at.h), k of the way up.
  function wading({ k, at, own }) {
    const h = clamp((at ? at.h : 0) + 0.08, 0.6, 0.86) + 0.015 * own.lift;
    return { hands: handsAt(0.05, 0.29, h, k), lean: 0.04 * k, knees: 0, lie: 0, amount: k > 0 ? 1 : 0 };
  }

  // Pushing the water: twice, both hands from by the hips forward through it (at.h, the surface) and up out of it. As
  // low as it is, they lean and bend down to it; with none, at the waist.
  function splashing({ k, at, own }) {
    const water = clamp(at ? at.h : 0.5, 0.2, 0.72);
    const low = clamp((0.55 - water) / 0.35, 0, 1);
    const [f, h] = along([[0, 0, water + 0.04], [0.45, 0.3, water - 0.03], [0.7, 0.33, water + 0.22], [1, 0, water + 0.04]], k < 1 ? (k * 2) % 1 : 1);
    const reach = f + 0.12 * low; // leaning, the shoulders are that much further ahead
    const deep = clamp((water - 0.45) / 0.25, 0, 1); // up to the chest, the hands come back wide of the shoulders
    const wide = 0.1 + 0.015 * own.spread + 0.14 * deep * (1 - clamp(f / 0.3, 0, 1));
    return { hands: handsAt(reach, wide, h), lean: 0.1 + 0.7 * low, knees: 0.02 + 0.1 * low, lie: 0, amount: 1 };
  }

  // Both arms thrown up over the head and back, with the lift of the jump itself (a sine).
  function jumping({ k, own }) {
    const up = Math.sin(Math.PI * k);
    const hands = handsAt(0.07, 0.15 + 0.015 * own.spread, 1.07, up);
    for (const side of [1, -1]) hands[side][0] += 0.17 * Math.sin(Math.PI * up); // in front of the shoulders
    return { hands, lean: 0, knees: 0, lie: 0, amount: 1 };
  }

  // Back onto the water, level, and up again (0.9, 2.2 and 0.9 s of the float's 4), the arms open at the surface and
  // sculling a little.
  const FLOAT = { ms: 4000, down: 0.9 / 4, up: 3.1 / 4 };
  function floating({ k, own }) {
    const lie = k < FLOAT.up ? smooth(k / FLOAT.down) : 1 - smooth((k - FLOAT.up) / (1 - FLOAT.up));
    const scull = Math.sin(k * Math.PI * 2 * 3 + own.reach);
    return { hands: handsAt(-0.2 + 0.05 * scull, 0.36 + 0.02 * own.spread, 0.1, lie), lean: 0, knees: 0, lie, amount: 1 };
  }

  // Each move's pose at k. The throw's own pose is #553's (FM.human.throwPose), drawn over a standing body.
  const POSES = {
    rest: standing,
    throw: standing,
    catch: catching,
    miss: missing,
    dig: digging,
    wade: wading,
    splash: splashing,
    jump: jumping,
    float: floating,
  };
  const MOVES = Object.keys(POSES);

  const finite = (p) => Boolean(p) && [p.f, p.l, p.h].every(Number.isFinite);

  const AVERAGE = { lift: 0, reach: 0, spread: 0 };

  function goal(move, { child = false, k = 0, at = null, own = AVERAGE } = {}) {
    const pose = MOVES.includes(move) ? POSES[move] : standing;
    return pose({ child: Boolean(child), k: Number.isFinite(k) ? clamp(k, 0, 1) : 0, at: finite(at) ? at : null, own });
  }

  function create({ seed = 1, child = false } = {}) {
    const rnd = stream(seed);
    // This one's own way of doing things, in −1..1.
    const own = { lift: rnd() * 2 - 1, reach: rnd() * 2 - 1, spread: rnd() * 2 - 1 };
    const goalOf = (q) => goal(q.move, { child, k: q.k, at: q.at, own });
    let body = standing();
    let move = "rest";
    const copy = () => ({ ...body, hands: { 1: body.hands[1].slice(), "-1": body.hands[-1].slice() } });

    function step(dt, q) {
      const d = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
      const to = goalOf(q || {});
      move = q && MOVES.includes(q.move) ? q.move : "rest";
      const near = 1 - Math.exp(-d * EASE);
      const toward = (from, target) => from + (target - from) * near;
      const atMost = (from, target, speed) => from + clamp(toward(from, target) - from, -speed * d, speed * d);
      const lie = atMost(body.lie, to.lie, LIE_SPEED);
      const lean = atMost(body.lean, to.lean, LEAN_SPEED);
      const knees = toward(body.knees, to.knees);
      const hands = {};
      for (const side of [1, -1]) {
        const from = body.hands[side];
        const next = clearOfShoulder(from.map((v, i) => v + (to.hands[side][i] - v) * near), to.hands[side], side, { lean, knees, lie });
        const go = next.map((v, i) => v - from[i]);
        const long = Math.hypot(...go);
        const share = long > HAND_SPEED * d ? (HAND_SPEED * d) / long : 1;
        hands[side] = from.map((v, i) => v + go[i] * share);
      }
      let amount = body.amount + clamp(to.amount - body.amount, -AMOUNT_SPEED * d, AMOUNT_SPEED * d);
      // Back to standing, the body gets up and the hands get there before the figure's own arms take over.
      if (to.amount === 0 && (lie > UPRIGHT || [1, -1].some((side) => Math.hypot(...hands[side].map((v, i) => v - STAND[side][i])) > 0.05))) amount = body.amount;
      body = { hands, lean, knees, lie, amount };
      return copy();
    }

    return {
      step,
      goal: goalOf,
      get body() { return copy(); },
      get move() { return move; },
    };
  }

  FM.bodyMoves = { create, goal, stream, MOVES, STAND, FRONT, MISS_F, MISS_H, CONTACT, UPRIGHT, FLOAT_MS: FLOAT.ms };
})(typeof self !== "undefined" ? self : this);
