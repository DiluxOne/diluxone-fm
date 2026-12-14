// The control center's one live event stream (simulator/live-events.js, #457): every page of the control center open
// in the browser shares one EventSource. One page leads (the Web Locks API), holds the stream and relays every event
// to the others over a BroadcastChannel; when it closes another takes over. Without locks or BroadcastChannel each
// page opens its own stream, as before. Several pages are several jsdom windows sharing a fake browser: its locks,
// its channels and its event streams.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

// What the pages of one browser share: the lock queue, the channels, and every stream any page opened.
function browser() {
  const world = { queue: [], channels: new Set(), sources: [] };
  const grant = () => {
    if (world.held) return; // the browser has not run the lock's callback yet
    const head = world.queue[0];
    if (head && !head.granted) {
      head.granted = true;
      queueMicrotask(() => head.fn({ name: head.name }));
    }
  };
  world.page = ({ shared = true } = {}) => {
    const p = openSimulator();
    const id = Symbol("page");
    class EventSource {
      constructor(url) {
        Object.assign(this, { url, page: id, handlers: {}, closed: false });
        world.sources.push(this);
      }
      addEventListener(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
      close() { this.closed = true; }
      emit(name, data) { for (const fn of this.handlers[name] || []) fn({ data: JSON.stringify(data) }); }
    }
    class BroadcastChannel {
      constructor(name) {
        Object.assign(this, { name, page: id, onmessage: null });
        world.channels.add(this);
      }
      postMessage(data) {
        const copy = JSON.parse(JSON.stringify(data));
        for (const c of world.channels) if (c !== this && c.name === this.name) queueMicrotask(() => c.onmessage && c.onmessage({ data: copy }));
      }
      close() { world.channels.delete(this); }
    }
    p.window.EventSource = EventSource;
    if (shared) {
      p.window.BroadcastChannel = BroadcastChannel;
      Object.defineProperty(p.window.navigator, "locks", {
        value: { request: (name, fn) => (world.queue.push({ name, fn, page: id }), grant(), new Promise(() => {})) },
      });
    }
    p.load("live-events.js");
    const got = [];
    const listen = (name) => p.window.FMLiveEvents.source().addEventListener(name, (e) => got.push([name, JSON.parse(e.data)]));
    const close = () => {
      for (const c of [...world.channels]) if (c.page === id) world.channels.delete(c);
      for (const s of world.sources) if (s.page === id) s.closed = true;
      const led = world.queue[0] && world.queue[0].page === id;
      world.queue = world.queue.filter((e) => e.page !== id);
      if (led) grant();
      p.window.close();
    };
    return { ...p, id, got, listen, close };
  };
  world.open = () => world.sources.filter((s) => !s.closed);
  world.hold = () => (world.held = true);
  world.release = () => {
    world.held = false;
    grant();
  };
  return world;
}

test("C2: 8 control-center pages in one browser hold one live stream, and every event reaches all of them", async () => {
  const b = browser();
  const pages = [];
  for (let i = 0; i < 8; i++) {
    const p = b.page();
    p.listen("hello");
    p.listen("state");
    pages.push(p);
    await settle();
    // The leader's short stream for this page's snapshot gets its hello and closes.
    for (const s of b.open().slice(1)) s.emit("hello", { page: i });
    await settle();
  }
  assert.equal(b.open().length, 1, "one EventSource for the 8 pages");
  assert.equal(b.open()[0].url, "/api/events");
  assert.equal(b.open()[0].page, pages[0].id, "the first page leads");
  b.open()[0].emit("state", { running: true });
  await settle();
  for (const [i, p] of pages.entries()) assert.deepEqual(p.got.at(-1), ["state", { running: true }], `page ${i} got the event`);
  assert.equal(pages[0].window.FMLiveEvents.status().role, "leader");
  assert.equal(pages[3].window.FMLiveEvents.status().role, "follower");
  assert.ok(pages[3].window.FMLiveEvents.status().events > 0);
});

test("C2: a page that opens asks for a fresh hello: the leader gets one on a short stream and sends it to that page alone", async () => {
  const b = browser();
  const first = b.page();
  const other = b.page();
  first.listen("hello");
  other.listen("hello");
  await settle();
  b.open()[1].emit("hello", { n: 0 }); // the second page's own snapshot
  await settle();
  const main = b.open()[0];
  assert.equal(b.open().length, 1);
  main.emit("hello", { n: 1 });
  await settle();
  const second = b.page();
  second.listen("hello");
  await settle();
  assert.equal(main.closed, false, "the leader keeps its stream");
  assert.equal(b.open().length, 2, "and opens a second one for the snapshot");
  const snapshot = b.open()[1];
  assert.equal(snapshot.page, first.id);
  snapshot.emit("hello", { n: 2 });
  await settle();
  assert.equal(snapshot.closed, true, "closed once the hello came");
  assert.deepEqual(second.got, [["hello", { n: 2 }]]);
  assert.deepEqual(first.got, [["hello", { n: 1 }]], "the other pages keep theirs");
  assert.deepEqual(other.got, [["hello", { n: 0 }]], "the leader's own first hello stays with it");
  // One that never answers is closed after 30 s.
  const third = b.page();
  third.listen("hello");
  await settle();
  assert.equal(b.open().length, 2);
  first.timers.tick(30000);
  assert.equal(b.open().length, 1);
  assert.equal(first.timers.pending(), 0);
});

test("C2: when the leading page closes, another takes over and opens the one stream", async () => {
  const b = browser();
  const pages = [b.page(), b.page(), b.page()];
  for (const p of pages) p.listen("state");
  await settle();
  for (const s of b.open().slice(1)) s.emit("hello", {}); // each page's own snapshot
  await settle();
  pages[0].close();
  await settle();
  assert.equal(b.open().length, 1);
  assert.equal(b.open()[0].page, pages[1].id, "the next page leads");
  b.open()[0].emit("state", { x: 1 });
  await settle();
  assert.deepEqual(pages[1].got.at(-1), ["state", { x: 1 }]);
  assert.deepEqual(pages[2].got.at(-1), ["state", { x: 1 }]);
});

test("C2: an event a follower listens to later is announced, and the leader relays it", async () => {
  const b = browser();
  const leader = b.page();
  const follower = b.page();
  leader.listen("state");
  await settle();
  follower.listen("my_own_event");
  await settle();
  b.open()[0].emit("my_own_event", { ok: 1 });
  await settle();
  assert.deepEqual(follower.got, [["my_own_event", { ok: 1 }]]);
});

test("C2: without locks or BroadcastChannel each page opens its own stream, one for all its listeners", async () => {
  const b = browser();
  const p = b.page({ shared: false });
  p.listen("state");
  p.listen("hello");
  p.window.FMLiveEvents.source().addEventListener("state", () => p.got.push(["second listener"]));
  assert.equal(b.open().length, 1);
  b.open()[0].emit("state", { y: 2 });
  assert.deepEqual(p.got, [["state", { y: 2 }], ["second listener"]]);
  assert.equal(p.window.FMLiveEvents.status().role, "own");
  const q = b.page({ shared: false });
  q.listen("state");
  assert.equal(b.open().length, 2);
});

test("C2: the control center's scripts all listen through the shared stream", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = path.join(__dirname, "..", "simulator");
  for (const file of ["app.js", "music-controls.js", "engine-controls.js"]) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(source, /new EventSource\(/, `${file} opens no stream of its own`);
    assert.match(source, /FMLiveEvents\.source\(\)/, `${file} uses the shared stream`);
  }
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.ok(html.indexOf('src="live-events.js"') >= 0 && html.indexOf('src="live-events.js"') < html.indexOf('src="app.js"'), "index.html loads live-events.js before app.js");
});

