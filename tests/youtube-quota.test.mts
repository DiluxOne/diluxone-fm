import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COSTS, QuotaBudget, YouTubeChat, pacificDay } from "../controller/youtube.ts";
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
    log: () => {},
    ...extra,
  });
}

async function until(check: () => boolean, ms = 5000, what = "") {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting${what ? `: ${what}` : ""}`);
    await new Promise((r) => setTimeout(r, 10));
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
  // 9,980 reserved (a pass a millisecond long: the whole cap is still possible before the reset): 20 left to read.
  const chat = chatFor(fake, { quotaPerDay: 10_000, replyReserve: 499, passMs: 1 });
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

test("C1 (#513): the reply reserve counts only the replies still possible before the reset", () => {
  const now = Date.parse(FOUR_AND_A_HALF_HOURS_LEFT);
  const budget = new QuotaBudget(10_000, () => now);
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
  const later = new QuotaBudget(10_000, () => now - 1000);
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
function restoredChat(t: { after: (fn: () => void) => void }, fake: Fake, used: number, extra: Record<string, unknown> = {}) {
  const cacheFile = tempCache(t);
  const clock = manualClock(FOUR_AND_A_HALF_HOURS_LEFT);
  const day = pacificDay(clock.now());
  assert.equal(day, "2026-12-18");
  fs.writeFileSync(cacheFile, JSON.stringify({ liveChatId: fake.stats().liveChatId, botChannel: fake.botChannel, videoId: `broadcast-${fake.stats().broadcast}`, savedAt: new Date(clock.now()).toISOString(), quota: { day, used, replies: 0, exhaustedUntil: null } }));
  const chat = chatFor(fake, { now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, cacheFile, quotaPerDay: 10_000, replyReserve: 300, passMs: PASS_MS, ...extra });
  t.after(() => chat.stop());
  return { chat, clock };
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
    await settle(() => got.length === i);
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
    await settle(() => got.length === i);
  }
  await settle(() => chat!.status().transport === "list" && chat!.status().reading?.everyMs != null);
  assert.equal(atSwitch.length, 1);
  // The stream comes back at the re-check, then a second burst sends it to list again.
  clock.advance(15 * 60_000);
  await settle(() => chat!.status().transport === "stream");
  assert.deepEqual(chat.status().reading, { transport: "stream", everyMs: null, reason: null });
  for (let i = 7; i <= 40 && atSwitch.length < 2; i++) {
    fake.inject(`@viewer${i}`, "quiero cumbia");
    await settle(() => got.length === i || atSwitch.length >= 2);
  }
  assert.equal(atSwitch.length, 2, "the second burst sends it to list polling again");
  assert.deepEqual(atSwitch[1], { transport: "list", everyMs: null, reason: "quota" }, "no interval until the new list's first poll");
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
  // 1,085 units left 4.5 h before the reset: after the 54 replies' 1,080, too little to open the stream: list by quota.
  const tight = restoredChat(t, fake, 8_915);
  tight.chat.start(() => {});
  await settle(() => tight.chat.status().state === "live" && tight.chat.status().reading?.everyMs != null);
  const reading = tight.chat.status().reading;
  assert.ok(reading, "the status says how the chat is read");
  assert.equal(reading.transport, "list");
  assert.equal(reading.reason, "quota");
  assert.equal(typeof reading.everyMs, "number");
  assert.ok(reading.everyMs! >= 1000, `every ${reading.everyMs} ms`);
  assert.deepEqual(Object.keys(reading).sort(), ["everyMs", "reason", "transport"]);
  tight.chat.stop();

  const roomy = restoredChat(t, fake, 0);
  roomy.chat.start(() => {});
  await settle(() => roomy.chat.status().state === "live");
  assert.deepEqual(roomy.chat.status().reading, { transport: "stream", everyMs: null, reason: null });
  roomy.chat.stop();

  const configured = chatFor(fake, { transport: "list" });
  t.after(() => configured.stop());
  configured.start(() => {});
  await settle(() => configured.status().state === "live");
  assert.equal(configured.status().reading?.reason, "configured");
  assert.equal(configured.status().reading?.transport, "list");
});
