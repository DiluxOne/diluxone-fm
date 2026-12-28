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
import { BROWSER_RESTART_EVERY_MS, ON_AIR_RECOVERED_MS, QUIET_RESTART_MS, SILENT_RESTART_MS, createMusicHealth, writeRestartTrigger, type RestartStep } from "../controller/music-health.ts";
import { validateSceneReport } from "../controller/scene-report.ts";
import { EVENT_TYPES } from "../controller/security.ts";
import { useSecurityLog } from "../controller/store/events.ts";
import { createRequire } from "node:module";

const { mainSandbox } = createRequire(import.meta.url)("./helpers/main-sandbox.js");

// The status but for how the kiosk's audio keeps up (#428, `render`, tested in tests/audio-quality.test.mts).
const core = ({ render: _, ...s }: any) => s;
const NO_AIR = { onAir: null, onAirSilentSince: null, lastRestart: null, lateNotes: null }; // no on-air reader (#359), no restart yet, no late-note count (#370)
const kiosk = { id: "k1", embed: "standalone" } as const;
const state = (over: Record<string, unknown> = {}) => ({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -22.5, playing: true, ...over });

function world(connected = true) {
  let now = 1_000_000;
  const events: any[] = [];
  const steps: string[] = []; // each restart asked for, by step (#414)
  // requestBrowserRestart is the name before the ladder (#414), so a test of the ladder fails on its assertion there.
  const deps = { now: () => now, record: (e: any) => events.push(e), requestRestart: (step: RestartStep) => steps.push(step), requestBrowserRestart: () => steps.push("browser"), connected: () => connected };
  const health = createMusicHealth(deps);
  return {
    health,
    events,
    steps,
    restarts: () => steps.length,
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
  assert.deepEqual(core(w.health.status()), { state: "unknown", since: null, lastRecovery: null, ...NO_AIR });
  w.health.report(validateSceneReport(state()) as any);
  assert.deepEqual(core(w.health.status()), { state: "playing", since: w.now(), lastRecovery: null, ...NO_AIR });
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
  assert.deepEqual(core(w.health.status()), { state: "silent", since: silentAt, lastRecovery: recovery, ...NO_AIR });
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
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: 0, weather: false, log: () => {}, clock, restartFiles: { browser: trigger } });
  try {
    assert.equal(controller.mode, "production");
    const changes: any[] = [];
    controller.on("music", (m: any) => changes.push(m.state));
    const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
    sockets.add(ws);
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify(state({ playing: false, db: null, recovery: { stage: "reload", at: now - 2000 } })));
    ws.send(JSON.stringify({ type: "activity", kind: "dog", text: "Pasa un perro" })); // still development only
    await settle();
    assert.deepEqual(core(controller.musicHealth()), { state: "silent", since: now, lastRecovery: { stage: "reload", at: now - 2000 }, ...NO_AIR });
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
  const health = createMusicHealth({ now: () => s.time.now, record: () => {}, requestRestart: () => restarts++, connected: () => true });
  const start = s.time.now;
  let fed = 0;
  for (let t = 0; t < 120_000 && restarts === 0; t += 250) {
    s.watchdog.silent = t % 30_000 === 0 ? "rebuild" : null;
    s.advance(250);
    for (const r of s.link.reported.slice(fed)) if (r.type === "music_state") health.report(validateSceneReport(JSON.parse(JSON.stringify(r))) as any);
    fed = s.link.reported.length;
    if (t % 5000 === 0) health.check();
  }
  assert.ok(s.named("music.rebuild").length >= 3, "the page kept rebuilding its music");
  assert.equal(restarts, 1, "the controller asked for the browser restart");
  assert.ok(s.time.now - start <= SILENT_RESTART_MS + 10_000, `asked within about 90 s, not ${s.time.now - start} ms`);
});

// What actually goes on air (#359): the controller reads the `fm` sink's monitor every 30 s. The page can say it
// plays while the sound is lost between Chromium and PulseAudio; a full silence on air for 60 s (no waves either)
// while the page says "playing" restarts the browser and then the stream, through the same trigger and the same
// 15-minute limit as the page's own watchdog.
const ON_AIR_STEP_MS = 30_000;
const onAir = (health: unknown, db: number | null) => (health as { onAir?: (db: number | null) => void }).onAir?.(db);

