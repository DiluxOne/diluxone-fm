// #623: a scene that connects while the controller is still starting (the library's play history read from
// PostgreSQL, the budget check) is greeted only once everything its first messages need exists: it never ends the
// process, and it gets the same first messages, in the same order, as a scene that connects later.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import type { Storage } from "../controller/storage.ts";
import { openTestStorage } from "./helpers/pg.mts";

const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const sockets = new Set<WebSocket>();
afterEach(() => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
});

// Errors no one caught while the race ran (before #623, the connect callback's ReferenceError, which ends the
// process on air): the test runner's own handlers step aside meanwhile, so the test fails on its assertion.
const uncaught: unknown[] = [];
const onUncaught = (err: unknown) => uncaught.push(err);
let runnerHandlers: NodeJS.UncaughtExceptionListener[] = [];
function catchUncaught() {
  uncaught.length = 0;
  runnerHandlers = process.listeners("uncaughtException");
  process.removeAllListeners("uncaughtException");
  process.on("uncaughtException", onUncaught);
}
function releaseUncaught() {
  process.off("uncaughtException", onUncaught);
  for (const handler of runnerHandlers) process.on("uncaughtException", handler);
  runnerHandlers = [];
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

type Scene = { messages: any[]; opened: Promise<void>; close: () => Promise<void> };

// A scene that keeps trying to connect every 5 ms until it gets in, like the kiosk's while the controller restarts.
function persistentScene(port: number): Scene & { stop: () => void } {
  const messages: any[] = [];
  let stopped = false;
  let current: WebSocket | null = null;
  const opened = new Promise<void>((resolve) => {
    const attempt = () => {
      if (stopped) return;
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      current = ws;
      sockets.add(ws);
      ws.on("message", (data) => messages.push(JSON.parse(String(data))));
      ws.on("open", () => resolve());
      ws.on("error", () => {
        sockets.delete(ws);
        setTimeout(attempt, 5);
      });
    };
    attempt();
  });
  return { messages, opened, stop: () => (stopped = true), close: () => closeSocket(current) };
}

function scene(port: number): Scene {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.add(ws);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  const opened = new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
  return { messages, opened, close: () => closeSocket(ws) };
}

function closeSocket(ws: WebSocket | null): Promise<void> {
  if (!ws || ws.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    ws.once("close", () => resolve());
    ws.close();
  });
}

// The first messages a scene gets: their types in order, with the values that do not move with the clock.
// The first messages only: `chat_replied` is the live sign that the bot just posted in the chat (the vote's opening
// at start, #518), sent to whoever is connected then, not part of a scene's greeting.
const first = (messages: any[]) => messages.filter((m) => m.type !== "chat_replied");
const shape = (messages: any[]) =>
  first(messages).map((m) => {
    if (m.type === "next_pass") return "next_pass";
    if (m.type === "hello") return `hello:${m.mode}`;
    return JSON.stringify(m);
  });

// A storage whose library history answers through `libraryPlays` instead of the database.
function withLibraryPlays(storage: Storage, libraryPlays: Storage["libraryPlays"]): Storage {
  return new Proxy(storage, {
    get(target, key) {
      if (key === "libraryPlays") return libraryPlays;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function raceStart(libraryPlays: (storage: Storage) => Storage["libraryPlays"]) {
  catchUncaught();
  const port = await freePort();
  const storage = await openTestStorage();
  const logs: string[] = [];
  const early = persistentScene(port);
  const chat = new SimulatedChat();
  const controller = await startController({
    chat,
    sink: chat,
    brain,
    wsPort: port,
    weather: false,
    log: (line: string) => logs.push(line),
    mode: "production",
    storage: withLibraryPlays(storage, libraryPlays(storage)),
  });
  return { port, early, controller, logs };
}

test("C1: a scene that tries from the first moment of a slow start gets the same first messages as a later one, and the controller lives", async () => {
  const { port, early, controller } = await raceStart((storage) => async (since) => {
    await sleep(500);
    return storage.libraryPlays(since);
  });
  try {
    await early.opened;
    await sleep(300);
    const late = scene(port);
    await late.opened;
    await sleep(300);
    assert.deepEqual(uncaught, [], "the start threw where nobody caught it");
    assert.ok(late.messages.length > 0, "the later scene got its first messages");
    assert.equal(late.messages[0].type, "hello");
    assert.equal(first(late.messages).at(-1).type, "vote");
    assert.deepEqual(shape(early.messages), shape(late.messages), "the early scene got the same first messages, in the same order");
    assert.equal(controller.sceneClients(), 2);
  } finally {
    early.stop();
    controller.close();
    releaseUncaught();
  }
});

test("C2: a failing library history is recorded as today, the controller starts and the waiting scene gets its first messages", async () => {
  const { port, early, controller, logs } = await raceStart(() => async () => {
    await sleep(100);
    throw new Error("database down");
  });
  try {
    await early.opened;
    await sleep(300);
    assert.deepEqual(uncaught, [], "the start threw where nobody caught it");
    assert.ok(logs.some((line) => line.includes('"records_failed":"library_plays"')), "the failure is recorded");
    const late = scene(port);
    await late.opened;
    await sleep(300);
    assert.equal(early.messages[0]?.type, "hello");
    assert.equal(first(early.messages).at(-1)?.type, "vote");
    assert.deepEqual(shape(early.messages), shape(late.messages));
  } finally {
    early.stop();
    controller.close();
    releaseUncaught();
  }
});

for (const mode of ["production", "development"] as const) {
  test(`C3: in ${mode}, a scene that connects, leaves and connects again gets the same first messages`, async () => {
    const chat = new SimulatedChat();
    const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode });
    try {
      if (mode === "development") {
        controller.setClock({ hour: 22, speed: 1 });
        controller.setWeather({ temperature: 28, description: "despejado" });
      }
      await sleep(50);
      const first = scene(controller.wsPort());
      await first.opened;
      await sleep(200);
      await first.close();
      const again = scene(controller.wsPort());
      await again.opened;
      await sleep(200);
      assert.equal(first.messages[0].type, "hello");
      assert.equal(first.messages[0].mode, mode);
      assert.equal(first.messages.at(-1).type, "vote");
      assert.deepEqual(shape(again.messages), shape(first.messages));
      const types = first.messages.map((m) => m.type);
      if (mode === "development") {
        // The held overrides come right after hello, before the schedule.
        assert.ok(types.indexOf("weather") > 0 && types.indexOf("weather") < types.indexOf("schedule"), types.join(","));
        assert.ok(first.messages.some((m) => m.type === "weather" && m.forced === true));
        assert.ok(types.slice(1, types.indexOf("schedule")).length >= 2, "the clock and the weather overrides");
      } else {
        assert.deepEqual(types.slice(0, 2), ["hello", "schedule"]);
      }
      assert.equal(controller.sceneClients(), 1);
    } finally {
      controller.close();
    }
  });
}
