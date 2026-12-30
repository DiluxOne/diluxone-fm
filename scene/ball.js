// The ball of a game of fetch, as a small state machine with two anchors so it is never in the air on its own:
// while Estelita carries it, it sits on her mouth point (mouthAnchor); at the pickup and the throw it is on the
// person's hand (handAnchor). In between it follows a ballistic arc with a shadow on the ground.
//
//   flying  ──land──▶ ground ──take──▶ carried ──drop──▶ drop ──land──▶ ground ──lift──▶ held
//   (hand → sand)     (rests)  (mouth touches it)  (on mouth)  (mouth → sand)        (hand touches it)  (done)
//
// Contact is the only way to change anchor (#312): the ball leaves the sand only in the frame the mouth (take)
// or the hand (lift) is within TOUCH_PX of it, and the throw and the drop start exactly on the hand and the mouth.
// Nothing tweens it between two anchors, so it never jumps.
//
// A beach group's game (scene/families.js, #577) adds a foot as an anchor (footAnchor: the ball on the sand just ahead
// of the feet) and the state "rolling" (on the sand or the water, slowing to a stop), and throws from a hand to a
// hand with toss: the ball is then always in a hand ("held"), at a foot ("foot"), rolling, or on an arc ("flying")
// with its shadow. retarget moves the end of one under way, so a pass meets the hands that wait for it (#668). Fetch
// keeps its own states as they were.
//
// Pure: create/step/pose take plain data (the dog's info() and the person's entity) and return plain data.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const R_M = 0.034; // a tennis ball is 6.7 cm across
  const APEX_M = 1.6; // how far above the straight line a throw rises (without the hand's movement)
  const APEX_RANGE_M = [0.2, 2.6]; // a throw from a moving hand rises within these (#553)
  const FIRST_FRAME_PX = 34; // ... and never so steeply that it covers more than this in its first frame (30 fps)
  const DROP_MS = 380;
  const MAX_THROW_M = 10; // a strong casual throw, on the ground from the thrower's feet
  const TOUCH_PX = 4; // two anchors this close on screen touch: the ball may go from one to the other
  const DROP_REACH_M = 0.2; // a dropped ball lands under the mouth, at most this much toward the person's feet
  const FEET_M = 0.35; // ... and never closer to their feet than this: in front of them, where a crouched hand reaches
  const NEAR_M = 0.9; // ... nor farther than this (a tired dog lets it go a little short of them), within that reach

  const radius = (row) => Math.max(2, R_M * FM.space.ppm(row));

  // Her mouth, in screen pixels (the rig's own mouth point; a bit ahead of the head if it is not there yet).
  function mouthAnchor(dog) {
    const m = dog && dog.body && dog.body.mouth;
    if (m) return { x: m.x, y: m.y, row: dog.y };
    const head = dog.head || [dog.x, dog.y];
    const reach = 0.22 * FM.space.ppm(dog.y);
    return { x: head[0] + Math.cos(dog.headHeading || 0) * reach, y: head[1] + 0.05 * FM.space.ppm(dog.y), row: dog.y };
  }

  // The person's throwing hand, in screen pixels (the figure's own hand point; before it is drawn, the point it
  // reaches for, or a chest-high guess).
  function handAnchor(person) {
    if (person.hand) return { x: person.hand[0], y: person.hand[1], row: person.y };
    if (person.reachingFor) return { x: person.reachingFor[0], y: person.reachingFor[1], row: person.y };
    const ppm = FM.space.ppm(person.y);
    return { x: person.x + (person.dir || 1) * 0.25 * ppm, y: person.y - 1.0 * ppm, row: person.y };
  }

  // The point on the sand where a ball at someone's foot rests, in ground meters { X, Z }: person.footM meters (0.22 by
  // default) ahead of their feet, the way they face (heading 0 is +X, π/2 toward the camera), so it turns with them.
  function footAnchor(person) {
    const g = FM.space.toGround(person.x, person.y);
    const h = person.heading || 0;
    const reach = person.footM === undefined ? 0.22 : person.footM;
    return { X: g.X + Math.cos(h) * reach, Z: g.Z - Math.sin(h) * reach };
  }

  // The point on the sand under an anchor ({ x, row }) or a pose ({ sx, sy }), in meters.
  const groundOf = (p) => (p.sy !== undefined ? FM.space.toGround(p.sx, p.sy) : FM.space.toGround(p.x, p.row));

  // Where a throw aimed at `target` lands (#312): within MAX_THROW_M of the thrower's feet `from` (ground meters)
  // and on screen inside bounds { left, right, top, bottom } (pixels: x between left and right, the ground row
  // between top, the dry sand above the foam, and bottom). A target already there is kept; one too far comes in
  // along the line from the thrower's feet (pulled into the bounds) to it.
  function aimThrow(from, target, bounds) {
    const inside = (g) => {
      const [x, y] = FM.space.fromGround(g.X, g.Z);
      return FM.space.toGround(clamp(x, bounds.left, bounds.right), clamp(y, bounds.top, bounds.bottom));
    };
    const reach = (g) => Math.hypot(g.X - from.X, g.Z - from.Z);
    const aim = inside(target);
    if (reach(aim) <= MAX_THROW_M) return aim;
    const start = inside(from);
    if (reach(start) >= MAX_THROW_M) return start;
    // The bounds are convex on the ground and the distance grows along the line: the farthest point within reach.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const k = (lo + hi) / 2;
      if (reach({ X: lerp(start.X, aim.X, k), Z: lerp(start.Z, aim.Z, k) }) <= MAX_THROW_M) lo = k;
      else hi = k;
    }
    return { X: lerp(start.X, aim.X, lo), Z: lerp(start.Z, aim.Z, lo) };
  }

  // Thrown from the hand to a spot on the sand. `launch` ({ x, y }, optional): the hand's movement on screen over
  // the last frame; with it the arc rises as much as makes the ball's first movement on screen point the way the
  // hand moves (#553), so it leaves the hand without a sudden change of direction. Without it, the fixed arc.
  function release(person, target, t, by, launch) {
    const hand = handAnchor(person);
    const from = FM.space.toGround(hand.x, person.y);
    const h0 = Math.max(0, (person.y - hand.y) / FM.space.ppm(person.y) - R_M);
    const dist = Math.hypot(target.X - from.X, target.Z - from.Z);
    const ball = { state: "flying", since: t, by, X0: from.X, Z0: from.Z, X: target.X, Z: target.Z, h0, dur: (0.9 + 0.1 * dist / 4) * 1000 };
    if (launch && Math.hypot(launch.x, launch.y) > 1e-6) ball.apex = apexFor(ball, launch);
    return ball;
  }

  // The arc's height whose first movement on screen rises as steeply as the hand's (`launch`), by bisection: the
  // higher the arc, the steeper the ball leaves. Its sideways way is the target's.
  function apexFor(ball, launch) {
    const rise = (v) => Math.atan2(-v[1], Math.abs(v[0]));
    const want = rise([launch.x, launch.y]);
    const at = (k, apex) => {
      const [x, row] = FM.space.fromGround(lerp(ball.X0, ball.X, k), lerp(ball.Z0, ball.Z, k));
      return [x, row - (lerp(ball.h0, 0, k) + 4 * apex * k * (1 - k)) * FM.space.ppm(row)];
    };
    const k = 1e-3;
    const first = (apex) => {
      const a = at(0, apex);
      const b = at(k, apex);
      return rise([b[0] - a[0], b[1] - a[1]]);
    };
    let [lo, hi] = APEX_RANGE_M;
    const frame = (apex) => {
      const a = at(0, apex);
      const b = at(1000 / 30 / ball.dur, apex);
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    };
    if (frame(hi) > FIRST_FRAME_PX) {
      let top = hi;
      for (let i = 0; i < 30; i++) {
        const mid = (lo + top) / 2;
        if (frame(mid) > FIRST_FRAME_PX) top = mid;
        else hi = mid;
      }
      if (frame(hi) > FIRST_FRAME_PX) hi = lo;
    }
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (first(mid) < want) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  // Thrown from one point to another on an arc: from and to are { X, Z, h } (ground meters, and the height of the
  // ball's bottom above the sand), so a throw may end in a hand. opts: { apex (meters above the straight line), dur }.
  function toss(from, to, t, by, opts) {
    const o = opts || {};
    const d = Math.hypot(to.X - from.X, to.Z - from.Z);
    const dur = o.dur || (0.9 + (0.1 * d) / 4) * 1000;
    return { state: "flying", since: t, by, X0: from.X, Z0: from.Z, X: to.X, Z: to.Z, h0: Math.max(0, from.h || 0), h1: Math.max(0, to.h || 0), apex: o.apex === undefined ? APEX_M : o.apex, dur };
  }

  // Kicked (or left to roll on) from one point on the sand to another, at speed m/s, slowing to a stop there.
  function roll(from, to, t, by, speed) {
    const d = Math.hypot(to.X - from.X, to.Z - from.Z);
    return { state: "rolling", since: t, by, X0: from.X, Z0: from.Z, X: to.X, Z: to.Z, dur: Math.max(250, ((1.6 * d) / Math.max(0.1, speed || 2)) * 1000) };
  }

  // Moves the end of a toss (end { X, Z, h }) or a roll (end { X, Z }) under way at t: it goes on from where it is drawn
  // now, for the time it has left, to arrive there (#668: a hand that moves while the ball flies to it). The start of its
  // line moves, not the time gone by (since and dur stay). A ball that has arrived, any other state or an end that is not
  // a number is left as it was.
  function retarget(ball, end, t) {
    const k = clamp((t - ball.since) / ball.dur, 0, 1);
    const flying = ball.state === "flying";
    if (!(flying || ball.state === "rolling") || !end || !(k < 1)) return ball;
    if (!(flying ? [end.X, end.Z, end.h] : [end.X, end.Z]).every(Number.isFinite)) return ball;
    const e = flying ? k : 1 - (1 - k) * (1 - k); // as pose moves it along its line
    const from = (a, b, to) => (lerp(a, b, e) - to * e) / (1 - e);
    const out = { ...ball, X0: from(ball.X0, ball.X, end.X), Z0: from(ball.Z0, ball.Z, end.Z), X: end.X, Z: end.Z };
    if (flying) {
      out.h1 = Math.max(0, end.h);
      out.h0 = from(ball.h0, ball.h1 || 0, out.h1);
    }
    return out;
  }

  const touching = (a, b) => Boolean(a && b) && Math.hypot(a.x - b.x, a.y - b.y) <= TOUCH_PX;

  // The dog's mouth on the ball resting on the sand: from this frame it is carried. Otherwise it stays.
  function take(ball, dog, at, t) {
    return ball.state === "ground" && touching(mouthAnchor(dog), at) ? { ...ball, state: "carried", since: t } : ball;
  }

  // The person's hand on the ball resting on the sand: back in the hand (null). Otherwise it stays.
  function lift(ball, person, at) {
    return ball.state === "ground" && touching(handAnchor(person), at) ? null : ball;
  }

  // The dog lets it go from its mouth: it falls to the sand under it, a little toward the person, at their feet
  // (in front of them, where their hand reaches it when they crouch).
  function drop(ball, dog, person, t) {
    const mouth = mouthAnchor(dog);
    const m = FM.space.toGround(mouth.x, mouth.row);
    const me = FM.space.toGround(person.x, person.y);
    const d = Math.hypot(m.X - me.X, m.Z - me.Z) || 1;
    const k = clamp(d - DROP_REACH_M, FEET_M, NEAR_M) / d; // from their feet, toward the mouth
    const X = lerp(me.X, m.X, k);
    const Z = lerp(me.Z, m.Z, k);
    const h0 = Math.max(0, (mouth.row - mouth.y) / FM.space.ppm(mouth.row) - R_M);
    return { ...ball, state: "drop", since: t, X0: m.X, Z0: m.Z, X, Z, h0, dur: DROP_MS };
  }

  // Time moves the machine along; returns the next ball, or null once it is back in the hand.
  function step(ball, t) {
    const age = t - ball.since;
    if ((ball.state === "flying" || ball.state === "drop") && age >= ball.dur) return { ...ball, state: "ground", since: t };
    return ball;
  }

  // Where it is now: its centre, and the shadow it throws on the sand under it. All in screen pixels.
  function pose(ball, { dog, person, t }) {
    const age = t - ball.since;
    // On the dune (scene/beach.js liftAt) the sand is higher on screen, as under every figure standing there: a
    // ball resting there sits on it, where a mouth or a hand lifted by the same dune reaches it (#391). sy stays
    // the flat beach's row (its ground point); lift is how many pixels the sand under it is raised.
    const onSand = (X, Z, h) => {
      const [x, row] = FM.space.fromGround(X, Z);
      const r = radius(row);
      const lift = FM.beach && FM.beach.liftAt ? FM.beach.liftAt(x, row) : 0;
      return { x, y: row - lift - h * FM.space.ppm(row) - r, sx: x, sy: row, r, lift };
    };
    switch (ball.state) {
      case "flying":
      case "drop": {
        const k = clamp(age / ball.dur, 0, 1);
        // The drop never rises like a throw: a thrown ball keeps its arc's height through the game (#553).
        const apex = ball.state !== "flying" ? 0.15 : ball.apex !== undefined ? ball.apex : APEX_M;
        return onSand(lerp(ball.X0, ball.X, k), lerp(ball.Z0, ball.Z, k), lerp(ball.h0, ball.h1 || 0, k) + 4 * apex * k * (1 - k));
      }
      case "ground":
        return onSand(ball.X, ball.Z, 0);
      case "rolling": {
        // Slowing down as it goes: 1 − (1 − k)².
        const k = clamp(age / ball.dur, 0, 1);
        const e = 1 - (1 - k) * (1 - k);
        return onSand(lerp(ball.X0, ball.X, e), lerp(ball.Z0, ball.Z, e), 0);
      }
      case "foot": {
        const f = footAnchor(person);
        return onSand(f.X, f.Z, 0);
      }
      case "held": {
        const h = handAnchor(person);
        return { x: h.x, y: h.y, sx: h.x, sy: h.row, r: radius(h.row) };
      }
      default: {
        const m = mouthAnchor(dog);
        return { x: m.x, y: m.y, sx: m.x, sy: m.row, r: radius(m.row) };
      }
    }
  }

  // Draws it at its pose q (scene/human.js draws the ball itself); on its arc or on the sand, with its shadow
  // under it, fainter the higher it is.
  function paint(ctx, q, shadow, tint) {
    if (shadow) {
      const floor = q.sy - (q.lift || 0); // the sand under it on screen (raised on the dune)
      const high = Math.max(0, floor - q.r - q.y) / (FM.space.ppm(q.sy) * 1.5);
      ctx.fillStyle = `rgba(0,0,0,${(0.2 * (1 - 0.6 * Math.min(1, high))).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(q.sx, floor, q.r, q.r * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    FM.human.drawBall(ctx, q.x, q.y, q.r, tint);
  }

  FM.ball = { mouthAnchor, handAnchor, footAnchor, touching, toss, roll, retarget, aimThrow, release, take, drop, lift, step, pose, paint, groundOf, DROP_MS, R_M, TOUCH_PX, MAX_THROW_M, APEX_RANGE_M };
})(typeof self !== "undefined" ? self : this);
