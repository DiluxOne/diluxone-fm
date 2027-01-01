// What the station accepts from the admin (#598): a closed list of commands, each with an id and no value to apply. One
// of the list runs through the radio's own paths and is answered; anything else is dropped, changes nothing and leaves
// a `high` event with its type cut to 40 characters and nothing else of it, one a minute at most.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { ENGINE_DEFAULTS } from "../controller/engine-settings.ts";
import { COMMAND_MAX_BYTES, LINK_COMMANDS, readCommand } from "../controller/link-protocol.ts";
import { EVENT_TYPES, type SecurityInput } from "../controller/security.ts";
import { SettingsStore } from "../controller/settings.ts";
import { startStationLink } from "../controller/station-link.ts";
import { openTestStorage } from "./helpers/pg.mts";

const STEPS = ["browser", "audio", "stack"] as const;

async function until<T>(what: string, check: () => T | Promise<T>, ms = 5_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got as NonNullable<T>;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

// A real station whose link goes to a server of the test's, which plays the admin (a hostile one too).
async function aStation(t: { after(fn: () => unknown): void }) {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  const said: any[] = [];
  const connected = new Promise<WebSocket>((r) => wss.once("connection", (ws) => (ws.on("message", (d, binary) => !binary && said.push(JSON.parse(String(d)))), r(ws))));

  const storage = await openTestStorage();
  const open = () => SettingsStore.open({ db: storage.db, station: storage.station });
  const settings = await open();
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-link-run-"));
  const restartFiles = Object.fromEntries(STEPS.map((s) => [s, path.join(runDir, `${s}-restart`)])) as Record<(typeof STEPS)[number], string>;
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", settings, restartFiles });
  // The scene as the stream's browser: what it is told.
  const heard: any[] = [];
  const scene = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  scene.on("message", (d) => heard.push(JSON.parse(String(d))));
  await new Promise((r) => scene.on("open", r));

  const events: SecurityInput[] = [];
  const library = { reloads: 0, syncs: 0, reload: async () => void library.reloads++, syncNow: async () => void library.syncs++ };
  let now = Date.now();
  const lines: string[] = [];
  const link = startStationLink({
    url: `ws://127.0.0.1:${port}`, station: storage.station, token: async () => "t", controller, chat, library: library as never, now: () => now,
    record: (e) => events.push(e), log: (l) => lines.push(l),
    extras: () => ({ chat: { source: "simulated", connected: true }, youtube: null, streamKeys: { live: true, test: false }, engine: ENGINE_DEFAULTS, credentials: { api: true, subscription: false }, deploy: null, librarySync: null, lastBackup: null }),
  });
  t.after(async () => {
    link.stop();
    scene.terminate();
    controller.close();
    for (const ws of wss.clients) ws.terminate();
    server.close();
    fs.rmSync(runDir, { recursive: true, force: true });
  });
  const admin = await connected;
  await until("the snapshot", () => said.find((m) => m.type === "snapshot"));
  const send = (m: unknown) => admin.send(typeof m === "string" ? m : JSON.stringify(m));
  const answer = (id: number) => until(`the answer to ${id}`, () => said.find((m) => m.type === "result" && m.id === id));
  // Everything sent before this one was read once it is answered.
  let mark = 1000;
  const settle = async () => (send({ id: ++mark, type: "library_changed" }), void (await answer(mark)));
  // The page the stream shows: its music report says it is the kiosk (controller/ws.ts sendToKiosk).
  scene.send(JSON.stringify({ type: "music_state", scene: { id: "a1", embed: "standalone" }, running: true, transport: "started", db: -20, playing: true }));
  await until("the kiosk's report", () => controller.musicHealth().state === "playing");
  return { controller, settings, open, heard, events, library, said, lines, admin, send, answer, settle, restarts: () => fs.readdirSync(runDir).filter((f) => f.endsWith("-restart")).sort(), pass: (ms: number) => (now += ms) };
}

test("C5: a command that is not in the list is dropped, answered by nothing and recorded as a high event", async (t) => {
  const s = await aStation(t);
  const before = { settings: s.settings.get(), rev: s.settings.rev(), block: s.controller.block().number };
  s.send({ id: 1, type: "exec", command: "rm -rf /", token: "secret" });
  const event = await until("the event", () => s.events[0]);
  assert.deepEqual(event, { type: "station_command_refused", severity: "high", details: { type: "exec" } });
  assert.equal(EVENT_TYPES.station_command_refused?.severity, "high");
  await s.settle();
  assert.equal(s.said.some((m) => m.type === "result" && m.id === 1), false);
  assert.deepEqual({ settings: s.settings.get(), rev: s.settings.rev(), block: s.controller.block().number }, before);
  assert.deepEqual(s.restarts(), []);
  assert.equal(s.admin.readyState, WebSocket.OPEN, "the link stays: the next good command is heard");
  assert.ok(!s.lines.join("\n").includes("secret"));
});

test("C5: a known type with a value, another step, no id or a frame of bytes is refused too, once a minute", async (t) => {
  const s = await aStation(t);
  const bad = [
    { id: 1, type: "settings_changed", settings: { brain: { enabled: false } } }, // a value to apply
    { id: 2, type: "restart", step: "reboot" }, { id: 3, type: "restart" }, { id: 4, type: "restart", step: "browser", unit: "ssh" }, { id: 5, type: "restart", step: ["browser"] },
    { type: "round_now" }, { id: "7", type: "round_now" }, { id: 8, type: "constructor" }, { id: 9 }, "[]", "null", "{", "x".repeat(COMMAND_MAX_BYTES + 1),
  ];
  for (const m of bad) s.send(m);
  s.admin.send(Buffer.from([1, 2, 3]));
  await s.settle();
  assert.equal(s.events.length, 1, "one event a minute at most");
  assert.deepEqual(s.restarts(), []);
  assert.equal(s.settings.get().brain.enabled, true);
  assert.deepEqual(s.said.filter((m) => m.type === "result" && m.id < 1000), []);
  s.pass(61_000);
  s.send({ id: 20, type: `${"x".repeat(60)}<script>` });
  await s.settle();
  assert.equal(s.events.length, 2);
  assert.deepEqual(s.events[1].details, { type: "x".repeat(40) });
});

test("a restart step writes only its own trigger file, as the watchdog does", async (t) => {
  const s = await aStation(t);
  s.send({ id: 1, type: "restart", step: "audio" });
  assert.equal((await s.answer(1)).ok, true);
  assert.deepEqual(s.restarts(), ["audio-restart"]);
});

test("a music rebuild goes to the kiosk, and round_now runs a pass", async (t) => {
  const s = await aStation(t);
  let running = 0;
  s.controller.on("running", () => running++);
  s.send({ id: 1, type: "round_now" });
  assert.equal((await s.answer(1)).ok, true);
  await until("the pass", () => running === 1);
  s.send({ id: 2, type: "music_rebuild" });
  assert.equal((await s.answer(2)).ok, true);
  await until("the kiosk told", () => s.heard.some((m) => m.type === "music_rebuild"));
});

test("settings_changed reads the station's own row again and validates it; library_changed reloads and syncs", async (t) => {
  const s = await aStation(t);
  await (await s.open()).save({ blocks: { passMinutes: 7 } }, { by: "dilo@example.com" });
  s.send({ id: 1, type: "settings_changed" });
  assert.equal((await s.answer(1)).ok, true);
  assert.equal(s.settings.get().blocks.passMinutes, 7);
  assert.equal(s.controller.block().passMinutes, 7, "and the radio plays by it");
  const { reloads, syncs } = s.library;
  s.send({ id: 2, type: "library_changed" });
  assert.equal((await s.answer(2)).ok, true);
  assert.deepEqual([s.library.reloads, s.library.syncs], [reloads + 1, syncs + 1]);
});

test("the list is what the PRD asks for, and nothing else", () => {
  assert.deepEqual([...LINK_COMMANDS], ["settings_changed", "library_changed", "round_now", "music_rebuild", "restart"]);
  for (const type of LINK_COMMANDS) assert.equal(readCommand(JSON.stringify({ id: 1, type, ...(type === "restart" && { step: "stack" }) })).ok, true, type);
  assert.deepEqual(readCommand("{}"), { ok: false, type: "(sin tipo)" });
});
