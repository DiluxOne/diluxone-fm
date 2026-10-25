// The scene's small core modules: the clock (real and the dev center's fake one), the shared perspective
// (scene/space.js) and the WebSocket client to the controller (scene/ws-client.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const clock = require("../scene/clock.js");
const { loadBrowser } = require("./helpers/browser-module.js");

// ---- clock -------------------------------------------------------------------------------------------------

test("clock: in the browser it attaches to FM.clock", () => {
  const ctx = loadBrowser(["clock.js"]);
  assert.equal(typeof ctx.FM.clock.now, "function");
  assert.equal(ctx.FM.clock.hhmm(new Date("2026-10-24T15:00:00Z")), "12:00");
});

test("clock: the fake clock jumps to an hour, runs faster, keeps the time when only the speed changes, and goes back", () => {
  const real = Date.parse("2026-10-24T15:00:00Z"); // 12:00 in Argentina
  try {
    clock.setFake({ hour: 21.5, speed: 1 }, real);
    assert.equal(clock.hhmm(clock.now(real)), "21:30");
    assert.equal(clock.hhmm(clock.now(real + 60_000)), "21:31", "one real minute is one minute");

    clock.setFake({ hour: 6, speed: 60 }, real);
    assert.equal(clock.hhmm(clock.now(real + 60_000)), "07:00", "60× faster: a minute is an hour");

    // hour: null keeps the simulated time and only changes the speed.
    clock.setFake({ hour: null, speed: 2 }, real + 60_000);
    assert.equal(clock.hhmm(clock.now(real + 60_000)), "07:00");
    assert.equal(clock.hhmm(clock.now(real + 120_000)), "07:02");

    // No speed means 1×.
    clock.setFake({ hour: 3 }, real);
    assert.equal(clock.hhmm(clock.now(real + 60_000)), "03:01");

    // Without `at`, the fake clock starts from the real now.
    clock.setFake({ hour: 10, speed: 1 });
    assert.equal(clock.hhmm(), "10:00");
    assert.equal(clock.argentinaHour(), 10);
    assert.equal(clock.hhmm12(), "10:00 AM");
  } finally {
    clock.setFake(null);
  }
  const before = Date.now();
  const t = clock.now().getTime();
  assert.ok(t >= before && t <= Date.now(), "back to the real clock");
});

// ---- space -------------------------------------------------------------------------------------------------

test("space: pixels per meter grow with the distance below the horizon, and ground points round-trip", () => {
  const { FM } = loadBrowser(["space.js"]);
  const s = FM.space;
  assert.equal(s.ppm(s.HORIZON + 240), 100);
  assert.equal(s.ppm(s.HORIZON + 480), 200, "twice as far below the horizon, twice the size");
  assert.equal(s.ppm(s.HORIZON - 50), 1 / s.CAMERA_HEIGHT_M, "at or above the horizon it never goes below one pixel");
  const g = s.toGround(840, 532);
  assert.ok(Math.abs(g.X - 2) < 1e-9 && Math.abs(g.Z - 9.6) < 1e-9);
  const [x, y] = s.fromGround(g.X, g.Z);
  assert.ok(Math.abs(x - 840) < 1e-9 && Math.abs(y - 532) < 1e-9);
  assert.ok(s.SIZE.estelitaEars > s.SIZE.estelitaWithers);
  assert.ok(s.FOOTPRINT.personSitting > s.FOOTPRINT.person);
});

test("space: joins an FM that already exists, and loads on `this` where there is no `self`", () => {
  const ctx = loadBrowser(["space.js"], { FM: { other: 1 } });
  assert.equal(ctx.FM.other, 1);
  assert.ok(ctx.FM.space);
  const old = loadBrowser(["space.js"], { self: undefined });
  assert.ok(old.FM.space);
});

// ---- ws-client ---------------------------------------------------------------------------------------------

// A fake WebSocket and timers; `fail` makes the constructor throw (a bad URL).
function wsWorld({ fail = false } = {}) {
  const sockets = [];
  const timers = [];
  class FakeSocket {
    constructor(url) {
      if (fail) throw new Error("bad url");
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(text) {
      this.sent.push(JSON.parse(text));
    }
  }
  const ctx = loadBrowser(["ws-client.js"], {
    WebSocket: FakeSocket,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
  });
  ctx.FM.messages = { validate: (m) => (m && m.type === "round" ? m : null) };
  ctx.FM.dev = { validate: (m) => (m && m.type === "dev" ? m : null) };
  return { FM: ctx.FM, sockets, timers };
}

test("ws-client: delivers valid messages, drops invalid ones and bad JSON, and accepts dev commands only in dev mode", () => {
  const { FM, sockets } = wsWorld();
  const got = [];
  const links = [];
  let devMode = false;
  FM.wsClient.connect("ws://x", (m) => got.push(m), (up) => links.push(up), { dev: () => devMode });
  const s = sockets[0];
  assert.equal(s.url, "ws://x");
  s.readyState = 1;
  s.onopen();
  assert.deepEqual(links, [true]);
  s.onmessage({ data: "{not json" });
  s.onmessage({ data: JSON.stringify({ type: "nope" }) });
  s.onmessage({ data: JSON.stringify({ type: "round", round: 1 }) });
  s.onmessage({ data: JSON.stringify({ type: "dev", command: "life" }) });
  assert.deepEqual(got.map((m) => m.type), ["round"], "a dev command is dropped outside dev mode");
  devMode = true; // the controller's hello can turn it on later
  s.onmessage({ data: JSON.stringify({ type: "dev", command: "life" }) });
  assert.deepEqual(got.map((m) => m.type), ["round", "dev"]);
});

test("ws-client: reconnects with a doubling backoff capped at 30 s, reset after a good connection", () => {
  const { FM, sockets, timers } = wsWorld();
  const links = [];
  FM.wsClient.connect("ws://x", () => {}, (up) => links.push(up));
  const delays = [];
  for (let i = 0; i < 7; i++) {
    sockets.at(-1).onclose();
    const t = timers.shift();
    delays.push(t.ms);
    t.fn(); // opens a new socket
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  sockets.at(-1).onopen();
  sockets.at(-1).onclose();
  assert.equal(timers.shift().ms, 1000, "back to a second after a good connection");
  assert.deepEqual(links.slice(-3), [false, true, false]);
});

test("ws-client: a socket that cannot even be created retries later", () => {
  const { FM, sockets, timers } = wsWorld({ fail: true });
  FM.wsClient.connect("bad", () => {}, () => {});
  assert.equal(sockets.length, 0);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1000);
});

test("ws-client: sends reports only in dev mode and only while open", () => {
  const { FM, sockets } = wsWorld();
  let devMode = false;
  const link = FM.wsClient.connect("ws://x", () => {}, () => {}, { dev: () => devMode });
  const s = sockets[0];
  link.send({ type: "activity" });
  devMode = true;
  link.send({ type: "activity" }); // still connecting
  s.readyState = 1;
  link.send({ type: "activity", n: 1 });
  assert.deepEqual(s.sent, [{ type: "activity", n: 1 }]);
  // Without options there is no dev mode at all.
  const plain = wsWorld();
  const quiet = plain.FM.wsClient.connect("ws://x", () => {}, () => {});
  plain.sockets[0].readyState = 1;
  quiet.send({ type: "activity" });
  assert.deepEqual(plain.sockets[0].sent, []);
});
