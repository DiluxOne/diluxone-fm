import test from "node:test";
import assert from "node:assert/strict";
import { QuotaBudget, YouTubeChat, msUntilPacificMidnight, pacificDay } from "../controller/youtube.ts";
import { BOT_PREFIX, SimulatedChat, type ChatMessage, withBotPrefix } from "../controller/chat.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

type Fake = Awaited<ReturnType<typeof startFakeYouTube>>;

// The list-polling transport (the fallback when streamList is unavailable; tests/youtube-stream.test.mts covers
// the stream). Fast timings so the suite stays quick; production uses YouTube's pollingIntervalMillis and the
// quota budget.
async function connect(fake: Fake, extra: Record<string, unknown> = {}) {
  const got: ChatMessage[] = [];
  const statuses: string[] = [];
  const chat = new YouTubeChat({
    ...fake.credentials,
    transport: "list",
    apiBase: fake.apiBase,
    tokenUrl: fake.tokenUrl,
    backoffMs: 20,
    maxBackoffMs: 100,
    idlePollMs: 50,
    quotaPerDay: 1_000_000, // the fake's polling interval rules, not the daily pacing
    paces: { activeMs: 0, quietMs: 0, emptyMs: 0 }, // YouTube's interval rules, not the chat's pace (#513)
    log: () => {},
    ...extra,
  });
  chat.on("status", (s) => statuses.push(s.state));
  chat.start((m) => got.push(m));
  await until(() => chat.status().state === "live");
  return { chat, got, statuses };
}

async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("Pacific day and the time until YouTube's quota reset", () => {
  // 2026-10-25 06:30 UTC is 23:30 on the 24th in Los Angeles (PDT, UTC−7): 30 minutes to the reset.
  const t = Date.parse("2026-10-25T06:30:00Z");
  assert.equal(pacificDay(t), "2026-10-24");
  assert.equal(msUntilPacificMidnight(t), 30 * 60_000);
});

test("the quota budget paces polling so the day's list calls fit after the replies", () => {
  let now = Date.parse("2026-10-24T07:00:00Z"); // midnight in Los Angeles: a full day ahead
  // No margin and a messages' share as large as the reserve (#513): reading's free units are what the reserve leaves.
  const budget = new QuotaBudget(10_000, () => now, () => ({ marginUnits: 0, messagesUnits: 8_000 }));
  // A 1-minute pass leaves 1,440 passes, more than the cap (issue #513): 400 replies × 20 = 8,000 reserved;
  // 2,000 left = 400 list calls in 24 h = one every 216 s.
  const pass = 60_000;
  assert.equal(Math.round(budget.pollDelay(1000, 400, pass) / 1000), 216);
  // With a bigger quota from Google, YouTube's own interval rules.
  assert.equal(new QuotaBudget(1_000_000, () => now).pollDelay(1000, 400, pass), 1000);
  budget.spend(1990);
  // 10 units left after the reserve: two calls for the rest of the day.
  assert.equal(Math.round(budget.pollDelay(1000, 400, pass) / 3600_000), 12);
  budget.spend(10);
  // Nothing left but the reserve: wait for the reset.
  assert.equal(budget.pollDelay(1000, 400, pass), msUntilPacificMidnight(now));
  now += 24 * 3600_000;
  assert.equal(budget.remaining(), 10_000);
});

test("reads new messages in order across pages, skipping the backlog and its own posts", async () => {
  const fake = await startFakeYouTube({ pageSize: 5, pollingIntervalMillis: 30 });
  fake.inject("@old", "this was before the radio started");
  const { chat, got } = await connect(fake, { pageSize: 5 }); // full pages are followed right away
  try {
    for (let i = 1; i <= 12; i++) fake.inject(`@viewer${i}`, `más olas ${i}`);
    await until(() => got.length === 12);
    assert.deepEqual(got.map((m) => m.text), Array.from({ length: 12 }, (_, i) => `más olas ${i + 1}`));
    assert.equal(got[0].author, "@viewer1");

    const replies: any[] = [];
    chat.on("reply", (m) => replies.push(m));
    await chat.send("Ganaron las olas, @viewer1.");
    assert.deepEqual(fake.posts().map((p) => p.text), ["🤖 Dilo Radio (IA): Ganaron las olas, @viewer1."]);
    // The reply carries the broadcast's channel, the one the control center tells the bot by; viewers carry their own.
    assert.ok(chat.botChannel);
    assert.equal(replies[0].channel, chat.botChannel);
    assert.ok(got.every((m) => m.channel && m.channel !== chat.botChannel));
    fake.inject("@viewer13", "que duerma estelita");
    await until(() => got.length === 13);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!got.some((m) => m.author === "Dilo Radio (IA)"), "its own reply must not come back as a request");
  } finally {
    chat.stop();
    await fake.close();
  }
});

