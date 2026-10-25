// A slow composer and rounds that change the music faster than it writes: the controller never sends a sheet for
// music that is no longer playing, and the last change gets its sheet.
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
  const changes = [["cumbia", "chill"], ["cumbia", "upbeat"], ["lofi", "upbeat"], ["cumbia", "upbeat"]];
  let r = 0;
  const decide = async (input: any) => {
    const [genre, vibe] = changes[Math.min(r++, changes.length - 1)];
    return { ok: true as const, durationMs: 1, decision: { round: input.round, groups: [], scene: input.current_state.scene, music: { ...input.current_state.music, genre, vibe }, screen: "", chat_reply: null } };
  };
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: PORT, roundSeconds: 30, maxPerHour: 60, weather: false, log: () => {}, composer, musicSettings: () => MUSIC_DEFAULTS });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const messages: any[] = [];
  let music: any = null;
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    if (m.type === "round") music = m.music;
    if (m.type === "track_sheet") messages.push({ sheet: m.sheet, music: music && { ...music } });
  });
  await new Promise((resolve) => ws.on("open", resolve));
  try {
    await wait(400); // the first track
    for (let i = 0; i < changes.length; i++) {
      chat.post(`@p${i}`, "otra música");
      controller.runNow();
      await wait(120); // faster than the composer
    }
    await wait(1500);
    const afterRounds = messages.filter((m) => m.music);
    assert.ok(afterRounds.length >= 1, "the last change got a sheet");
    for (const m of afterRounds) assert.ok(sheets.fits(m.sheet, m.music), `sent ${m.sheet.genre}/${m.sheet.vibe} while ${m.music.genre}/${m.music.vibe} played`);
    assert.ok(sheets.fits(afterRounds.at(-1).sheet, { genre: "cumbia", vibe: "upbeat" }));
  } finally {
    ws.close();
    controller.close();
  }
});
