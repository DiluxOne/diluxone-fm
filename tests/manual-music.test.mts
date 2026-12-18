// The dev center's music "a mano" goes through the controller: it composes for it, forwards it to the scene, and
// hears back whether the track started. The scene end is played by a client that follows the scene's own rule
// (scene/main.js: a sheet plays only if FM.sheet.fits what plays) and reports like it does.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { createComposer } from "../controller/composer.ts";
import { startController } from "../controller/controller.ts";
import { MUSIC_DEFAULTS } from "../controller/music-settings.ts";
import { autopilotState } from "../controller/autopilot.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
import { freePorts } from "./helpers/free-ports.mjs";

const PORTS = await freePorts(6);
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
// How long a condition may take on a loaded machine. The tests wait for conditions, never for a fixed time.
const PATIENCE = 10_000;
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

// A scene: follows the controller's music, "a mano" included, and plays only the sheets that fit it.
function fakeScene(port: number, at: number): Promise<{ playing: any; started: any[]; messages: any[]; close: () => void }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const scene = { playing: null as any, started: [] as any[], messages: [] as any[], close: () => ws.close() };
    let music = autopilotState(at).music;
    let manual: any = null;
    const report = (kind: string, track: number, text: string) => ws.send(JSON.stringify({ type: "activity", kind, track, text }));
    ws.on("message", (data) => {
      const m = JSON.parse(String(data));
      scene.messages.push(m);
      if (m.type === "round") music = m.music;
      if (m.type === "dev" && m.command === "music") manual = m.auto ? null : { genre: m.genre, vibe: m.vibe, bpm: m.bpm };
      if (m.type === "track_sheet") {
        const now = manual || music;
        if (sheets.fits(m.sheet, now)) {
          scene.playing = m.sheet;
          scene.started.push(m.number);
          report("track_started", m.number, `Empezó el tema ${m.number}`);
        } else report("track_skipped", m.number, `Tema ${m.number} descartado`);
      }
    });
    ws.on("open", () => resolve(scene));
  });
}

async function until(check: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) return false;
    await settle(20);
  }
  return true;
}

