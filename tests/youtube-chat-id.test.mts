import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    paces: { activeMs: 0, quietMs: 0, emptyMs: 0 }, // YouTube's interval rules, not the chat's pace (#513)
    log: () => {},
    ...extra,
  });
}

// Each test starts the fake and registers its cleanup (every chat stopped, the fake closed) before anything else, so
// a test that fails, on the code before #395 too, fails on its assertion and never leaves a server open. The controls
// it uses (splitting the broadcast's chat id from the video's, switching the active id, the viewer count) go with the
// fake's videos.list route: their absence fails an assertion.
type Controls = "splitBroadcastChat" | "switchActiveChat" | "setViewers" | "hideActiveChat" | "delay";

async function setup(t: { after: (fn: () => Promise<void> | void) => void }, controls: Controls[] = [], fakeOptions: Record<string, unknown> = {}) {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20, ...fakeOptions });
  const chats: YouTubeChat[] = [];
  t.after(async () => {
    for (const c of chats) c.stop();
    await fake.close();
  });
  for (const name of controls) {
    assert.equal(typeof (fake as Record<string, unknown>)[name], "function", `the fake offers ${name} (videos.list)`);
  }
  const make = (extra: Record<string, unknown> = {}) => {
    const c = chatFor(fake, extra);
    chats.push(c);
    return c;
  };
  return { fake, make };
}

const LIMIT = { timeout: 30_000 };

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
  test(`C1: a broadcast whose liveChatId differs from its video's active one polls the active id (${transport})`, LIMIT, async (t) => {
    const { fake, make } = await setup(t, ["splitBroadcastChat"]);
    fake.splitBroadcastChat();
    const got: ChatMessage[] = [];
    const chat = make({ transport });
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

function tempCache(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-yt-chat-id-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "youtube-chat.json");
}

test("C2: a cached chat id that differs from the video's active one is replaced by the check at start", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["splitBroadcastChat"]);
  fake.splitBroadcastChat();
  const cacheFile = tempCache(t);
  const stale = fake.stats().broadcastChatId;
  fs.writeFileSync(cacheFile, JSON.stringify({ liveChatId: stale, botChannel: fake.botChannel, videoId: `broadcast-${fake.stats().broadcast}`, savedAt: new Date().toISOString() }));
  const got: ChatMessage[] = [];
  const lines: string[] = [];
  const chat = make({ transport: "list", cacheFile, log: (l: string) => lines.push(l) });
  chat.start((m) => got.push(m));
  await settle(() => chat.status().state === "live" && chat.status().liveChatId === fake.stats().liveChatId);
  assert.equal(chat.status().liveChatId, fake.stats().liveChatId, "the active id replaces the cached one");
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, "utf8")).liveChatId, fake.stats().liveChatId, "the cache is replaced");
  assert.equal(fake.stats().calls.broadcasts, 0, "one videos.list call, no broadcast lookup");
  assert.equal(fake.stats().calls.videos, 1);
  assert.ok(lines.includes("youtube: chat id replaced by the video's active one"));
  await new Promise((r) => setTimeout(r, 60));
  fake.inject("@viewer", "más olas");
  await settle(() => got.length === 1);
  assert.deepEqual(got.map((m) => m.text), ["más olas"], "polling continues on the active id");
});

for (const transport of ["list", "stream"] as const) {
  test(`C2: the periodic check replaces a chat id the video no longer uses and reading goes on (${transport})`, LIMIT, async (t) => {
    const { fake, make } = await setup(t, ["switchActiveChat"]);
    const cacheFile = tempCache(t);
    const got: ChatMessage[] = [];
    const chat = make({ transport, cacheFile, chatCheckMs: 200 });
    chat.start((m) => got.push(m));
    await until(() => chat.status().state === "live", 5000, "live");
    const first = chat.status().liveChatId;
    const active = fake.switchActiveChat();
    assert.notEqual(active, first);
    await settle(() => chat.status().liveChatId === active);
    assert.equal(chat.status().liveChatId, active, "the check takes the video's active id");
    assert.equal(JSON.parse(fs.readFileSync(cacheFile, "utf8")).liveChatId, active, "the cache is replaced");
    await settle(() => chat.status().state === "live" && (transport === "list" || fake.stats().streams === 1));
    await new Promise((r) => setTimeout(r, 100));
    fake.inject("@viewer", "que duerma estelita");
    await settle(() => got.length === 1);
    assert.deepEqual(got.map((m) => m.text), ["que duerma estelita"]);
    assert.ok(fake.stats().calls.videos >= 2, "the periodic check is a videos.list call");
    assert.equal(fake.stats().calls.broadcasts, 1, "no broadcast lookup for it");
  });
}

