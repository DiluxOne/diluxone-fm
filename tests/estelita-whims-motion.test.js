// Estelita's whims (#556) move continuously: each one sampled at 30 fps on the Estelita model, no joint angle and
// no position jumps more than a fixed step from one frame to the next, a visit arriving in the middle included.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const MAX_ANGLE = 0.35; // radians a frame
const MAX_PX = 18; // pixels a frame
const ANGLES = ["heading", "head", "neck", "tilt", "tail"];
const POSITIONS = ["x", "y", "hipH", "flF", "hlF", "jaw"];

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function check(prev, now, where) {
  for (const k of ANGLES) {
    const d = Math.abs(k === "heading" || k === "head" ? wrap(now[k] - prev[k]) : now[k] - prev[k]);
    assert.ok(d <= MAX_ANGLE, `${where}: ${k} jumped ${d.toFixed(3)} rad`);
  }
  for (const k of POSITIONS) {
    const d = Math.abs(now[k] - prev[k]);
    assert.ok(d <= MAX_PX, `${where}: ${k} jumped ${d.toFixed(1)} px`);
  }
  if (prev.prop && now.prop) {
    const d = Math.hypot(now.prop.x - prev.prop.x, now.prop.y - prev.prop.y);
    assert.ok(d <= MAX_PX, `${where}: the ${now.prop.kind} jumped ${d.toFixed(1)} px`);
  }
}

// Runs one whim from a calm start; `visitAt` (ms after it starts) brings a visitor in the middle of it.
function run(id, seed, visitAt) {
  const FM = load(["whims.js", "estelita.js"], { beach: true });
  const events = [];
  FM.activity = { emit: (e) => events.push(e) };
  let interest = null;
  const sights = { gull: [760, 520], person: [300, 530] };
  const life = { interest: () => interest, sights: () => sights };
  const dog = FM.estelita.create({ random: seeded(seed) });
  const env = { estelita: "watching_sea", waves: 0.4, bpm: 84, light: 1, hour: 10, period: "day", life };
  const ctx = fakeContext();
  let prev = null;
  let startAt = null;
  const phases = new Set();
  let endedAt = null;
  for (let i = 0; i < 30 * 60; i++) {
    const t = i * FRAME;
    if (i === 30 * 12) {
      const asked = dog.whim(id);
      assert.equal(asked.ok, true, `${id}: asked`);
      startAt = t;
    }
    if (visitAt !== undefined && startAt !== null && interest === null && t >= startAt + visitAt) {
      const [x, y] = dog.position;
      interest = { kind: "visit", id: "visitor", person: "visitor", x: x + 160, y: Math.min(690, y + 40), spot: [x + 110, Math.min(680, y + 30)], gait: "trot", still: "sit", wake: true };
    }
    dog.update(1 / 30, t, env);
    dog.draw(ctx, t, env);
    const now = dog.sample();
    if (now.whim === id && now.whimPhase !== "ending") phases.add(now.whimPhase);
    if (interest && endedAt === null && now.whim === null) endedAt = t;
    if (prev) check(prev, now, `${id} frame ${i} (${now.whimPhase || prev.whimPhase || "-"})`);
    prev = now;
  }
  return { phases, events, endedAt, startAt, interest };
}

const FM0 = load(["whims.js"]);
const IDS = Object.keys(FM0.whims.WHIMS);

for (const id of IDS) {
  test(`C3: ${id} moves continuously from start to end at 30 fps`, () => {
    const r = run(id, 3);
    const all = [...FM0.whims.WHIMS[id].phases.map((p) => p.id)];
    assert.deepEqual([...r.phases], all, `${id}: every phase played, in order`);
    assert.ok(r.events.some((e) => e.kind === "estelita_whim" && e.whim === id), `${id}: told to the beach log`);
  });

  test(`C3: ${id} yields to a visit in the middle without a jump`, () => {
    const length = FM0.whims.lengthOf(id);
    const r = run(id, 5, length * 0.4);
    assert.ok(r.endedAt !== null, `${id}: she left it for the visit`);
    assert.ok(r.endedAt - (r.startAt + length * 0.4) < 1500, `${id}: she went within 1.5 s (${r.endedAt - r.startAt - length * 0.4} ms)`);
  });
}
