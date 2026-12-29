// With no vote at a reggae hour (#561, C5): the controller plays a library genre instead of composing reggae, and
// tells the scene its schedule, so the library track's title, the scene's "Suena:" (the `schedule` music) and the
// vote's options all name the genre on air.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { libraryTitle, libraryVibe } from "../controller/library.ts";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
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

test("C5: a block that closes with no vote opens the next vote for the music that comes next and names it (#605)", async (t) => {
  // Four genres in "arriba" only: the closed vote has options only for that vibe, the one that plays left out.
  const { messages, clock, lastVote } = await radioWith(t, ["cumbia", "rock", "pop", "jazz"], undefined, REGGAE_HOUR, ["arriba"]);
  const music = messages.find((m) => m.type === "schedule").music;
  assert.equal(music.vibe, "upbeat");
  const offered = (vote: { options: { value: string }[] | null }) => vote.options?.map((o) => o.value) ?? null;
  assert.equal(offered(lastVote())?.includes(music.genre), false, "the first vote leaves the genre on air out");
  await clock.advance(25 * 60_000 + 2000); // the vote closes with no vote: the next one opens (its count a second later)
  // The close hands the next block to the schedule, never the bucket on air (#605), and names it.
  const vote = lastVote();
  const result = vote.result!;
  assert.notEqual(result.value, music.genre, "the next block does not keep the genre on air");
  assert.ok(["cumbia", "rock", "pop", "jazz"].includes(result.value), `the next block plays ${result.value}, a library genre`);
  assert.equal(result.kept, false, "the music changes");
  assert.equal(result.next, strip.playingLabel({ genre: result.value, vibe: "upbeat" }), "the result names what comes next");
  assert.ok(messagesCheck.validate(vote), "the scene accepts the result");
  assert.equal(strip.voteText(messagesCheck.validate(vote), clock.now()).startsWith(`Ahora: ${result.next} · empieza en `), true, "the band says what comes next");
  const next = offered(vote);
  assert.ok(next, "the next vote has options for the vibe that comes next");
  assert.equal(next!.length, 3);
  assert.equal(next!.includes(result.value), false, `the next vote offers ${next}, the genre that comes next among them`);
  // "Now" is still the music on air until the block ends.
  const now = Object.fromEntries(vote.fields.map((f: { field: string; onAir: { value: string } }) => [f.field, f.onAir.value]));
  assert.equal(now["music.genre"], music.genre);
  assert.equal(now["music.vibe"], music.vibe);
});

test("C5: the dev clock moves the schedule the scene hears, and a new stream sends the real hour's back", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-schedule-dev-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const library = await openTestLibrary(dir, ["cumbia", "rock", "pop"].flatMap((g) => ["arriba", "tranqui"].flatMap((v) => Array.from({ length: 6 }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development", library });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  await new Promise((r) => ws.on("open", r));
  t.after(() => {
    controller.setClock(null);
    ws.terminate();
    controller.close();
  });
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const schedule = () => messages.filter((m) => m.type === "schedule").at(-1)?.music;
  const onAir = () => {
    const { manual, ...music } = controller.music() as { manual: boolean };
    return music;
  };
  await settle();
  controller.setClock({ hour: 13, speed: 1 });
  await settle();
  assert.equal(schedule().vibe, "upbeat");
  assert.notEqual(schedule().genre, "reggae");
  assert.deepEqual(schedule(), onAir());
  controller.setClock({ hour: 23, speed: 1 });
  await settle();
  assert.equal(schedule().vibe, "chill", "de noche has no track: tranqui");
  assert.deepEqual(schedule(), onAir());
  assert.ok(messages.filter((m) => m.type === "library_track").at(-1).id.startsWith(`${schedule().genre}-tranqui-`), "the track follows the hour");
  controller.reset();
  await settle();
  assert.deepEqual(schedule(), onAir());
});
