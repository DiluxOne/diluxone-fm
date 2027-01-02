// The people on the beach turn on the spot by stepping (#703): a foot on the ground stays where it is until it lifts,
// one at a time, and the body turns only as far as the feet allow. A passer-by, a visitor, a friend's owner and the
// people of a beach group, each turned by the beach's own code.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const { DT, TURNS, rad, wrap, slides, assertAsDrawn, assertStepped } = require("./helpers/standing-turns.js");

const ENV = { estelita: "watching_sea", bpm: 84, period: "day", waves: 0.3, light: 1, weather: { temperature: 30, precipitation: 0, windKmh: 10, storm: false } };
const AT = [640, 600];

// A beach with nobody on it until asked, and Estelita wherever the test puts her.
function beach() {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(3) });
  let now = new Date("2027-01-14T18:00:00Z").getTime();
  FM.clock = { now: () => new Date(now) };
  const w = { FM, t: 0, her: { x: 900, y: 600, heading: 0, speed: 0, still: "stand", asleep: false, r: 0.42 }, each: () => {} };
  const create = FM.families.create;
  FM.families.create = (o) => (w.families = create(o));
  w.life = FM.life.create({ random: seeded(5) });
  FM.life.setDensity(0);
  const ctx = fakeContext();
  w.frame = () => {
    w.t += DT * 1000;
    now += DT * 1000;
    w.each();
    w.life.update(DT, w.t, ENV, w.her);
    for (const layer of ["back", "front"]) w.life.draw(ctx, w.t, ENV, layer, w.her.y);
  };
  w.until = (what, done, seconds = 90) => {
    for (let i = 0; i < seconds / DT; i++) {
      w.frame();
      const it = done();
      if (it) return it;
    }
    return assert.fail(`never ${what}`);
  };
  // Estelita 2 m from someone, `phi` off on the ground.
  w.put = (e, phi) => {
    const s = FM.space.ppm(e.y);
    Object.assign(w.her, { x: e.x + 2 * s * Math.cos(phi), y: e.y + FM.estelita.K * 2 * s * Math.sin(phi) });
  };
  return w;
}

// Who turns: each gives the person, the id of their feet, and turn(phi), which has the beach's own code face them that way.
const WHO = {
  "a passer-by": () => {
    const w = beach();
    w.FM.life.trigger("person");
    const e = w.until("a passer-by", () => w.life.entities.find((x) => x.kind === "person"));
    Object.assign(e, { x: AT[0], y: AT[1], lane: AT[1], speed: 0, vx: 0, greet: null, sitAt: null });
    w.put(e, 0);
    w.her.asleep = true;
    return { w, e, id: `person:${e.id}`, turn: (phi) => (e.face = phi) };
  },
  "a visitor": () => {
    const w = beach();
    w.FM.life.interaction({ kind: "greet", name: "Rogelio" });
    const e = w.until("a visitor waiting", () => w.life.entities.find((x) => x.visit && x.visit.state === "waiting"));
    w.each = () => (e.visit.since = w.t); // she never comes, and they wait
    return { w, e, id: `person:${e.id}`, turn: (phi) => w.put(e, phi) };
  },
  "a friend's owner": () => {
    const w = beach();
    w.FM.life.trigger("friend");
    const e = w.until("an owner standing", () => w.life.entities.find((x) => x.kind === "person" && x.friendState === "standing"));
    e.friendSession.updateOwner = () => 0;
    return { w, e, id: `person:${e.id}`, turn: (phi) => (e.face = phi) };
  },
};
for (const child of [false, true]) {
  WHO[child ? "a child of a beach group" : "an adult of a beach group"] = () => {
    const w = beach();
    w.FM.life.trigger("family_sand");
    const g = w.until("a group", () => w.families.groups.find((x) => x.state === "sand"));
    const e = g.members.find((m) => m.child === child);
    w.each = () => Object.assign(g, { state: "wave", since: w.t }); // saying hello to Estelita, whom they all face
    for (const m of g.members) Object.assign(m, { crouch: 0, digging: false });
    // A group faces a point of the ground, in meters.
    const turn = (phi) => ([w.her.x, w.her.y] = w.FM.space.fromGround(e.X + 2 * Math.cos(phi), e.Z - 2 * Math.sin(phi)));
    return { w, e, id: `family:${e.id}`, turn };
  };
}

