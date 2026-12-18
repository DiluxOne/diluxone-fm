// The bot's vote announcements in the chat (#518): the opening, the reminders and the result, from templates and
// never a Claude call, sharing the bot's limits with its replies.
import test from "node:test";
import assert from "node:assert/strict";
import { BOT_PREFIX } from "../controller/chat.ts";
import { ANNOUNCEMENT_DEFAULTS, Announcer, resultText, voteResult } from "../controller/announcements.ts";
import { SettingsStore } from "../controller/settings.ts";
import { optionLabel } from "../controller/vote-options.ts";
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

// ---- the reminders (C2) -------------------------------------------------------------------------------------

test("C2: with a reminder every 10 min, a vote open for 25 min gets reminders at 10 and 20 min with the live counts", async (t) => {
  const { lines, chat, clock, brainCalls } = await radio(t, { announcements: { reminder: { everyMinutes: 10, lastCallMinutes: 5 } } });
  chat.post("@ana", "1");
  chat.post("@beto", "3");
  chat.post("@caro", "1");
  await clock.advance(10 * MIN + 1_000);
  chat.post("@dani", "2");
  await clock.advance(15 * MIN - 2_000); // up to just before the close at 25 min
  const reminders = lines.filter((l) => l.includes("Faltan"));
  assert.deepEqual(reminders, [
    `${BOT_PREFIX}Faltan 15 min: 1 Cumbia 2 · 2 Rock 0 · 3 Pop 1. Escribí el número`,
    `${BOT_PREFIX}Faltan 5 min: 1 Cumbia 2 · 2 Rock 1 · 3 Pop 1. Escribí el número`,
  ]);
  assert.equal(brainCalls(), 0, "the numbers are read in code and the reminders are templates");
});

test("C2: reminders never every 0 min: with everyMinutes 0 and no last call none goes", async (t) => {
  const { lines, clock } = await radio(t, { announcements: { reminder: { everyMinutes: 0, lastCallMinutes: 0 } } });
  await clock.advance(24 * MIN);
  assert.equal(lines.filter((l) => l.includes("Faltan")).length, 0);
});

// The Announcer alone on a fake clock: what it posts and when, next to the pass replies.
function fakeTimers(start = 0) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((x) => x.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    // Runs every timer due up to `to`, and `at` hooks (a pass reply) at their times, in order.
    run(to: number, at: Record<number, () => void> = {}) {
      const hooks = Object.entries(at).map(([t, fn]) => ({ at: Number(t), fn, id: -1 }));
      for (;;) {
        const next = [...timers, ...hooks].sort((a, b) => a.at - b.at)[0];
        if (!next || next.at > to) break;
        if (next.id === -1) hooks.splice(hooks.indexOf(next as any), 1);
        else timers.splice(timers.indexOf(next as any), 1);
        now = next.at;
        next.fn();
      }
      now = to;
    },
  };
}

function announcerWith(patch: { everyMinutes?: number; lastCallMinutes?: number; remaining?: number } = {}) {
  const timers = fakeTimers();
  const sent: { kind: string; text: string; at: number }[] = [];
  const skipped: { kind: string; reason: string }[] = [];
  const bot: number[] = []; // every bot message's time: replies and announcements
  let remaining = patch.remaining ?? 300;
  const settings = structuredClone(ANNOUNCEMENT_DEFAULTS);
  settings.reminder.everyMinutes = patch.everyMinutes ?? 10;
  settings.reminder.lastCallMinutes = patch.lastCallMinutes ?? 0;
  const counts = { options: [{ n: 1 as const, value: "cumbia", label: "Cumbia", votes: 2 }, { n: 2 as const, value: "rock", label: "Rock", votes: 0 }, { n: 3 as const, value: "pop", label: "Pop", votes: 1 }], genres: [], examples: [] };
  const announcer = new Announcer({
    timers,
    settings: () => settings,
    passMinutes: () => 5,
    lastBotAt: () => (bot.length ? Math.max(...bot) : -Infinity),
    remaining: () => remaining,
    vote: () => counts,
    post: (kind, text) => {
      remaining--;
      bot.push(timers.now());
      sent.push({ kind, text, at: timers.now() });
    },
    skip: (kind, reason) => skipped.push({ kind, reason }),
  });
  const reply = () => {
    remaining--;
    bot.push(timers.now());
  };
  return { timers, announcer, sent, skipped, bot, reply, settings, setRemaining: (n: number) => (remaining = n) };
}

