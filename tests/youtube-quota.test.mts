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
  // The broadcast lookup, the connection and the first page it pushes.
  let expected = COSTS.broadcasts + COSTS.stream + COSTS.streamResponse;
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
  assert.equal(expected, 1 + 5 + 5 + 15 + 25 + 45);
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
  let expected = COSTS.broadcasts + COSTS.list;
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
  assert.equal(expected, 1 + 5 + 20 + 40);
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
  const chat = chatFor(fake, { quotaPerDay: 10_000, replyReserve: 499 }); // 9,980 reserved: 20 left to read
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start((m) => got.push(m));
  await settle(() => chat.status().transport === "list" && chat.status().state === "live");
  assert.equal(chat.status().transport, "list");
  assert.equal(fake.stats().streams, 0);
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
  assert.equal(before, COSTS.broadcasts + COSTS.stream + COSTS.streamResponse + COSTS.insert + COSTS.streamResponse);

  second.start(() => {});
  await settle(() => second.status().state === "live");
  assert.equal(second.status().state, "live");
  assert.equal(second.status().liveChatId, first.status().liveChatId);
  assert.equal(fake.stats().calls.broadcasts, 1, "no broadcast lookup on the restart");
  // The count goes on from the cache: the new connection and its first page on top of the saved figure.
  await settle(() => second.status().quota.used === fake.stats().quotaUsed);
  assert.equal(second.status().quota.used, before + COSTS.stream + COSTS.streamResponse);
  assert.equal(second.status().quota.used, fake.stats().quotaUsed);
});

test("C2: a count saved on another Pacific day starts over; an ended chat drops the id but keeps the count", async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const cacheFile = tempCache(t);
  const now = Date.now();
  const saved = { liveChatId: fake.stats().liveChatId, botChannel: fake.botChannel, savedAt: new Date(now).toISOString() };
  fs.writeFileSync(cacheFile, JSON.stringify({ ...saved, quota: { day: pacificDay(now - 2 * 86_400_000), used: 9000, replies: 3, exhaustedUntil: null } }));
  const chat = chatFor(fake, { cacheFile });
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await settle(() => chat.status().state === "live");
  assert.equal(chat.status().quota.used, COSTS.stream + COSTS.streamResponse);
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