// Their feet as drawn: the ankles the drawing uses, on the sand while they are at a foot's height over it.
function drawn(w, e, id) {
  const s = w.FM.estelita.scaleAt(e.y);
  const { H } = e.human.look;
  const { ankles } = e.human.joints({ heading: e.heading, crouch: e.crouch || 0, sit: e.sit || 0, body: e.body });
  return [1, -1].map((side) => {
    const [f, l, h] = ankles[side];
    const c = Math.cos(e.heading);
    const sn = Math.sin(e.heading);
    return { id: `${id}:${side}`, down: h < 0.047 * H, ...w.FM.space.toGround(e.x + (f * c - l * sn) * s, e.y + (f * sn + l * c) * w.FM.estelita.K * s) };
  });
}

for (const [who, make] of Object.entries(WHO)) {
  test(`${who} turning on the spot steps round, 45, 90 and 180 degrees to each side: no foot on the ground slides`, () => {
    const { w, e, id, turn } = make();
    for (const deg of TURNS) {
      // Settled, facing one way.
      const from = e.heading;
      turn(from);
      for (let i = 0; i < 60; i++) w.frame();
      const at = [e.x, e.y];
      const way = e.heading + rad(deg);
      const seen = [];
      const feet = [];
      for (let i = 0; i <= 75; i++) {
        // The first look is from before the turn.
        if (i === 1) turn(way);
        if (i) w.frame();
        seen.push(drawn(w, e, id));
        if (typeof w.life.feet !== "function") continue;
        feet.push(w.life.feet().filter((f) => f.id.startsWith(`${id}:`)));
        if (feet.at(-1).length) assertAsDrawn(assert, feet.at(-1), seen.at(-1));
      }
      const label = `${who}, ${deg}°`;
      assert.ok(Math.hypot(e.x - at[0], e.y - at[1]) < 1, `${label}: on the spot`);
      for (const { worst } of Object.values(slides(seen))) assert.ok(worst <= 0.02, `${label}: a foot drawn on the ground slid ${(worst * 100).toFixed(1)} cm`);
      assertStepped(assert, feet, deg, 2, label);
      assert.ok(feet.every((f) => f.some((x) => x.down)), `${label}: one foot at a time`);
      assert.ok(Math.abs(wrap(e.heading - way)) < 0.12, `${label}: they face it, ${wrap(e.heading - way).toFixed(2)} rad off`);
    }
  });
}

test("a small turn is a look: a visitor's feet stay and the head follows her", () => {
  const { w, e, id } = WHO["a visitor"]();
  for (let i = 0; i < 60; i++) w.frame();
  const from = e.heading;
  w.put(e, from + rad(16));
  const feet = [];
  for (let i = 0; i < 45; i++) {
    w.frame();
    feet.push(w.life.feet().filter((f) => f.id.startsWith(`${id}:`)));
  }
  assert.ok(Math.abs(e.heading - from) < 0.01, "the body stays");
  assert.ok(Object.values(slides(feet)).every((f) => f.lifts === 0 && f.worst < 0.005), "the feet too");
  assert.ok(wrap(e.lookTurn) > rad(10), `the head turns, ${(e.lookTurn || 0).toFixed(2)} rad`);
  // Past a look they turn, once and all the way, and stay.
  w.put(e, from + rad(30));
  for (let i = 0; i < 45; i++) w.frame();
  assert.ok(Math.abs(wrap(e.heading - from) - rad(30)) < 0.05, "then the whole of them");
});

