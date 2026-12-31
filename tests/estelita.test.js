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

// Every action does something visible from every state; asleep or lying, she gets up first.
test("actions always do something, from every state, and she goes back to her state afterwards", () => {
  const STATES = ["sleeping", "sitting", "trotting", "chasing_foam", "watching_sea"];
  const ACTIONS = ["bark", "look_at_camera", "head_tilt", "shake", "sniff", "sit", "lie_down", "zoomies", "wander"];
  for (const state of STATES) {
    for (const action of ACTIONS) {
      const FM = load(["genre-data.js", "genres.js", "catalog.js", "group-log.js", "activity.js", "estelita.js"]);
      const events = [];
      FM.activity.on((e) => events.push(e));
      const dog = FM.estelita.create({ random: seeded(11) });
      const env = { estelita: state, waves: 0.4, bpm: 84, light: 1 };
      let t = 0;
      const step = (seconds, until) => {
        for (let i = 0; i < seconds * 30; i++) {
          t += FRAME;
          dog.update(1 / 30, t, env);
          if (until && until()) return true;
        }
        return false;
      };
      step(40); // settle into the state (asleep on the dune for "sleeping")
      if (state === "sleeping") assert.ok(dog.info().asleep, "she should be asleep before the action");
      const [x0, y0] = [dog.sample().x, dog.sample().y];
      events.length = 0;
      FM.estelita.act(action);
      const label = `${action} from ${state}`;
      let ok;
      if (action === "zoomies" || action === "wander") ok = step(10, () => Math.hypot(dog.sample().x - x0, dog.sample().y - y0) > 50);
      else if (action === "sit") ok = step(10, () => dog.sample().still === "sit");
      else if (action === "lie_down") ok = step(10, () => dog.sample().still === "down" || dog.sample().still === "rest");
      else if (action === "bark") ok = step(8, () => events.some((e) => e.kind === "bark" && !e.asleep));
      else {
        // Sniffing and shaking need her on her feet; looking at the camera or tilting the head, at least awake and up.
        const up = action === "sniff" || action === "shake" ? ["stand", "alert"] : ["stand", "alert", "sit"];
        ok = step(8, () => up.includes(dog.sample().still) && !dog.info().asleep);
      }
      assert.ok(ok, `${label}: nothing visible happened (still ${dog.sample().still})`);
      assert.ok(events.some((e) => e.kind === "wake" || e.kind === "estelita_action"), `${label}: no activity reported`);
      if (state === "sleeping") assert.ok(events.some((e) => e.kind === "wake" && e.asleep), `${label}: should say she wakes up`);
      if (state === "sleeping" && action === "zoomies") assert.ok(step(60, () => dog.info().asleep), "after the run she goes back to sleep");
    }
  }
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

test("chasing the foam she bites it where it is: snout down on the white band in most bites", () => {
  const FM = load(["estelita.js"]);
  const ctx = fakeContext();
  let bites = 0;
  let onFoam = 0;
  for (const seed of [5, 6, 7]) {
    const dog = FM.estelita.create({ random: seeded(seed) });
    const env = { estelita: "chasing_foam", waves: 0.5, bpm: 90, light: 1, period: "day" };
    for (let i = 0; i < 30 * 240; i++) {
      const t = (i * 1000) / 30;
      dog.update(1 / 30, t, env);
      dog.draw(ctx, t, env);
      const s = dog.sample();
      if (s.biting && s.snap > 0.45) {
        bites++;
        if (s.noseToFoam > -16 && s.noseToFoam < 16) onFoam++;
      }
    }
  }
  assert.ok(bites > 20, `bites: ${bites}`);
  assert.ok(onFoam / bites > 0.7, `nose on the foam in ${onFoam} of ${bites} bite frames`);
});

// #190: she only bites the foam when it is in reach (never on the dry sand with the water far away), and she
// plays along the shore, not up and down the beach.
test("she never bites the dry sand: every bite has the foam within reach of her nose", () => {
  const FM = load(["estelita.js"]);
  const ctx = fakeContext();
  for (const waves of [0.2, 0.5, 0.9]) {
    let bites = 0;
    for (const seed of [5, 6, 7, 8]) {
      const dog = FM.estelita.create({ random: seeded(seed) });
      const env = { estelita: "chasing_foam", waves, bpm: 90, light: 1, period: "day" };
      for (let i = 0; i < 30 * 180; i++) {
        const t = (i * 1000) / 30;
        dog.update(1 / 30, t, env);
        dog.draw(ctx, t, env);
        const s = dog.sample();
        if (!s.biting) continue;
        const paws = s.y - FM.beach.shoreline(t, waves, s.x);
        assert.ok(paws < 1.1 * FM.space.ppm(s.y), `waves ${waves}: biting with the foam ${(paws / FM.space.ppm(s.y)).toFixed(2)} m from her paws`);
        if (s.snap > 0.45) {
          bites++;
          assert.ok(s.noseToFoam < 24, `waves ${waves}: a snap ${s.noseToFoam.toFixed(0)} px short of the foam`);
        }
      }
    }
    assert.ok(waves > 0.8 || bites > 10, `waves ${waves}: bites ${bites}`);
  }
});

test("chasing the foam she runs along the shore more than up and down the beach", () => {
  const FM = load(["estelita.js"]);
  const ctx = fakeContext();
  for (const waves of [0.2, 0.5]) {
    let along = 0;
    let across = 0;
    for (const seed of [5, 6, 7, 8]) {
      const dog = FM.estelita.create({ random: seeded(seed) });
      const env = { estelita: "chasing_foam", waves, bpm: 90, light: 1, period: "day" };
      let prev = null;
      for (let i = 0; i < 30 * 180; i++) {
        const t = (i * 1000) / 30;
        dog.update(1 / 30, t, env);
        if (i % 15) continue;
        const s = dog.sample();
        if (prev && i > 30 * 20) {
          along += Math.abs(s.x - prev.x);
          across += Math.abs(s.y - prev.y);
        }
        prev = s;
      }
    }
    assert.ok(along > 1.5 * across, `waves ${waves}: ${along.toFixed(0)} px along the shore, ${across.toFixed(0)} px up and down`);
  }
});

// A canvas that measures the white polygons it fills (the chest marking is drawn as surface quads).
function whiteMeter() {
  let path = [];
  let area = 0;
  const state = { fillStyle: "", globalAlpha: 1 };
  const saved = [];
  const noop = () => {};
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "save") return () => saved.push({ ...target });
      if (key === "restore") return () => Object.assign(target, saved.pop() || {});
      if (key === "beginPath") return () => (path = []);
      if (key === "moveTo" || key === "lineTo") return (x, y) => path.push([x, y]);
      if (key === "fill") {
        return () => {
          if (String(target.fillStyle).toLowerCase() !== "#f4f1ea" || path.length < 3) return;
          let a = 0;
          for (let i = 0; i < path.length; i++) {
            const [x0, y0] = path[i];
            const [x1, y1] = path[(i + 1) % path.length];
            a += x0 * y1 - x1 * y0;
          }
          area += (Math.abs(a) / 2) * target.globalAlpha;
        };
      }
      if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop: noop });
      if (key === "measureText") return () => ({ width: 0 });
      return noop;
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx, take: () => ((a) => ((area = 0), a))(area) };
}

