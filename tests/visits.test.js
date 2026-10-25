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
  assert.ok(out.stills.has("sit"), "she sits in front of him");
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
  assert.ok(out.stills.has("down"), [...out.stills].join(","));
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