// Whole visits, from the visitor coming in to them gone: whenever Estelita or the visitor is on the spot, turning or
// not, nothing of theirs on the ground slides. Frames of 33 ms and of 83 ms, as a busy machine has them.
for (const kind of ["greet", "treat", "pet", "play"]) {
  test(`a whole visit (${kind}): neither her paws nor the visitor's feet slide while they stand`, () => {
    for (const [seed, fps] of [[1, 30], [4, 30], [7, 12]]) {
      const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed), beach: true });
      const life = FM.life.create({ random: seeded(seed + 50) });
      FM.life.setDensity(0);
      const dog = FM.estelita.create({ random: seeded(seed + 90) });
      const env = { ...ENV, life };
      const ctx = fakeContext();
      const last = {};
      const turned = {};
      let held = {}; // who is on the spot: the frames of their feet since they came to it
      let low = -Infinity; // when she was last sitting or lying: getting up has a move of its own
      let came = false;
      const check = (who) => {
        for (const [id, { worst }] of Object.entries(slides(held[who] || []))) assert.ok(worst <= 0.02, `${kind}, seed ${seed}, ${fps} fps: ${id} slid ${(worst * 100).toFixed(1)} cm`);
        delete held[who];
      };
      for (let i = 0; i < 120 * fps; i++) {
        const t = ((i + 1) * 1000) / fps;
        if (i === 0) FM.life.interaction({ kind, name: "Ana" });
        dog.update(1 / fps, t, env);
        life.update(1 / fps, t, env, dog.info());
        dog.draw(ctx, t, env);
        for (const layer of ["back", "front"]) life.draw(ctx, t, env, layer, dog.position[1]);
        came = came || life.entities.some((e) => e.visit);
        if (came && !life.entities.some((e) => e.visit)) break;
        const her = dog.sample();
        if (!["stand", "alert"].includes(her.still)) low = t;
        const feet = [...dog.feet(), ...life.feet()];
        for (const b of life.bodies()) {
          const who = b.kind === "estelita" ? "estelita" : `person:${b.id}`;
          const e = b.kind === "estelita" ? her : b;
          const was = last[who];
          last[who] = { x: e.x, y: e.y, heading: e.heading };
          if (!was || (who === "estelita" && t - low < 1300) || Math.hypot(e.x - was.x, e.y - was.y) > 0.1) {
            check(who);
            continue;
          }
          turned[who] = (turned[who] || 0) + Math.abs(wrap(e.heading - was.heading));
          (held[who] = held[who] || []).push(feet.filter((f) => f.id.startsWith(`${who}:`)));
        }
      }
      for (const who of Object.keys(held)) check(who);
      assert.equal(Object.keys(turned).length, 2, `${kind}, seed ${seed}: she and the visitor`);
      assert.ok(Object.values(turned).every((a) => a > 0.5), `${kind}, seed ${seed}: both turned on the spot, ${Object.values(turned).map((a) => a.toFixed(1))} rad`);
    }
  });
}

test("coming to a stop and walking off, no foot jumps and the feet end side by side", () => {
  const FM = load(["estelita.js", "human.js"], { random: seeded(4) });
  const H = 1.7 / FM.estelita.UNIT_M;
  const man = FM.human.create({ ...FM.human.randomLook(seeded(2), false), H });
  const s = FM.estelita.scaleAt(600);
  let x = 100;
  let prev = null;
  let most = 0;
  const speeds = [...Array(60).fill(170), ...Array.from({ length: 40 }, (_, i) => 170 * Math.exp(-0.1 * i)), ...Array(40).fill(0), ...Array.from({ length: 60 }, (_, i) => 170 * (1 - Math.exp(-0.1 * i)))];
  speeds.forEach((v, i) => {
    x += v * DT * s;
    man.step(DT, v, "walk", { heading: 0, x, y: 600, s, crouch: 0 });
    const { ankles } = man.joints({ heading: 0 });
    if (prev) for (const side of [1, -1]) most = Math.max(most, Math.hypot(...ankles[side].map((a, k) => a - prev[side][k])) / H);
    prev = ankles;
    if (i === 139) for (const side of [1, -1]) assert.ok(Math.abs(ankles[side][0]) < 0.015 * H, `foot ${side} beside the other, ${(ankles[side][0] / H).toFixed(3)} H ahead`);
  });
  assert.ok(most < 0.1, `a foot went ${most.toFixed(3)} H in a frame`);
});