test("the chest marking turns smoothly with her: a full stripe facing us, a sliver in three quarters, never a blob or a pop", () => {
  const FM = load(["estelita.js"]);
  const meter = whiteMeter();
  for (const [pose, turn] of [["stand", 0], ["sit", 0], ["down", 0], ["sit", 0.6], ["alert", -0.6]]) {
    const areas = [];
    for (let deg = 0; deg <= 360; deg += 2) {
      const hd = (deg * Math.PI) / 180;
      FM.estelita.modelSheet(meter.ctx, 0, 0, 1, pose, hd, turn, 1);
      areas.push(meter.take());
    }
    const max = Math.max(...areas);
    assert.ok(max > 20, `${pose}: the marking shows facing the camera (${max.toFixed(0)})`);
    for (let i = 1; i < areas.length; i++) {
      const jump = Math.abs(areas[i] - areas[i - 1]);
      assert.ok(jump <= 0.12 * max, `${pose} turn ${turn}: the marking jumps ${jump.toFixed(1)} of ${max.toFixed(0)} at ${i * 2}°`);
    }
    // Facing away (her back to the camera) none of it shows; it is never bigger than a narrow stripe.
    assert.ok(areas[135] < 0.05 * max, `${pose}: shows from behind (${areas[135].toFixed(1)})`);
    assert.ok(max < 400, `${pose}: a stripe, not a bib (${max.toFixed(0)})`);
  }
});

