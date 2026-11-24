// The controller's side of the music watchdog (#347): only the kiosk's music reports count, every recovery the
// page reports is recorded, and a kiosk silent for 90 s (or quiet for 60 s while connected) gets one browser
// restart every 15 minutes at most, through a trigger file that a systemd path unit watches. The controller itself never
// touches fm-stream (the root unit restarts it after the browser).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { BROWSER_RESTART_EVERY_MS, QUIET_RESTART_MS, SILENT_RESTART_MS, createMusicHealth, writeRestartTrigger } from "../controller/music-health.ts";
import { validateSceneReport } from "../controller/scene-report.ts";
import { EVENT_TYPES } from "../controller/security.ts";
import { useSecurityLog } from "../controller/store/events.ts";
import { freePorts } from "./helpers/free-ports.mjs";
import { createRequire } from "node:module";

const { mainSandbox } = createRequire(import.meta.url)("./helpers/main-sandbox.js");

const kiosk = { id: "k1", embed: "standalone" } as const;
const state = (over: Record<string, unknown> = {}) => ({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -22.5, playing: true, ...over });

function world(connected = true) {
  let now = 1_000_000;
  const events: any[] = [];
  let restarts = 0;
  const health = createMusicHealth({ now: () => now, record: (e) => events.push(e), requestBrowserRestart: () => restarts++, connected: () => connected });
  return {
    health,
    events,
    restarts: () => restarts,
    advance(ms: number) {
      now += ms;
    },
    now: () => now,
  };
}

test("a music report: validated field by field, in both modes, anything malformed dropped", () => {
  assert.deepEqual(validateSceneReport(state({ extra: 1 })), state());
  const recovered = state({ playing: false, db: null, transport: "paused", recovery: { stage: "restart", at: 1_700_000_000_000 } });
  assert.deepEqual(validateSceneReport(recovered), recovered);
  for (const bad of [
    state({ scene: { id: "k1", embed: "elsewhere" } }),
    state({ running: "yes" }),
    state({ transport: "spinning" }),
    state({ db: Infinity }),
    state({ db: "-20" }),
    state({ playing: 1 }),
    state({ recovery: { stage: "browser", at: 1 } }),
    state({ recovery: { stage: "replay", at: 1.5 } }),
    state({ recovery: { stage: "replay" } }),
  ]) assert.equal(validateSceneReport(bad), null, JSON.stringify(bad));
});

test("only the kiosk counts: Monitor, the preview and the lab can neither hide nor fake a silence", () => {
  const w = world();
  for (const embed of ["monitor", "preview", "lab"] as const) w.health.report(validateSceneReport(state({ scene: { id: "m1", embed }, playing: false })) as any);
  assert.deepEqual(w.health.status(), { state: "unknown", since: null, lastRecovery: null });
  w.health.report(validateSceneReport(state()) as any);
  assert.deepEqual(w.health.status(), { state: "playing", since: w.now(), lastRecovery: null });
});

test("every recovery the page reports is recorded once, with only levels and times", () => {
  const w = world();
  w.health.report(state() as any);
  w.advance(5000);
  const silentAt = w.now();
  w.health.report(state({ playing: false, db: null }) as any);
  w.advance(10_000);
  const recovery = { stage: "restart", at: w.now() - 1000 };
  w.health.report(state({ playing: false, db: null, recovery }) as any);
  w.health.report(state({ playing: false, db: null, recovery }) as any); // the same recovery, sent again
  assert.equal(w.events.length, 1);
  assert.deepEqual(w.events[0], { type: "music_recovery", severity: "info", details: { stage: "restart", db: null, silentSeconds: 10 } });
  assert.deepEqual(w.health.status(), { state: "silent", since: silentAt, lastRecovery: recovery });
  w.health.report(state({ recovery }) as any);
  assert.equal(w.health.status().state, "playing", "the music is back");
  assert.equal(w.events.length, 1);
  assert.ok(EVENT_TYPES.music_recovery && EVENT_TYPES.music_browser_restart.severity === "high", "both have a label on Seguridad");
});

test("silent for 90 s: one browser restart, recorded high, then none for 15 minutes", () => {
  const w = world();
  w.health.report(state({ playing: false, db: null }) as any);
  for (let t = 0; t < SILENT_RESTART_MS - 5000; t += 5000) {
    w.advance(5000);
    w.health.report(state({ playing: false, db: null }) as any);
    w.health.check();
  }
  assert.equal(w.restarts(), 0, "not before 90 s");
  w.advance(5000);
  w.health.check();
  assert.equal(w.restarts(), 1);
  assert.deepEqual(w.events.at(-1), { type: "music_browser_restart", severity: "high", details: { stage: "browser", db: null, silentSeconds: 90 } });
  assert.equal(w.health.status().lastRecovery?.stage, "browser");
  for (let t = 0; t < BROWSER_RESTART_EVERY_MS - 5000; t += 5000) {
    w.advance(5000);
    w.health.report(state({ playing: false, db: null }) as any);
    w.health.check();
  }
  assert.equal(w.restarts(), 1, "at most once every 15 minutes");
  w.advance(5000);
  w.health.check();
  assert.equal(w.restarts(), 2);
});

