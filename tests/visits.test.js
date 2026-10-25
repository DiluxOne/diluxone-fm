// Viewers' visits on the beach, with the real Estelita: greet, play fetch, give a treat, rub her belly.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;

// Runs the beach with visits until nobody is visiting; returns what happened.
function run({ visits, estelita = "watching_sea", seconds = 120, seed = 3, light = 1, sleepFirst = 0 }) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita, waves: 0.5, bpm: 84, light, period: light < 0.5 ? "night" : "day", life };
  const tags = [];
  const ctx = fakeContext({ fillText: (text) => tags.push(text) });
  const out = { states: [], stills: new Set(), ball: new Set(), maxVisitors: 0, asleepAtStart: false, overlap: 0, treat: false, throws: 0, tags, ends: [] };
  let last = null;
  for (let i = 0; i < 30 * (seconds + sleepFirst); i++) {
    const t = i * FRAME;
    if (i === 30 * sleepFirst) {
      out.asleepAtStart = dog.info().asleep;
      for (const v of visits) FM.life.interaction(v);
    }
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    if (i % 3 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      dog.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
    const v = life.visiting;
    out.maxVisitors = Math.max(out.maxVisitors, life.entities.filter((e) => e.visit).length);
    if (v) {
      const key = `${v.name}:${v.state}`;
      if (key !== last) out.states.push(key);
      last = key;
      if (v.state === "with") out.stills.add(dog.info().still);
      out.throws = Math.max(out.throws, v.throws);
      const e = life.entities.find((x) => x.visit);
      if (e.visit.given) out.treat = true;
      // Nobody walks through Estelita.
      const a = FM.space.toGround(e.x, e.y);
      const b = FM.space.toGround(dog.info().x, dog.info().y);
      out.overlap = Math.max(out.overlap, FM.space.FOOTPRINT.person + dog.info().r - Math.hypot(a.X - b.X, a.Z - b.Z));
    } else if (last) {
      out.ends.push(t / 1000);
      last = null;
    }
    if (life.ball) out.ball.add(life.ball.state);
  }
  return out;
}

const visited = (out, name, state) => out.states.includes(`${name}:${state}`);

test("greet: someone with a name tag walks in, waits for her, pets her and leaves", () => {
  const out = run({ visits: [{ kind: "greet", name: "Rogelio" }] });
  for (const state of ["walking", "waiting", "with", "bye", "leaving"]) assert.ok(visited(out, "Rogelio", state), `Rogelio ${state}: ${out.states}`);
  assert.deepEqual([...out.stills], ["sit"], "he crouches to pet her only once she sits (never her head in a standing chest)");
  assert.ok(out.tags.includes("Rogelio"), "the name tag is shown");
  assert.ok(out.overlap < 0.08, `overlap ${out.overlap.toFixed(2)} m`);
  assert.ok(out.ends.length === 1 && out.ends[0] < 60, `the visit ends: ${out.ends}`);
});

test("play: a few throws, she runs after the ball and brings it back", () => {
  const out = run({ visits: [{ kind: "play", name: "Ana" }], seconds: 150 });
  assert.equal(out.throws, 3, out.states.join(" "));
  for (const state of ["flying", "ground", "carried"]) assert.ok(out.ball.has(state), `ball ${state}`);
  assert.ok(visited(out, "Ana", "leaving"));
});

test("treat: she sits, gets it and the visitor goes", () => {
  const out = run({ visits: [{ kind: "treat", name: "Leo" }] });
  assert.ok(out.treat, out.states.join(" "));
  assert.ok(out.stills.has("sit"));
  assert.ok(visited(out, "Leo", "leaving"));
});

test("pet: she lies down for a belly rub", () => {
  const out = run({ visits: [{ kind: "pet", name: "Caro" }] });
  assert.deepEqual([...out.stills], ["down"], "the belly rub starts once she lies down");
  assert.ok(visited(out, "Caro", "leaving"));
});

test("a visit wakes her up; visits come one at a time, in order", () => {
  const out = run({ visits: [{ kind: "greet", name: "Rogelio" }, { kind: "treat", name: "Ana" }], estelita: "sleeping", sleepFirst: 60, seconds: 150 });
  assert.ok(out.asleepAtStart, "she was asleep");
  assert.ok(visited(out, "Rogelio", "with") && visited(out, "Ana", "with"), out.states.join(" "));
  assert.ok(out.states.indexOf("Rogelio:leaving") < out.states.indexOf("Ana:walking"));
  assert.equal(out.maxVisitors, 1);
});

test("bad visits are ignored and the line is short", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.life.create({ random: seeded(1) });
  assert.equal(FM.life.interaction({ kind: "ride", name: "Rogelio" }), false);
  assert.equal(FM.life.interaction({ kind: "greet", name: "!!" }), false);
  assert.equal(FM.life.trigger("interaction", { kind: "pet", name: "Caro" }), true);
});

