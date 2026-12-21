// #587: a vote cast before the close counts. Right before the block's vote closes the controller reads the chat once
// (one liveChatMessages.list call, or a drain of the stream), waiting for it at most 10 s; a message counts for the
// vote by when it was written (YouTube's publishedAt), up to the next block's start.
import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner } from "../controller/round.ts";
import { YouTubeChat } from "../controller/youtube.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";
import { radioWith } from "./helpers/vote-radio.mts";

const GENRES = ["cumbia", "rock", "pop", "jazz"];

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// A radio reading a fake YouTube by list polling, primed (its first page read) and then quiet: YouTube asks for a
// long polling interval, so no regular read comes before the close.
async function youTubeRadio(t: { after: (fn: () => void | Promise<void>) => void }) {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 3_600_000 });
  t.after(() => fake.close());
  const youtube = new YouTubeChat({ ...fake.credentials, transport: "list", apiBase: fake.apiBase, tokenUrl: fake.tokenUrl, quotaPerDay: 1_000_000, log: () => {} });
  const radio = await radioWith(t, GENRES, undefined, youtube);
  await until(() => youtube.status().state === "live");
  return { fake, youtube, ...radio };
}

test("C1: the close reads the chat once first, and a 2 published 20 s before it counts for option 2", async (t) => {
  const { fake, controller, clock } = await youTubeRadio(t);
  const options = controller.runner.options!;
  assert.ok(options && options.length === 3, "the closed vote offers three options");
  const { closesAt } = controller.block();
  // Written 20 s before the close; no read has brought it in yet.
  fake.inject("dilo", "2", closesAt - 20_000);
  const lists = fake.stats().calls.list;
  await clock.advance(closesAt - clock.now());
  await until(() => controller.block().closed);
  assert.equal(fake.stats().calls.list - lists, 1, "one list call, right before the close");
  const { result } = controller.runner.vote(controller.block());
  assert.ok(result, "the closed vote has its result");
  assert.equal(result.options!.find((o) => o.n === 2)!.votes, 1);
  assert.equal(result.n, 2, "option 2 won");
  assert.equal(result.value, options.find((o) => o.n === 2)!.value);
});

test("C2: when YouTube does not answer, the close goes on after at most 10 s with the votes it had", async (t) => {
  const { fake, controller, clock } = await youTubeRadio(t);
  const options = controller.runner.options!;
  // A vote already read, before the close.
  controller.runner.receive({ id: "m1", author: "@ana", channel: "UC-ana", text: "1", at: clock.now() });
  const { closesAt } = controller.block();
  fake.fail("no-answer");
  const lists = fake.stats().calls.list;
  await clock.advance(closesAt - clock.now());
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(controller.block().closed, false, "the close waits for the read");
  assert.equal(fake.stats().calls.list - lists, 1, "the read was asked for, and YouTube holds it");
  await clock.advance(9_000);
  assert.equal(controller.block().closed, false, "still within the 10 s");
  await clock.advance(1_000);
  await until(() => controller.block().closed);
  const { result } = controller.runner.vote(controller.block());
  assert.equal(result!.n, 1, "the vote it had decides");
  assert.equal(result!.options!.find((o) => o.n === 1)!.votes, 1);
  assert.equal(result!.value, options.find((o) => o.n === 1)!.value);
});

test("C3: a vote written before the close and read 30 s after it counts in the closed vote; one written after does not", async (t) => {
  const { fake, youtube, controller, clock } = await youTubeRadio(t);
  const options = controller.runner.options!;
  const three = options.find((o) => o.n === 3)!.value;
  const block = controller.block();
  // The close reads the chat and finds nothing: nobody voted.
  await clock.advance(block.closesAt - clock.now());
  await until(() => controller.block().closed);
  const before = controller.runner.vote(controller.block()).result!;
  assert.ok(before.options!.every((o) => o.votes === 0), "nobody voted at the close");
  const newOptions = controller.runner.options!;
  // Written 5 s before the close, and 10 s after it; a later read brings both in 30 s after the close.
  fake.inject("dilo", "3", block.closesAt - 5_000);
  fake.inject("ana", "1", block.closesAt + 10_000);
  await clock.advance(30_000);
  await youtube.readNow();
  await clock.advance(1_000);
  const after = controller.runner.vote(controller.block());
  assert.equal(after.result!.options!.find((o) => o.n === 3)!.votes, 1, "the vote written before the close counts");
  assert.equal(after.result!.options!.find((o) => o.n === 1)!.votes, 0, "the one written after it does not");
  assert.equal(after.result!.n, 3, "the result on screen says the new winner");
  assert.equal(after.result!.value, three);
  // The one written after the close is the next vote's.
  assert.equal(after.options!.find((o) => o.n === 1)!.votes, 1);
  assert.equal(after.options!.find((o) => o.n === 1)!.value, newOptions.find((o) => o.n === 1)!.value);
  // The next block plays what the late vote chose.
  await clock.advance(block.endsAt - clock.now());
  assert.equal(controller.runner.music.genre, three, "the next block's music follows the late vote");
  assert.equal(controller.runner.vote(controller.block()).result, null, "the new block's vote has no result yet");
});

test("C3: while the close waits for its read, a vote written after the close waits for the next vote", () => {
  let now = 1_000_000;
  const runner = new RoundRunner({ brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), broadcast: () => {}, reply: () => {}, now: () => now });
  const genre = (r: RoundRunner) => r.tally.counts("music")["music.genre"]?.map((c) => [c.value, c.votes]);
  runner.closing(now);
  now += 2_000;
  runner.receive({ id: "a", author: "@ana", channel: "UC-ana", text: "pongan cumbia", at: now - 5_000 }, true);
  runner.receive({ id: "b", author: "@beto", channel: "UC-beto", text: "pongan reggae", at: now }, true);
  assert.deepEqual(genre(runner), [["cumbia", 1]], "only the vote written before the close counts now");
  const next = runner.closeBlock();
  assert.equal(next.music.genre, "cumbia");
  assert.equal(genre(runner), undefined, "the new vote starts empty");
  runner.openVote(null);
  assert.deepEqual(genre(runner), [["reggae", 1]], "the held vote is the new vote's");
  // A message from a source without publish times counts as written when it is read.
  runner.receive({ id: "c", author: "@caro", channel: "UC-caro", text: "pongan jazz", at: 0 });
  assert.deepEqual(genre(runner), [["reggae", 1], ["jazz", 1]]);
  assert.equal(runner.vote({ endsAt: 0, closesAt: 0 }).result!.value, "cumbia", "the closed vote kept its own count");
});
