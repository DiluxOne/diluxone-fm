// The scene's WebSocket (controller/ws.ts) lets in only the scene's and the control center's own pages: any
// other web page the browser has open is refused, so it cannot read what the scene gets (F-07, C2).
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { sceneOrigins } from "../controller/scene-env.ts";
import { startSceneSocket } from "../controller/ws.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const PORTS = await freePorts(6);

const SCENE = ["http://127.0.0.1:8180", "http://localhost:8180"];
const CONTROL = ["http://127.0.0.1:8182", "http://localhost:8182"];

// Whether a client with this Origin (or none) gets the connection; it closes it either way.
function connects(port: number, origin?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
    ws.on("open", () => {
      ws.terminate();
      resolve(true);
    });
    ws.on("error", () => resolve(false));
    ws.on("unexpected-response", (_req, res) => {
      assert.equal(res.statusCode, 403);
      ws.terminate();
      resolve(false);
    });
  });
}

test("C2: a page from another origin is refused; the scene's, the control center's and a client with no Origin connect", async () => {
  let connected = 0;
  const socket = await startSceneSocket(PORTS[0], () => connected++, () => {}, [...SCENE, ...CONTROL]);
  try {
    const port = PORTS[0];
    assert.equal(await connects(port, "https://evil.example"), false);
    assert.equal(await connects(port, "http://127.0.0.1:9999"), false);
    assert.equal(await connects(port, "null"), false); // a sandboxed frame or a file page
    assert.equal(connected, 0, "a refused client reached onConnect");
    for (const origin of [...SCENE, ...CONTROL]) assert.equal(await connects(port, origin), true, origin);
    assert.equal(await connects(port), true, "no Origin: not a browser");
    assert.equal(connected, SCENE.length + CONTROL.length + 1);
  } finally {
    socket.close();
  }
});

test("C2: without a list, every browser Origin is refused", async () => {
  const socket = await startSceneSocket(PORTS[1], () => {});
  try {
    assert.equal(await connects(PORTS[1], SCENE[0]), false);
    assert.equal(await connects(PORTS[1]), true);
  } finally {
    socket.close();
  }
});

test("C2: the controller passes its origins to the scene's socket", async () => {
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[2], weather: false, log: () => {}, mode: "production", sceneOrigins: SCENE });
  try {
    const port = PORTS[2];
    assert.equal(await connects(port, "https://evil.example"), false);
    assert.equal(await connects(port, SCENE[1]), true);
  } finally {
    controller.close();
  }
});

// The home target (infra/README.md): the scene and its socket on tailnet-only HTTPS ports of `tailscale serve`.
test("C2: with the public origins set, the public scene's page gets in and any other origin, the wss host included, gets 403", async () => {
  const env = { FM_PUBLIC_ORIGIN: "https://home.tail1234.ts.net:8443", FM_SCENE_PUBLIC_ORIGIN: "https://home.tail1234.ts.net:8444", FM_SCENE_PUBLIC_WS: "wss://home.tail1234.ts.net:8445" };
  const origins = sceneOrigins(env, 8180, 8182);
  assert.deepEqual(origins, [...SCENE, ...CONTROL, env.FM_PUBLIC_ORIGIN, env.FM_SCENE_PUBLIC_ORIGIN]);
  assert.deepEqual(sceneOrigins({}, 8180, 8182), [...SCENE, ...CONTROL], "the VM's defaults");
  const socket = await startSceneSocket(PORTS[3], () => {}, () => {}, origins);
  try {
    const port = PORTS[3];
    assert.equal(await connects(port, env.FM_SCENE_PUBLIC_ORIGIN), true, "the public scene");
    assert.equal(await connects(port, env.FM_PUBLIC_ORIGIN), true, "the public control center");
    for (const origin of [
      env.FM_SCENE_PUBLIC_WS, // the socket's own host is no page of ours
      "https://home.tail1234.ts.net:8445",
      "https://home.tail1234.ts.net",
      "http://home.tail1234.ts.net:8444",
      "https://home.tail1234.ts.net:8444.evil.example", // look-alikes
      "https://evilhome.tail1234.ts.net:8444",
      "https://other.tail1234.ts.net:8444",
      "https://evil.example",
    ]) {
      assert.equal(await connects(port, origin), false, origin);
    }
  } finally {
    socket.close();
  }
});

// The beach log (#332): in production the socket's beach-log lines go to the public feed, its other reports do not,
// and a line that is not a template never leaves.
for (const mode of ["production", "development"] as const) {
  test(`${mode}: a beach-log line from the scene goes to the public feed as {kind, text}; a non-template line does not`, async () => {
    const port = mode === "production" ? PORTS[4] : PORTS[5];
    const bodies: string[] = [];
    // A clock whose timers never fire alone: the test runs the feed's flush (its 2 s timer) by hand.
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let id = 0;
    const clock = { now: () => Date.now(), setTimeout: (fn: () => void, ms: number) => (timers.set(++id, { fn, ms }), id), clearTimeout: (h: unknown) => timers.delete(h as number) };
    const flush = () => [...timers.entries()].filter(([, t]) => t.ms === 2_000).forEach(([k, t]) => (timers.delete(k), t.fn()));
    const chat = new SimulatedChat();
    const controller = await startController({
      chat, sink: chat, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: port, weather: false, log: () => {}, mode, clock: clock as any,
      publicFeed: { url: "https://radio.example/ingest", token: "t".repeat(40), fetch: async (_u: string, init: any) => (bodies.push(init.body), { status: 202 }) },
    });
    const activity: unknown[] = [];
    controller.on("activity", (a) => activity.push(a));
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      await new Promise((r) => ws.on("open", r));
      ws.send(JSON.stringify({ type: "beach_log", kind: "person", text: "Pasa alguien con el mate →" }));
      ws.send(JSON.stringify({ type: "beach_log", kind: "person", text: "Juan pasa con el mate" }));
      ws.send(JSON.stringify({ type: "activity", kind: "fisherman", text: "Llega un pescador al muelle" }));
      await new Promise((r) => setTimeout(r, 100));
      flush();
      await new Promise((r) => setTimeout(r, 50));
      ws.terminate();
      const beach = bodies.flatMap((b) => JSON.parse(b).messages).filter((m: any) => m.type === "beach");
      assert.deepEqual(beach.map((m: any) => m.data), [{ kind: "person", text: "Pasa alguien con el mate →" }]);
      assert.equal(controller.publicFeed()!.dropped.invalid, 0, "the bad line never reached the feed");
      assert.equal(activity.length, mode === "development" ? 1 : 0, "activity reports stay development only");
    } finally {
      controller.close();
    }
  });
}