test("tailPose: up and fast when playing, mid and slow when walking, up and still when alert, low when resting", () => {
  const { tailPose } = load(["estelita.js"]).estelita;
  const at = (state, mood = 0.5, speed = 0) => tailPose(state, mood, 0, speed);
  for (const s of ["playing", "greeting", "friend"]) {
    assert.ok(at(s).height > at("walking").height, `${s}: the most raised (#438)`);
    assert.ok(at(s).hz > 2.5 * at("walking").hz, s);
  }
  for (const s of ["walking", "trotting"]) assert.ok(at(s).hz < 2 && at(s).amp > 0, s);
  assert.ok(at("trotting", 0.5, 200).hz > at("walking", 0.5, 20).hz);
  for (const s of ["alert", "sniffing"]) {
    assert.equal(at(s).amp, 0);
    assert.ok(at(s).height < at("walking").height, s);
  }
  for (const s of ["resting", "sleeping"]) assert.ok(at(s).height > at("walking").height && at(s).amp < 0.1, s);
  assert.deepEqual(tailPose("walking", 0.3, 1234, 40), tailPose("walking", 0.3, 1234, 40));
  assert.ok(tailPose("playing", 5, 0, 0).amp <= 0.7 && tailPose("walking", -1, 0, -3).hz > 0, "inputs are clamped");
});

// #438: only play raises the tail; the calm states keep exactly their height, wag size and frequency.
test("tailPose: walking, trotting, alert, sniffing, resting and sleeping keep their tail", () => {
  const { tailPose, tailPoints, BREEDS } = load(["estelita.js"]).estelita;
  assert.equal(typeof tailPoints, "function", "tailPoints is exported");
  const pick = ({ height, amp, hz }) => ({ height, amp, hz });
  for (const m of [0, 0.3, 1]) {
    for (const sp of [0, 120, 400]) {
      assert.deepEqual(pick(tailPose("walking", m, 0, sp)), { height: 0.4, amp: 0.2, hz: 1.0 + 0.4 * m });
      assert.deepEqual(pick(tailPose("trotting", m, 0, sp)), { height: 0.4, amp: 0.24, hz: 1.4 + 0.5 * m + 0.4 * Math.min(1, sp / 240) });
      assert.deepEqual(pick(tailPose("alert", m, 0, sp)), { height: 0.1, amp: 0, hz: 0 });
      assert.deepEqual(pick(tailPose("sniffing", m, 0, sp)), { height: 0.2, amp: 0, hz: 0 });
      assert.deepEqual(pick(tailPose("resting", m, 0, sp)), { height: 0.55, amp: 0.05 * m, hz: 0.5 });
      assert.deepEqual(pick(tailPose("sleeping", m, 0, sp)), { height: 0.55, amp: 0, hz: 0.5 });
    }
  }
  // Walking, the drawn tail hangs: its tip stays below the croup over the whole wag, for every long tail.
  const base = [0, 40];
  for (const breed of [undefined, ...Object.values(BREEDS).filter((b) => b.tail !== "curl")]) {
    for (const wag of [-0.2, 0, 0.2]) {
      const tip = tailPoints(base, { wrap: 0 }, { tail: 0.4, wag }, breed).at(-1);
      assert.ok(tip[2] < base[1], `${breed ? breed.tail : "her"} tail walking: tip at ${tip[2].toFixed(1)}`);
    }
  }
});

test("the tail wag stays smooth when the state changes, for her and for another dog", () => {
  const FM = load(["estelita.js"]);
  const rig = FM.estelita.createRig(FM.estelita.BREEDS.lab, seeded(3));
  let prev = 0;
  let worst = 0;
  const states = [[0, 0, 0], [1, 0, 0], [0, 250, 0], [0, 0, 1]]; // [excite, speed, sniff]
  let t = 0;
  for (const [excite, speed, sniff] of states) {
    for (let i = 0; i < 90; i++) {
      t += FRAME;
      rig.update(FRAME / 1000, t, { speed, heading: 0, excite, sniff, bpm: 84, still: "stand" });
      const w = rig.tail.wag;
      if (t > FRAME * 2) worst = Math.max(worst, Math.abs(w - prev));
      prev = w;
    }
  }
  assert.ok(worst < 0.2, `wag moved ${worst} in one frame`);
});

