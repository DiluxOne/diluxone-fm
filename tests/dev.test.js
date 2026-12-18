const test = require("node:test");
const assert = require("node:assert/strict");

const dev = require("../scene/dev.js");
const catalog = require("../scene/catalog.js");
const messages = require("../scene/messages.js");
const clock = require("../scene/clock.js");
const { load } = require("./helpers/scene-sandbox.js");

test("dev commands only work when the controller says development (or ?panel=1 with no controller)", () => {
  // The controller's hello decides.
  assert.equal(dev.enabled({ search: "", controllerMode: "development" }), true);
  assert.equal(dev.enabled({ search: "", controllerMode: "production" }), false);
  assert.equal(dev.enabled({ search: "?panel=1", controllerMode: "production" }), false); // production always wins
  // No controller yet: only ?panel=1, for opening the scene by itself on the laptop.
  assert.equal(dev.enabled({ search: "" }), false); // on air before the hello
  assert.equal(dev.enabled({ search: "?ws=ws://127.0.0.1:8081" }), false);
  assert.equal(dev.enabled({ search: "?panel=0" }), false);
  assert.equal(dev.enabled({ search: "?panel=1" }), true);
  // Being inside an iframe means nothing anymore.
  assert.equal(dev.enabled({ search: "", framed: true }), false);
});

test("the controller's hello tells the scene its mode", () => {
  assert.deepEqual(messages.validate({ type: "hello", mode: "production" }), { type: "hello", mode: "production" });
  assert.deepEqual(messages.validate({ type: "hello", mode: "development" }), { type: "hello", mode: "development" });
  assert.equal(messages.validate({ type: "hello", mode: "dev" }), null);
});

test("the on-air message path never accepts a dev message", () => {
  assert.equal(messages.validate({ type: "dev", command: "estelita_act", action: "bark" }), null);
});

test("the dev lists match what the scene implements", () => {
  const FM = load(["estelita.js", "life.js"]);
  assert.deepEqual(dev.ESTELITA_ACTIONS, [...FM.estelita.ACTIONS]);
  assert.deepEqual(dev.LIFE_KINDS, [...FM.life.TRIGGERS]);
  for (const r of dev.FRIEND_ROUTINES) assert.ok(FM.friends.ROUTINES[r], r);
  assert.deepEqual(dev.validate({ type: "dev", command: "friend_routine", routine: "tug" }), { type: "dev", command: "friend_routine", routine: "tug" });
  assert.equal(dev.validate({ type: "dev", command: "friend_routine", routine: "mount" }), null);
});

test("valid dev commands come back normalized, without extra fields", () => {
  const ok = (m, expected) => assert.deepEqual(dev.validate({ type: "dev", ...m, extra: "<script>" }), { type: "dev", ...expected });
  ok({ command: "estelita_act", action: "bark" }, { command: "estelita_act", action: "bark" });
  ok({ command: "estelita_state", state: "sleeping" }, { command: "estelita_state", state: "sleeping" });
  ok({ command: "estelita_state", state: "auto" }, { command: "estelita_state", state: "auto" });
  ok({ command: "music", auto: true }, { command: "music", auto: true });
  ok({ command: "life", kind: "person_greets" }, { command: "life", kind: "person_greets" });
  ok({ command: "life_density", value: 1.5 }, { command: "life_density", value: 1.5 });
  ok({ command: "life_clear" }, { command: "life_clear" });
  ok({ command: "scene", waves: 0.8 }, { command: "scene", waves: 0.8 });
  ok({ command: "scene", time_of_day: "night" }, { command: "scene", time_of_day: "night" });
  ok({ command: "clock", hour: 6.5, speed: 60 }, { command: "clock", hour: 6.5, speed: 60 });
  ok({ command: "clock", hour: null, speed: 1 }, { command: "clock", hour: null, speed: 1 });
  ok({ command: "music", genre: "jazz" }, { command: "music", genre: "jazz" });
  ok({ command: "music", vibe: "night", bpm: 70 }, { command: "music", vibe: "night", bpm: 70 });
  // A style (#461): of the genre given, or of some genre when it comes alone.
  ok({ command: "music", genre: "cumbia", style: "villera" }, { command: "music", genre: "cumbia", style: "villera" });
  ok({ command: "music", style: "santafesina" }, { command: "music", style: "santafesina" });
  ok({ command: "next_track" }, { command: "next_track" });
  ok({ command: "mute", muted: true }, { command: "mute", muted: true });
});

