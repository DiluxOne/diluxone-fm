// The bot's vote announcements in the chat (#518): the opening, the reminders and the result, from templates and
// never a Claude call, sharing the bot's limits with its replies.
import test from "node:test";
import assert from "node:assert/strict";
import { BOT_PREFIX } from "../controller/chat.ts";
import { ANNOUNCEMENT_DEFAULTS, Announcer, resultText, voteResult } from "../controller/announcements.ts";
import { SettingsStore } from "../controller/settings.ts";
import { RoundRunner } from "../controller/round.ts";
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

function announcerWith(patch: { everyMinutes?: number; lastCallMinutes?: number; remaining?: number; dayCap?: number; active?: () => boolean; options?: any[] | null } = {}) {
  const timers = fakeTimers();
  const sent: { kind: string; text: string; at: number }[] = [];
  const skipped: { kind: string; reason: string }[] = [];
  const bot: number[] = []; // every bot message's time: replies and announcements
  let remaining = patch.remaining ?? 300;
  const settings = structuredClone(ANNOUNCEMENT_DEFAULTS);
  settings.reminder.everyMinutes = patch.everyMinutes ?? 10;
  settings.reminder.lastCallMinutes = patch.lastCallMinutes ?? 0;
  const three = [{ n: 1 as const, value: "cumbia", label: "Cumbia", votes: 2 }, { n: 2 as const, value: "rock", label: "Rock", votes: 0 }, { n: 3 as const, value: "pop", label: "Pop", votes: 1 }];
  const counts = { options: patch.options === undefined ? three : patch.options, genres: [], examples: ["Cumbia", "Rock", "Pop"] };
  const announcer = new Announcer({
    timers,
    settings: () => settings,
    passMinutes: () => 5,
    lastBotAt: () => (bot.length ? Math.max(...bot) : -Infinity),
    remaining: () => remaining,
    ...(patch.dayCap !== undefined && { dayCap: () => patch.dayCap as number }),
    vote: () => counts,
    post: (kind, text) => {
      remaining--;
      bot.push(timers.now());
      sent.push({ kind, text, at: timers.now() });
    },
    skip: (kind, reason) => skipped.push({ kind, reason }),
    ...(patch.active && { active: patch.active }),
  });
  const reply = () => {
    remaining--;
    bot.push(timers.now());
  };
  return { timers, announcer, sent, skipped, bot, reply, settings, setRemaining: (n: number) => (remaining = n), remaining: () => remaining };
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

test("C2: a reminder never says \"Faltan 0 min\": none is due in the vote's last minute, and one held back past it is skipped", () => {
  // A vote that closes at 25.4 min: the reminder that would be due at 25 is left out.
  const a = announcerWith({ everyMinutes: 5 });
  a.announcer.opened(25.4 * MIN);
  a.timers.run(25.4 * MIN);
  assert.deepEqual(a.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 5], ["reminder", 10], ["reminder", 15], ["reminder", 20]]);
  // A pass reply at 19.5 min holds the reminder due at 20 until 24.5, inside the last minute: skipped, counted.
  const b = announcerWith({ everyMinutes: 10 });
  b.announcer.opened(25 * MIN);
  b.timers.run(25 * MIN, { [19.5 * MIN]: b.reply });
  assert.deepEqual(b.sent.map((s) => [s.kind, s.at / MIN]), [["opening", 0], ["reminder", 10]]);
  assert.deepEqual(b.skipped, [{ kind: "reminder", reason: "spacing" }]);
  for (const s of [...a.sent, ...b.sent]) assert.doesNotMatch(s.text, /Faltan 0 min/);
});

test("C2: a vote opened while Claude is off announces nothing, and its reminders go once Claude is back", () => {
  let on = false;
  const a = announcerWith({ everyMinutes: 5, active: () => on });
  a.announcer.opened(25 * MIN, false, false);
  a.timers.run(7 * MIN);
  assert.deepEqual(a.sent, [], "no opening and no reminder while off");
  assert.deepEqual(a.skipped, [], "nothing counted while off");
  on = true;
  a.timers.run(25 * MIN);
  assert.deepEqual(a.sent.map((s) => [s.kind, s.at / MIN]), [["reminder", 10], ["reminder", 15], ["reminder", 20]]);
});

test("C2: on the radio, Claude switched back on during an open vote brings its reminders back", async (t) => {
  const { lines, clock, settings } = await radio(t, { brain: { enabled: false }, announcements: { reminder: { everyMinutes: 5, lastCallMinutes: 0 } } });
  await clock.advance(6 * MIN);
  assert.deepEqual(lines, [], "nothing while Claude is off");
  settings.update({ brain: { enabled: true } });
  await clock.advance(5 * MIN);
  assert.deepEqual(lines, [`${BOT_PREFIX}Faltan 15 min: 1 Cumbia 0 · 2 Rock 0 · 3 Pop 0. Escribí el número`]);
});

