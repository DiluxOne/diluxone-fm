import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { YouTubeChat } from "../controller/youtube.ts";
import type { ChatMessage } from "../controller/chat.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

type Fake = Awaited<ReturnType<typeof startFakeYouTube>>;

// liveChatMessages.streamList (gRPC), against the fake YouTube's gRPC server.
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

async function connect(fake: Fake, extra: Record<string, unknown> = {}) {
  const got: ChatMessage[] = [];
  const chat = chatFor(fake, extra);
  chat.start((m) => got.push(m));
  await until(() => chat.status().state === "live");
  return { chat, got };
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("streams new messages as they arrive, skipping the backlog and its own replies", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 5000 });
  fake.inject("@old", "before the radio started");
  const { chat, got } = await connect(fake);
  assert.equal(chat.status().transport, "stream");
  fake.inject("@mar_azul", "más olas!!");
  fake.inject("@vale", "que estelita persiga la espuma");
  await until(() => got.length === 2);
  assert.deepEqual(got.map((m) => [m.author, m.text]), [["@mar_azul", "más olas!!"], ["@vale", "que estelita persiga la espuma"]]);

  await chat.send("Ganaron las olas, @mar_azul.");
  fake.inject("@nico", "gracias");
  await until(() => got.length === 3);
  assert.ok(!got.some((m) => m.author === "Dilo Radio (IA)"));
  // One stream, no polling: 5 units for the connection, not 5 per poll.
  assert.equal(fake.stats().calls.stream, 1);
  assert.equal(fake.stats().calls.list, 0);
  chat.stop();
  await fake.close();
});

test("when the server closes the stream it reconnects with the last nextPageToken and loses nothing", async () => {
  const fake = await startFakeYouTube();
  const { chat, got } = await connect(fake);
  fake.inject("@a", "uno");
  await until(() => got.length === 1);
  fake.fail("stream-drop", 1, "stream-open"); // the next connection closes right after its first page
  fake.dropStreams(); // and the current one is closed by the server now
  fake.inject("@b", "dos"); // said while disconnected
  await until(() => got.length === 2);
  fake.inject("@c", "tres");
  await until(() => got.length === 3);
  assert.deepEqual(got.map((m) => m.text), ["uno", "dos", "tres"]);
  assert.ok(fake.stats().calls.stream >= 3);
  chat.stop();
  await fake.close();
});

test("an expired token on the stream is refreshed and the stream resumes", async () => {
  const fake = await startFakeYouTube();
  const { chat, got } = await connect(fake);
  fake.revokeTokens();
  fake.dropStreams();
  fake.inject("@a", "sigue?");
  await until(() => got.length === 1);
  assert.ok(fake.stats().calls.token >= 2);
  chat.stop();
  await fake.close();
});

test("an ended chat is forgotten and the next broadcast is found", async () => {
  const fake = await startFakeYouTube();
  const { chat, got } = await connect(fake);
  const first = chat.status().liveChatId;
  fake.endBroadcast();
  await until(() => chat.status().state === "waiting-broadcast");
  fake.startBroadcast();
  await until(() => chat.status().state === "live" && chat.status().liveChatId !== first);
  fake.inject("@a", "volvimos");
  await until(() => got.length === 1);
  chat.stop();
  await fake.close();
});

test("a stream that keeps failing falls back to list polling, then tries the stream again", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 30 });
  fake.fail("stream-unavailable", 3, "stream-open");
  const { chat, got } = await connect(fake);
  assert.equal(chat.status().transport, "list");
  fake.inject("@a", "por polling");
  await until(() => got.length === 1);
  // After streamRetryMs it goes back to the stream.
  await until(() => chat.status().transport === "stream");
  fake.inject("@b", "por stream");
  await until(() => got.length === 2);
  assert.deepEqual(got.map((m) => m.text), ["por polling", "por stream"]);
  chat.stop();
  await fake.close();
});

test("the liveChatId is cached: a restart does not call liveBroadcasts.list", async () => {
  const fake = await startFakeYouTube();
  const cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "yt-cache-")), "youtube-chat.json");
  const first = await connect(fake, { cacheFile });
  const id = first.chat.status().liveChatId;
  first.chat.stop();
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, "utf8")).liveChatId, id);
  const before = fake.stats().calls.broadcasts;

  const second = await connect(fake, { cacheFile });
  assert.equal(second.chat.status().liveChatId, id);
  assert.equal(fake.stats().calls.broadcasts, before);
  second.chat.stop();

  // A stale cache (that chat ended) is dropped and the broadcast looked up again.
  fake.endBroadcast();
  fake.startBroadcast();
  const third = await connect(fake, { cacheFile });
  assert.notEqual(third.chat.status().liveChatId, id);
  assert.equal(fake.stats().calls.broadcasts, before + 1);
  third.chat.stop();
  await fake.close();
});

test("with no broadcast live it looks again less and less often", async () => {
  const fake = await startFakeYouTube();
  fake.endBroadcast();
  const chat = chatFor(fake, { idlePollMs: 20, idleMaxMs: 160 });
  chat.start(() => {});
  await new Promise((r) => setTimeout(r, 900));
  const calls = fake.stats().calls.broadcasts;
  // 20, 40, 80, 160, 160… ms: about 8 calls in 900 ms, never one every 20 ms (45).
  assert.ok(calls >= 4 && calls <= 10, `${calls} calls`);
  chat.stop();
  await fake.close();
});
