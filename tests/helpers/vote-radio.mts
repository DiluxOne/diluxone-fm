// A radio for the closed vote's tests (#486): the controller with a library of the given genres (six approved
// tracks of each in every vibe), a fake clock and a scene socket that keeps every message.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { SimulatedChat, type ChatSink, type ChatSource } from "../../controller/chat.ts";
import { startController } from "../../controller/controller.ts";
import { openTestLibrary } from "./library-db.mts";
import { SettingsStore } from "../../controller/settings.ts";
import type { UsageLog } from "../../controller/usage.ts";
import { libraryTrack } from "./library-fixtures.mjs";
function fakeClock(start: number) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setTimeout(r, 30));
    },
  };
}

// A library with six approved tracks of each genre in each of `vibes` (every vibe by default), or in its own vibes
// when `vibes` maps each genre to them (#605).
async function libraryOf(t: { after: (fn: () => void) => void }, genres: string[], vibes: string[] | Record<string, string[]>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-vote-controller-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vibesOf = (g: string) => (Array.isArray(vibes) ? vibes : vibes[g] || []);
  return openTestLibrary(dir, genres.flatMap((g) => vibesOf(g).flatMap((v) => Array.from({ length: 6 }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
}

// `source`: where the chat comes from (a YouTube client in #587's tests); the simulated chat by default.
// `start`: the fake clock's first time, or the extras (#518): `brain`, the Claude stand-in (one that is never needed by
// default), `start`, `onReply`, every line the bot posts (with its prefix), from the first one, and `usage`, the daily summary.
export type RadioExtra = { brain?: (...args: any[]) => Promise<any>; start?: number; onReply?: (text: string) => void; usage?: UsageLog };
export async function radioWith(
  t: { after: (fn: () => void) => void },
  genres: string[],
  settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } }),
  start: number | RadioExtra = Date.now(),
  vibes: string[] | Record<string, string[]> = ["tranqui", "arriba", "de-noche"],
  source?: ChatSource & ChatSink,
) {
  const extra: RadioExtra = typeof start === "number" ? { start } : start;
  const chat = new SimulatedChat();
  if (extra.onReply) chat.on("reply", (m: { text: string }) => extra.onReply!(m.text));
  const clock = fakeClock(extra.start ?? Date.now());
  const brain = extra.brain || (async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }));
  const controller = await startController({ chat: source ?? chat, sink: source ?? chat, brain, wsPort: 0, weather: false, log: () => {}, clock, settings, library: await libraryOf(t, genres, vibes), ...(extra.usage && { usage: extra.usage }) });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  await new Promise((r) => ws.on("open", r));
  t.after(() => {
    ws.terminate();
    controller.close();
  });
  await new Promise((r) => setTimeout(r, 50));
  const lastVote = () => messages.filter((m) => m.type === "vote").at(-1);
  return { controller, chat, clock, settings, messages, lastVote };
}