// #438: greeting a visitor or fetching a visitor's ball she carries her tail up over her back, wagging fast.
function tailRaised(FM, tail, what) {
  assert.equal(typeof FM.estelita.tailPoints, "function", "tailPoints is exported");
  assert.ok(tail && tail.hz >= 3, `${what}: her wag at ${tail && tail.hz} Hz`);
  assert.ok(tail.height > 2.5, `${what}: her tail at ${tail.height.toFixed(2)}, not raised`);
  const base = [0, 40];
  for (const wag of [-0.7, 0, 0.7]) {
    const tip = FM.estelita.tailPoints(base, { wrap: 0 }, { tail: tail.height, wag }).at(-1);
    assert.ok(tip[2] > base[1], `${what}: the tip at ${tip[2].toFixed(1)} is not above the croup at ${base[1]}`);
  }
}

test("greeting someone her tail is up and wagging fast", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(9) });
  const greeter = { kind: "greet", id: 1, x: 420, y: 520, spot: [470, 528] };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => greeter } };
  let checked = 0;
  for (let i = 0; i < 30 * 12; i++) {
    dog.update(1 / 30, i * FRAME, env);
    if (i < 30 * 4) continue; // the springs settle
    tailRaised(FM, dog.sample().tailNow, `greeting at frame ${i}`);
    checked++;
  }
  assert.ok(checked > 0);
});

test("fetching a visitor's ball her tail is up and wagging fast", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(31) });
  const dog = FM.estelita.create({ random: seeded(32) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  let since = null;
  let checked = 0;
  for (let i = 0; i < 30 * 120; i++) {
    const t = i * FRAME;
    if (i === 0) FM.life.interaction({ kind: "play", name: "Ana" });
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    const me = dog.info();
    const it = life.interest(me.x, me.y);
    const fetching = it && it.kind === "visit" && life.ball && life.ball.x !== undefined;
    if (!fetching) {
      since = null;
      continue;
    }
    if (since === null) since = t;
    if (t - since < 4000) continue; // the springs settle
    tailRaised(FM, dog.sample().tailNow, `fetching at frame ${i}`);
    checked++;
  }
  assert.ok(checked > 30 * 5, `fetched for ${(checked / 30).toFixed(1)} s after settling`);
});

// #438: the raised tail is far from the walking and lying ones, so the height must still ease on its spring:
// from play to walking, to lying down and back, never more than 0.3 a frame, the wag no more than 0.2.
test("the tail goes up and down smoothly when play starts and ends, for her and for another dog", () => {
  const FM = load(["estelita.js"]);
  const worst = { her: { height: 0, wag: 0 }, rig: { height: 0, wag: 0 } };
  const track = (who, now, prev) => {
    worst[who].height = Math.max(worst[who].height, Math.abs(now.height - prev.height));
    worst[who].wag = Math.max(worst[who].wag, Math.abs(now.wag - prev.wag));
  };
  // Estelita: play with a dog, walk, play, lie down by a visitor, play.
  const dog = FM.estelita.create({ random: seeded(13) });
  let interest = null;
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => interest } };
  const steps = [
    () => ({ kind: "dog", id: 1, x: 700, y: 540 }),
    () => null,
    () => ({ kind: "dog", id: 1, x: 500, y: 520 }),
    (me) => ({ kind: "visit", id: 2, x: me.x + 40, y: me.y, spot: [me.x, me.y], gait: "trot", still: "down", wake: true }),
    () => ({ kind: "dog", id: 1, x: 700, y: 540 }),
  ];
  let i = 0;
  let prev = null;
  let heights = [];
  for (const step of steps) {
    interest = step(dog.info());
    env.estelita = interest ? "watching_sea" : "trotting";
    for (let j = 0; j < 30 * 8; j++, i++) {
      dog.update(1 / 30, i * FRAME, env);
      const now = dog.sample().tailNow;
      assert.ok(now && now.height !== undefined, "her tail is sampled");
      if (prev) track("her", now, prev);
      prev = now;
    }
    heights.push(prev.height);
  }
  assert.ok(heights[0] > 2.5 && heights[1] < 1 && heights[3] < 1, `her tail went ${heights.map((h) => h.toFixed(2))}`);
  // Another dog's rig: play, walk, play, lie down, play.
  const rig = FM.estelita.createRig(FM.estelita.BREEDS.golden, seeded(4));
  const states = [[1, 0, "stand"], [0, 60, "stand"], [1, 120, "stand"], [0, 0, "down"], [1, 0, "stand"]]; // [excite, speed, still]
  let t = 0;
  prev = null;
  heights = [];
  for (const [excite, speed, still] of states) {
    for (let j = 0; j < 30 * 8; j++) {
      t += FRAME;
      rig.update(FRAME / 1000, t, { speed, heading: 0, excite, sniff: false, bpm: 84, still });
      const now = rig.tail;
      if (prev) track("rig", now, prev);
      prev = now;
    }
    heights.push(prev.height);
  }
  assert.ok(heights[0] > 2.5 && heights[1] < 1 && heights[3] < 1, `the friend's tail went ${heights.map((h) => h.toFixed(2))}`);
  for (const who of ["her", "rig"]) {
    assert.ok(worst[who].height <= 0.3, `${who}: the tail's height jumped ${worst[who].height.toFixed(3)} in one frame`);
    assert.ok(worst[who].wag <= 0.2, `${who}: the wag jumped ${worst[who].wag.toFixed(3)} in one frame`);
  }
});