test("C4: each announcement counts on the radio's daily summary as it goes", async (t) => {
  const { UsageLog } = await import("../controller/usage.ts");
  const usage = new UsageLog({ now: () => START });
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, announcements: { reminder: { everyMinutes: 10, lastCallMinutes: 0 } } } });
  const { clock } = await radioWith(t, ["cumbia", "rock", "pop"], settings, { start: START, usage });
  await clock.advance(1_000); // the post goes out through the sink
  assert.deepEqual(usage.today().announcementsSent, { opening: 1, reminder: 0, result: 0 }, "the opening at start, before any pass");
  await clock.advance(10 * MIN + 1_000);
  assert.equal(usage.today().announcementsSent.reminder, 1);
});

// ---- the result (C3) ----------------------------------------------------------------------------------------

test("C2: a closed vote with a single option has nothing to choose: no opening, no reminder, no result, and nothing counted", () => {
  const a = announcerWith({ everyMinutes: 5, lastCallMinutes: 3, options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 2 }] });
  a.announcer.opened(25 * MIN);
  a.timers.run(25 * MIN);
  a.announcer.closed({ label: "Cumbia", votes: 2, tie: false, startsAt: 30 * MIN });
  assert.deepEqual(a.sent, []);
  assert.deepEqual(a.skipped, [], "a vote with nothing to choose is not a skipped announcement");
  // The open vote (no numbered options) is still announced.
  const b = announcerWith({ everyMinutes: 10, options: null });
  b.announcer.opened(25 * MIN);
  b.timers.run(25 * MIN);
  assert.deepEqual(b.sent.map((s) => s.kind), ["opening", "reminder", "reminder"]);
});

test("C2: on a radio whose library plays one genre, the chat gets no opening and no reminders", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, announcements: { reminder: { everyMinutes: 5, lastCallMinutes: 3 } } } });
  const lines: string[] = [];
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const { lastVote, clock, chat } = await radioWith(t, ["cumbia"], settings, { brain, start: START, onReply: (text: string) => lines.push(text) });
  assert.equal(lastVote().options.length, 1, "the closed vote offers its one playable genre");
  chat.post("@ana", "1");
  await clock.advance(31 * MIN); // past the close and into the next vote
  assert.deepEqual(lines.filter((l) => /Arrancó la votación|Faltan|Ganó|Empate/.test(l)), []);
});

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
  assert.equal(tie, `${BOT_PREFIX}Empate en 1 voto: sigue ${playing}, empieza a las 00:43`);
});

test("C3: the result counts a style for its genre, says a tie only when another genre has as many, and is nothing without votes", () => {
  assert.deepEqual(voteResult({ "cumbia/villera": 2, cumbia: 1, pop: 2 }, "cumbia", "Cumbia", 0), { label: "Cumbia", votes: 3, tie: false, startsAt: 0 });
  assert.equal(voteResult({ rock: 2, pop: 2 }, "pop", "Pop", 0)?.tie, true);
  assert.equal(voteResult({}, "pop", "Pop", 0), null);
  const text = resultText(ANNOUNCEMENT_DEFAULTS, { label: "Pop", votes: 3, tie: false, startsAt: Date.UTC(2026, 11, 18, 3, 38) });
  assert.equal(text, "Ganó Pop con 3 votos: empieza a las 00:38");
});

test("C3: one vote reads \"1 voto\", in the result and in the tie, and a template's own wording is kept", () => {
  const at = Date.UTC(2026, 11, 18, 3, 38);
  assert.equal(resultText(ANNOUNCEMENT_DEFAULTS, { label: "Pop", votes: 1, tie: false, startsAt: at }), "Ganó Pop con 1 voto: empieza a las 00:38");
  assert.equal(resultText(ANNOUNCEMENT_DEFAULTS, { label: "Pop", votes: 1, tie: true, startsAt: at }), "Empate en 1 voto: sigue Pop, empieza a las 00:38");
  const custom = { ...ANNOUNCEMENT_DEFAULTS, result: { ...ANNOUNCEMENT_DEFAULTS.result, text: "Ganó {genero} ({votos} Votos), a las {hora}" } };
  assert.equal(resultText(custom, { label: "Pop", votes: 1, tie: false, startsAt: at }), "Ganó Pop (1 Voto), a las 00:38");
  assert.equal(resultText(custom, { label: "Pop", votes: 2, tie: false, startsAt: at }), "Ganó Pop (2 Votos), a las 00:38");
});

