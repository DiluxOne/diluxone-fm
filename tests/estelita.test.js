const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;

test("a planted paw moves back exactly the ground covered, so it never slides", () => {
  const { paw, advance } = load(["estelita.js"]).estelita.gait;
  for (const [stride, duty] of [[24, 0.55], [46, 0.38]]) {
    let phase = 0.05;
    let x = paw(0, phase, stride, 10, duty)[0];
    for (let i = 0; i < 20; i++) {
      const ground = 0.6;
      const next = advance(phase, ground, stride, duty);
      if (next >= duty) break; // the paw lifts
      const nx = paw(0, next, stride, 10, duty)[0];
      assert.ok(Math.abs(x - nx - ground) < 1e-9, `stride ${stride}: moved ${x - nx}, ground ${ground}`);
      assert.equal(paw(0, next, stride, 10, duty)[1], 0);
      phase = next;
      x = nx;
    }
  }
});

test("a lifted paw swings forward above the ground and lands where the stance starts", () => {
  const { paw } = load(["estelita.js"]).estelita.gait;
  const stride = 30;
  const duty = 0.5;
  for (let p = duty + 0.01; p < 1; p += 0.05) assert.ok(paw(0, p, stride, 10, duty)[1] > 0);
  assert.ok(Math.abs(paw(0, 0.9999, stride, 10, duty)[0] - stride / 2) < 0.01);
  assert.equal(paw(0, 0, stride, 10, duty)[0], stride / 2);
});

test("trot moves the paws in diagonal pairs", () => {
  const { trot } = load(["estelita.js"]).estelita.gait;
  for (let p = 0; p < 1; p += 0.1) {
    const pose = trot(p, 24);
    assert.equal(pose.fl[1] === 0, pose.hr[1] === 0, `near front and far hind together at ${p}`);
    assert.equal(pose.fr[1] === 0, pose.hl[1] === 0, `far front and near hind together at ${p}`);
  }
});

// Ten minutes of states changing at random, with a dog and a greeter showing up: every number that drives
// the drawing must change a little from one frame to the next. A pop or a teleport fails here.
test("she moves continuously: no pops between frames over ten minutes", () => {
  const FM = load(["estelita.js"]);
  const rnd = seeded(7);
  const dog = FM.estelita.create({ random: rnd });
  const states = ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping"];
  let state = "watching_sea";
  let interest = null;
  const env = { estelita: state, waves: 0.5, bpm: 84, light: 1, life: { interest: () => interest } };
  // Paws swing fast in a lope (about 12 units a frame at 2.5 m/s); a pop or a teleport is far bigger.
  const limits = { x: 14, y: 6, heading: 0.2, hipH: 5, tilt: 0.12, neck: 0.25, head: 0.25, tail: 0.3, flF: 20, hlF: 20 };
  let prev = dog.sample();
  const ctx = fakeContext();
  for (let i = 0; i < 30 * 600; i++) {
    const t = i * FRAME;
    if (i % (30 * 25) === 0) state = states[Math.floor(rnd() * states.length)];
    if (i % (30 * 90) === 30 * 40) interest = { kind: "dog", id: i, x: 300 + rnd() * 600, y: 520 };
    if (i % (30 * 90) === 30 * 50) interest = null;
    env.estelita = state;
    dog.update(1 / 30, t, env);
    if (i % 3 === 0) dog.draw(ctx, t, env);
    const now = dog.sample();
    for (const key of Object.keys(limits)) {
      let delta = Math.abs(now[key] - prev[key]);
      if (key === "heading" || key === "head") delta = Math.abs(Math.atan2(Math.sin(now[key] - prev[key]), Math.cos(now[key] - prev[key])));
      assert.ok(delta <= limits[key], `frame ${i} (${state}): ${key} jumped ${delta.toFixed(3)}`);
    }
    prev = now;
  }
});

test("she never settles under the overlay cards", () => {
  const FM = load(["estelita.js"]);
  const rnd = seeded(11);
  const dog = FM.estelita.create({ random: rnd });
  const env = { estelita: "sitting", waves: 0.5, bpm: 84, light: 1 };
  for (let round = 0; round < 40; round++) {
    env.estelita = round % 2 ? "sitting" : "trotting";
    for (let i = 0; i < 30 * 20; i++) dog.update(1 / 30, (round * 600 + i) * FRAME, env);
    const s = dog.sample();
    const info = dog.info();
    if (info.speed < 1) {
      const underLowerThird = s.x < 476 && s.y > 572;
      const underGreetings = s.x > 900 && s.y > 582;
      assert.ok(!underLowerThird && !underGreetings, `round ${round}: stopped at ${s.x.toFixed(0)},${s.y.toFixed(0)}`);
    }
  }
});

test("when someone stops to greet her she goes to them and sits", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(3) });
  const greeter = { kind: "greet", id: 1, x: 420, y: 520, spot: [470, 528] };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => greeter } };
  let sat = false;
  for (let i = 0; i < 30 * 20 && !sat; i++) {
    dog.update(1 / 30, i * FRAME, env);
    const s = dog.sample();
    sat = s.still === "sit" && Math.hypot(s.x - 470, s.y - 528) < 10;
  }
  assert.ok(sat, `she should be sitting at the greeter, is at ${JSON.stringify(dog.sample())}`);
});

test("dev API: actions she understands, and nothing else", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(5) });
  const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1 };
  assert.equal(FM.estelita.act("fly"), false);
  for (const action of FM.estelita.ACTIONS) assert.equal(FM.estelita.act(action), true, action);
  assert.equal(FM.estelita.act("sit"), true);
  let sat = false;
  for (let i = 0; i < 30 * 15 && !sat; i++) {
    dog.update(1 / 30, i * FRAME, env);
    sat = dog.sample().still === "sit";
  }
  assert.ok(sat, "act('sit') makes her sit");
});