test("group: they stand in a loose arc, she goes from one to the next, they leave together", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(5) });
  const dog = FM.estelita.create({ random: seeded(6) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  FM.life.interaction({ kind: "greet_group", people: ["Rogelio", "Ana", "Leo", "Caro"].map((name) => ({ name })) });
  const turns = new Set();
  const states = [];
  let closest = Infinity;
  let worst = 0;
  for (let i = 0; i < 30 * 120; i++) {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    const v = life.visiting;
    if (v && states[states.length - 1] !== v.state) states.push(v.state);
    if (v && v.state === "with") turns.add(v.turn);
    const people = life.entities.filter((e) => e.visit);
    for (let a = 0; a < people.length && v && v.state === "with"; a++) {
      for (let b = a + 1; b < people.length; b++) {
        const ga = FM.space.toGround(people[a].x, people[a].y);
        const gb = FM.space.toGround(people[b].x, people[b].y);
        closest = Math.min(closest, Math.hypot(ga.X - gb.X, ga.Z - gb.Z));
      }
    }
    const me = dog.info();
    for (const p of people) {
      const g = FM.space.toGround(p.x, p.y);
      const h = FM.space.toGround(me.x, me.y);
      worst = Math.max(worst, FM.space.FOOTPRINT.person + me.r - Math.hypot(g.X - h.X, g.Z - h.Z));
    }
  }
  assert.deepEqual(states.slice(0, 4), ["walking", "with", "bye", "leaving"], states.join(" "));
  assert.equal(turns.size, 4, "she visits each of them");
  assert.ok(closest > 0.9, `with her, members stand ${closest.toFixed(2)} m apart at least`);
  assert.ok(worst < 0.08, `overlap with her ${worst.toFixed(2)} m`);
  assert.equal(life.visiting, null, "they all left");
});

test("crowd: she runs to the front, looks at the camera, and the strip names a few and counts the rest", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const said = [];
  const life = FM.life.create({ random: seeded(5), announce: (text) => said.push(text) });
  const dog = FM.estelita.create({ random: seeded(6) });
  FM.life.setDensity(0);
  const env = { estelita: "sleeping", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  for (let i = 0; i < 30 * 40; i++) {
    dog.update(1 / 30, i * FRAME, env);
    life.update(1 / 30, i * FRAME, env, dog.info());
  }
  FM.life.interaction({ kind: "crowd_greet", names: ["Rogelio", "Ana", "Leo"], count: 34 });
  let front = 0;
  for (let i = 30 * 40; i < 30 * 70; i++) {
    dog.update(1 / 30, i * FRAME, env);
    life.update(1 / 30, i * FRAME, env, dog.info());
    if (life.visiting && life.visiting.state === "greet") front = Math.max(front, dog.info().y);
  }
  assert.deepEqual(said, ["Estelita saluda a Rogelio, Ana, Leo y 34 más"]);
  assert.ok(front > FM.life.LANE_BOTTOM - 40, `she came to the front: y ${front.toFixed(0)}`);
  assert.equal(life.visiting, null);
});

// Real contact: the palm on her body (head stroking to the nape, belly, mouth for the treat), from either side
// and at two depths; if she goes, the hand lifts.
test("petting is real contact: the palm stays on her, and lifts when she moves away", () => {
  for (const kind of ["greet", "pet", "treat"]) {
    for (const seed of [3, 8, 21]) {
      const FM = load(["estelita.js", "human.js", "life.js"]);
      const life = FM.life.create({ random: seeded(seed) });
      const dog = FM.estelita.create({ random: seeded(seed + 1) });
      FM.life.setDensity(0);
      const env = { estelita: seed === 21 ? "sitting" : "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
      const ctx = fakeContext();
      let withFrames = 0;
      let contact = 0;
      let close = 0;
      let lifted = null;
      for (let i = 0; i < 30 * 70; i++) {
        const t = i * FRAME;
        if (i === 30 * (seed === 21 ? 20 : 1)) FM.life.interaction({ kind, name: "Ana" });
        dog.update(1 / 30, t, env);
        life.update(1 / 30, t, env, dog.info());
        life.draw(ctx, t, env, "back", dog.info().y);
        dog.draw(ctx, t, env);
        life.draw(ctx, t, env, "front", dog.info().y);
        const p = life.entities.find((e) => e.visit);
        if (!p || p.visit.state !== "with") continue;
        if (kind === "treat" && !(p.offer > 0.9)) continue;
        withFrames++;
        if (!p.touch) continue;
        contact++;
        const s = FM.estelita.scaleAt(p.y);
        const palm = p.human.palms[Math.cos(p.heading) >= 0 ? 1 : -1];
        if (palm && Math.hypot(p.x + palm[0] * s - p.touch.screen[0], p.y + palm[1] * s - p.touch.screen[1]) < 12) close++;
        if (kind === "greet" && seed === 3 && contact === 60 && lifted === null) {
          // She walks off a meter and a half: no more contact.
          const info = dog.info();
          info.nudge((info.x < p.x ? -1 : 1) * 1.5 * FM.space.ppm(info.y), 0);
          dog.draw(ctx, t, env);
          life.update(1 / 30, t + FRAME, env, dog.info());
          lifted = p.touch === null;
          break;
        }
      }
      assert.ok(withFrames > 20, `${kind} ${seed}: with her ${withFrames} frames`);
      assert.ok(contact / withFrames > 0.8, `${kind} ${seed}: hand on her in ${contact} of ${withFrames} frames`);
      assert.ok(close / contact > 0.85, `${kind} ${seed}: palm within 12 px of her in ${close} of ${contact} contact frames`);
      if (lifted !== null) assert.equal(lifted, true, "the hand lifts when she moves away");
    }
  }
});
