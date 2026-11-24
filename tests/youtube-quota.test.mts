import test from "node:test";
import assert from "node:assert/strict";
import { COSTS, QuotaBudget, YouTubeChat } from "../controller/youtube.ts";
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