// The silence watchdog: live with viewers and nothing received for silentWarnMs re-resolves the chat id once and
// warns with counts only (log and status().chatWarning, which Inicio shows).
test("C3: a long silence with viewers re-resolves the chat id once and warns with counts only", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["setViewers", "switchActiveChat"]);
  fake.setViewers(3);
  const got: ChatMessage[] = [];
  const lines: string[] = [];
  const chat = make({ transport: "list", chatCheckMs: 3_600_000, silentWarnMs: 300, log: (l: string) => lines.push(l) });
  chat.start((m) => got.push(m));
  await until(() => chat.status().state === "live", 5000, "live");
  assert.equal(chat.status().chatWarning, null, "no warning while the silence is short");
  const active = fake.switchActiveChat();
  fake.inject("@viewer", "hola, ¿se escucha?"); // written in the chat the video uses now, which the radio misses
  const videosBefore = fake.stats().calls.videos;
  await settle(() => chat.status().chatWarning !== null, 3000);
  const warning = chat.status().chatWarning;
  assert.ok(warning, "a warning after the silence");
  assert.deepEqual(Object.keys(warning).sort(), ["at", "replaced", "silentMinutes", "viewers"], "counts only");
  assert.equal(warning.viewers, 3);
  assert.equal(warning.replaced, true);
  assert.equal(typeof warning.silentMinutes, "number");
  assert.equal(chat.status().liveChatId, active, "the chat id is re-resolved to the video's active one");
  const warned = lines.filter((l) => l.startsWith("youtube: no chat messages"));
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^youtube: no chat messages for \d+ min with 3 viewers; chat id re-resolved \(replaced\)$/);
  assert.ok(!lines.some((l) => l.includes("@viewer") || l.includes("se escucha")), "no chat data in the logs");
  // Once: the silence goes on, and no other videos.list call is made for it.
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(fake.stats().calls.videos, videosBefore + 1, "re-resolved once");
  assert.equal(lines.filter((l) => l.startsWith("youtube: no chat messages")).length, 1);
  // A message clears the warning.
  fake.inject("@viewer", "ahora sí");
  await settle(() => got.length === 1);
  assert.deepEqual(got.map((m) => m.text), ["ahora sí"]);
  assert.equal(chat.status().chatWarning, null, "a message clears the warning");
});

test("C3: the watchdog says when the id was unchanged, and stays quiet with no viewers", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["setViewers"]);
  fake.setViewers(0);
  const lines: string[] = [];
  const chat = make({ transport: "list", chatCheckMs: 3_600_000, silentWarnMs: 200, log: (l: string) => lines.push(l) });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(chat.status().chatWarning, null, "nobody watching: a quiet chat is no warning");
  fake.setViewers(5);
  await settle(() => chat.status().chatWarning !== null, 3000);
  assert.equal(chat.status().chatWarning?.viewers, 5);
  assert.equal(chat.status().chatWarning?.replaced, false);
  assert.ok(lines.some((l) => /^youtube: no chat messages for \d+ min with 5 viewers; chat id re-resolved \(unchanged\)$/.test(l)));
});

// #531: the silence limit is read on every check (the control center's "Avisar si el chat calla"), so a value saved
// from Inicio applies with no restart.
test("#531 C3: silentWarnMs as a function is read again on every check", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["setViewers"]);
  fake.setViewers(2);
  let limit = 3_600_000;
  const chat = make({ transport: "list", chatCheckMs: 200, silentWarnMs: () => limit });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(chat.status().chatWarning, null, "an hour's limit: no warning yet");
  limit = 200;
  await settle(() => chat.status().chatWarning !== null, 3000);
  assert.equal(chat.status().chatWarning?.viewers, 2, "the new limit applies at the next check");
});

test("C2: a check that finds the video without an active chat looks the broadcast up again", LIMIT, async (t) => {
  const { fake, make } = await setup(t);
  const chat = make({ transport: "list", chatCheckMs: 200 });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  // A new broadcast while the old chat stays open and readable: only the check (its video is no longer found)
  // notices it.
  fake.startBroadcast();
  const active = fake.stats().liveChatId;
  await settle(() => chat.status().state === "live" && chat.status().liveChatId === active);
  assert.equal(chat.status().liveChatId, active, "the new broadcast's chat");
  assert.equal(fake.stats().calls.broadcasts, 2, "one lookup for it");
});

// #566: on a loaded machine a read is still waiting on liveChatMessages.list when the check forgets the chat; that
// read ends at once and its tick looked the broadcast up again while the first lookup was still waiting. Slowed
// answers make the overlap happen every time.
test("C3: a check that finds the video without an active chat looks the broadcast up again, with answers slowed as on a loaded machine", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["delay"]);
  const chat = make({ transport: "list", chatCheckMs: 200 });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  fake.delay(150, "list");
  fake.delay(150, "broadcasts");
  await new Promise((r) => setTimeout(r, 50)); // a slow read is in flight
  fake.startBroadcast();
  const active = fake.stats().liveChatId;
  await settle(() => chat.status().state === "live" && chat.status().liveChatId === active, 5000);
  assert.equal(chat.status().liveChatId, active, "the new broadcast's chat");
  await new Promise((r) => setTimeout(r, 400)); // a second lookup, if any, has arrived by now
  assert.equal(fake.stats().calls.broadcasts, 2, "one lookup for it");
});

