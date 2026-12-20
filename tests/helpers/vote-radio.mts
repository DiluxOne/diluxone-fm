// A radio for the closed vote's tests (#486): the controller with a library of the given genres (six approved
// tracks of each in every vibe), a fake clock and a scene socket that keeps every message.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { SimulatedChat } from "../../controller/chat.ts";
import { startController } from "../../controller/controller.ts";
import { Library } from "../../controller/library.ts";
import { SettingsStore } from "../../controller/settings.ts";
import { libraryTrack, writeLibrary } from "./library-fixtures.mjs";
import { fakeClock, TEST_START } from "./fake-clock.mts";

// A library with six approved tracks of each genre in every vibe.
function libraryOf(t: { after: (fn: () => void) => void }, genres: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-vote-controller-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(dir, genres.flatMap((g) => ["tranqui", "arriba", "de-noche"].flatMap((v) => Array.from({ length: 6 }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
  return new Library({ dir });
}

export async function radioWith(t: { after: (fn: () => void) => void }, genres: string[], settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } })) {
  const chat = new SimulatedChat();
  const clock = fakeClock(TEST_START);
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, settings, library: libraryOf(t, genres) });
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