test("the owner's own lines reach the control center but never the vote; the bot's echoes are dropped (C3)", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 30 });
  const { chat, got } = await connect(fake);
  try {
    const shown: ChatMessage[] = [];
    chat.on("message", (m) => shown.push(m));
    fake.injectOwner("Pablo Ariel Di Loreto", "Buenas, arrancamos");
    fake.injectOwner("Pablo Ariel Di Loreto", `${BOT_PREFIX}Ganaron las olas.`);
    fake.inject("@viewer1", "más olas");
    await until(() => got.length >= 1 && shown.length >= 1);
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(got.map((m) => m.text), ["más olas"], "only viewers reach onMessage");
    assert.deepEqual(shown.map((m) => m.text), ["Buenas, arrancamos", "más olas"], "the prefixed echo is dropped");
    assert.equal(shown[0].channel, chat.botChannel);
    assert.equal(shown[0].author, "Pablo Ariel Di Loreto");
  } finally {
    chat.stop();
    await fake.close();
  }
});

test("every reply posted to YouTube starts with the bot's prefix, and so does the reply event", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 30 });
  const { chat } = await connect(fake);
  try {
    const replies: any[] = [];
    chat.on("reply", (m) => replies.push(m));
    await chat.send("Ganaron las olas.");
    assert.deepEqual(fake.posts().map((p) => p.text), ["🤖 Dilo Radio (IA): Ganaron las olas."]);
    assert.equal(replies[0].text, "🤖 Dilo Radio (IA): Ganaron las olas.");
  } finally {
    chat.stop();
    await fake.close();
  }
});

test("a SimulatedChat reply starts with the bot's prefix too", () => {
  const sim = new SimulatedChat();
  const replies: any[] = [];
  sim.on("reply", (m) => replies.push(m));
  sim.send("Ganaron las olas.");
  assert.equal(replies[0].text, "🤖 Dilo Radio (IA): Ganaron las olas.");
  assert.equal(BOT_PREFIX, "🤖 Dilo Radio (IA): ");
});

test("a reply too long for the prefix is cut at a word boundary and still starts with it", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 30 });
  const { chat } = await connect(fake);
  const words = Array.from({ length: 40 }, (_, i) => `ola${i}`);
  const long = words.join(" ").padEnd(220, ".").slice(0, 220);
  assert.equal(long.length, 220);
  await chat.send(long);
  const [post] = fake.posts();
  assert.ok(post.text.startsWith(BOT_PREFIX));
  assert.ok([...post.text].length <= 200, `${[...post.text].length} code points`);
  const body = post.text.slice(BOT_PREFIX.length);
  assert.ok(long.startsWith(`${body} `), "the kept text is a prefix of the original ending on a whole word");
  assert.ok(words.includes(body.split(" ").at(-1)!));
  chat.stop();
  await fake.close();
});

test("withBotPrefix: a single long word is the only hard cut, emoji count as one, never prefixed twice", () => {
  const room = 200 - [...BOT_PREFIX].length;
  const word = "a".repeat(300);
  assert.equal(withBotPrefix(word), BOT_PREFIX + "a".repeat(room));
  // Emoji in the text are one character each, so a message of exactly 200 code points goes whole.
  const emoji = "🌊".repeat(room);
  assert.equal(withBotPrefix(emoji), BOT_PREFIX + emoji);
  assert.equal([...withBotPrefix(emoji)].length, 200);
  // One more and the whole (spaceless) run is hard-cut, never splitting an emoji's surrogate pair.
  assert.equal(withBotPrefix(`${emoji}🌊`), BOT_PREFIX + emoji);
  // Emoji words are kept whole too.
  const waves = Array.from({ length: 80 }, () => "🌊🌊").join(" ");
  const cut = withBotPrefix(waves).slice(BOT_PREFIX.length);
  assert.ok(waves.startsWith(`${cut} `));
  assert.ok([...withBotPrefix(waves)].length <= 200);
  assert.equal(withBotPrefix(`${BOT_PREFIX}hola`), `${BOT_PREFIX}hola`);
  assert.equal(withBotPrefix("hola", [...BOT_PREFIX].length + 10), `${BOT_PREFIX}hola`);
  assert.equal(withBotPrefix("hola che", [...BOT_PREFIX].length + 5), `${BOT_PREFIX}hola`);
});

