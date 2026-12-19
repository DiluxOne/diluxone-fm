// The scene-readiness tracker the E2E reads the scene through (e2e/helpers/scene-ready.mts, #543): with a fake page
// that emits navigations and WebSocket frames, and a frame whose context a navigation destroys, a read waits for the
// current document's hello, never throws "Execution context was destroyed", and a reset resolves only once the scene
// took it, across a reload too.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

// Loaded so that a missing module fails each test on its assertion.
const { SceneTracker } = ((await import("../e2e/helpers/scene-ready.mts").catch(() => null)) ?? {}) as typeof import("../e2e/helpers/scene-ready.mts");

const DESTROYED = "frame.evaluate: Execution context was destroyed, most likely because of a navigation";

// A page with one scene frame. Each document has a value it answers with; a reload destroys the context of any read
// in flight, the frame navigates, and the new document opens its own socket.
function fakePage() {
  const page = new EventEmitter();
  const sockets: EventEmitter[] = [];
  let doc = 0;
  let pending: ((err: Error) => void)[] = [];
  const calls: number[] = [];
  const frame = {
    name: () => "lab-scene",
    // `hang`: the read stays in flight until a reload destroys it.
    hang: false,
    evaluate(fn: (arg: unknown) => unknown, arg?: unknown) {
      calls.push(doc);
      if (frame.hang) return new Promise((_, reject) => pending.push(reject));
      return Promise.resolve(fn({ doc, arg }));
    },
  };
  const other = { name: () => "", evaluate: async () => "other" };
  const send = (direction: "framesent" | "framereceived", message: unknown, socket = sockets.at(-1)!) => socket.emit(direction, { payload: JSON.stringify(message) });
  return {
    page,
    frame,
    calls,
    sockets,
    navigate() {
      doc++;
      for (const reject of pending) reject(new Error(DESTROYED));
      pending = [];
      frame.hang = false;
      page.emit("framenavigated", frame);
    },
    open() {
      const ws = new EventEmitter();
      sockets.push(ws);
      page.emit("websocket", ws);
      return ws;
    },
    hello: (socket?: EventEmitter) => send("framereceived", { type: "hello", mode: "development" }, socket),
    state: (socket?: EventEmitter) => send("framesent", { type: "scene_state", mode: "normal" }, socket),
    reset: (socket?: EventEmitter) => send("framereceived", { type: "dev", command: "reset" }, socket),
    otherFrame: () => page.emit("framenavigated", other),
  };
}
const watch = (fake: ReturnType<typeof fakePage>) => {
  assert.equal(typeof SceneTracker, "function", "e2e/helpers/scene-ready.mts exports SceneTracker");
  return new SceneTracker((f) => f.name() === "lab-scene").watch(fake.page as any);
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
// Whether a promise has settled yet.
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(() => (done = true), () => (done = true));
  await tick();
  return done;
}

test("C2: a read waits for the scene's hello, and reads in the document that said it", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  const read = tracker.evaluate<{ doc: number }>((x: any) => x, undefined, 1_000);
  fake.navigate();
  fake.open();
  assert.equal(await settled(read), false, "no read before the hello");
  assert.deepEqual(fake.calls, []);
  fake.hello();
  assert.equal((await read).doc, 1);
  assert.equal(tracker.ready(), true);
});

test("C2: a navigation starts a new epoch: the old document's hello no longer counts, the new one's does", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  const old = fake.open();
  fake.hello();
  assert.equal(tracker.ready(), true);
  fake.navigate();
  assert.equal(tracker.ready(), false, "a reloading frame is not ready");
  fake.hello(old); // a late frame on the old document's socket
  assert.equal(tracker.ready(), false);
  const read = tracker.evaluate<{ doc: number }>((x: any) => x, undefined, 1_000);
  assert.equal(await settled(read), false);
  fake.open();
  fake.hello();
  assert.equal((await read).doc, 2);
  // Another frame of the page (not the scene's) never moves the epoch.
  fake.otherFrame();
  assert.equal(tracker.ready(), true);
});

test("C2: a read a reload cuts waits for the next hello and reads again; it never throws 'Execution context was destroyed'", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  fake.frame.hang = true;
  const read = tracker.evaluate<{ doc: number }>((x: any) => x, undefined, 1_000);
  await tick();
  fake.navigate(); // destroys the read in flight
  await tick();
  assert.equal(await settled(read), false, "it waits for the new document's hello");
  fake.open();
  fake.hello();
  const value = await read;
  assert.equal(value.doc, 2);
  assert.deepEqual(fake.calls, [1, 2], "read once in each document");
});

test("C2: an error that is not a navigation's is the read's own and is thrown", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  await assert.rejects(tracker.evaluate(() => { throw new Error("FM is not defined"); }, undefined, 1_000), /FM is not defined/);
});

test("C2: with no hello in time the read fails with what it waited for, never a fixed sleep's silence", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  await assert.rejects(tracker.evaluate(() => 1, undefined, 30), /scene: hello did not happen in time/);
});

test("C2: a reset resolves only once the scene took it: its reset frame, then its state", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  fake.state(); // the hello's own report: before the reset, it never acknowledges it
  let posted = false;
  const reset = tracker.reset(async () => { posted = true; }, 1_000);
  await tick();
  assert.equal(posted, true);
  fake.state();
  assert.equal(await settled(reset), false, "a state report before the reset frame is not the acknowledgement");
  fake.reset();
  assert.equal(await settled(reset), false, "the reset frame alone is not either");
  fake.state();
  await reset;
});

test("C2: a reset across a reload resolves on the new document's hello and state", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  const reset = tracker.reset(async () => {}, 1_000);
  await tick();
  fake.navigate(); // the reset frame went to a document that was going away
  fake.open();
  assert.equal(await settled(reset), false);
  fake.hello();
  assert.equal(await settled(reset), false, "the hello alone is not the scene's fresh state");
  fake.state();
  await reset;
  assert.equal(tracker.ready(), true);
});

test("C2: a reset with no acknowledgement fails at its deadline", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  await assert.rejects(tracker.reset(async () => {}, 30), /the reset's acknowledgement did not happen in time/);
});

test("C2: a step runs again only when the scene reloaded during it", async () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  let runs = 0;
  // A reload in the middle of the first run: the step fails on the lost document, then runs on the new one.
  const result = await tracker.step(async () => {
    runs++;
    if (runs === 1) {
      fake.navigate();
      fake.open();
      setImmediate(() => fake.hello());
      throw new Error("the visit never showed");
    }
    return "done";
  }, 1_000);
  assert.equal(result, "done");
  assert.equal(runs, 2);
  // With no reload a failing step fails at once.
  await assert.rejects(tracker.step(async () => { throw new Error("own failure"); }, 1_000), /own failure/);
});

test("C2: the scene's traffic is kept for the specs, reloads included", () => {
  const fake = fakePage();
  const tracker = watch(fake);
  fake.navigate();
  fake.open();
  fake.hello();
  fake.state();
  fake.navigate();
  fake.open();
  fake.hello();
  assert.deepEqual(tracker.received.map((m) => m.type), ["hello", "hello"]);
  assert.deepEqual(tracker.sent.map((m) => m.type), ["scene_state"]);
});
