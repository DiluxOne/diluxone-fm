// The bot's vote announcements in the chat (#518): the opening, the reminders and the result, from templates and
// never a Claude call, sharing the bot's limits with its replies.
import test from "node:test";
import assert from "node:assert/strict";
import { BOT_PREFIX } from "../controller/chat.ts";
import { SettingsStore } from "../controller/settings.ts";
import { radioWith } from "./helpers/vote-radio.mts";

const MIN = 60_000;
// 2026-12-18 00:13 in Argentina (UTC−3): the first block ends at 00:43 and its vote closes at 00:38.
const START = Date.UTC(2026, 11, 18, 3, 13);

// A radio with a library of cumbia, rock and pop (the closed vote offers exactly those three), the bot's chat lines
// from its very first one, and how many times Claude was called.
async function radio(t: Parameters<typeof radioWith>[0], patch: Record<string, unknown> = {}) {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, ...patch } });
  let calls = 0;
  const brain = async () => {
    calls++;
    return { ok: false as const, error: "unused", usageLimit: false, durationMs: 0 };
  };
  const lines: string[] = [];
  const r = await radioWith(t, ["cumbia", "rock", "pop"], settings, { brain, start: START, onReply: (text: string) => lines.push(text) });
  return { ...r, lines, brainCalls: () => calls };
}

test("C1: when the vote opens the bot posts its three numbered options and the minutes to the close, from the template, with no Claude call", async (t) => {
  const { lines, brainCalls, lastVote } = await radio(t);
  assert.deepEqual(lastVote().options.map((o: any) => o.label), ["Cumbia", "Rock", "Pop"]);
  assert.deepEqual(lines, [`${BOT_PREFIX}Arrancó la votación: escribí 1 Cumbia, 2 Rock o 3 Pop. Cierra en 25 min`]);
  assert.equal(brainCalls(), 0, "no Claude call for an announcement");
});

test("C1: the opening follows the template in the settings", async (t) => {
  const { lines } = await radio(t, { announcements: { opening: { text: "¡A votar! {opciones}, hasta dentro de {cierra} min" } } });
  assert.deepEqual(lines, [`${BOT_PREFIX}¡A votar! 1 Cumbia, 2 Rock o 3 Pop, hasta dentro de 25 min`]);
});
