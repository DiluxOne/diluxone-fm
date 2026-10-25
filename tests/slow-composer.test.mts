// A slow composer and music that changes faster than it writes: the controller never sends a sheet for music
// that is no longer playing, and the last change gets its own. The composer here finishes only when the test
// says so, and the changes come from the dev center's music "a mano" (instant, no round hold), so nothing
// depends on how fast the machine is.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { MUSIC_DEFAULTS } from "../controller/music-settings.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const PORT = 18_830;
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

test("rapid changes with a slow composer: no stale sheet reaches the scene, the last change gets its own", async () => {
  const chat = new SimulatedChat();
  // Each compose call waits until the test lets it finish.
  const calls: { ctx: any; finish: () => void }[] = [];
  let called: () => void = () => {};
  const nextCall = () => new Promise<void>((resolve) => (called = resolve));
  const composer = {
    history: () => [],
    compose: (ctx: any) =>
      new Promise<any>((resolve) => {
        calls.push({ ctx, finish: () => resolve({ sheet: sheets.generate({ ...ctx, minutes: 4, seed: calls.length }), source: "claude", durationMs: 40_000 }) });
        called();
      }),
  };
  // The scene end: every sheet, with what plays (the controller's own view) the moment it arrives.
  const sent: { sheet: any; music: any }[] = [];
  let arrived: () => void = () => {};
  const nextSheet = () => new Promise<void>((resolve) => (arrived = resolve));

  const first = nextCall();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORT, roundSeconds: 30, maxPerHour: 60, weather: false, log: () => {}, mode: "development", composer, musicSettings: () => MUSIC_DEFAULTS });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    if (m.type !== "track_sheet") return;
    sent.push({ sheet: m.sheet, music: controller.music() });
    arrived();
  });
  await new Promise((resolve) => ws.on("open", resolve));
  try {
    // The first track is being written, and the music changes four times before it is done.
    await first;
    for (const [genre, vibe] of [["cumbia", "chill"], ["cumbia", "upbeat"], ["lofi", "upbeat"], ["cumbia", "upbeat"]]) controller.setManualMusic({ genre, vibe });
    assert.equal(calls.length, 1, "one composition at a time");

    // The slow one finishes: it is for music that no longer plays, so it is dropped and the latest is composed.
    const again = nextCall();
    calls[0].finish();
    await again;
    assert.equal(calls.length, 2);
    assert.deepEqual([calls[1].ctx.genre, calls[1].ctx.vibe], ["cumbia", "upbeat"], "the next composition is for the last change");

    const delivered = nextSheet();
    calls[1].finish();
    await delivered;
    assert.ok(sheets.fits(sent.at(-1).sheet, { genre: "cumbia", vibe: "upbeat" }), "the last change got its own sheet");
    for (const s of sent) assert.ok(sheets.fits(s.sheet, s.music), `sent ${s.sheet.genre}/${s.sheet.vibe} while ${s.music.genre}/${s.music.vibe} played`);
  } finally {
    ws.close();
    controller.close();
  }
});
