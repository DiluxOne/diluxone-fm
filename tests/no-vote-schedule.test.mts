// With no votes the radio follows the schedule (#605): a block whose vote closes with no music vote does not keep the
// music on air; the next block plays the schedule's music for its hour (an eligible library bucket when the
// schedule's has none), never the bucket that just played when another one is eligible. A voted block decides as ever.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { radioWith } from "./helpers/vote-radio.mts";

const require = createRequire(import.meta.url);
const autopilot = require("../scene/autopilot.js");
const genres = require("../scene/genres.js");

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

// The library of 2026-12-22 (#605): cumbia, pop and rock in tranqui and arriba, bossa and reggae in tranqui.
const EIGHT_BUCKETS = { cumbia: ["tranqui", "arriba"], pop: ["tranqui", "arriba"], rock: ["tranqui", "arriba"], bossa: ["tranqui"], reggae: ["tranqui"] };
// 16:00 in Argentina: twelve blocks run from the afternoon's "arriba" into the evening's "tranqui".
const AFTERNOON = Date.UTC(2026, 11, 22, 19, 0);

test("C2: with 8 eligible buckets and 12 blocks in a row with no votes, no two in a row play the same bucket and at least 4 play", async (t) => {
  const { controller, clock, messages } = await radioWith(t, Object.keys(EIGHT_BUCKETS), undefined, AFTERNOON, EIGHT_BUCKETS);
  await clock.advance(MINUTE);
  const played = [bucket(onAir(controller))];
  for (let i = 1; i < 12; i++) {
    await clock.advance(30 * MINUTE);
    played.push(bucket(onAir(controller)));
  }
  for (let i = 1; i < played.length; i++) assert.notEqual(played[i], played[i - 1], `blocks ${i} and ${i + 1} both play ${played[i]} (${played.join(", ")})`);
  assert.ok(new Set(played).size >= 4, `only ${new Set(played).size} buckets play: ${played.join(", ")}`);
  assert.ok(!messages.some((m) => m.type === "track_sheet"), "every block plays the library, nothing is composed");
});

// 14:10 in Argentina: a cumbia hour, cumbia arriba on air; its block ends at 14:40, still a cumbia hour.
const CUMBIA_HOUR = Date.UTC(2026, 11, 22, 17, 10);

test("C3: a block whose vote closes with votes for a genre plays the voted genre, not the schedule's", async (t) => {
  const { controller, chat, clock } = await radioWith(t, ["cumbia", "rock", "pop"], undefined, CUMBIA_HOUR, ["arriba"]);
  assert.equal(bucket(onAir(controller)), "cumbia|upbeat");
  // What the schedule would hand the next block with no votes: vote for the other one.
  const scheduled = autopilot.musicAt(14 + 40 / 60, { chill: [], upbeat: genres.ORDER.filter((g: string) => ["cumbia", "rock", "pop"].includes(g)), night: [] }, { genre: "cumbia", vibe: "upbeat" }).genre;
  const voted = scheduled === "rock" ? "pop" : "rock";
  await clock.advance(5 * MINUTE);
  chat.post("@mar_azul", voted);
  chat.post("@lean", voted);
  await clock.advance(25 * MINUTE + 1000);
  assert.equal(bucket(onAir(controller)), `${voted}|upbeat`, `the block plays the voted ${voted}`);
});

test("C3: a vote for the music on air keeps it: the schedule never overrides a vote", async (t) => {
  const { controller, chat, clock } = await radioWith(t, ["cumbia", "rock", "pop"], undefined, CUMBIA_HOUR, ["arriba"]);
  assert.equal(bucket(onAir(controller)), "cumbia|upbeat");
  await clock.advance(5 * MINUTE);
  chat.post("@mar_azul", "cumbia");
  await clock.advance(25 * MINUTE + 1000);
  assert.equal(bucket(onAir(controller)), "cumbia|upbeat", "the chat voted for cumbia: cumbia stays");
});
