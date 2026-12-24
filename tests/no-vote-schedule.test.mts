// With no votes the radio follows the schedule (#605): a block whose vote closes with no music vote does not keep the
// music on air; the next block plays the schedule's music for its hour (an eligible library bucket when the
// schedule's has none), never the bucket that just played when another one is eligible. A voted block decides as ever.
import test from "node:test";
import assert from "node:assert/strict";
import { radioWith } from "./helpers/vote-radio.mts";

const MINUTE = 60_000;
// 13:40 in Argentina (UTC−3): a reggae hour of the afternoon, whose library stand-in plays; its block ends at 14:10.
const REGGAE_HOUR = Date.UTC(2026, 11, 22, 16, 40);

const onAir = (controller: { music(): { manual: boolean; genre: string; style?: string; vibe: string; bpm: number } }) => {
  const { manual, ...music } = controller.music();
  return music;
};
const bucket = (m: { genre: string; style?: string; vibe: string }) => `${m.genre}${m.style ? `/${m.style}` : ""}|${m.vibe}`;

test("C1: a cumbia arriba block that closes with no votes hands the next block to the schedule, not cumbia arriba", async (t) => {
  const { controller, chat, clock, messages } = await radioWith(t, ["cumbia", "rock", "pop"], undefined, REGGAE_HOUR, ["arriba"]);
  assert.notEqual(onAir(controller).genre, "cumbia", "the reggae hour plays a stand-in");
  await clock.advance(5 * MINUTE);
  chat.post("@mar_azul", "cumbia");
  await clock.advance(25 * MINUTE + 1000); // 14:10: the voted block of cumbia arriba starts
  const voted = onAir(controller);
  assert.equal(bucket(voted), "cumbia|upbeat");
  await clock.advance(30 * MINUTE); // 14:40: its vote closed with no votes
  const kept = onAir(controller);
  assert.notEqual(bucket(kept), "cumbia|upbeat", "the block after a vote with no votes does not keep cumbia arriba");
  await clock.advance(30 * MINUTE); // 15:10: a reggae hour, whose schedule asks for another genre
  const next = onAir(controller);
  assert.notEqual(next.genre, "cumbia", "the reggae hour's block is not cumbia");
  assert.ok(["rock", "pop"].includes(next.genre), `the next block plays ${next.genre}, an eligible library bucket`);
  assert.equal(next.vibe, "upbeat", "the afternoon's vibe");
  const track = messages.filter((m) => m.type === "library_track").at(-1);
  assert.ok(track.id.startsWith(`${next.genre}-arriba-`), `the library plays ${track.id}, of the new bucket`);
  assert.ok(!messages.some((m) => m.type === "track_sheet"), "nothing is composed");
});