test("C3: the result turned off is not posted, and counted as skipped", () => {
  const a = announcerWith({ everyMinutes: 0 });
  a.settings.result.enabled = false;
  a.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  assert.deepEqual(a.sent, []);
  assert.deepEqual(a.skipped, [{ kind: "result", reason: "off" }]);
});

// ---- the reply cap: the result first (C4) ----------------------------------------------------------------------

test("C4: with the day's room short the result goes before the opening and the reminders; what does not fit is skipped and counted", () => {
  // One message left at the close: the result takes it, the next vote's opening is skipped.
  const a = announcerWith({ everyMinutes: 10, remaining: 1 });
  a.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  a.announcer.opened(30 * MIN, true);
  assert.deepEqual(a.sent.map((s) => s.kind), ["result"]);
  assert.deepEqual(a.skipped, [{ kind: "opening", reason: "quota" }]);
  // Two left: the opening goes, the reminders never (each needs room for the opening and the result after it).
  const b = announcerWith({ everyMinutes: 10, remaining: 3 });
  b.announcer.opened(25 * MIN);
  b.timers.run(25 * MIN);
  assert.deepEqual(b.sent.map((s) => s.kind), ["opening"]);
  assert.deepEqual(b.skipped, [{ kind: "reminder", reason: "quota" }, { kind: "reminder", reason: "quota" }]);
  b.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  assert.deepEqual(b.sent.map((s) => s.kind), ["opening", "result"], "the result keeps its room");
});

test("C4: in the radio, a nearly used reply cap posts the opening and then the result, and the pass log counts what was skipped", async (t) => {
  const { lines, chat, clock, controller } = await radio(t, { rounds: { repliesPerDay: 2 } });
  const reports: any[] = [];
  controller.on("report", (r: any) => reports.push(r));
  await clock.advance(21 * MIN);
  chat.post("@ana", "3");
  chat.post("@beto", "3");
  await clock.advance(9 * MIN + 1_000); // the vote closes at 25 min and the pass at 30 reports
  assert.deepEqual(lines.map((l) => l.slice(BOT_PREFIX.length).split(":")[0]), ["Arrancó la votación", "Ganó Pop con 2 votos"]);
  const total = { sent: { opening: 0, reminder: 0, result: 0 }, skipped: { opening: 0, reminder: 0, result: 0 }, reasons: { quota: 0, post: 0, spacing: 0, text: 0, off: 0 } };
  for (const r of reports) {
    if (!r.announcements) continue;
    for (const part of ["sent", "skipped", "reasons"] as const) for (const [k, n] of Object.entries(r.announcements[part])) (total[part] as any)[k] += n;
  }
  assert.deepEqual(total.sent, { opening: 1, reminder: 0, result: 1 });
  assert.deepEqual(total.skipped, { opening: 1, reminder: 2, result: 0 });
  assert.equal(total.reasons.quota, 3);
  // The daily summary adds them up by kind; the pass log has no text of them.
  for (const r of reports) assert.ok(!JSON.stringify(r.announcements ?? {}).includes("Pop"));
});

test("C4: a post YouTube refuses or fails is counted as `post`, not as the day's quota", async (t) => {
  const { chat, clock, controller } = await radio(t);
  const reports: any[] = [];
  controller.on("report", (r: any) => reports.push(r));
  (chat as any).send = () => false; // the sink says it skipped or failed the post (controller/youtube.ts)
  chat.post("@ana", "3");
  await clock.advance(25 * MIN + 1_000); // the vote closes at 25 min: its result does not go out
  await clock.advance(5 * MIN);
  const reasons = { quota: 0, post: 0 };
  for (const r of reports) for (const k of ["quota", "post"] as const) reasons[k] += r.announcements?.reasons?.[k] ?? 0;
  assert.equal(reasons.quota, 0, "the day's cap was never reached");
  assert.ok(reasons.post >= 1, "the failed posts are counted as post");
});

test("C4: a runner with no limiter to ask (no replyRoom) counts a refused announcement as `post`, never as the day's quota", async () => {
  const runner = new RoundRunner({ brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), broadcast: () => {}, reply: () => false });
  assert.equal(await runner.announce("opening", "Arrancó la votación: escribí 1 Cumbia o 2 Pop. Cierra en 25 min"), false);
  const report = await runner.runRound();
  assert.equal(report.announcements?.reasons.post, 1);
  assert.equal(report.announcements?.reasons.quota, 0);
});

