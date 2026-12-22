import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CHAT_PACES, COSTS, QUOTA_SHARES, QuotaBudget, YouTubeChat, msUntilPacificMidnight, pacificDay } from "../controller/youtube.ts";
import type { ChatMessage } from "../controller/chat.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

type Fake = Awaited<ReturnType<typeof startFakeYouTube>>;

// The YouTube quota as Google charges it (issue #357): every call at its documented cost, kept across restarts
// and on Google's quota day (midnight in Los Angeles).

function chatFor(fake: Fake, extra: Record<string, unknown> = {}) {
  return new YouTubeChat({
    ...fake.credentials,
    apiBase: fake.apiBase,
    tokenUrl: fake.tokenUrl,
    grpcTarget: fake.grpcTarget,
    grpcInsecure: true,
    backoffMs: 20,
    maxBackoffMs: 100,
    idlePollMs: 50,
    streamRetryMs: 300,
    quotaPerDay: 1_000_000,
    paces: { activeMs: 0, quietMs: 0, emptyMs: 0 }, // YouTube's interval rules, not the chat's pace (#513)
    log: () => {},
    ...extra,
  });
}

async function until(check: () => boolean, ms = 5000, what = "", stepMs = 10) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting${what ? `: ${what}` : ""}`);
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

// Waits for a condition, without failing: the assertions after it say what went wrong.
async function settle(check: () => boolean, ms = 3000) {
  await until(check, ms).catch(() => {});
}

test("C1: a day of calls of each kind is counted at Google's documented costs (stream)", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const got: ChatMessage[] = [];
  const chat = chatFor(fake);
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start((m) => got.push(m));
  await until(() => chat.status().state === "live");
  // The broadcast lookup, its video's active chat id, the connection and the first page it pushes.
  let expected = COSTS.broadcasts + COSTS.videos + COSTS.stream + COSTS.streamResponse;
  for (const text of ["uno", "dos", "tres"]) {
    fake.inject("@a", text);
    await settle(() => got.some((m) => m.text === text));
    expected += COSTS.streamResponse; // each message YouTube pushes is a response it charges
  }
  await chat.send("hola");
  expected += COSTS.insert + COSTS.streamResponse; // the reply, and its echo pushed on the stream
  fake.revokeTokens();
  await chat.send("de nuevo");
  // The refused call (401) is charged too, then the retry with a fresh token, then the echo.
  expected += COSTS.insert + COSTS.insert + COSTS.streamResponse;
  await settle(() => chat.status().quota.used === expected && fake.stats().quotaUsed === expected);
  assert.equal(chat.status().quota.used, expected);
  assert.equal(fake.stats().quotaUsed, expected);
  assert.equal(expected, 1 + 1 + 5 + 5 + 15 + 25 + 45);
});

test("C1: list polling, replies and a quotaExceeded answer are counted like Google does", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const chat = chatFor(fake, { transport: "list" });
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  let expected = COSTS.broadcasts + COSTS.videos + COSTS.list;
  await chat.send("hola");
  expected += COSTS.insert;
  fake.revokeTokens();
  await chat.send("otra");
  expected += COSTS.insert * 2;
  // A quotaExceeded answer is not charged.
  fake.fail("quota", 1, "insert");
  await chat.send("sin cuota");
  assert.equal(chat.status().state, "quota-exhausted");
  assert.equal(chat.status().quota.used, expected);
  assert.equal(fake.stats().quotaUsed, expected);
  assert.equal(expected, 1 + 1 + 5 + 20 + 40);
});

test("C1: a stream whose spend would eat the reply reserve gives way to paced list polling", async (t) => {
  // At midnight in Los Angeles, a full day ahead: 300 replies × 20 = 6,000 reserved, 4,000 for reading.
  let now = Date.parse("2026-10-24T07:00:00Z");
  const budget = new QuotaBudget(10_000, () => now);
  assert.equal(budget.streamFits(300), true);
  budget.spend(COSTS.stream + COSTS.streamResponse, false, true);
  now += 10 * 60_000;
  assert.equal(budget.streamFits(300), true, "10 units in 10 minutes fits the day");
  budget.spend(40 * COSTS.streamResponse, false, true); // 210 units in 10 minutes: ~30,000 by the reset
  assert.equal(budget.streamFits(300), false);
  now += 24 * 3600_000; // the next Pacific day starts over
  assert.equal(budget.streamFits(300), true);

  // The client closes the stream and polls with list instead.
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20, quotaPerDay: 10_000 });
  const got: ChatMessage[] = [];
  // 9,980 reserved (a pass a millisecond long: the whole cap is still possible before the reset): 20 left to read,
  // with no margin and a messages' share as large as that reserve (#513).
  const chat = chatFor(fake, { quotaPerDay: 10_000, replyReserve: 499, passMs: 1, quotaShares: { marginUnits: 0, messagesUnits: 9_980 } });
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start((m) => got.push(m));
  await settle(() => chat.status().transport === "list" && chat.status().state === "live");
  assert.equal(chat.status().transport, "list");
  await settle(() => fake.stats().streams === 0); // the cancel reaches the server
  assert.equal(fake.stats().streams, 0);
});

// Issue #513: 4.5 h before midnight in Los Angeles (PST, UTC−8) on 2026-12-18, the day Dilo's vote took minutes.
const FOUR_AND_A_HALF_HOURS_LEFT = "2026-12-19T03:30:00.000Z";
const PASS_MS = 5 * 60_000;
// No margin and a messages' share exactly the 54 replies' reserve: reading's free units are what C1 and C2 count
// (C4's shares, the defaults, are tested on their own below).
const RESERVE_SHARES = { marginUnits: 0, messagesUnits: 1_080 };

test("C1 (#513): the reply reserve counts only the replies still possible before the reset", () => {
  const now = Date.parse(FOUR_AND_A_HALF_HOURS_LEFT);
  const budget = new QuotaBudget(10_000, () => now, () => RESERVE_SHARES);
  budget.spend(3_294); // 6,706 units left, no reply sent
  assert.equal(budget.remaining(), 6_706);
  // 4.5 h / 5 min = 54 passes, one reply each at most: 54 × 20 = 1,080 reserved (not 300 × 20 = 6,000), so the
  // other 5,626 units read: 1,125 list calls over the 16,200 s left, one every 14.4 s.
  assert.equal(budget.pollDelay(0, 300, PASS_MS), 14_400);
  assert.equal(budget.replyReserveUnits(300, PASS_MS), 54 * COSTS.insert);
  assert.equal(budget.replyReserveUnits(300, PASS_MS), 1_080);
  assert.equal(budget.streamFits(300, PASS_MS), true);

  // A cap lower than the passes left wins: 10 replies × 20.
  assert.equal(budget.replyReserveUnits(10, PASS_MS), 10 * COSTS.insert);
  // The replies already sent today are subtracted, from the cap and from nothing else.
  budget.spend(COSTS.insert, true);
  budget.spend(COSTS.insert, true);
  budget.spend(COSTS.insert, true);
  assert.equal(budget.replyReserveUnits(10, PASS_MS), 7 * COSTS.insert);
  assert.equal(budget.replyReserveUnits(300, PASS_MS), 54 * COSTS.insert);
  assert.equal(budget.replyReserveUnits(2, PASS_MS), 0, "never below zero");
  // The pass length comes from the settings: a 10-minute pass leaves 27 replies possible.
  assert.equal(budget.replyReserveUnits(300, 10 * 60_000), 27 * COSTS.insert);
  // A partial pass still counts: 4.5 h + 1 s is 55 passes.
  const later = new QuotaBudget(10_000, () => now - 1000, () => RESERVE_SHARES);
  assert.equal(later.replyReserveUnits(300, PASS_MS), 55 * COSTS.insert);
});

function tempCache(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-yt-quota-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "youtube-chat.json");
}

test("C2: a restart while the broadcast is live reuses the saved chat id and continues the day's count", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const cacheFile = tempCache(t);
  const first = chatFor(fake, { cacheFile });
  const second = chatFor(fake, { cacheFile });
  t.after(async () => {
    first.stop();
    second.stop();
    await fake.close();
  });
  first.start(() => {});
  await until(() => first.status().state === "live");
  await first.send("hola");
  await settle(() => first.status().quota.used === fake.stats().quotaUsed);
  first.stop(); // fm-round restarts (a deploy, a recovery)
  const before = first.status().quota.used;
  assert.equal(before, COSTS.broadcasts + COSTS.videos + COSTS.stream + COSTS.streamResponse + COSTS.insert + COSTS.streamResponse);

  second.start(() => {});
  await settle(() => second.status().state === "live");
  assert.equal(second.status().state, "live");
  assert.equal(second.status().liveChatId, first.status().liveChatId);
  assert.equal(fake.stats().calls.broadcasts, 1, "no broadcast lookup on the restart");
  // The count goes on from the cache: the check of the cached chat id against the video's active one, the new
  // connection and its first page on top of the saved figure.
  await settle(() => second.status().quota.used === fake.stats().quotaUsed);
  assert.equal(second.status().quota.used, before + COSTS.videos + COSTS.stream + COSTS.streamResponse);
  assert.equal(second.status().quota.used, fake.stats().quotaUsed);
});

test("C2: a count saved on another Pacific day starts over; an ended chat drops the id but keeps the count", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const cacheFile = tempCache(t);
  const now = Date.now();
  const saved = { liveChatId: fake.stats().liveChatId, botChannel: fake.botChannel, videoId: `broadcast-${fake.stats().broadcast}`, savedAt: new Date(now).toISOString() };
  fs.writeFileSync(cacheFile, JSON.stringify({ ...saved, quota: { day: pacificDay(now - 2 * 86_400_000), used: 9000, replies: 3, exhaustedUntil: null } }));
  const chat = chatFor(fake, { cacheFile });
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await settle(() => chat.status().state === "live");
  assert.equal(chat.status().quota.used, COSTS.videos + COSTS.stream + COSTS.streamResponse);
  assert.equal(chat.status().quota.day, pacificDay(now));

  // The broadcast ends: the chat id is forgotten, the day's count is not.
  fake.endBroadcast();
  await settle(() => chat.status().state === "waiting-broadcast");
  assert.ok(fs.existsSync(cacheFile), "the cache keeps the day's count");
  const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  assert.equal(cached.liveChatId, undefined);
  assert.equal(cached.quota.day, pacificDay(now));
  assert.ok(cached.quota.used >= COSTS.stream + COSTS.streamResponse);
});

// A clock that stands still until the test moves it (issue #361). The client's timers go through it: the short
// ones (its own backoff, retries and `schedule(0)`, under a second) run on the next macrotask without moving the
// clock; the longer ones (the quota back-off) wait until `advance` reaches their due time. No wait depends on the
// wall clock passing midnight in Los Angeles, however slow the runner is.
const SHORT_MS = 1000;
function manualClock(start: string) {
  let at = Date.parse(start);
  let seq = 0;
  const held = new Map<number, { due: number; fn: () => void }>();
  const quick = new Map<number, ReturnType<typeof setImmediate>>();
  return {
    now: () => at,
    setTimer(fn: () => void, ms = 0) {
      const id = ++seq;
      if (ms < SHORT_MS) {
        quick.set(id, setImmediate(() => {
          quick.delete(id);
          fn();
        }));
      } else held.set(id, { due: at + ms, fn });
      return id;
    },
    clearTimer(id: unknown) {
      if (typeof id !== "number") return;
      held.delete(id);
      const q = quick.get(id);
      if (q) clearImmediate(q);
      quick.delete(id);
    },
    held: () => held.size,
    // When the next held timer is due, or null with none held.
    nextDue: () => (held.size ? Math.min(...[...held.values()].map((h) => h.due)) : null),
    advance(ms: number) {
      at += ms;
      for (const [id, timer] of [...held].sort((a, b) => a[1].due - b[1].due)) {
        if (timer.due > at) continue;
        held.delete(id);
        timer.fn();
      }
    },
  };
}

// Two seconds before midnight in Los Angeles (PDT, UTC−7) on 2026-10-24: the chat runs out of quota, the clock
// passes midnight and the chat resumes on the new day.
async function midnightResume(fake: Fake) {
  const clock = manualClock("2026-10-25T06:59:58.000Z");
  const got: ChatMessage[] = [];
  const chat = chatFor(fake, { now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, resetMarginMs: 0 });
  try {
    chat.start((m) => got.push(m));
    await until(() => chat.status().state === "live", 5000, "live");
    fake.fail("quota", 1, "stream-open");
    fake.dropStreams();
    await until(() => chat.status().state === "quota-exhausted", 5000, "quota-exhausted");
    const exhausted = chat.status();
    assert.equal(exhausted.quota.day, "2026-10-24");
    assert.ok(exhausted.quota.used > 0);
    assert.equal(exhausted.quota.exhaustedUntil, Date.parse("2026-10-25T07:00:00.000Z"));
    assert.equal(exhausted.quota.resetAt, Date.parse("2026-10-25T07:00:00.000Z"));
    assert.equal(clock.held(), 1, "the back-off waits on the test's clock, not on a real timer");

    // Midnight passes: nobody touches anything but the clock.
    clock.advance(1999);
    assert.equal(chat.status().state, "quota-exhausted", "a millisecond before midnight the back-off holds");
    clock.advance(1);
    await until(() => chat.status().state === "live", 5000, "live after midnight");
    const resumed = chat.status();
    assert.equal(resumed.quota.day, "2026-10-25");
    assert.equal(resumed.quota.used, COSTS.stream + COSTS.streamResponse, "the new day counts only its own calls");
    assert.equal(resumed.quota.exhaustedUntil, null);
    fake.inject("@a", "volvió el chat");
    await until(() => got.length === 1, 5000, "the message after the resume");
    assert.deepEqual(got.map((m) => m.text), ["volvió el chat"]);
  } finally {
    chat.stop();
  }
}

test("C3: at midnight in Los Angeles the counter resets, the quotaExceeded back-off ends and the chat resumes", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000, quotaPerDay: 1_000_000 });
  t.after(() => fake.close());
  await midnightResume(fake);
});

test("C1 (#361): the midnight resume passes 200 times in a row", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000, quotaPerDay: 1_000_000 });
  t.after(() => fake.close());
  for (let run = 1; run <= 200; run++) {
    // Rethrow the same error, its message prefixed with the run: an
    // assertion stays an AssertionError (a plain Error here reads as a
    // test that broke, not one that failed an assertion).
    await midnightResume(fake).catch((err) => {
      err.message = `run ${run} of 200: ${err.message}`;
      throw err;
    });
  }
});

// A chat restored from the cache file 4.5 h before the reset, with `used` units of the day already spent.
function restoredChat(t: { after: (fn: () => void) => void }, fake: Fake, used: number, extra: Record<string, unknown> = {}, saved: Record<string, unknown> = {}) {
  const cacheFile = tempCache(t);
  const clock = manualClock(FOUR_AND_A_HALF_HOURS_LEFT);
  const day = pacificDay(clock.now());
  assert.equal(day, "2026-12-18");
  fs.writeFileSync(cacheFile, JSON.stringify({ liveChatId: fake.stats().liveChatId, botChannel: fake.botChannel, videoId: `broadcast-${fake.stats().broadcast}`, savedAt: new Date(clock.now()).toISOString(), quota: { day, used, replies: 0, exhaustedUntil: null, ...saved } }));
  const chat = chatFor(fake, { now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, cacheFile, quotaPerDay: 10_000, replyReserve: 300, passMs: PASS_MS, quotaShares: RESERVE_SHARES, ...extra });
  t.after(() => chat.stop());
  return { chat, clock, cacheFile };
}

test("C2 (#513): with 6,706 units left and 4.5 h to the reset, the chat reads with the stream", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  const { chat } = restoredChat(t, fake, 3_294);
  const got: ChatMessage[] = [];
  chat.start((m) => got.push(m));
  await until(() => chat.status().state === "live", 5000, "live");
  assert.equal(chat.status().quota.used, 3_294 + COSTS.videos + COSTS.stream + COSTS.streamResponse);
  // Six votes in the stream's first 10 minutes: 40 units, ~1,080 by the reset. That fits the 5,600 units free
  // after the 54 replies still possible, where the whole day's 300 (6,000 units) left 700 and sent it to list.
  for (let i = 1; i <= 6; i++) {
    fake.inject(`@viewer${i}`, "quiero pop");
    await settle(() => got.length === i);
  }
  assert.equal(chat.status().transport, "stream");
  assert.equal(got.length, 6, "every vote arrived");
  assert.equal(fake.stats().streams, 1, "one stream open on the fake server");
  assert.equal(fake.stats().calls.list, 0, "no list polling");
});

test("C2 (#513): after the stream did not fit, it reopens on the re-check once it fits", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  // 2,000 units left: after the 1,080 reserved, ~900 to read; a burst of votes makes the stream's rate too high.
  const { chat, clock } = restoredChat(t, fake, 8_000);
  const got: ChatMessage[] = [];
  chat.start((m) => got.push(m));
  await settle(() => chat.status().state === "live");
  for (let i = 1; i <= 6; i++) {
    fake.inject(`@viewer${i}`, "quiero pop");
    // The burst may close the stream before its last vote arrives: that vote comes later, by list.
    await settle(() => got.length === i || chat.status().transport === "list");
  }
  await settle(() => chat.status().transport === "list" && fake.stats().streams === 0);
  assert.equal(chat.status().transport, "list", "the burst sends it to list polling");
  assert.equal(fake.stats().streams, 0);

  // 14 minutes later it still polls with list: the re-check is not due yet.
  const lists = fake.stats().calls.list;
  clock.advance(14 * 60_000);
  await settle(() => fake.stats().calls.list > lists);
  assert.equal(chat.status().transport, "list");
  assert.equal(fake.stats().streams, 0);

  // At 15 minutes the re-check finds the stream fits again (its rate over 15 minutes, 51 passes left): it reopens,
  // instead of waiting for Google's reset 4 h later.
  clock.advance(60_000);
  await settle(() => chat.status().transport === "stream" && fake.stats().streams === 1);
  assert.equal(chat.status().transport, "stream");
  assert.equal(fake.stats().streams, 1);
  fake.inject("@viewer7", "quiero cumbia");
  await settle(() => got.length === 7);
  assert.equal(got.at(-1)?.text, "quiero cumbia");
});

test("C3 (#513): a second switch to list never shows the first list's interval before its own first poll", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  // What Inicio would read at the moment each switch to list polling is logged.
  const atSwitch: Array<ReturnType<YouTubeChat["status"]>["reading"]> = [];
  let chat: YouTubeChat | null = null;
  const log = (line: string) => {
    if (chat && /list polling for/.test(line)) atSwitch.push(chat.status().reading);
  };
  const made = restoredChat(t, fake, 8_000, { log });
  chat = made.chat;
  const { clock } = made;
  const got: ChatMessage[] = [];
  chat.start((m) => got.push(m));
  await settle(() => chat!.status().state === "live");
  for (let i = 1; i <= 6; i++) {
    fake.inject(`@viewer${i}`, "quiero pop");
    await settle(() => got.length === i || chat!.status().transport === "list");
  }
  await settle(() => chat!.status().transport === "list" && chat!.status().reading?.everyMs != null);
  assert.equal(atSwitch.length, 1);
  // The stream comes back at the re-check, then a second burst sends it to list again.
  clock.advance(15 * 60_000);
  await settle(() => chat!.status().transport === "stream");
  // The burst's last vote may come only now, if the first stream closed before delivering it: a vote 15 minutes
  // late would make the pace "active" by chance. A new message, after the whole burst, makes it so for sure.
  await until(() => got.length === 6, 5000, "the first burst's six votes");
  fake.inject("@viewer7", "quiero cumbia");
  await until(() => got.length === 7, 5000, "the new vote over the reopened stream");
  assert.deepEqual(chat.status().reading, { transport: "stream", everyMs: null, reason: null, pace: "active" });
  for (let i = 8; i <= 40 && atSwitch.length < 2; i++) {
    fake.inject(`@viewer${i}`, "quiero cumbia");
    await settle(() => got.length === i || atSwitch.length >= 2);
  }
  assert.equal(atSwitch.length, 2, "the second burst sends it to list polling again");
  assert.deepEqual(atSwitch[1], { transport: "list", everyMs: null, reason: "quota", pace: "active" }, "no interval until the new list's first poll");
});

test("C3: a restart during the back-off waits for the reset without calling YouTube, then resumes", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  t.after(() => fake.close());
  const cacheFile = tempCache(t);
  const clock = manualClock("2026-10-25T06:59:59.000Z");
  const midnight = Date.parse("2026-10-25T07:00:00.000Z");
  fs.writeFileSync(cacheFile, JSON.stringify({ liveChatId: fake.stats().liveChatId, botChannel: fake.botChannel, videoId: `broadcast-${fake.stats().broadcast}`, savedAt: new Date(clock.now()).toISOString(), quota: { day: "2026-10-24", used: 10_000, replies: 12, exhaustedUntil: midnight } }));
  const chat = chatFor(fake, { now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, cacheFile, resetMarginMs: 0 });
  t.after(() => chat.stop());
  chat.start(() => {});
  assert.equal(chat.status().state, "quota-exhausted");
  assert.equal(chat.status().quota.used, 10_000);
  assert.equal(chat.status().nextPollAt, midnight);
  assert.equal(clock.held(), 1, "the back-off waits on the test's clock, not on a real timer");
  await new Promise((r) => setTimeout(r, 200));
  const calls = fake.stats().calls;
  assert.equal(calls.token + calls.broadcasts + calls.stream + calls.list, 0, "no call while the quota is out");
  clock.advance(1000); // midnight in Los Angeles
  await until(() => chat.status().state === "live", 5000, "live after midnight");
  assert.equal(chat.status().quota.day, "2026-10-25");
  assert.equal(fake.stats().calls.broadcasts, 0, "the saved chat id is reused");
});

// The broadcast recovery's calls (issue #412), at Google's documented costs, in the same budget.
test("C1: the broadcast recovery's calls have their costs", () => {
  const costs = COSTS as Record<string, number>;
  assert.equal(costs.liveStreams, 1, "liveStreams.list");
  assert.equal(costs.broadcastInsert, 50, "liveBroadcasts.insert");
  assert.equal(costs.bind, 50, "liveBroadcasts.bind");
  assert.equal(costs.videoUpdate, 50, "videos.update");
  assert.equal(costs.transition, 50, "liveBroadcasts.transition");
});

// What Administración > Inicio reads (issue #513): how the chat is read, how often and why, counts and enums only.
test("C3 (#513): the status says the chat is read by list every N s because of the quota, or by the stream", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  // 1,088 units left 4.5 h before the reset: after the 54 replies' 1,080, too little to open the stream: list by quota.
  const tight = restoredChat(t, fake, 8_912);
  tight.chat.start(() => {});
  await settle(() => tight.chat.status().state === "live" && tight.chat.status().reading?.everyMs != null);
  const reading = tight.chat.status().reading;
  assert.ok(reading, "the status says how the chat is read");
  assert.equal(reading.transport, "list");
  assert.equal(reading.reason, "quota");
  assert.equal(typeof reading.everyMs, "number");
  assert.ok(reading.everyMs! >= 1000, `every ${reading.everyMs} ms`);
  assert.deepEqual(Object.keys(reading).sort(), ["everyMs", "pace", "reason", "transport"]);
  tight.chat.stop();

  const roomy = restoredChat(t, fake, 0);
  roomy.chat.start(() => {});
  await settle(() => roomy.chat.status().state === "live");
  assert.deepEqual(roomy.chat.status().reading, { transport: "stream", everyMs: null, reason: null, pace: "quiet" });
  roomy.chat.stop();

  const configured = chatFor(fake, { transport: "list" });
  t.after(() => configured.stop());
  configured.start(() => {});
  await settle(() => configured.status().state === "live");
  assert.equal(configured.status().reading?.reason, "configured");
  assert.equal(configured.status().reading?.transport, "list");
});

// ---- C4 (#513): the day's shares ----------------------------------------------------------------------------

// Midnight in Los Angeles (PST, UTC−8) on 2026-12-19: a whole quota day ahead.
const MIDNIGHT_LA = "2026-12-19T08:00:00.000Z";

test("C4 (#513): reading never spends the messages' share or the margin, and the replies never spend reading's", () => {
  let now = Date.parse(MIDNIGHT_LA);
  const budget = new QuotaBudget(10_000, () => now);
  // The defaults: a margin of 1,000 nobody spends, 3,000 for the messages, reading the rest.
  assert.deepEqual(QUOTA_SHARES, { marginUnits: 1_000, messagesUnits: 3_000 });
  assert.deepEqual(budget.limits(), { margin: 1_000, messages: 3_000, reading: 6_000 });
  const day = msUntilPacificMidnight(now);
  // A full share paces at its pace (90 s quiet: 960 calls, 4,800 units, fit the 6,000 with room to spare).
  assert.equal(budget.pollDelay(1000, 300, PASS_MS, 90_000, 90_000), 90_000);
  assert.equal(budget.pollDelay(1000, 300, PASS_MS, 20_000, 90_000), 20_000, "a vote's burst reads every 20 s while there is spare");

  // Reading close to its limit slows down: 10 units left are two list calls for the rest of the day, whatever the pace.
  budget.spend(5_990);
  assert.equal(budget.readingLeft(), 10);
  assert.equal(budget.pollDelay(1000, 300, PASS_MS, 20_000, 90_000), Math.ceil(day / 2));
  assert.equal(budget.streamFits(300, PASS_MS), true, "10 free units still open a stream");
  budget.spend(COSTS.list);
  assert.equal(budget.streamFits(300, PASS_MS), false, "5 do not");
  budget.spend(COSTS.list);
  // At its limit it waits for the reset, with 4,000 units still unspent: the messages' share and the margin.
  assert.equal(budget.readingLeft(), 0);
  assert.equal(budget.remaining(), 4_000);
  assert.equal(budget.pollDelay(1000, 300, PASS_MS, 20_000, 90_000), day);
  assert.equal(budget.streamFits(300, PASS_MS), false);
  // The replies go on out of their own share, all of it, and never into the margin.
  assert.equal(budget.canReply(), true);
  for (let i = 0; i < 150; i++) budget.spend(COSTS.insert, true);
  assert.equal(budget.messagesLeft(), 0);
  assert.equal(budget.canReply(), false);
  assert.equal(budget.snapshot().used, 9_000, "the day's spend never passes 10,000 − the margin");
  assert.deepEqual(budget.snapshot().shares, { margin: 1_000, messages: { limit: 3_000, used: 3_000 }, reading: { limit: 6_000, used: 6_000 } });

  // The other way round: the messages' share spent, reading keeps its whole share and its pace.
  now += 24 * 3600_000;
  for (let i = 0; i < 150; i++) budget.spend(COSTS.insert, true);
  assert.equal(budget.canReply(), false);
  assert.equal(budget.readingLeft(), 6_000);
  assert.equal(budget.pollDelay(1000, 300, PASS_MS, 90_000, 90_000), 90_000);
  // A refused insert (a 401) is the messages' too: it never eats reading's share.
  const refused = new QuotaBudget(10_000, () => now);
  refused.spend(COSTS.insert, false, false, "messages");
  assert.equal(refused.readingLeft(), 6_000);
  assert.equal(refused.messagesLeft(), 2_980);

  // The shares come from the settings, live; never more than the day holds.
  let shares = { marginUnits: 500, messagesUnits: 2_000 };
  const live = new QuotaBudget(10_000, () => now, () => shares);
  assert.deepEqual(live.limits(), { margin: 500, messages: 2_000, reading: 7_500 });
  shares = { marginUnits: 2_000, messagesUnits: 1_000 };
  assert.deepEqual(live.limits(), { margin: 2_000, messages: 1_000, reading: 7_000 });
  assert.deepEqual(new QuotaBudget(30, () => now).limits(), { margin: 30, messages: 0, reading: 0 });
  // A count saved before the split: the replies are the messages', the rest reading's.
  const restored = new QuotaBudget(10_000, () => now);
  restored.restore({ day: pacificDay(now), used: 1_000, replies: 10, exhaustedUntil: null });
  assert.deepEqual(restored.snapshot().shares.messages, { limit: 3_000, used: 200 });
  assert.equal(restored.readingLeft(), 5_200);
});

test("C4 (#513): the chat stops reading at its share while it still replies, and stops replying at theirs while it reads", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  // Reading's 6,000 spent: no reading call (not even the chat id check), the state says so, the reply still goes out.
  const spent = restoredChat(t, fake, 6_000, { quotaShares: QUOTA_SHARES });
  spent.chat.start(() => {});
  await settle(() => spent.chat.status().state === "quota-exhausted");
  assert.equal(spent.chat.status().state, "quota-exhausted");
  assert.equal(spent.chat.status().lastError, "readingShareSpent");
  assert.equal(spent.chat.status().quota.used, 6_000, "no reading call was made");
  assert.equal(fake.stats().calls.list + fake.stats().calls.stream + fake.stats().calls.videos, 0);
  assert.equal(await spent.chat.send("hola"), true, "the messages' share still pays the reply");
  assert.equal(fake.stats().posts, 1);
  assert.deepEqual(spent.chat.status().quota.shares.messages, { limit: 3_000, used: COSTS.insert });
  spent.chat.stop();

  // The messages' 3,000 spent: the reply is skipped, reading goes on.
  const posts = fake.stats().posts;
  const muted = restoredChat(t, fake, 3_000, { quotaShares: QUOTA_SHARES }, { replies: 150, messagesUsed: 3_000 });
  const got: ChatMessage[] = [];
  muted.chat.start((m) => got.push(m));
  await settle(() => muted.chat.status().state === "live");
  assert.equal(muted.chat.status().state, "live");
  assert.equal(await muted.chat.send("chau"), false);
  assert.equal(fake.stats().posts, posts, "nothing posted");
  fake.inject("@viewer", "quiero cumbia");
  await settle(() => got.length === 1);
  assert.equal(got.length, 1, "reading goes on");
});

// ---- C6 (#513): reading paces by how the chat is -------------------------------------------------------------

// Bounded (#513): a stall fails here in a minute, with where the day stood, never runs the unit job to its 30-minute limit.
test("C6 (#513): over a simulated day, a quiet chat, a vote's burst and nobody watching each read at their pace, within reading's share", { timeout: 60_000 }, async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  const clock = manualClock(MIDNIGHT_LA);
  const chat = chatFor(fake, { transport: "list", now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, quotaPerDay: 10_000, replyReserve: 300, passMs: PASS_MS, paces: CHAT_PACES, quotaShares: QUOTA_SHARES });
  t.after(() => chat.stop());
  assert.deepEqual(CHAT_PACES, { activeMs: 20_000, quietMs: 90_000, emptyMs: 300_000 });
  const start = clock.now();
  const HOUR = 3600_000;
  // 0–6 h a quiet chat (one viewer); 6–9 h a vote with a message every 20 s; 9–24 h nobody watching.
  const phase = (at: number) => (at - start < 6 * HOUR ? "quiet" : at - start < 9 * HOUR ? "active" : "empty");
  const polls: { at: number; phase: string; pace: string }[] = [];
  chat.start(() => {});
  await until(() => chat.status().state === "live" && clock.held() === 2, 5000, "live, with its read and check timers held");
  let lastInject = 0;
  let viewersSet = false;
  let steps = 0;
  while (clock.now() - start < 24 * HOUR - 10 * 60_000) {
    // The day takes about 1,400 steps; a clock that stops moving forward fails here instead of looping for ever.
    assert.ok(++steps <= 20_000, `the simulated day stalled at ${new Date(clock.now()).toISOString()} after ${steps} steps`);
    const held = clock.held();
    const lists = fake.stats().calls.list;
    // Straight to what happens next (a timer due, the vote's next message or a phase's start), never second by
    // second: 86,400 empty steps made this test slow on a loaded runner (#513).
    const at = clock.now();
    const nextInject = phase(at) === "active" ? lastInject + 20_000 : Infinity;
    const boundaries = [start + 6 * HOUR, start + 9 * HOUR].filter((b) => b > at);
    const target = Math.min(clock.nextDue() ?? Infinity, nextInject, ...boundaries, start + 24 * HOUR);
    clock.advance(Math.max(1, target - at));
    // Checked every millisecond: a 10 ms wait after each of the day's ~800 polls added up to seconds.
    await until(() => clock.held() === held, 5000, `the timers re-armed at ${new Date(clock.now()).toISOString()}`, 1);
    const now = clock.now();
    if (fake.stats().calls.list > lists) polls.push({ at: now, phase: phase(now), pace: chat.status().reading.pace });
    if (phase(now) === "active" && now - lastInject >= 20_000) {
      fake.inject(`@viewer${now}`, "quiero cumbia");
      lastInject = now;
    }
    if (phase(now) === "empty" && !viewersSet) {
      fake.setViewers(0);
      viewersSet = true;
    }
  }
  // Each wait as the poll that chose it saw the chat, within one phase.
  const gaps = polls.slice(0, -1).map((p, i) => ({ ...p, gap: polls[i + 1].at - p.at, next: polls[i + 1].phase }));
  const steady = (name: string, pace: string) => gaps.filter((g) => g.phase === name && g.next === name && g.pace === pace).map((g) => g.gap);
  // Never faster than YouTube's pollingIntervalMillis.
  assert.ok(polls.slice(1).every((p, i) => p.at - polls[i].at >= 1000));
  // A quiet chat: every 90 s.
  const quiet = steady("quiet", "quiet");
  assert.ok(quiet.length > 200, `${quiet.length} quiet polls`);
  assert.ok(quiet.every((g) => g === 90_000), `quiet gaps ${[...new Set(quiet)]}`);
  // The vote's burst: every 20 s while reading has units to spare over the rest of the day, then slower, never past its share.
  const active = steady("active", "active");
  assert.ok(active.length > 100, `${active.length} active polls`);
  assert.equal(active.slice(0, 100).filter((g) => g === 20_000).length, 100, `active gaps ${active.slice(0, 100)}`);
  assert.ok(active.every((g) => g >= 20_000));
  assert.ok(active.some((g) => g > 20_000), "with the spare spent, the burst slows down");
  // Nobody watching: every 5 minutes, once the viewers are read again.
  const empty = steady("empty", "empty");
  assert.ok(empty.length > 100, `${empty.length} empty polls`);
  assert.ok(empty.every((g) => g === 300_000), `empty gaps ${[...new Set(empty)]}`);
  // The day's reading stays within its share, and the day's spend within 10,000 − the margin.
  const shares = chat.status().quota.shares;
  assert.ok(shares.reading.used <= shares.reading.limit, `reading spent ${shares.reading.used} of ${shares.reading.limit}`);
  assert.ok(chat.status().quota.used <= 9_000);
  assert.equal(shares.messages.used, 0);
});

test("C6 (#513): the stream or the list, whichever costs less at the chat's pace, on what the stream really spent while open", () => {
  let now = Date.parse(MIDNIGHT_LA);
  const budget = new QuotaBudget(10_000, () => now);
  assert.equal(budget.streamCheaper(90_000), true, "not measured yet: the stream");
  budget.streamOpened();
  budget.spend(COSTS.stream + COSTS.streamResponse, false, true);
  now += 10 * 60_000;
  // 10 units in 10 open minutes against a list call every 90 s (33 units in 10 minutes): the stream.
  assert.equal(budget.streamCheaper(90_000), true);
  budget.spend(8 * COSTS.streamResponse, false, true); // 50 units in 10 minutes
  assert.equal(budget.streamCheaper(90_000), false, "a quiet chat's list costs less");
  assert.equal(budget.streamCheaper(20_000), true, "a vote's list every 20 s (150 units) costs more");
  // The time it is closed does not make it look cheaper: only the open time counts.
  budget.streamClosed();
  now += 3600_000;
  assert.equal(budget.streamCheaper(90_000), false);
  budget.streamOpened();
  now += 20 * 60_000; // 30 open minutes, still 50 units: 17 in 10 minutes
  assert.equal(budget.streamCheaper(90_000), true);
});

test("C6 (#513): a stream that costs more than the list at the chat's pace gives way to the list, and Inicio's reading says why", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  const { chat, clock } = restoredChat(t, fake, 0, { quotaShares: QUOTA_SHARES, paces: CHAT_PACES });
  const got: ChatMessage[] = [];
  chat.start((m) => got.push(m));
  await settle(() => chat.status().state === "live" && chat.status().transport === "stream");
  assert.equal(chat.status().transport, "stream");
  // 32 messages, then 10 open minutes: 175 units, more than a list call every 20 s (150 in 10 minutes).
  for (let i = 1; i <= 32; i++) {
    fake.inject(`@viewer${i}`, "quiero pop");
    await settle(() => got.length === i);
  }
  clock.advance(10 * 60_000);
  fake.inject("@viewer33", "quiero rock");
  await settle(() => chat.status().transport === "list" && fake.stats().streams === 0);
  assert.equal(chat.status().transport, "list");
  assert.equal(chat.status().reading.reason, "cheaper");
  assert.equal(chat.status().reading.pace, "active");
  assert.equal(fake.stats().streams, 0);
  await settle(() => got.length === 33);
  assert.equal(got.at(-1)?.text, "quiero rock", "nothing is lost on the switch");
});

// A videos.list answer without concurrentViewers sets no viewers figure, so the viewers check is still due after the
// silence watchdog's call: one check tick makes one videos.list call at most, never the watchdog's and then the viewers'.
test("C6 (#513): one check tick calls videos.list once, even when YouTube leaves out the viewers", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  const clock = manualClock(MIDNIGHT_LA);
  const chat = chatFor(fake, { transport: "list", now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, quotaPerDay: 10_000, silentWarnMs: 60_000, quotaShares: QUOTA_SHARES });
  t.after(() => chat.stop());
  chat.start(() => {});
  await until(() => chat.status().state === "live" && clock.held() === 2, 5000, "live, with its read and check timers held");
  fake.setViewers(null);
  const before = fake.stats().calls.videos;
  let most = 0;
  // 16 minutes: past the viewers' 15-minute check, with the watchdog looking every minute.
  for (let i = 0; i < 16 * 60; i++) {
    const held = clock.held();
    const calls = fake.stats().calls.videos;
    clock.advance(1000);
    await until(() => clock.held() === held, 5000, "the timers re-armed");
    most = Math.max(most, fake.stats().calls.videos - calls);
  }
  assert.ok(fake.stats().calls.videos - before >= 16, "the watchdog looked every minute");
  assert.equal(most, 1, "the watchdog's call, and no second one for the viewers in the same tick");
});

// Reading's share is read live: an admin who raises it while the chat waits on readingShareSpent wakes the chat within
// a minute, not at Google's reset; while it is still spent, that look makes no call.
test("C5 (#513): raising reading's share live wakes a chat that spent it, without a call while it is still spent", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 1000 });
  t.after(() => fake.close());
  let shares = { ...QUOTA_SHARES };
  const { chat, clock, cacheFile } = restoredChat(t, fake, 6_000, { transport: "list", quotaShares: () => shares });
  chat.start(() => {});
  await settle(() => chat.status().state === "quota-exhausted");
  assert.equal(chat.status().lastError, "readingShareSpent");
  const step = async (ms: number) => {
    const held = clock.held();
    clock.advance(ms);
    await settle(() => clock.held() >= Math.min(held, 1), 1000);
    await new Promise((r) => setTimeout(r, 50));
  };
  const saved = fs.readFileSync(cacheFile, "utf8");
  fs.writeFileSync(cacheFile, "untouched");
  await step(60_000);
  assert.equal(chat.status().state, "quota-exhausted", "still spent: it keeps waiting");
  assert.equal(fake.stats().calls.list + fake.stats().calls.stream + fake.stats().calls.videos, 0, "and makes no call");
  assert.equal(fs.readFileSync(cacheFile, "utf8"), "untouched", "nor writes the cache again: nothing changed since it was spent");
  fs.writeFileSync(cacheFile, saved);
  shares = { marginUnits: 1_000, messagesUnits: 2_000 }; // reading: 7,000
  await step(60_000);
  await settle(() => chat.status().state === "live");
  assert.equal(chat.status().state, "live");
  assert.ok(fake.stats().calls.list > 0, "reading again out of the raised share");
});

// The close's fresh read (#587) is a reading call: it never spends the margin or the messages' share (#513).
test("C4 (#513, #587): the close's read fits only inside reading's share, never the margin or the replies' units", () => {
  const now = Date.parse(FOUR_AND_A_HALF_HOURS_LEFT);
  const budget = new QuotaBudget(10_000, () => now);
  assert.equal(budget.listFits(150, PASS_MS), true);
  budget.spend(6_000 - COSTS.list);
  assert.equal(budget.listFits(150, PASS_MS), true, "the last list call of reading's share fits");
  budget.spend(COSTS.list);
  assert.equal(budget.readingLeft(), 0);
  assert.equal(budget.listFits(150, PASS_MS), false, "reading at its limit: the margin and the messages' share stay untouched");
  const small = new QuotaBudget(1_100, () => now);
  assert.equal(small.limits().reading, 0);
  assert.equal(small.listFits(150, PASS_MS), false, "only the margin and the messages' share: no read, though 1,100 units are left");
});
