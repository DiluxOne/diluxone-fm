// A radio for the music source's tests (#569): the controller with a library of the given genres and vibes (or the
// tracks given), a composer that only counts its calls, a fake clock and a scene socket that keeps every message.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../../controller/chat.ts";
import type { Composer } from "../../controller/composer.ts";
import { startController } from "../../controller/controller.ts";
import type { Library } from "../../controller/library.ts";
import { SettingsStore } from "../../controller/settings.ts";
import { openTestLibrary } from "./library-db.mts";
import { libraryTrack } from "./library-fixtures.mjs";

const require = createRequire(import.meta.url);
const sheets = require("../../scene/sheet.js");

export function fakeClock(start: number) {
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

// `count` approved tracks of each genre in each vibe ("tranqui", "arriba", "de-noche").
export function libraryTracks(genres: string[], vibes: string[], count: number, extra: Record<string, unknown> = {}) {
  return genres.flatMap((g) => vibes.flatMap((v) => Array.from({ length: count }, (_, i) => libraryTrack(`${g}-${v}-${String(i + 1).padStart(2, "0")}`, extra))));
}

type T = { after: (fn: () => void) => void };
export type RadioOptions = {
  tracks?: any[]; // the library's tracks: rows with their files
  settings?: SettingsStore;
  start?: number;
  library?: (dir: string, tracks: any[]) => Promise<Library | undefined>; // the controller's library (a broken one in C7's tests)
  mode?: "development" | "production";
};

export async function sourceRadio(t: T, options: RadioOptions = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-music-source-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tracks = options.tracks ?? libraryTracks(["cumbia", "rock", "pop"], ["arriba", "tranqui"], 15);
  const library = options.library ? await options.library(dir, tracks) : await openTestLibrary(dir, tracks);
  const settings = options.settings ?? new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } });
  const chat = new SimulatedChat();
  const clock = fakeClock(options.start ?? Date.parse("2026-12-19T13:10:00-03:00"));
  const calls: { genre: string; vibe: string; claude: boolean }[] = [];
  let seed = 1;
  const composer: Composer = {
    async compose(music: any, _hint?: string, opts?: { claude?: boolean }) {
      calls.push({ genre: music.genre, vibe: music.vibe, claude: Boolean(opts?.claude) });
      return { sheet: sheets.generate({ genre: music.genre, vibe: music.vibe, bpm: music.bpm, minutes: 3, seed: ++seed }), source: "procedural", durationMs: 1 };
    },
    history: () => [],
  };
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, settings, composer, library, mode: options.mode ?? "production" });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  await new Promise((r) => ws.on("open", r));
  t.after(() => {
    ws.terminate();
    controller.close();
  });
  await new Promise((r) => setTimeout(r, 50));
  const of = (type: string) => messages.filter((m) => m.type === type);
  const lastVote = () => of("vote").at(-1);
  return { controller, chat, clock, settings, messages, calls, dir, library, of, lastVote };
}