test("C4: the daily summary and the stored pass keep the announcements' counts by kind, never their text", async () => {
  const { UsageLog } = await import("../controller/usage.ts");
  const { openTestStorage } = await import("./helpers/pg.mts");
  const usage = new UsageLog({ now: () => START });
  const counts = { sent: { opening: 1, reminder: 2, result: 1 }, skipped: { opening: 1, reminder: 1, result: 0 }, reasons: { quota: 1, post: 0, spacing: 1, text: 0, off: 0 }, text: "Ganó Pop" };
  const report = { at: START, kind: "pass", accepted: [], dropped: [], greetings: [], mode: "normal", skipped: "no-requests", announcements: counts } as any;
  for (const kind of ["opening", "reminder", "reminder", "result"] as const) usage.announcement(START, kind, true);
  for (const kind of ["opening", "reminder"] as const) usage.announcement(START, kind, false);
  const day = usage.today();
  assert.deepEqual(day.announcementsSent, { opening: 1, reminder: 2, result: 1 });
  assert.deepEqual(day.announcementsSkipped, { opening: 1, reminder: 1, result: 0 });
  const storage = await openTestStorage();
  await storage.recordRound(report);
  const [row] = (await storage.rounds({}, START + 1000)).items;
  assert.deepEqual(row.announcements, { sent: counts.sent, skipped: counts.skipped, reasons: counts.reasons });
  assert.ok(!JSON.stringify(row).includes("Ganó"));
  await storage.close();
});

test("C4: the pass's log line carries the announcements' counts, no text", async () => {
  const { logLine } = await import("../controller/controller.ts");
  const announcements = { sent: { opening: 0, reminder: 1, result: 0 }, skipped: { opening: 0, reminder: 1, result: 0 }, reasons: { quota: 0, post: 0, spacing: 1, text: 0, off: 0 } };
  const line = JSON.parse(logLine({ at: START, kind: "pass", accepted: [], dropped: [], greetings: [], mode: "normal", announcements } as any));
  assert.deepEqual(line.announcements, announcements);
  assert.equal(JSON.parse(logLine({ at: START, accepted: [], dropped: [], greetings: [], mode: "normal" } as any)).announcements, undefined);
});

// ---- the YouTube messages' share and the replies' reserve (C4, review of #520) -----------------------------------

test("C4: the day's room is the lower of repliesPerDay and what the YouTube messages' share still pays for", async () => {
  const { QuotaBudget, QUOTA_SHARES, COSTS } = await import("../controller/youtube.ts");
  const { createReplyLimiter } = await import("../controller/reply.ts");
  const budget = new QuotaBudget(10_000, () => START, () => QUOTA_SHARES);
  // 3,000 units at 20 a post: 150 a day, fewer than the 300 replies the cap allows.
  assert.deepEqual(budget.posts(), { left: 150, perDay: 150 });
  budget.spend(COSTS.insert * 140, true);
  assert.deepEqual(budget.posts(), { left: 10, perDay: 150 });
  const sink = { send: () => true, room: () => budget.posts() };
  const limiter = createReplyLimiter(sink, 300, () => START);
  assert.equal(limiter.remaining(), 10, "the share rules, not the cap");
  assert.equal(limiter.dayCap(), 150);
  // A sink that says nothing of its room leaves the cap alone.
  const plain = createReplyLimiter({ send: () => true }, 300, () => START);
  assert.equal(plain.remaining(), 300);
  assert.equal(plain.dayCap(), 300);
});

test("C4: openings and reminders keep half the day's messages for the pass replies; the result still goes", () => {
  // The share pays 150 a day: with 76 left the opening goes, with 75 left (half) no opening nor reminder does.
  const a = announcerWith({ everyMinutes: 10, remaining: 76, dayCap: 150 });
  a.announcer.opened(25 * MIN);
  assert.deepEqual(a.sent.map((s) => s.kind), ["opening"]);
  a.timers.run(25 * MIN);
  assert.deepEqual(a.sent.map((s) => s.kind), ["opening"], "75 left: the reminders keep them for the replies");
  assert.deepEqual(a.skipped, [{ kind: "reminder", reason: "quota" }, { kind: "reminder", reason: "quota" }]);
  a.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  assert.deepEqual(a.sent.map((s) => s.kind), ["opening", "result"], "the result keeps its room");
  // A default day of 30-minute blocks (opening, 3 reminders and the result each) never takes more than half.
  const b = announcerWith({ everyMinutes: 10, lastCallMinutes: 5, remaining: 150, dayCap: 150 });
  for (let block = 0; block < 48; block++) {
    b.announcer.opened(b.timers.now() + 30 * MIN, block > 0);
    b.timers.run(b.timers.now() + 30 * MIN);
    b.announcer.closed({ label: "Pop", votes: 3, tie: false, startsAt: 0 });
  }
  const used = 150 - b.remaining();
  const results = b.sent.filter((s) => s.kind === "result").length;
  assert.ok(used - results <= 75, `openings and reminders took ${used - results} of 150`);
  assert.ok(b.remaining() >= 75 - results, "the replies keep half the day less the results");
});
