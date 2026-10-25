// A slow composer and music that changes faster than it writes: the controller never sends a sheet for music
// that is no longer playing, and the last change gets its own. The changes come from the dev center's music
// "a mano" (instant, with no round hold in between), the fastest a change can come.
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
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

async function until(check: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) return false;
    await wait(20);
  }
  return true;
}

test("rapid changes with a slow composer: no stale sheet reaches the scene, the last change gets its own", async () => {
  const chat = new SimulatedChat();
  const asked: string[] = [];
  // 300 ms here stands for Claude's 40 s.
  const composer = {
    history: () => [],
    compose: async (ctx: any) => {
      asked.push(`${ctx.genre}/${ctx.vibe}`);
      await wait(300);
      return { sheet: sheets.generate({ ...ctx, minutes: 4, seed: asked.length }), source: "claude" as const, durationMs: 300 };
    },
  };
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORT, roundSeconds: 30, maxPerHour: 60, weather: false, log: () => {}, mode: "development", composer, musicSettings: () => MUSIC_DEFAULTS });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const sent: { sheet: any; music: any }[] = [];
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    // What plays when each sheet arrives: the controller's own view, at that moment.
    if (m.type === "track_sheet") sent.push({ sheet: m.sheet, music: controller.music() });
  });
  await new Promise((resolve) => ws.on("open", resolve));
  try {
    assert.ok(await until(() => sent.length >= 1, 3000), "the first track");
    const before = sent.length;
    for (const [genre, vibe] of [["cumbia", "chill"], ["cumbia", "upbeat"], ["lofi", "upbeat"], ["cumbia", "upbeat"]]) {
      controller.setManualMusic({ genre, vibe });
      await wait(120); // faster than the composer
    }
    assert.ok(await until(() => sent.slice(before).some((s) => sheets.fits(s.sheet, { genre: "cumbia", vibe: "upbeat" })), 4000), "the last change got its sheet");
    for (const s of sent.slice(before)) assert.ok(sheets.fits(s.sheet, s.music), `sent ${s.sheet.genre}/${s.sheet.vibe} while ${s.music.genre}/${s.music.vibe} played`);
  } finally {
    ws.close();
    controller.close();
  }
});
