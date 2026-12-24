// The vote with "Temas ya creados" (#569, C5): it counts only the genres the library can play, in the closed vote (as
// many numbered options as playable genres, 1 to 3) and in the open one (vote.mode "open"); a request for another
// genre changes nothing, and the bot's reply lists what can be asked. With one option there is nothing to choose: the
// vote panel stays hidden and the band carries no vote line.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SettingsStore } from "../controller/settings.ts";
import { chooseOptions } from "../controller/vote-options.ts";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";

const require = createRequire(import.meta.url);
const messagesCheck = require("../scene/messages.js");
const votePanel = require("../scene/vote-panel.js");
const strip = require("../scene/strip-messages.js");

const MIN = 60_000;
const genreCounts = (vote: { fields: { field: string; values: { value: string; votes: number }[] }[] }) =>
  Object.fromEntries((vote.fields.find((f) => f.field === "music.genre")?.values ?? []).map((v) => [v.value, v.votes]));

test("C5: with a floor of 1 option, chooseOptions offers as many numbered options as playable genres, 1 to 3", () => {
  assert.deepEqual(chooseOptions(["cumbia", "rock"], "pop", [], 1)?.map((o) => [o.n, o.value]), [[1, "cumbia"], [2, "rock"]]);
  assert.deepEqual(chooseOptions(["rock"], "rock", [], 1)?.map((o) => [o.n, o.value]), [[1, "rock"]]);
  assert.equal(chooseOptions([], "rock", [], 1), null);
  assert.equal(chooseOptions(["cumbia", "rock"], "pop", []), null, "the open vote's rule stays for 3 by default");
  assert.equal(chooseOptions(["cumbia", "rock", "pop", "jazz"], "rock", [], 1)?.length, 3);
});

test("C5: in the closed vote the options are the two playable genres, and a vote for jazz changes nothing", async (t) => {
  const radio = await sourceRadio(t, { tracks: libraryTracks(["cumbia", "rock"], ["arriba", "tranqui"], 8) });
  const vote = radio.lastVote();
  assert.deepEqual(vote.options.map((o: { n: number; value: string }) => [o.n, o.value]), [[1, "cumbia"], [2, "rock"]]);
  assert.ok(messagesCheck.validate(vote), "the scene accepts a vote of two options");
  for (const a of ["@a", "@b", "@c", "@d"]) radio.chat.post(a, "pongan jazz");
  await radio.clock.advance(1_500);
  assert.deepEqual(genreCounts(radio.lastVote()), {}, "jazz counts for nothing");
  await radio.clock.advance(30 * MIN);
  // A vote with no counted vote follows the schedule (#605): a playable genre, never jazz.
  const after = radio.controller.music().genre;
  assert.notEqual(after, "jazz", "jazz never plays");
  assert.ok(["cumbia", "rock"].includes(after), `the next block plays ${after}, a playable genre`);
  assert.equal(radio.calls.length, 0);
});

test("C5: in the open vote only the playable genres count, and the reply lists what can be asked", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, vote: { mode: "open" } } });
  const radio = await sourceRadio(t, { settings });
  const replies: string[] = [];
  radio.chat.on("reply", (r: { text: string }) => replies.push(r.text));
  assert.equal(radio.lastVote().options, null, "the open vote has no options");
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, "pongan jazz");
  radio.chat.post("@d", "pongan rock");
  await radio.clock.advance(1_500);
  assert.deepEqual(genreCounts(radio.lastVote()), { rock: 1 }, "jazz is not counted, rock is");
  await radio.clock.advance(5 * MIN); // the first pass answers
  const reply = replies.at(-1) ?? "";
  for (const label of ["cumbia", "pop", "rock"]) assert.match(reply.toLowerCase(), new RegExp(label), `the reply lists ${label}: ${reply}`);
  assert.doesNotMatch(reply, /\b1 /, "the open vote's list has no numbers");
  await radio.clock.advance(25 * MIN);
  assert.equal(radio.controller.music().genre, "rock", "the one playable request wins");
  assert.equal(radio.calls.length, 0);
});

test("C5: with one playable genre the vote has one option, its panel stays hidden and the band carries no vote line", async (t) => {
  const radio = await sourceRadio(t, { tracks: libraryTracks(["pop"], ["arriba", "tranqui"], 8) });
  const vote = radio.lastVote();
  assert.deepEqual(vote.options.map((o: { value: string }) => o.value), ["pop"]);
  const checked = messagesCheck.validate(vote);
  assert.ok(checked, "the scene accepts one option");
  const panel = votePanel.create();
  panel.feed(checked, vote.closesAt - 20 * MIN);
  assert.equal(panel.visible(vote.closesAt - 20 * MIN), false, "the panel stays hidden as the vote opens");
  assert.equal(panel.visible(vote.closesAt - 30_000), false, "and before the close");
  assert.equal(strip.voteText(checked, vote.closesAt - 20 * MIN), null, "no vote line in the band");
  // Its result after the close: nothing to say either.
  const closed = { ...checked, result: { value: "pop", label: "Pop", n: 1, options: [{ n: 1, value: "pop", label: "Pop", votes: 2 }], fields: [] }, decidedAt: vote.closesAt };
  assert.equal(panel.visible(vote.closesAt + 1_000), false);
  assert.equal(strip.voteText(closed, vote.closesAt + 1_000), null);
  // More than three options or a gap in the numbers is still refused.
  const four = { ...vote, options: [1, 2, 3, 4].map((n) => ({ n, value: "pop", label: "Pop", votes: 0 })) };
  assert.equal(messagesCheck.validate(four), null);
  const gap = { ...vote, options: [{ n: 2, value: "pop", label: "Pop", votes: 0 }] };
  assert.equal(messagesCheck.validate(gap), null);
});
