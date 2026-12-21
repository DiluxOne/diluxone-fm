// #587: a vote cast before the close counts. Right before the block's vote closes the controller reads the chat once
// (one liveChatMessages.list call, or a drain of the stream), waiting for it at most 10 s; a message counts for the
// vote by when it was written (YouTube's publishedAt), up to the next block's start.
import test from "node:test";
import assert from "node:assert/strict";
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