test("music a mano: reggae de noche is composed, sent and played as reggae de noche", async () => {
  const chat = new SimulatedChat();
  const asked: any[] = [];
  const inputs: any[] = [];
  // Claude composes (a valid sheet for whatever it is asked), so the composer's input can be checked too.
  const composer = createComposer({
    brain: async (input: any) => (inputs.push(input), { ok: true as const, decision: sheets.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 7 }), durationMs: 5 }),
    settings: () => MUSIC_DEFAULTS,
  });
  const spying = { ...composer, compose: (ctx: any, hint?: string, o?: any) => (asked.push({ ...ctx }), composer.compose(ctx, hint, o)) };
  const decide = async (input: any) => ({
    ok: true as const,
    durationMs: 1,
    decision: { round: input.round, groups: [], scene: input.current_state.scene, music: { ...input.current_state.music, genre: "cumbia", vibe: "upbeat" }, track_title: "Cumbia", screen: "cumbia", chat_reply: null },
  });
  // Claude composes even with a quiet chat here (the cost guard has its own test).
  const musicSettings = () => ({ ...MUSIC_DEFAULTS, claudeOnlyWithChat: false });
  // The block timers and the autopilot's hour run on a clock the test moves, from a fixed noon in Argentina
  // (2026-10-20 15:00 UTC); the rest is real time.
  let now = Date.UTC(2026, 9, 20, 15, 0);
  const timers: { at: number; fn: () => void }[] = [];
  const clock = { now: () => now, setTimeout: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }) && timers.at(-1), clearTimeout: (t: any) => timers.includes(t) && timers.splice(timers.indexOf(t), 1) };
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)) if (timers.includes(t)) (timers.splice(timers.indexOf(t), 1), t.fn());
  };
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: PORTS[0], weather: false, log: () => {}, mode: "development", composer: spying, musicSettings, clock });
  const results: any[] = [];
  controller.on("track_result", (r: any) => results.push(r));
  const reports: any[] = [];
  controller.on("report", (r: any) => reports.push(r));
  const scene = await fakeScene(PORTS[0], now);
  const reggaeSheet = () => scene.messages.find((m) => m.type === "track_sheet" && m.sheet.genre === "reggae" && m.sheet.vibe === "night");
  try {
    // The first track (the autopilot's) is in before anything else happens: nothing of it can race what follows.
    assert.ok(await until(() => scene.messages.some((m) => m.type === "track_sheet") && results.length > 0, PATIENCE), "the first track");
    // The A mano choice, as the dev center sends it (POST /api/dev → setManualMusic).
    controller.setManualMusic({ genre: "reggae", vibe: "night", bpm: 94 });
    // The bpm asked for lands inside reggae's range.
    assert.deepEqual(controller.music(), { manual: true, genre: "reggae", vibe: "night", bpm: 80 });
    // The order first: the autopilot's own choice for the hour may already be reggae.
    const ok = await until(() => scene.messages.some((m) => m.type === "dev") && scene.playing?.genre === "reggae" && scene.playing?.vibe === "night", PATIENCE);
    assert.ok(ok, "the scene plays a reggae sheet");
    assert.deepEqual(scene.messages.find((m) => m.type === "dev"), { type: "dev", command: "music", genre: "reggae", vibe: "night", bpm: 80 });
    // What the composer was asked, and what Claude got: reggae de noche, inside reggae's tempo.
    assert.ok(asked.some((a) => a.genre === "reggae" && a.vibe === "night"));
    const input = inputs.find((i) => i.genre === "reggae" && i.vibe === "night");
    assert.ok(input, "Claude was asked for reggae de noche");
    assert.equal(input.bpm, 80);
    assert.equal(scene.playing.vibe, "night");
    // The scene told the controller that this very track started.
    const { number } = reggaeSheet();
    assert.ok(await until(() => results.some((r) => r.number === number), PATIENCE), "the scene's line for the reggae track");
    const result = results.find((r) => r.number === number);
    assert.deepEqual(result, { number, started: true, text: `Empezó el tema ${number}`, at: result.at });

    // A scene that reloads gets the music a mano before the sheet, so it plays it too.
    const reloaded = await fakeScene(PORTS[0], now);
    assert.ok(await until(() => reloaded.playing?.genre === "reggae", PATIENCE), "a reloaded scene plays the reggae sheet");
    reloaded.close();

    // A block that wins cumbia does not move the music a mano, nor compose for it.
    const before = asked.length;
    chat.post("@a", "cumbia!");
    chat.post("@b", "cumbia!");
    advance(25 * 60_000); // the vote closes
    advance(5 * 60_000); // the block ends
    assert.ok(await until(() => controller.runner.music.genre === "cumbia", PATIENCE), "the block ended");
    await settle(50);
    assert.equal(asked.length, before);
    controller.composeNow();
    assert.ok(await until(() => asked.length > before, PATIENCE));
    assert.equal(asked.at(-1).genre, "reggae");

    // Back to automatic: the block's cumbia, composed and played.
    controller.setManualMusic({ auto: true });
    assert.equal(controller.music().manual, false);
    assert.ok(await until(() => scene.playing?.genre === "cumbia", PATIENCE), "back to the block's cumbia");
    assert.equal(scene.messages.filter((m) => m.type === "dev").at(-1).auto, true);
  } finally {
    scene.close();
    controller.close();
  }
});

test("a sheet that does not fit what plays is dropped, and the controller hears it", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[1], weather: false, log: () => {}, mode: "development" });
  const results: any[] = [];
  controller.on("track_result", (r: any) => results.push(r));
  const ws = new WebSocket(`ws://127.0.0.1:${PORTS[1]}`);
  await new Promise((r) => ws.on("open", r));
  try {
    ws.send(JSON.stringify({ type: "activity", kind: "track_skipped", track: 4, text: "Tema 4 «Brisa» descartado: es electrónica de noche y suena reggae de noche" }));
    assert.ok(await until(() => results.length === 1, PATIENCE));
    assert.equal(results[0].number, 4);
    assert.equal(results[0].started, false);
  } finally {
    ws.close();
    controller.close();
  }
});