test("a kiosk that stops reporting for 60 s while a scene is connected gets a browser restart; with none connected, nothing", () => {
  const w = world(true);
  w.health.report(state() as any);
  w.advance(QUIET_RESTART_MS - 1000);
  w.health.check();
  assert.equal(w.restarts(), 0);
  w.advance(1000);
  w.health.check();
  assert.equal(w.restarts(), 1);
  assert.equal(w.events.at(-1).type, "music_browser_restart");
  const gone = world(false);
  gone.health.report(state() as any);
  gone.advance(10 * QUIET_RESTART_MS);
  gone.health.check();
  assert.equal(gone.restarts(), 0, "no scene connected: systemd restarts a dead browser itself");
  const never = world(true);
  never.advance(10 * QUIET_RESTART_MS);
  never.health.check();
  assert.equal(never.restarts(), 0, "no kiosk ever reported (development, a preview only)");
});

test("the trigger file only says when: the root unit never reads it, and nothing here names fm-stream", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-music-"));
  const file = path.join(dir, "browser-restart");
  writeRestartTrigger(file, Date.UTC(2026, 10, 24, 3, 0));
  assert.equal(fs.readFileSync(file, "utf8"), "2026-11-24T03:00:00.000Z\n");
  writeRestartTrigger(path.join(dir, "missing", "browser-restart"), 0); // a write that fails never throws
  const source = fs.readFileSync(new URL("../controller/music-health.ts", import.meta.url), "utf8");
  assert.ok(!/fm-stream|child_process|systemctl/.test(source), "the controller never restarts or signals the stream");
});

const sockets = new Set<WebSocket>();
afterEach(() => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
});
const settle = () => new Promise((r) => setTimeout(r, 80));

// The whole path in production: the kiosk's report over the socket, the event in the security log, the status
// for Inicio, and the trigger file written when the kiosk stays silent.
test("in production the controller hears the kiosk, records its recoveries and requests a browser restart", async () => {
  const [port] = await freePorts(1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-music-"));
  const trigger = path.join(dir, "browser-restart");
  const recorded: any[] = [];
  useSecurityLog({ record: (e) => recorded.push(e) });
  let now = Date.UTC(2026, 10, 24, 3, 0);
  const timers: { at: number; fn: () => void }[] = [];
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return t;
    },
    clearTimeout: (h: unknown) => {
      const i = timers.indexOf(h as any);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: port, weather: false, log: () => {}, clock, browserRestartFile: trigger });
  try {
    assert.equal(controller.mode, "production");
    const changes: any[] = [];
    controller.on("music", (m: any) => changes.push(m.state));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.add(ws);
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify(state({ playing: false, db: null, recovery: { stage: "reload", at: now - 2000 } })));
    ws.send(JSON.stringify({ type: "activity", kind: "dog", text: "Pasa un perro" })); // still development only
    await settle();
    assert.deepEqual(controller.musicHealth(), { state: "silent", since: now, lastRecovery: { stage: "reload", at: now - 2000 } });
    assert.deepEqual(recorded.map((e) => e.type), ["music_recovery"]);
    assert.deepEqual(changes, ["silent"], "Inicio hears the change once");
    // 90 s later, still silent: the browser restart is asked for through the file.
    for (let i = 0; i < 20; i++) {
      now += 5000;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    }
    assert.ok(fs.existsSync(trigger), "the trigger file is written");
    assert.deepEqual(recorded.map((e) => e.type), ["music_recovery", "music_browser_restart"]);
    assert.equal(controller.musicHealth().lastRecovery?.stage, "browser");
  } finally {
    useSecurityLog(null);
    controller.close();
  }
});

test("the page's ladder failing again and again still reaches the browser restart within about 90 s", () => {
  // The real page (scene/main.js) with a watchdog that restarts the engine every 30 s and never brings the sound
  // back: each rescue fades a track in over a silent bus, and that must not read as music to the controller.
  const s = mainSandbox();
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  s.music.running = true;
  s.music.level = -Infinity;
  s.link.reported.length = 0;
  let restarts = 0;
  const health = createMusicHealth({ now: () => s.time.now, record: () => {}, requestBrowserRestart: () => restarts++, connected: () => true });
  const start = s.time.now;
  let fed = 0;
  for (let t = 0; t < 120_000 && restarts === 0; t += 250) {
    s.watchdog.silent = t % 30_000 === 0 ? "restart" : null;
    s.advance(250);
    for (const r of s.link.reported.slice(fed)) if (r.type === "music_state") health.report(validateSceneReport(JSON.parse(JSON.stringify(r))) as any);
    fed = s.link.reported.length;
    if (t % 5000 === 0) health.check();
  }
  assert.ok(s.named("music.restart").length >= 3, "the page kept restarting its engine");
  assert.equal(restarts, 1, "the controller asked for the browser restart");
  assert.ok(s.time.now - start <= SILENT_RESTART_MS + 10_000, `asked within about 90 s, not ${s.time.now - start} ms`);
});