test("the page plays but the air is silent for 60 s: one browser restart, a high music_onair_restart event, then none for 15 minutes (C1)", () => {
  const w = world();
  // The page keeps reporting that it plays, every 5 s, all along; the monitor reads −91 dB every 30 s.
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 5000) {
      w.advance(5000);
      w.health.report(state() as any);
      if ((w.now() - start) % ON_AIR_STEP_MS === 0) onAir(w.health, -91);
      w.health.check();
    }
  };
  const start = w.now();
  w.health.report(state() as any);
  onAir(w.health, -91); // 0 s
  w.health.check();
  run(ON_AIR_STEP_MS); // 30 s
  assert.equal(w.restarts(), 0, "one silent read 30 s ago is not yet 60 s");
  run(ON_AIR_STEP_MS); // 60 s
  assert.equal(w.restarts(), 1, "silent on air for 60 s while the page says it plays");
  assert.equal(w.events.length, 1);
  assert.deepEqual(w.events[0], { type: "music_onair_restart", severity: "high", details: { step: "browser", db: -91, silentSeconds: 60, pageState: "playing" } });
  const status = w.health.status() as any;
  assert.deepEqual(status.lastRestart, { at: w.now(), source: "on_air", step: "browser" });
  assert.deepEqual(status.onAir, { db: -91, at: w.now() });
  assert.equal(status.lastRecovery?.stage, "browser");
  run(BROWSER_RESTART_EVERY_MS - 5000);
  assert.equal(w.restarts(), 1, "a second silence within 15 minutes does not restart again");
  assert.ok((EVENT_TYPES as any).music_onair_restart?.severity === "high", "it has a high label on Seguridad");
});

test("music on air, or no measurement at all, never restarts (C1)", () => {
  const w = world();
  w.health.report(state() as any);
  for (let i = 0; i < 20; i++) {
    w.advance(ON_AIR_STEP_MS);
    w.health.report(state() as any);
    onAir(w.health, i % 2 ? -15 : null); // the music, or a read that failed: never a silence
    w.health.check();
  }
  assert.equal(w.restarts(), 0);
  assert.deepEqual((w.health.status() as any).onAir, { db: -15, at: w.now() }, "the last reading, for Inicio");
  // A failed read between two silent ones breaks the streak: the reads must be consecutive.
  const gap = world();
  gap.health.report(state() as any);
  for (const db of [-91, null, -91]) {
    onAir(gap.health, db);
    gap.health.check();
    gap.advance(ON_AIR_STEP_MS);
    gap.health.report(state() as any);
  }
  gap.health.check();
  assert.equal(gap.restarts(), 0, "silent, no reading, silent: not 60 s of measured silence");
});

test("in production the controller reads the air every 30 s, asks the kiosk to rebuild its music, then for the browser restart when it stays silent (C1, #428)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-music-"));
  const trigger = path.join(dir, "browser-restart");
  const recorded: any[] = [];
  useSecurityLog({ record: (e) => recorded.push(e) });
  let now = Date.UTC(2026, 10, 24, 8, 5);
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
  let reads = 0;
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: 0, weather: false, log: () => {}, clock, restartFiles: { browser: trigger }, readOnAirLevel: async () => (reads++ === 0 ? null : -91) });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
    sockets.add(ws);
    const rebuilds: unknown[] = [];
    ws.on("message", (data) => {
      const m = JSON.parse(String(data));
      if (m.type === "music_rebuild") rebuilds.push(m);
    });
    await new Promise((r) => ws.once("open", r));
    for (let i = 0; i < 24 && !fs.existsSync(trigger); i++) {
      ws.send(JSON.stringify(state()));
      await settle();
      now += 5000;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
      await settle();
    }
    assert.ok(fs.existsSync(trigger), "the trigger file is written");
    assert.deepEqual(recorded.map((e) => e.type), ["music_recovery", "music_onair_restart"]);
    assert.equal(recorded[0].details.stage, "rebuild", "a rebuild first");
    assert.equal(rebuilds.length, 1, "the kiosk was asked to rebuild its music once");
    const status = controller.musicHealth();
    assert.equal(status.state, "playing");
    assert.equal(status.onAir?.db, -91);
    assert.equal(status.lastRestart?.source, "on_air");
    assert.ok(reads >= 3 && reads <= 4, `one read every 30 s, not ${reads}`);
  } finally {
    useSecurityLog(null);
    controller.close();
  }
});

// C2: the waves alone on air (the music silent, and the page says so): the page's own path (#347) owns it, and the
// on-air check never restarts a second time, even when the air then goes fully silent too.
test("only the waves on air and the page silent: one restart, the page's music_browser_restart, never music_onair_restart (C2)", () => {
  for (const airDb of [-40, -91]) {
    const w = world();
    w.health.report(state({ playing: false, db: null }) as any);
    for (let t = 0; t < BROWSER_RESTART_EVERY_MS - 5000; t += 5000) {
      if (t % ON_AIR_STEP_MS === 0) onAir(w.health, airDb);
      w.health.check();
      w.advance(5000);
      w.health.report(state({ playing: false, db: null }) as any);
    }
    w.health.check();
    assert.equal(w.restarts(), 1, `exactly one restart within 15 minutes, the air at ${airDb} dB`);
    assert.deepEqual(w.events.map((e) => e.type), ["music_browser_restart"], `the #347 path, the air at ${airDb} dB`);
    assert.equal(w.events[0].details.silentSeconds, 90, "after the page's 90 s");
    const status = w.health.status() as any;
    assert.equal(status.lastRestart?.source, "page", "Inicio says the scene stopped sounding");
    assert.equal(status.onAir?.db, airDb);
  }
});

