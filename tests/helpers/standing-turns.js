// What the tests of the turns on the spot share (#703): how far a foot on the ground goes from where it came down.
// A frame is the list a feet() reader gives: [{ id, X, Z, down }], in meters on the sand.
const SLIDE_M = 0.02; // the most a foot on the ground may move before it lifts
const DT = 1 / 30;
const rad = (deg) => (deg * Math.PI) / 180;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const TURNS = [45, -45, 90, -90, 180, -180]; // degrees, to each side

// Over those frames, by foot: { worst: the most it went from its place while on the ground (m), lifts: how many times it
// left the ground }.
function slides(frames) {
  const feet = new Map();
  for (const frame of frames) {
    for (const { id, X, Z, down } of frame) {
      const f = feet.get(id) || feet.set(id, { at: null, worst: 0, lifts: 0 }).get(id);
      if (!down) {
        if (f.at) f.lifts++;
        f.at = null;
      } else if (!f.at) f.at = [X, Z];
      else f.worst = Math.max(f.worst, Math.hypot(X - f.at[0], Z - f.at[1]));
    }
  }
  return Object.fromEntries([...feet].map(([id, { worst, lifts }]) => [id, { worst, lifts }]));
}

// Asserts a turn of `deg` degrees over those frames: `n` feet, none sliding, and every one lifting from 90° on.
function assertStepped(assert, frames, deg, n, what) {
  const all = Object.entries(slides(frames));
  assert.equal(all.length, n, `${what}: ${n} feet read`);
  for (const [id, { worst, lifts }] of all) {
    assert.ok(worst <= SLIDE_M, `${what}: ${id} on the ground slid ${(worst * 100).toFixed(1)} cm`);
    if (Math.abs(deg) >= 90) assert.ok(lifts >= 1, `${what}: ${id} never lifted`);
  }
}

// A canvas that keeps the white toes drawn on it, the only ellipses of radius 2.8 in depth (scene/estelita.js `toes`).
// take(FM, x, y, s) empties it: where they are on the sand in meters, for a dog drawn at (x, y) with s pixels a unit.
function toeCanvas(fakeContext) {
  let drawn = [];
  const ctx = fakeContext({ ellipse: (x, y, rx, ry, rot) => ry === 2.8 && rot === 0 && drawn.push([x, y]) });
  const take = (FM, x, y, s) => {
    const toes = drawn.map(([a, b]) => FM.space.toGround(x + a * s, y + (b + 2.3) * s)); // a toe is drawn 2.3 units over its sole
    drawn = [];
    return toes;
  };
  return { ctx, take };
}

// How many of a dog's toes move in a frame at the most, from the drawing alone: on the spot, one pair at a time.
function movingAtOnce(shots) {
  let most = 0;
  for (let i = 1; i < shots.length; i++) {
    const still = shots[i].filter((p) => shots[i - 1].some((q) => Math.hypot(p.X - q.X, p.Z - q.Z) < 0.003)).length;
    most = Math.max(most, shots[i].length - still);
  }
  return most;
}

// Every foot the reader says is on the sand is where one is drawn.
function assertAsDrawn(assert, feet, drawn) {
  for (const { id, X, Z, down } of feet) {
    if (!down) continue;
    const off = Math.min(...drawn.map((p) => Math.hypot(p.X - X, p.Z - Z)));
    assert.ok(off < 0.01, `${id} is read ${(off * 100).toFixed(1)} cm from where it is drawn`);
  }
}

module.exports = { toeCanvas, movingAtOnce, assertAsDrawn, SLIDE_M, DT, TURNS, rad, wrap, slides, assertStepped };