test("invalid dev commands are dropped whole", () => {
  const bad = (m) => assert.equal(dev.validate({ type: "dev", ...m }), null, JSON.stringify(m));
  bad({ command: "eval", code: "alert(1)" });
  bad({ command: "toString" });
  bad({ command: "estelita_act", action: "fly" });
  bad({ command: "estelita_state", state: "dancing" });
  bad({ command: "life", kind: "shark" });
  bad({ command: "life_density", value: 3 });
  bad({ command: "life_density", value: "1" });
  bad({ command: "scene" });
  bad({ command: "scene", waves: 1.2 });
  bad({ command: "scene", time_of_day: "dawn" });
  bad({ command: "clock", hour: 24, speed: 1 });
  bad({ command: "clock", hour: 6, speed: 0 });
  bad({ command: "clock", hour: 6, speed: 1000 });
  bad({ command: "music" });
  bad({ command: "music", genre: "tango" });
  bad({ command: "music", genre: "jazz", style: "villera" });
  bad({ command: "music", style: "nope" });
  bad({ command: "music", genre: "cumbia", style: 3 });
  bad({ command: "music", bpm: 200 });
  bad({ command: "mute", muted: "yes" });
  assert.equal(dev.validate({ type: "round", command: "life_clear" }), null);
  assert.equal(dev.validate(null), null);
});

test("the fake clock jumps to an hour and can run faster", () => {
  const at = Date.UTC(2026, 9, 24, 22, 0); // 19:00 in Argentina
  clock.setFake({ hour: 6.5, speed: 60 }, at);
  assert.equal(clock.argentinaHour(clock.now(at)), 6.5);
  assert.equal(clock.argentinaHour(clock.now(at + 60_000)), 7.5); // one real minute = one hour
  assert.equal(clock.hhmm12(clock.now(at)), "6:30 AM");
  clock.setFake(null);
  assert.ok(Math.abs(clock.now().getTime() - Date.now()) < 1000);
});

test("reset is a dev command too", () => {
  assert.deepEqual(dev.validate({ type: "dev", command: "reset", extra: 1 }), { type: "dev", command: "reset" });
});

test("state x action matrix: every button has a plan from every pinned state, none silently does nothing", () => {
  const matrix = dev.matrix();
  const ids = [...dev.ESTELITA_ACTIONS, ...dev.FRIEND_ROUTINES];
  assert.deepEqual(Object.keys(matrix), catalog.ESTELITA);
  for (const [state, row] of Object.entries(matrix)) {
    assert.deepEqual(Object.keys(row), ids);
    for (const [id, p] of Object.entries(row)) {
      assert.ok(["run", "adapt", "disabled"].includes(p.mode), `${state}/${id}`);
      if (p.mode === "adapt") assert.ok(catalog.ESTELITA.includes(p.state) && p.toast, `${state}/${id}`);
      if (p.mode === "disabled") assert.ok(p.reason, `${state}/${id}`);
    }
  }
});

test("a friend game pins Estelita to playing with a friend and wakes her up if she slept", () => {
  for (const routine of dev.FRIEND_ROUTINES) {
    const asleep = dev.plan(routine, "sleeping", true);
    assert.deepEqual(asleep, { mode: "adapt", state: "playing_with_friend", toast: "Estelita se despierta para jugar" });
    for (const state of catalog.ESTELITA.filter((s) => s !== "sleeping" && s !== "playing_with_friend")) {
      const p = dev.plan(routine, state, true);
      assert.equal(p.mode, "adapt", state);
      assert.equal(p.state, "playing_with_friend");
    }
    assert.equal(dev.plan(routine, "playing_with_friend", true).mode, "run");
    assert.equal(dev.plan(routine, "sleeping", false).mode, "run", "in automatic nothing is pinned");
  }
  assert.equal(dev.plan("bark", "sleeping", true).mode, "run");
  assert.equal(dev.plan("nope", "sleeping", true).mode, "disabled");
});