// Rain extras: sheltering under the umbrella the ears go down; sheltered from the start of the rain she stays dry
// (no wet fur, no shaking). Out in it she gets wet (#618, C4 below).
test("sheltering from the rain: ears down, never wet, no shaking", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(5) });
  let interest = null;
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => interest } };
  const ctx = fakeContext();
  for (let i = 0; i < 30 * 5; i++) {
    dog.update(1 / 30, i * FRAME, env);
    dog.draw(ctx, i * FRAME, env);
  }
  const upEars = dog.sample().ears;
  assert.ok(dog.info().sheltered < 0.05);
  interest = { kind: "visit", id: "shelter", shelter: true, spot: [dog.info().x, dog.info().y], gait: "trot", still: "down", wake: true };
  env.weather = { precipitation: 0.4, drizzle: false, storm: false, temperature: 16 };
  let shook = false;
  for (let i = 30 * 5; i < 30 * 25; i++) {
    dog.update(1 / 30, i * FRAME, env);
    dog.draw(ctx, i * FRAME, env);
    const info = dog.info();
    if (info.drops > 0) shook = true;
    assert.equal(info.wet, 0, "dry");
  }
  assert.equal(shook, false, "no water drops");
  assert.ok(dog.info().sheltered > 0.9, "settled in the shelter");
  assert.ok(dog.sample().ears < upEars - 0.3, `ears went down (${upEars.toFixed(2)} to ${dog.sample().ears.toFixed(2)})`);
});

// Her bark's take fits the moment (#371): a playful yip at play, a soft one at night, else a plain bark.
test("her bark asks for a yip at play, a soft take at night and a plain one otherwise", () => {
  const moods = (state, period) => {
    const FM = load(["genre-data.js", "genres.js", "catalog.js", "group-log.js", "activity.js", "estelita.js"]);
    const barks = [];
    const dog = FM.estelita.create({ random: seeded(11), sfx: { bark: (kind, opts) => barks.push([kind, opts.mood]) } });
    const env = { estelita: state, waves: 0.4, bpm: 84, light: 1, period };
    let t = 0;
    for (let i = 0; i < 30 * 30; i++) dog.update(1 / 30, (t += FRAME), env);
    FM.estelita.act("bark");
    for (let i = 0; i < 30 * 8; i++) dog.update(1 / 30, (t += FRAME), env);
    assert.ok(barks.length > 0, `${state} at ${period}: she barked`);
    assert.ok(barks.every(([kind]) => kind === "estelita"));
    return new Set(barks.map(([, mood]) => mood));
  };
  assert.deepEqual([...moods("chasing_foam", "day")], ["play"]);
  assert.deepEqual([...moods("watching_sea", "night")], ["night"]);
  assert.deepEqual([...moods("watching_sea", "day")], [undefined]);
});