test("a restart from either path holds the other off for 15 minutes (C2)", () => {
  const w = world();
  // The air goes silent while the page plays: the on-air restart at 60 s.
  w.health.report(state() as any);
  for (let t = 0; t <= 60_000; t += ON_AIR_STEP_MS) {
    onAir(w.health, -91);
    w.health.check();
    if (t < 60_000) {
      w.advance(ON_AIR_STEP_MS);
      w.health.report(state() as any);
    }
  }
  assert.equal(w.restarts(), 1);
  // Then the page goes silent too, for well over 90 s: no second restart within the 15 minutes.
  for (let t = 0; t < BROWSER_RESTART_EVERY_MS - 60_000; t += 5000) {
    w.advance(5000);
    w.health.report(state({ playing: false, db: null }) as any);
    if (t % ON_AIR_STEP_MS === 0) onAir(w.health, -91);
    w.health.check();
  }
  assert.equal(w.restarts(), 1, "the 15-minute limit is shared");
  assert.deepEqual(w.events.map((e) => e.type), ["music_onair_restart"]);
});

// The on-air recovery ladder (#414): a browser restart that leaves the air silent is not repeated; the next one
// restarts PulseAudio with the browser and the stream, then the whole stack, and stays there. Each one is a
// music_onair_restart with its step. The page's own path stays the browser restart and never moves the ladder.
function silentAir(w: ReturnType<typeof world>, ms: number, db = -91) {
  for (let t = 0; t < ms; t += 5000) {
    w.advance(5000);
    w.health.report(state() as any);
    if (t % ON_AIR_STEP_MS === 0) onAir(w.health, db);
    w.health.check();
  }
}

test("the air stays silent after a browser restart: the next restart is audio, then stack, each recorded with its step (C2)", () => {
  const w = world();
  w.health.report(state() as any);
  silentAir(w, 65_000);
  assert.deepEqual(w.steps, ["browser"], "the first step is the browser restart");
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "audio"], "still silent at the next allowed check: PulseAudio, the browser and the stream");
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "audio", "stack"], "then the whole stack");
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "audio", "stack", "stack"], "the top step repeats, the only one that does");
  assert.deepEqual(w.events.map((e) => e.type), ["music_onair_restart", "music_onair_restart", "music_onair_restart", "music_onair_restart"]);
  assert.deepEqual(w.events.map((e) => e.details.step), w.steps, "each event records its step");
  assert.deepEqual(w.events[1].details, { step: "audio", db: -91, silentSeconds: w.events[1].details.silentSeconds, pageState: "playing" });
  for (let i = 1; i < w.steps.length - 1; i++) assert.notEqual(w.steps[i], w.steps[i - 1], "never the same step twice below the top");
  const status = w.health.status() as any;
  assert.equal(status.lastRestart.step, "stack", "Inicio shows the last step");
  assert.equal(status.lastRestart.source, "on_air");
  // The sound coming back for a moment (1.5 minutes, as on 2026-12-11) does not start the ladder over.
  const brief = world();
  brief.health.report(state() as any);
  silentAir(brief, 65_000);
  silentAir(brief, 90_000, -15);
  silentAir(brief, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(brief.steps, ["browser", "audio"]);
});

test("the page's own path stays the browser restart and never moves the ladder (C2)", () => {
  const w = world();
  w.health.report(state({ playing: false, db: null }) as any);
  for (let t = 0; t < 2 * BROWSER_RESTART_EVERY_MS; t += 5000) {
    w.advance(5000);
    w.health.report(state({ playing: false, db: null }) as any);
    w.health.check();
  }
  assert.deepEqual(w.steps, ["browser", "browser"]);
  assert.deepEqual(w.events.map((e) => e.type), ["music_browser_restart", "music_browser_restart"]);
  assert.equal((w.health.status() as any).lastRestart.step, "browser");
  // Then the page plays and the air is silent: the ladder starts at its first step.
  w.health.report(state() as any);
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "browser", "browser"]);
  assert.equal(w.events[2].type, "music_onair_restart");
});

