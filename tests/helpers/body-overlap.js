// #609: the drawn bodies measured on the ground, frame by frame. A crouching person leans well past their feet,
// and someone standing or stopping right behind or in front of them is drawn over them: on air it read as a pile
// of bodies. The measure is the one scene/body-space.js keeps for the scene (FM.bodySpace), written here on its
// own so the long runs measure the base scene too: the box round a drawn body in ground meters, BOX_X to each side
// along the beach (more toward the heading by the crouch's lean) and BOX_Z in depth.
//
// watch(FM) returns { frame(life, t), result() }: frame() is called every frame with the beach's life and the scene
// time (ms); result() gives
// - overlaps: every stretch of more than OVER_S in which a person's box overlapped a crouching person's box
//   ({ a, b, seconds, x, y, at }, a the one crouching);
// - behind: every stretch of more than STILL_S in which a person stood still behind a crouching person, facing
//   their back;
// - longest: the longest of each, in seconds.
const BOX_X = 0.55; // m to each side of a person's feet, along the beach
const BOX_Z = 0.6; // m in depth
const DOG_X = 0.75; // m to each side of a dog's (or Estelita's) feet
const LEAN_M = 0.35; // m the box reaches forward along the heading at a full crouch
const CROUCHING = 0.3; // crouch above this: the body leans, the box grows
const BEHIND_M = 1.5; // m behind a crouching person's back
const BEHIND_SIDE_M = 0.55; // m to either side of their back
const FACING = 0.7; // cos of the angle between where someone faces and the crouching person
const STILL_MS = 0.15; // m/s: slower than this, standing still
const OVER_S = 0.5;
const STILL_S = 0.5;
const SCREEN = [-40, 1320]; // on screen, or a step off it

// The ground point and the forward direction (ground X, Z) of a body on screen.
function groundOf(FM, e) {
  const g = FM.space.toGround(e.x, e.y);
  const h = e.heading || 0;
  return { X: g.X, Z: g.Z, fx: Math.cos(h), fz: -Math.sin(h) };
}

// A drawn body's box on the ground: [left, right] along the beach, [near, far] in depth. A person's spans BOX_X to
// each side of their feet and BOX_Z in depth; crouching, it reaches further toward their heading by the lean.
// half: the box's half width along the beach (a dog's or Estelita's is DOG_X: they are long).
function box(g, crouch, half = BOX_X) {
  const lean = crouch > CROUCHING ? LEAN_M * Math.min(1, crouch) * g.fx : 0;
  return [g.X - half + Math.min(0, lean), g.X + half + Math.max(0, lean), g.Z - BOX_Z / 2, g.Z + BOX_Z / 2];
}

// Do crouching c's box and o's box overlap? oHalf: o's half width (DOG_X for a dog).
function inBox(c, o, crouch, oCrouch = 0, oHalf = BOX_X) {
  const a = box(c, crouch);
  const b = box(o, oCrouch, oHalf);
  return a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3];
}

// Does o stand behind c's back, facing it?
function behindFacing(c, o, oHeading) {
  const dx = o.X - c.X;
  const dz = o.Z - c.Z;
  const back = -(dx * c.fx + dz * c.fz); // how far behind c's back
  const side = Math.abs(dx * -c.fz + dz * c.fx);
  if (back <= 0 || back > BEHIND_M || side > BEHIND_SIDE_M) return false;
  const d = Math.hypot(dx, dz) || 1e-6;
  const fx = Math.cos(oHeading);
  const fz = -Math.sin(oHeading);
  return (-dx * fx - dz * fz) / d > FACING;
}

function watch(FM) {
  const open = new Map(); // "kind:a:b" -> { since, x, y }
  const last = new Map(); // id -> { X, Z, t }
  const overlaps = [];
  const behind = [];
  const longest = { overlap: 0, behind: 0 };
  const close = (key, t) => {
    const s = open.get(key);
    open.delete(key);
    const seconds = (t - s.since) / 1000;
    const [kind, a, b] = key.split(":");
    const item = { a: Number(a), b: Number(b), seconds: Math.round(seconds * 10) / 10, x: Math.round(s.x), y: Math.round(s.y), at: Math.round(s.since / 1000) };
    if (kind === "over" && seconds > OVER_S) overlaps.push(item);
    if (kind === "behind" && seconds > STILL_S) behind.push(item);
  };
  function frame(life, t) {
    const people = life.entities.filter((e) => e.kind === "person" && e.x > SCREEN[0] && e.x < SCREEN[1] && !(e.sit > 0.5));
    const seen = new Set();
    const at = new Map();
    for (const e of people) {
      const g = groundOf(FM, e);
      const was = last.get(e.id);
      g.speed = was && t > was.t ? Math.hypot(g.X - was.X, g.Z - was.Z) / ((t - was.t) / 1000) : Infinity;
      last.set(e.id, { X: g.X, Z: g.Z, t });
      at.set(e.id, g);
    }
    for (const c of people) {
      if (!(c.crouch > CROUCHING)) continue;
      const gc = at.get(c.id);
      for (const o of people) {
        if (o === c) continue;
        const go = at.get(o.id);
        const over = inBox(gc, go, c.crouch, o.crouch || 0);
        const still = go.speed < STILL_MS && behindFacing(gc, go, o.heading || 0);
        for (const [kind, on] of [["over", over], ["behind", still]]) {
          const key = `${kind}:${c.id}:${o.id}`;
          if (!on) continue;
          seen.add(key);
          if (!open.has(key)) open.set(key, { since: t, x: c.x, y: c.y });
          const s = (t - open.get(key).since) / 1000;
          const which = kind === "over" ? "overlap" : "behind";
          longest[which] = Math.max(longest[which], s);
        }
      }
    }
    for (const key of [...open.keys()]) if (!seen.has(key)) close(key, t);
    for (const id of [...last.keys()]) if (!at.has(id)) last.delete(id);
  }
  function result(t) {
    for (const key of [...open.keys()]) close(key, t);
    return { overlaps, behind, longest };
  }
  return { frame, result };
}

// Six hours of the live beach (tests/helpers/live-day.js) for one seed, the drawn bodies measured on every frame:
// no person's body is drawn over a crouching person's for more than OVER_S, and nobody stands still behind one,
// facing their back. Each seed runs in a file of its own (tests/body-overlap-live-day-*.test.js).
function bodyOverlapDayCheck(seed) {
  const assert = require("node:assert/strict");
  const { liveDay } = require("./live-day.js");
  let w = null;
  const out = liveDay({
    seed,
    hours: 6,
    startHour: 14,
    setup: (sim) => {
      w = watch(sim.FM);
    },
    onFrame: (sim) => w.frame(sim.life, sim.t),
  });
  const r = w.result(out.sim.t);
  // The day had crouching in it: visits that pet her, treats, fetch, friends' leashes.
  assert.ok(out.events.some((e) => e.kind === "visit" && e.phase === "with"), `seed ${seed}: nobody crouched to pet her all day`);
  assert.deepEqual(r.overlaps, [], `seed ${seed}: drawn over a crouching person for more than ${OVER_S} s (longest ${r.longest.overlap.toFixed(2)} s)`);
  assert.deepEqual(r.behind, [], `seed ${seed}: stood still behind a crouching person, facing their back, for more than ${STILL_S} s`);
  return { out, r };
}

module.exports = { bodyOverlapDayCheck, watch, box, inBox, DOG_X, behindFacing, groundOf, BOX_X, BOX_Z, LEAN_M, CROUCHING, BEHIND_M, BEHIND_SIDE_M, FACING, OVER_S, STILL_S };