test("a greeting to her from the chat: awake she wags and looks toward the bubbles, asleep nothing (#514 C4)", () => {
  const FM = load(["estelita.js"]);
  const run = (state, greet = true) => {
    const dog = FM.estelita.create({ random: seeded(11) });
    const env = { estelita: state, waves: 0.5, bpm: 84, light: 1, life: { interest: () => null } };
    let i = 0;
    const step = (n, each) => { for (const end = i + n; i < end; i++) { dog.update(1 / 30, i * FRAME, env); if (each) each(); } };
    step(30 * 40); // settle into the state (asleep on the dune for "sleeping")
    assert.equal(typeof dog.greeted, "function", "greeted is exported");
    const before = { ...dog.sample(), asleep: dog.info().asleep };
    if (greet) dog.greeted();
    const during = [];
    step(30 * 2, () => during.push({ ...dog.sample(), greeted: dog.info().greeted }));
    step(30 * 4);
    return { before, during, after: dog.info() };
  };

  const awake = run("watching_sea");
  assert.equal(awake.before.asleep, false);
  assert.ok(awake.during.every((d) => d.greeted), "info says she is greeted while it lasts");
  const late = awake.during.at(-1);
  tailRaised(FM, late.tailNow, "greeted");
  // The same moment ungreeted: her head stays where it was. Greeted, it turns (to the neck's limit, 1.2 rad) toward
  // the bottom-right corner, at least 1 rad closer to it than without the greeting.
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const corner = (d) => Math.abs(wrap(d.head - CORNER(d)));
  const control = run("watching_sea", false).during.at(-1);
  assert.ok(corner(control) - corner(late) > 1, `her head turns toward the bottom right (${corner(late).toFixed(2)} vs ${corner(control).toFixed(2)} ungreeted)`);
  const turn = wrap(late.head - late.heading);
  assert.ok(Math.abs(turn) > 1 && Math.sign(turn) === Math.sign(wrap(CORNER(late) - late.heading)), `she turns her head to the corner's side (${turn.toFixed(2)})`);
  assert.equal(awake.after.greeted, false, "the reaction is short");

  const asleep = run("sleeping");
  assert.equal(asleep.before.asleep, true);
  assert.ok(asleep.during.every((d) => !d.greeted), "asleep, a greeting does nothing");
  assert.equal(asleep.after.asleep, true, "a greeting never wakes her");
  assert.ok(asleep.during.at(-1).tailNow.hz < 3, "asleep, no wagging");
});

// The heading from her toward the frame's bottom-right corner, where the bubbles show (pixels to rig angle).
function CORNER(d) {
  return Math.atan2((720 - d.y) / 0.32, 1280 - d.x);
}

// #618: out in the rain her coat gets wet; back under the umbrella she shakes 2 or 3 bursts, head to tail, the
// drops flying off in arcs onto the sand, then lies down and dries. Never out, never wet and never a shake.
const RAIN = { precipitation: 0.4, drizzle: false, storm: false, temperature: 16 };

test("C4: back wet from the rain she shakes 2 or 3 times before lying down, 30 drops or more, and dries within 5 minutes", () => {
  for (const seed of [11, 12, 13, 14]) {
    const FM = load(["estelita.js"]);
    const dog = FM.estelita.create({ random: seeded(seed) });
    let interest = null;
    const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1, weather: RAIN, life: { interest: () => interest } };
    const ctx = fakeContext();
    let i = 0;
    const step = () => {
      dog.update(1 / 30, i * FRAME, env);
      if (i % 2 === 0) dog.draw(ctx, i * FRAME, env);
      i++;
    };
    for (; i < 30 * 70; ) step();
    assert.ok(dog.info().wet > 0.8, `${seed}: wet after 70 s out in the rain (${dog.info().wet.toFixed(2)})`);
    const shade = [Math.min(1000, dog.info().x + 120), Math.min(640, dog.info().y + 20)];
    interest = { kind: "visit", id: "shelter", shelter: true, x: shade[0], y: shade[1] + 60, spot: shade, gait: "trot", still: "down", face: Math.PI - 0.5, wake: true };
    const back = i * FRAME;
    let lay = null;
    let shakes = 0;
    let emitted = 0;
    let minSize = Infinity;
    const seen = new Set();
    let dryAt = null;
    for (; i < 30 * (70 + 330); ) {
      step();
      const info = dog.info();
      if (lay === null && info.still === "down") {
        lay = i * FRAME;
        shakes = info.shakes;
        emitted = info.dropsEmitted;
      }
      for (const d of dog.dropsNow()) {
        if (!seen.has(d)) {
          seen.add(d);
          if (!d.foam) minSize = Math.min(minSize, d.size);
        }
      }
      if (dryAt === null && info.wet === 0) dryAt = i * FRAME;
    }
    assert.ok(lay !== null, `${seed}: she lay down`);
    assert.ok(shakes >= 2 && shakes <= 3, `${seed}: ${shakes} bursts before lying down`);
    assert.ok(emitted >= 30, `${seed}: ${emitted} drops shaken off before lying down`);
    assert.equal(dog.info().dropsEmitted, emitted, `${seed}: lying there she shakes no more`);
    assert.equal(dog.info().still, "down", `${seed}: lying under the umbrella`);
    assert.ok(minSize * 2 >= 2, `${seed}: every drop at least 2 px wide (${(minSize * 2).toFixed(2)})`);
    assert.ok(dryAt !== null && dryAt - back <= 300000, `${seed}: dry again within 5 minutes`);
  }
});

