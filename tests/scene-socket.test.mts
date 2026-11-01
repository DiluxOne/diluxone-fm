// The scene's WebSocket (controller/ws.ts) lets in only the scene's and the control center's own pages: any
// other web page the browser has open is refused, so it cannot read what the scene gets (F-07, C2).
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { startSceneSocket } from "../controller/ws.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const PORTS = await freePorts(3);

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