test("C2: a reminder never goes within passMinutes of another bot message: it waits for the gap, or is skipped and counted", async () => {
  const a = announcerWith({ everyMinutes: 10 });
  a.announcer.opened(25 * MIN);
  // A pass reply at 8 min: the reminder due at 10 waits until 13; one at 19 holds the one due at 20 until 24.
  a.timers.run(25 * MIN, { [8 * MIN]: a.reply, [19 * MIN]: a.reply });
  assert.deepEqual(a.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 13], ["reminder", 24]]);
  const times = [...a.bot].sort((x, y) => x - y);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 5 * MIN, `bot messages ${times[i - 1] / MIN} and ${times[i] / MIN} min are too close`);
  assert.deepEqual(a.skipped, []);

  // A reply at 9 min in a vote that closes at 12: the gap ends past the close, so the reminder is skipped, counted.
  const b = announcerWith({ everyMinutes: 10 });
  b.announcer.opened(12 * MIN);
  b.timers.run(12 * MIN, { [9 * MIN]: b.reply });
  assert.deepEqual(b.sent.map((s) => s.kind), ["opening"]);
  assert.deepEqual(b.skipped, [{ kind: "reminder", reason: "spacing" }]);
});

test("C2: the last call goes lastCallMinutes before the close, once, merged with a reminder due at the same time", () => {
  const a = announcerWith({ everyMinutes: 10, lastCallMinutes: 5 });
  a.announcer.opened(25 * MIN);
  a.timers.run(25 * MIN);
  assert.deepEqual(a.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 10], ["reminder", 20]]);
  const b = announcerWith({ everyMinutes: 0, lastCallMinutes: 3 });
  b.announcer.opened(25 * MIN);
  b.timers.run(25 * MIN);
  assert.deepEqual(b.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 22]]);
  assert.equal(b.sent[1].text, "Faltan 3 min: 1 Cumbia 2 · 2 Rock 0 · 3 Pop 1. Escribí el número");
});

test("C2: a new reminder cadence applies to the vote open now; a reminder turned off is skipped and counted", () => {
  const a = announcerWith({ everyMinutes: 10 });
  a.announcer.opened(30 * MIN);
  a.timers.run(11 * MIN);
  a.settings.reminder.everyMinutes = 15;
  a.announcer.reschedule();
  a.timers.run(30 * MIN);
  assert.deepEqual(a.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 10], ["reminder", 15]]);
  a.settings.reminder.enabled = false;
  a.announcer.opened(60 * MIN, true);
  a.timers.run(60 * MIN);
  // The vote opened at 30 min closes at 60: one reminder due (45 min), turned off.
  assert.deepEqual(a.skipped, [{ kind: "reminder", reason: "off" }]);
});

// ---- the result (C3) ----------------------------------------------------------------------------------------

test("C3: when the vote closes with Pop ahead the bot posts the winner, its votes and when it starts, then the next vote's opening", async (t) => {
  const { lines, chat, clock, brainCalls } = await radio(t, { announcements: { reminder: { everyMinutes: 0, lastCallMinutes: 0 } } });
  chat.post("@ana", "3");
  chat.post("@beto", "pop");
  chat.post("@caro", "3");
  chat.post("@dani", "1");
  await clock.advance(25 * MIN + 1_000); // the vote closes at 00:38; the block ends at 00:43
  const after = lines.slice(lines.findIndex((l) => l.includes("Ganó")));
  assert.equal(after[0], `${BOT_PREFIX}Ganó Pop con 3 votos: empieza a las 00:43`);
  assert.match(after[1], /^🤖 .*Arrancó la votación: escribí 1 Cumbia, 2 Rock o 3 Pop\. Cierra en 30 min$/);
  assert.equal(brainCalls(), 0);
});

test("C3: a tie says the tie and what plays", async (t) => {
  const { lines, chat, clock, controller } = await radio(t, { announcements: { reminder: { everyMinutes: 0, lastCallMinutes: 0 } } });
  chat.post("@ana", "2");
  chat.post("@beto", "3");
  await clock.advance(25 * MIN + 1_000);
  const tie = lines.find((l) => l.includes("Empate"));
  assert.ok(tie, "a tie line");
  await clock.advance(5 * MIN); // the boundary: what the vote chose goes on air
  const playing = optionLabel(controller.runner.music.genre);
  assert.equal(tie, `${BOT_PREFIX}Empate en 1 votos: sigue ${playing}, empieza a las 00:43`);
});

test("C3: the result counts a style for its genre, says a tie only when another genre has as many, and is nothing without votes", () => {
  assert.deepEqual(voteResult({ "cumbia/villera": 2, cumbia: 1, pop: 2 }, "cumbia", "Cumbia", 0), { label: "Cumbia", votes: 3, tie: false, startsAt: 0 });
  assert.equal(voteResult({ rock: 2, pop: 2 }, "pop", "Pop", 0)?.tie, true);
  assert.equal(voteResult({}, "pop", "Pop", 0), null);
  const text = resultText(ANNOUNCEMENT_DEFAULTS, { label: "Pop", votes: 3, tie: false, startsAt: Date.UTC(2026, 11, 18, 3, 38) });
  assert.equal(text, "Ganó Pop con 3 votos: empieza a las 00:38");
});

test("C3: the result turned off is not posted, and counted as skipped", () => {
  const a = announcerWith({ everyMinutes: 0 });
  a.settings.result.enabled = false;
  a.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  assert.deepEqual(a.sent, []);
  assert.deepEqual(a.skipped, [{ kind: "result", reason: "off" }]);
});
