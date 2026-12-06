import test from "node:test";
import assert from "node:assert/strict";
import { YouTubeChat } from "../controller/youtube.ts";
import type { ChatMessage } from "../controller/chat.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

type Fake = Awaited<ReturnType<typeof startFakeYouTube>>;

// Issue #395: the chat id comes from the live video's liveStreamingDetails.activeLiveChatId, not from the
// broadcast's snippet.liveChatId, which on 2026-12-06 named a chat nobody wrote in.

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

for (const transport of ["list", "stream"] as const) {
  test(`C1: a broadcast whose liveChatId differs from its video's active one polls the active id (${transport})`, async (t) => {
    const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
    fake.splitBroadcastChat();
    const got: ChatMessage[] = [];
    const chat = chatFor(fake, { transport });
    t.after(async () => {
      chat.stop();
      await fake.close();
    });
    assert.notEqual(fake.stats().broadcastChatId, fake.stats().liveChatId, "the fake splits the two ids");
    chat.start((m) => got.push(m));
    await until(() => chat.status().state === "live", 5000, "live");
    assert.equal(chat.status().liveChatId, fake.stats().liveChatId, "it reads the video's active chat");
    assert.equal(fake.stats().calls.videos, 1, "one videos.list call to find it");
    await new Promise((r) => setTimeout(r, 60));
    fake.inject("@viewer", "más olas");
    await settle(() => got.length === 1);
    assert.deepEqual(got.map((m) => m.text), ["más olas"]);
  });
}