// C4: counted from the new broadcast on, with every answer slow, the video lookups too.
test("C4: a new broadcast while the old chat is still readable is looked up once when the check does not find the old video", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["delay"]);
  const chat = make({ transport: "list", chatCheckMs: 200 });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  fake.delay(150, "list");
  fake.delay(150, "broadcasts");
  fake.delay(60, "videos");
  await new Promise((r) => setTimeout(r, 50)); // a slow read is in flight
  const before = fake.stats().calls.broadcasts;
  fake.startBroadcast();
  const active = fake.stats().liveChatId;
  await settle(() => chat.status().state === "live" && chat.status().liveChatId === active, 5000);
  assert.equal(chat.status().liveChatId, active, "the new broadcast's chat");
  await new Promise((r) => setTimeout(r, 400)); // a second lookup, if any, has arrived by now
  assert.equal(fake.stats().calls.broadcasts - before, 1, "one lookup for it");
});

test("C1: a failing videos.list at the lookup falls back to the broadcast's chat id", LIMIT, async (t) => {
  const { fake, make } = await setup(t);
  fake.fail("server-error", 1, "videos");
  const got: ChatMessage[] = [];
  const chat = make({ transport: "list" });
  chat.start((m) => got.push(m));
  await settle(() => chat.status().state === "live");
  assert.equal(chat.status().state, "live", "the lookup goes on without the video's answer");
  assert.equal(chat.status().liveChatId, fake.stats().broadcastChatId, "the broadcast's chat id");
  assert.equal(fake.stats().calls.broadcasts, 1, "one lookup, not repeated");
  await new Promise((r) => setTimeout(r, 60));
  fake.inject("@viewer", "más olas");
  await settle(() => got.length === 1);
  assert.deepEqual(got.map((m) => m.text), ["más olas"]);
});

test("C3: a chat id the watchdog replaces with nobody watching is read at once", LIMIT, async (t) => {
  // YouTube asks for a page a minute: without a read scheduled at once, the new chat waits that long.
  const { fake, make } = await setup(t, ["setViewers", "switchActiveChat"], { pollingIntervalMillis: 60_000 });
  fake.setViewers(0);
  const chat = make({ transport: "list", chatCheckMs: 3_600_000, silentWarnMs: 200 });
  chat.start(() => {});
  await until(() => chat.status().state === "live" && fake.stats().calls.list >= 1, 5000, "live");
  const listed = fake.stats().calls.list; // the next page is a minute away
  const active = fake.switchActiveChat();
  await settle(() => chat.status().liveChatId === active);
  assert.equal(chat.status().liveChatId, active, "the watchdog's check takes the active id");
  await settle(() => fake.stats().calls.list > listed, 2000);
  assert.ok(fake.stats().calls.list > listed, "the new chat is read at once");
  assert.equal(chat.status().chatWarning, null, "nobody watching: no warning");
});

test("C2: a video that never has an active chat keeps the broadcast's id, with no lookup each check", LIMIT, async (t) => {
  const { fake, make } = await setup(t, ["hideActiveChat"]);
  fake.hideActiveChat();
  const lines: string[] = [];
  const chat = make({ transport: "list", chatCheckMs: 150, log: (l: string) => lines.push(l) });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  const id = chat.status().liveChatId;
  await settle(() => fake.stats().calls.videos >= 5, 3000);
  assert.ok(fake.stats().calls.videos >= 5, "the checks run");
  assert.equal(chat.status().liveChatId, id, "the broadcast's id stays");
  assert.equal(fake.stats().calls.broadcasts, 1, "no lookup again for it");
  assert.ok(!lines.some((l) => l.includes("no active chat")), "not dropped");
});

test("C2: a slow lookup is never run twice at once when the check and a read tick both find the chat gone", LIMIT, async (t) => {
  // The check forgets the chat while a read is still out; the tick after that read must wait for the lookup the
  // check started, not run its own (each lookup is liveBroadcasts.list, 100 units).
  const { fake, make } = await setup(t);
  const realFetch = globalThis.fetch;
  let slowLookup = false;
  let reads = 0;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/liveChat/messages") && (init?.method ?? "GET") === "GET") {
      reads++;
      await new Promise((r) => setTimeout(r, 300));
    }
    const res = await realFetch(input, init);
    // The answer comes back late (the fake has already counted the call).
    if (slowLookup && url.includes("/liveBroadcasts")) await new Promise((r) => setTimeout(r, 1500));
    return res;
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const chat = make({ transport: "list", chatCheckMs: 100 });
  chat.start(() => {});
  await until(() => chat.status().state === "live", 5000, "live");
  // A new broadcast while a read is out: the check (every 100 ms) finds the old video gone before the read ends.
  const before = reads;
  await until(() => reads > before, 5000, "a read out");
  slowLookup = true;
  fake.startBroadcast();
  const active = fake.stats().liveChatId;
  await settle(() => chat.status().state === "live" && chat.status().liveChatId === active, 8000);
  assert.equal(chat.status().liveChatId, active, "the new broadcast's chat");
  assert.equal(fake.stats().calls.broadcasts, 2, "one lookup for it");
});
