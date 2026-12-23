// The drawn bodies on the ground (#609). FM.space.FOOTPRINT keeps the feet apart, but a person who crouches (to pet
// Estelita, to clip a leash, to pick up a ball) leans well past that circle, and someone standing or stopping right
// behind or in front of them is drawn over them: on air it read as a pile of bodies. This is the one measure of
// a drawn body the beach (scene/life.js, scene/friends.js) keeps and the tests check, in ground meters:
// - box(e): the box round a drawn body, HALF_X to each side along the beach (more for a dog or Estelita, who are
//   long) and DEPTH_M in depth; a crouching person's reaches further toward their heading by the lean.
// - keep(e): the space a crouching person keeps, their box and a MARGIN_M round it.
// - overlaps(a, b): do two drawn bodies' boxes overlap?
// - inKeep(c, o): is o's body inside the space crouching c keeps, or right behind c's back?
// - behindFacing(c, o): does o stand right behind c's back, facing it?
// - freeToCrouch(e, at, heading, others): may e crouch at `at` facing `heading`, with others where they are?
// - wayOut(c, o): the steps that take o out of the space crouching c keeps, shortest first.
// A body is { kind: "person" | "dog" | "estelita", x, y (screen, its feet), heading, crouch }.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const HALF_X = { person: 0.55, dog: 0.75, estelita: 0.75 };
  const DEPTH_M = 0.6;
  const LEAN_M = 0.35; // m the box reaches forward along the heading at a full crouch
  const CROUCHING = 0.3; // crouch above this: the body leans
  const MARGIN_M = 0.15;
  const BEHIND_M = 1.5; // m behind a crouching person's back that nobody stands in, facing them
  const BEHIND_SIDE_M = 0.55;
  const FACING = 0.7; // cos of the angle between where someone faces and the crouching person
  const CROWD_M = 1.5; // round Estelita, at most CROWD_MAX people this close (a group greeting aside)
  const CROWD_MAX = 2;
  const PILE_MEET_M = 0.9 + 1.5; // m from a pier pile's side to where a visit or a friend meets her

  const kindOf = (e) => (e.kind === "person" || e.kind === "dog" ? e.kind : "estelita");

  // The ground point of a body and the way it faces, on the ground (fx along the beach, fz in depth, seaward +).
  function ground(e) {
    const g = FM.space.toGround(e.x, e.y);
    const h = e.heading || 0;
    return { X: g.X, Z: g.Z, fx: Math.cos(h), fz: -Math.sin(h) };
  }

  // [left, right, near, far] in ground meters. crouch: the crouch to measure it at (the body's own by default).
  function box(e, crouch) {
    const g = ground(e);
    const k = crouch === undefined ? e.crouch || 0 : crouch;
    const half = HALF_X[kindOf(e)];
    const lean = kindOf(e) === "person" && k > CROUCHING ? LEAN_M * Math.min(1, k) * g.fx : 0;
    return [g.X - half + Math.min(0, lean), g.X + half + Math.max(0, lean), g.Z - DEPTH_M / 2, g.Z + DEPTH_M / 2];
  }

  // The space a crouching person keeps: their box at a full crouch and a margin round it.
  function keep(e) {
    const b = box(e, 1);
    return [b[0] - MARGIN_M, b[1] + MARGIN_M, b[2] - MARGIN_M, b[3] + MARGIN_M];
  }

  const cross = (a, b) => a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3];

  function overlaps(a, b) {
    return cross(box(a), box(b));
  }

  // Right behind c's back: how far behind it (m) and how far to its side, or null when not behind.
  function behindOf(c, o) {
    const gc = ground(c);
    const go = ground(o);
    const dx = go.X - gc.X;
    const dz = go.Z - gc.Z;
    const back = -(dx * gc.fx + dz * gc.fz);
    const side = Math.abs(-dx * gc.fz + dz * gc.fx);
    return back > 0 && back <= BEHIND_M && side <= BEHIND_SIDE_M ? { back, side, dx, dz } : null;
  }

  function behindFacing(c, o) {
    const b = behindOf(c, o);
    if (!b) return false;
    const h = o.heading || 0;
    const d = Math.hypot(b.dx, b.dz) || 1e-6;
    return (-b.dx * Math.cos(h) + b.dz * Math.sin(h)) / d > FACING;
  }

  function inKeep(c, o) {
    return cross(keep(c), box(o)) || Boolean(behindOf(c, o));
  }

  // May e crouch at `at` ([x, y] on screen) facing `heading`? Nobody's drawn body is in the space it would keep.
  function freeToCrouch(e, at, heading, others) {
    const me = { kind: "person", x: at[0], y: at[1], heading, crouch: 1 };
    for (const o of others) if (o !== e && inKeep(me, o)) return false;
    return true;
  }

  // The ways out of the space crouching c keeps for o, each a step [dX, dZ] in ground meters that leaves o clear of
  // it (out of the box to either side or in depth, out of the reach behind c's back), shortest first; [] when o is
  // not in it.
  function wayOut(c, o) {
    if (!inKeep(c, o)) return [];
    const k = keep(c);
    const b = box(o);
    const gc = ground(c);
    const ways = [[0, k[3] - b[2] + 0.02], [0, k[2] - b[3] - 0.02], [k[1] - b[0] + 0.02, 0], [k[0] - b[1] - 0.02, 0]];
    const bh = behindOf(c, o);
    if (bh) {
      const more = BEHIND_M + 0.05 - bh.back;
      ways.push([-gc.fx * more, -gc.fz * more]);
      const side = Math.sign(-bh.dx * gc.fz + bh.dz * gc.fx) || 1;
      const out = BEHIND_SIDE_M + 0.05 - bh.side;
      ways.push([-gc.fz * side * out, gc.fx * side * out]);
    }
    const go = ground(o);
    const clear = (w) => {
      const [x, y] = FM.space.fromGround(go.X + w[0], Math.max(1, go.Z + w[1]));
      return !inKeep(c, { kind: kindOf(o), x, y, heading: o.heading, crouch: o.crouch });
    };
    // A step out of one part may land in the other: lengthen it along its way until it is clear of both.
    return ways
      .map((w) => {
        for (let i = 0; i < 8 && !clear(w); i++) w = [w[0] * 1.25 + Math.sign(w[0]) * 0.05, w[1] * 1.25 + Math.sign(w[1]) * 0.05];
        return w;
      })
      .filter(clear)
      .sort((a, q) => Math.hypot(a[0], a[1]) - Math.hypot(q[0], q[1]));
  }

  FM.bodySpace = { HALF_X, DEPTH_M, LEAN_M, CROUCHING, MARGIN_M, BEHIND_M, BEHIND_SIDE_M, FACING, CROWD_M, CROWD_MAX, PILE_MEET_M, ground, box, keep, overlaps, inKeep, behindFacing, freeToCrouch, wayOut };
})(typeof self !== "undefined" ? self : this);