test("C2: a listener that throws on the leading page does not keep the event from the other pages or its other listeners", async () => {
  const b = browser();
  const leader = b.page();
  const follower = b.page();
  leader.window.FMLiveEvents.source().addEventListener("state", () => {
    throw new Error("render bug");
  });
  const errors = [];
  leader.window.console.error = (...a) => errors.push(a.join(" "));
  leader.listen("state");
  follower.listen("state");
  await settle();
  b.open()[0].emit("state", { x: 2 });
  await settle();
  assert.deepEqual(leader.got.at(-1), ["state", { x: 2 }], "the leader's next listener still runs");
  assert.deepEqual(follower.got.at(-1), ["state", { x: 2 }], "the follower still gets it");
  assert.equal(leader.window.FMLiveEvents.status().errors, 1);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /x|render bug/, "the event's name only, never its data");
});

test("C2: a follower's throwing listener does not stop its other listeners", async () => {
  const b = browser();
  b.page();
  const follower = b.page();
  follower.window.console.error = () => {};
  follower.window.FMLiveEvents.source().addEventListener("state", () => {
    throw new Error("bad");
  });
  follower.listen("state");
  await settle();
  b.open()[0].emit("state", { y: 1 });
  await settle();
  assert.deepEqual(follower.got, [["state", { y: 1 }]]);
});

test("C2: a new leader keeps its stream's first hello, and relays a later one (the stream reconnected)", async () => {
  const b = browser();
  const pages = [b.page(), b.page(), b.page()];
  for (const p of pages) p.listen("hello");
  await settle();
  for (const s of b.open().slice(1)) s.emit("hello", { own: true });
  await settle();
  pages[0].close();
  await settle();
  const main = b.open()[0];
  assert.equal(main.page, pages[1].id);
  main.emit("hello", { n: 1 });
  await settle();
  assert.deepEqual(pages[1].got.at(-1), ["hello", { n: 1 }]);
  assert.deepEqual(pages[2].got, [["hello", { own: true }]], "not sent to a page that has its own");
  main.emit("hello", { n: 2 });
  await settle();
  assert.deepEqual(pages[2].got.at(-1), ["hello", { n: 2 }], "a reconnect's hello reaches every page");
});

test("C2: a page that asked for its hello before any page led asks the leader again", async () => {
  const b = browser();
  b.hold();
  const pages = [b.page(), b.page()];
  for (const p of pages) p.listen("hello");
  await settle();
  assert.equal(b.open().length, 0, "nobody leads yet");
  b.release();
  await settle();
  assert.equal(b.open().length, 2, "the leader's stream and one for the page that asked");
  const snapshot = b.open()[1];
  assert.equal(snapshot.page, pages[0].id);
  snapshot.emit("hello", { n: 1 });
  await settle();
  assert.deepEqual(pages[1].got, [["hello", { n: 1 }]]);
});
