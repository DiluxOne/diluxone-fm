// With no vote at a reggae hour (#561, C5): the controller plays a library genre instead of composing reggae, and
// tells the scene its schedule, so the library track's title, the scene's "Suena:" (the `schedule` music) and the
// vote's options all name the genre on air.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { libraryTitle, libraryVibe } from "../controller/library.ts";
import { radioWith } from "./helpers/vote-radio.mts";

const require = createRequire(import.meta.url);
const messagesCheck = require("../scene/messages.js");
const strip = require("../scene/strip-messages.js");

// 13:10 in Argentina (UTC−3): a reggae hour of the schedule's afternoon.
const REGGAE_HOUR = Date.UTC(2026, 11, 19, 16, 10);

test("C5: at a reggae hour with cumbia, rock and pop approved, the library plays and the schedule, title and vote agree", async (t) => {
  const { messages, lastVote } = await radioWith(t, ["cumbia", "rock", "pop"], undefined, REGGAE_HOUR);
  const schedule = messages.find((m) => m.type === "schedule");
  assert.ok(schedule, "the controller tells the scene its schedule");
  assert.ok(messagesCheck.validate(schedule), "the scene accepts the schedule message");
  const music = schedule.music;
  assert.ok(["cumbia", "rock", "pop"].includes(music.genre), `the schedule plays ${music.genre}, not a library genre`);
  assert.notEqual(music.genre, "reggae");
  assert.ok(!messages.some((m) => m.type === "track_sheet"), "nothing is composed");
  const track = messages.find((m) => m.type === "library_track");
  assert.ok(track, "a library track plays");
  assert.equal(track.title, libraryTitle(music.genre, libraryVibe(music.vibe)!));
  assert.ok(track.id.startsWith(`${music.genre}-`), `track ${track.id} is of ${music.genre}`);
  // "Suena:" names the same music the track's title does.
  assert.equal(strip.playingLabel(music).toLowerCase(), track.title.toLowerCase());
  // The vote offers the library's genres for the vibe on air, the one playing among them.
  const options = lastVote().options;
  assert.ok(options, "the closed vote has options");
  assert.deepEqual(options.map((o: { value: string }) => o.value).sort(), ["cumbia", "pop", "rock"]);
});

test("C5: a block that closes with no vote opens the next vote for the music on air and names it as what plays", async (t) => {
  // Four genres in "arriba" only: the closed vote has options only for that vibe, the one on air left out.
  const { messages, clock, lastVote } = await radioWith(t, ["cumbia", "rock", "pop", "jazz"], undefined, REGGAE_HOUR, ["arriba"]);
  const music = messages.find((m) => m.type === "schedule").music;
  assert.equal(music.vibe, "upbeat");
  const offered = (vote: { options: { value: string }[] | null }) => vote.options?.map((o) => o.value) ?? null;
  assert.equal(offered(lastVote())?.includes(music.genre), false, "the first vote leaves the genre on air out");
  await clock.advance(25 * 60_000); // the vote closes with no vote: the next one opens
  const next = offered(lastVote());
  assert.ok(next, "the next vote has options for the vibe on air");
  assert.equal(next!.length, 3);
  assert.equal(next!.includes(music.genre), false, `the next vote offers ${next}, the genre on air among them`);
  // The close names what keeps playing, never the runner's old default.
  const vote = lastVote();
  assert.equal(vote.result?.value, music.genre);
  const now = Object.fromEntries(vote.fields.map((f: { field: string; onAir: { value: string } }) => [f.field, f.onAir.value]));
  assert.equal(now["music.genre"], music.genre);
  assert.equal(now["music.vibe"], music.vibe);
});