test("refreshes the access token on a 401 and keeps reading", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const { chat, got } = await connect(fake);
  fake.fail("unauthorized");
  fake.inject("@a", "hola");
  await until(() => got.length === 1);
  assert.ok(fake.stats().calls.token >= 2);
  chat.stop();
  await fake.close();
});

test("a revoked refresh token is an auth error, retried slowly", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const chat = new YouTubeChat({ ...fake.credentials, transport: "list", refreshToken: "revoked", apiBase: fake.apiBase, tokenUrl: fake.tokenUrl, backoffMs: 20, maxBackoffMs: 50, log: () => {} });
  chat.start(() => {});
  await until(() => chat.status().state === "auth-error");
  assert.match(chat.status().lastError || "", /invalid_grant/);
  chat.stop();
  await fake.close();
});

test("quota exceeded pauses until the reset and says so", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  // A clock that runs from noon in Los Angeles (2026-10-24 19:00 UTC), so the reset is hours away at any real hour.
  const started = Date.now();
  const now = () => Date.parse("2026-10-24T19:00:00Z") + Date.now() - started;
  const { chat } = await connect(fake, { now });
  fake.fail("quota");
  await until(() => chat.status().state === "quota-exhausted");
  const status = chat.status();
  assert.ok(status.nextPollAt && status.nextPollAt > now() + 60_000, "waits for the Pacific midnight reset");
  chat.stop();
  await fake.close();
});

test("server errors back off and recover", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const { chat, got } = await connect(fake);
  fake.fail("server-error", 3);
  fake.inject("@a", "más olas");
  await until(() => got.length === 1);
  assert.equal(chat.status().state, "live");
  chat.stop();
  await fake.close();
});

test("when the broadcast ends it waits and picks up the next one", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const { chat, got } = await connect(fake);
  const first = chat.status().liveChatId;
  fake.endBroadcast();
  await until(() => chat.status().state === "waiting-broadcast");
  fake.startBroadcast();
  await until(() => chat.status().state === "live" && chat.status().liveChatId !== first);
  fake.inject("@a", "volvimos!");
  await until(() => got.length === 1);
  await chat.send("Bienvenidos de nuevo");
  assert.equal(fake.posts()[0].liveChatId, chat.status().liveChatId);
  chat.stop();
  await fake.close();
});

test("replies are skipped, not sent, when there is no live chat or no quota for them", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20, quotaPerDay: 30 });
  // One reply's 20 units are the messages' share (#513), the other 10 reading's.
  const { chat } = await connect(fake, { quotaPerDay: 30, replyReserve: 0, quotaShares: { marginUnits: 0, messagesUnits: 20 } });
  try {
    await chat.send("primera");
    await chat.send("segunda"); // 1 + 5n + 20 already spent: no room for another 20
    assert.deepEqual(fake.posts().map((p) => p.text), ["🤖 Dilo Radio (IA): primera"]);
  } finally {
    chat.stop();
    await fake.close();
  }
});

test("counts every call against the quota like YouTube does", async () => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const { chat } = await connect(fake);
  await chat.send("hola");
  await new Promise((r) => setTimeout(r, 80));
  const calls = fake.stats().calls;
  const used = calls.broadcasts * 1 + calls.list * 5 + calls.insert * 20;
  // The client may count a call or two the fake has not answered yet, never fewer.
  assert.ok(Math.abs(chat.status().quota.used - used) <= 5, `${chat.status().quota.used} vs ${used}`);
  chat.stop();
  await fake.close();
});