test("C4: under the umbrella from the start of the rain she stays dry and never shakes water off", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(21) });
  const spot = [dog.info().x, dog.info().y];
  const interest = { kind: "visit", id: "shelter", shelter: true, x: spot[0], y: spot[1] + 60, spot, gait: "trot", still: "down", face: Math.PI - 0.5, wake: true };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, weather: RAIN, life: { interest: () => interest } };
  for (let i = 0; i < 30 * 180; i++) {
    dog.update(1 / 30, i * FRAME, env);
    assert.equal(dog.info().wet, 0, "dry");
  }
  assert.equal(dog.info().dropsEmitted, 0, "no water shaken off");
  assert.equal(dog.info().shakes, 0, "no shake");
});

// #618: awake under the umbrella in the rain she is no statue: a small moment every 20 to 60 s, never the same
// twice in a row, never leaving the shade; asleep there, none.
test("C5: ten minutes awake under the umbrella: 10 moments or more, 4 kinds or more, none twice in a row, always in the shade; asleep, none", () => {
  for (const seed of [31, 32, 33]) {
    const FM = load(["estelita.js"]);
    const dog = FM.estelita.create({ random: seeded(seed) });
    const spot = [dog.info().x, dog.info().y];
    const interest = { kind: "visit", id: "shelter", shelter: true, x: spot[0], y: spot[1] + 60, spot, gait: "trot", still: "down", face: Math.PI - 0.5, wake: true };
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", weather: RAIN, life: { interest: () => interest } };
    const home = FM.space.toGround(spot[0], spot[1]);
    const ctx = fakeContext();
    const kinds = [];
    let count = 0;
    let farthest = 0;
    for (let i = 0; i < 30 * 600; i++) {
      dog.update(1 / 30, i * FRAME, env);
      if (i % 3 === 0) dog.draw(ctx, i * FRAME, env);
      const info = dog.info();
      if (info.moments > count) {
        count = info.moments;
        kinds.push(info.moment);
      }
      const me = FM.space.toGround(info.x, info.y);
      farthest = Math.max(farthest, Math.hypot(me.X - home.X, me.Z - home.Z));
    }
    assert.ok(count >= 10, `${seed}: ${count} moments in 10 minutes`);
    assert.ok(new Set(kinds).size >= 4, `${seed}: kinds ${[...new Set(kinds)]}`);
    for (let k = 1; k < kinds.length; k++) assert.notEqual(kinds[k], kinds[k - 1], `${seed}: ${kinds[k]} twice in a row`);
    assert.ok(farthest < 0.5, `${seed}: she stays in the shade (${farthest.toFixed(2)} m from her spot)`);
  }
  // Asleep under the umbrella at night: none.
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(34) });
  const spot = [dog.info().x, dog.info().y];
  const interest = { kind: "visit", id: "shelter", shelter: true, x: spot[0], y: spot[1] + 60, spot, gait: "trot", still: "rest", face: Math.PI - 0.5, wake: true };
  const env = { estelita: "sleeping", waves: 0.5, bpm: 84, light: 0.3, period: "night", weather: RAIN, life: { interest: () => interest } };
  for (let i = 0; i < 30 * 600; i++) dog.update(1 / 30, i * FRAME, env);
  assert.ok(dog.info().asleep, "asleep");
  assert.equal(dog.info().moments, 0, "no moments while she sleeps");
});
