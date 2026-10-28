// Which scene went quiet: every scene connected to the controller runs its own watchdog, so the event says which
// one fired and where it is embedded, and the activity feed line says where it happened.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const require = createRequire(import.meta.url);
const activity = require("../scene/activity.js");
const director = require("../scene/director.js");

const [PORT] = await freePorts(1);
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
const settle = () => new Promise((r) => setTimeout(r, 80));

// A scene as scene/main.js wires it: its own id and embedding, its own watchdog and activity bus, and the
// forwarder that sends each line to the controller.
async function connectScene(source: { id: string; embed: string }, audio: { running: boolean; db: number }) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  await new Promise((r) => ws.on("open", r));
  const bus = activity.createBus();
  bus.on((e: unknown) => ws.send(JSON.stringify(activity.report(e))));
  const dog = director.watchdog();
  return {
    ws,
    // One watchdog pass at a time, as the scene's 250 ms interval does.
    check(at: number) {
      if (!dog.check({ at, db: audio.db, running: audio.running, muted: false })) return;
      bus.emit({ kind: "watchdog", genre: "rock", vibe: "chill", scene: source, db: activity.roundDb(audio.db), running: audio.running });
    },
  };
}

test("C1: with two scenes connected, the watchdog event names the one that went quiet and the feed line says where", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORT, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, mode: "development" });
  try {
    const heard: any[] = [];
    controller.on("activity", (a: any) => heard.push(a));
    // The Monitor's scene, muted by the browser: its audio never started. The Laboratorio's runs and is silent.
    const monitor = await connectScene({ id: "a3f9", embed: "monitor" }, { running: false, db: -Infinity });
    const lab = await connectScene({ id: "b7c2", embed: "lab" }, { running: true, db: -84.24 });
    for (let at = 0; at <= 2500; at += 250) {
      monitor.check(at);
      lab.check(at);
    }
    await settle();

    assert.equal(heard.length, 1, "only the scene whose audio runs fires");
    const [event] = heard;
    assert.equal(event.kind, "watchdog");
    assert.deepEqual(event.scene, { id: "b7c2", embed: "lab" });
    assert.equal(event.db, -84.2);
    assert.equal(event.running, true);
    assert.match(event.text, /^Sin música por 2 s en el Laboratorio \(escena b7c2\): arranca el generador con /);
    monitor.ws.close();
    lab.ws.close();
  } finally {
    controller.close();
  }
});