test("the sound comes back and holds 15 minutes: the ladder starts over at the browser restart (C3)", () => {
  assert.equal(ON_AIR_RECOVERED_MS, 15 * 60_000);
  const w = world();
  w.health.report(state() as any);
  silentAir(w, 65_000);
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "audio"]);
  // The air is audible again, without a break, for 15 minutes (a failed read in between is no measurement, not a break).
  for (let t = 0; t < ON_AIR_RECOVERED_MS; t += ON_AIR_STEP_MS) {
    w.advance(ON_AIR_STEP_MS);
    w.health.report(state() as any);
    onAir(w.health, t === ON_AIR_STEP_MS * 3 ? null : -15);
    w.health.check();
  }
  w.advance(ON_AIR_STEP_MS);
  w.health.report(state() as any);
  onAir(w.health, -15);
  w.health.check();
  // Then it goes silent again: the first step, not the next one.
  silentAir(w, 65_000);
  assert.deepEqual(w.steps, ["browser", "audio", "browser"], "the steps start over from the first");
  assert.equal(w.events[2].details.step, "browser");
  // Audible for less than 15 minutes, then silent: the ladder goes on from where it was.
  silentAir(w, BROWSER_RESTART_EVERY_MS);
  assert.deepEqual(w.steps, ["browser", "audio", "browser", "audio"]);
  silentAir(w, ON_AIR_RECOVERED_MS - 60_000, -15);
  silentAir(w, 65_000);
  assert.deepEqual(w.steps, ["browser", "audio", "browser", "audio", "stack"]);
});

test("C4: the late notes the kiosk reports are validated, shown in the health and logged once a minute, a count only", () => {
  const late = state({ late: 4 });
  assert.deepEqual(validateSceneReport(late), late);
  assert.deepEqual(validateSceneReport(state()), state(), "an older page, with no count, still validates");
  for (const bad of [-1, 1.5, "4", null, NaN, Infinity, 10_001, true]) assert.equal(validateSceneReport(state({ late: bad })), null, String(bad));
  let now = 1_000_000;
  const lines: string[] = [];
  const health = createMusicHealth({ now: () => now, record: () => {}, requestRestart: () => {}, connected: () => true, log: (line) => lines.push(line) });
  health.report(validateSceneReport(state({ scene: { id: "m1", embed: "monitor" }, late: 9 })) as any);
  assert.equal(health.status().lateNotes, null, "only the kiosk counts");
  health.report(validateSceneReport(late) as any);
  assert.deepEqual(health.status().lateNotes, { perMinute: 4, at: now });
  assert.deepEqual(lines, ["music late notes: 4/min"]);
  const firstAt = now;
  now += 5000;
  health.report(state({ late: 4 }) as any);
  assert.deepEqual(health.status().lateNotes, { perMinute: 4, at: firstAt }, "the same count keeps its time");
  now += 5000;
  health.report(state({ late: 3 }) as any);
  assert.deepEqual(health.status().lateNotes, { perMinute: 3, at: now });
  assert.equal(lines.length, 1, "one line a minute at most");
  now += 50_000;
  health.report(state({ late: 2 }) as any);
  assert.deepEqual(lines, ["music late notes: 4/min", "music late notes: 2/min"]);
  now += 60_000;
  health.report(state({ late: 0 }) as any);
  assert.deepEqual(health.status().lateNotes, { perMinute: 0, at: now });
  assert.equal(lines.length, 2, "no line while nothing is late");
  health.report(state() as any);
  assert.equal(health.status().lateNotes, null, "a page with no count clears it");
});

test("#597: the ladder's interval comes from Monitor > Reconexión y vigilancia, read on every check", () => {
  let now = 1_000_000;
  const steps: string[] = [];
  const timings = { ladderEveryMs: 5 * 60_000 };
  const health = createMusicHealth({ now: () => now, record: () => {}, requestRestart: (step: RestartStep) => steps.push(step), connected: () => true, timings: () => timings });
  const silent = (ms: number) => {
    for (let t = 0; t < ms; t += 5000) {
      now += 5000;
      health.report(state({ playing: false, db: null }) as any);
      health.check();
    }
  };
  silent(95_000);
  assert.equal(steps.length, 1, "the first restart");
  silent(5 * 60_000 - 10_000);
  assert.equal(steps.length, 1, "not before the 5 minutes set");
  silent(15_000);
  assert.equal(steps.length, 2, "at the 5 minutes set, not the default 15");
  timings.ladderEveryMs = 20 * 60_000;
  silent(15 * 60_000);
  assert.equal(steps.length, 2, "a longer interval set while it waits holds the next step");
  silent(6 * 60_000);
  assert.equal(steps.length, 3);
});