test("setManualMusic is development only", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[2], weather: false, log: () => {} });
  try {
    assert.throws(() => controller.setManualMusic({ genre: "reggae" }), /development only/);
  } finally {
    controller.close();
  }
});

test("music a mano: a bpm asked for cumbia tranqui stays in the vibe's own range", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[4], weather: false, log: () => {}, mode: "development" });
  try {
    controller.setManualMusic({ genre: "cumbia", vibe: "chill", bpm: 110 });
    assert.deepEqual(controller.music(), { manual: true, genre: "cumbia", vibe: "chill", bpm: 94 });
  } finally {
    controller.close();
  }
});

test("cost guard: Claude composes only after a chat message in the last minutes, or when the control center asks", async () => {
  const chat = new SimulatedChat();
  const claude: boolean[] = [];
  const composer = {
    history: () => [],
    compose: async (ctx: any, _hint?: string, o?: { claude?: boolean }) => (claude.push(Boolean(o?.claude)), { sheet: sheets.generate({ ...ctx, minutes: 4, seed: claude.length }), source: "procedural" as const, durationMs: 0 }),
  };
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[3], weather: false, log: () => {}, composer, musicSettings: () => MUSIC_DEFAULTS });
  try {
    assert.ok(await until(() => claude.length === 1, PATIENCE));
    assert.equal(claude[0], false, "nobody in the chat: the generator writes it");
    controller.composeNow();
    assert.ok(await until(() => claude.length === 2, PATIENCE));
    assert.equal(claude[1], true, "asked from the control center");
    chat.post("@ana", "hola");
    await settle();
    controller.composeNow();
    assert.ok(await until(() => claude.length === 3, PATIENCE));
    assert.equal(claude[2], true);
  } finally {
    controller.close();
  }
});

test("C3: music a mano carries a style of its genre to the scene and to a scene that reconnects, drops it with the genre, and refuses a foreign one", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORTS[5], weather: false, log: () => {}, mode: "development" });
  const scene = await fakeScene(PORTS[5], Date.now());
  const lastMusic = (messages: any[]) => messages.filter((m) => m.type === "dev" && m.command === "music").at(-1);
  try {
    controller.setManualMusic({ genre: "cumbia", style: "villera", vibe: "upbeat" });
    assert.equal(controller.music().style, "villera");
    assert.deepEqual({ ...controller.music(), bpm: 0 }, { manual: true, genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 0 });
    assert.ok(await until(() => lastMusic(scene.messages)?.style === "villera", PATIENCE), "the scene is told the style");
    assert.equal(lastMusic(scene.messages).genre, "cumbia");
    // Another style of the same genre, alone.
    controller.setManualMusic({ style: "santafesina" });
    assert.equal(controller.music().style, "santafesina");
    assert.equal(controller.music().genre, "cumbia");
    // A scene that reconnects gets it back (controller/dev-overrides.ts).
    const reloaded = await fakeScene(PORTS[5], Date.now());
    assert.ok(await until(() => lastMusic(reloaded.messages)?.style === "santafesina", PATIENCE), "replayed with its style");
    reloaded.close();
    // A style that is not the genre's is refused, and nothing changes.
    assert.throws(() => controller.setManualMusic({ genre: "reggae", style: "villera" }), /style/);
    assert.throws(() => controller.setManualMusic({ style: "bossa" }), /style/);
    assert.equal(controller.music().style, "santafesina");
    // A new genre drops the style.
    controller.setManualMusic({ genre: "reggae" });
    assert.equal(controller.music().genre, "reggae");
    assert.equal("style" in controller.music(), false);
    assert.ok(await until(() => lastMusic(scene.messages)?.genre === "reggae", PATIENCE));
    assert.equal("style" in lastMusic(scene.messages), false);
  } finally {
    scene.close();
    controller.close();
  }
});
