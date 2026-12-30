// What a body does while someone plays (#650): each move as a pose of the whole figure, in shares of their height, and
// how the body gets from one to the next. It only knows poses: no canvas, no ground, no groups. scene/families.js
// decides who does which move and when; scene/human.js draws the body (its `body` option, whose keys these are).
//
// - create({ seed, child }) gives someone's own body: step(dt, { move, k, t, at }) moves it a frame toward the move's
//   pose and returns it. move: one of MOVES (another one, or none, is standing); k: 0..1 of the move; t: the time in
//   ms; at: the point that matters to it, { f, l, h } in shares of H from the ground under them, or null.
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

  const standing = () => ({ hands: { 1: STAND[1].slice(), "-1": STAND[-1].slice() }, lean: 0, knees: 0, amount: 0 });

  // Each move's pose at k. The throw's own pose is #553's (FM.human.throwPose), drawn over a standing body.
  const POSES = {
    rest: standing,
    throw: standing,
  };
  const MOVES = Object.keys(POSES);

  const finite = (p) => Boolean(p) && [p.f, p.l, p.h].every(Number.isFinite);

  function goal(move, { child = false, k = 0, at = null, own = null } = {}) {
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
      const hands = {};
      for (const side of [1, -1]) {
        const from = body.hands[side];
        const go = from.map((v, i) => (to.hands[side][i] - v) * near);
        const long = Math.hypot(...go);
        const share = long > HAND_SPEED * d ? (HAND_SPEED * d) / long : 1;
        hands[side] = from.map((v, i) => v + go[i] * share);
      }
      let amount = body.amount + clamp(to.amount - body.amount, -AMOUNT_SPEED * d, AMOUNT_SPEED * d);
      // Back to standing, the hands get there before the figure's own arms take over.
      if (to.amount === 0 && [1, -1].some((side) => Math.hypot(...hands[side].map((v, i) => v - STAND[side][i])) > 0.05)) amount = body.amount;
      body = { hands, lean: toward(body.lean, to.lean), knees: toward(body.knees, to.knees), amount };
      return copy();
    }

    return {
      step,
      goal: goalOf,
      get body() { return copy(); },
      get move() { return move; },
    };
  }

  FM.bodyMoves = { create, goal, stream, MOVES, STAND };
})(typeof self !== "undefined" ? self : this);
