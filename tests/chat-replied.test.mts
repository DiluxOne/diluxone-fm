// #443 C5: after a pass where the bot replied in the chat, the scene says so in one fixed line, "La radio le respondió
// al chat", and the reply's text never leaves the controller toward the scene.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { RoundRunner, type SceneMessage } from "../controller/round.ts";
import { createReplyLimiter } from "../controller/reply.ts";
import type { ChatMessage } from "../controller/chat.ts";

const require = createRequire(import.meta.url);
const messages = require("../scene/messages.js");
const ticker = require("../scene/ticker.js");
const stripMessages = require("../scene/strip-messages.js");

const REPLY = "¡Va cumbia para la playa, gente linda!";
let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, channel: `UC-${author}`, text, at: 0 });

function setup(reply: (text: string) => unknown) {
  const sent: SceneMessage[] = [];
  const clock = Date.parse("2026-10-24T20:00:00Z");
  const runner = new RoundRunner({
    brain: async () => ({ ok: true, decision: { resolved: [], screen: "Piden cumbia", chat_reply: REPLY }, durationMs: 5 }),
    broadcast: (m) => sent.push(m),
    reply,
    now: () => clock,
  });
  return { runner, sent };
}

const replied = (sent: SceneMessage[]) => sent.filter((m) => m.type === "chat_replied");

for (const run of ["runPass", "runRound"] as const) {
  test(`C5: ${run}: a posted reply sends one fieldless chat_replied to the scene, and its text goes nowhere there`, async () => {
    const posted: string[] = [];
    const { runner, sent } = setup(async (text) => (posted.push(text), true));
    runner.receive(msg("@ana", "cumbia por favor"));
    await runner[run]();
    assert.equal(posted.length, 1, "the reply went out");
    assert.deepEqual(replied(sent), [{ type: "chat_replied" }]);
    assert.ok(!JSON.stringify(sent).includes(posted[0]!), "the reply's text never reaches the scene");
  });

  test(`C5: ${run}: no chat_replied when the reply was held back (the limiter or the post said no)`, async () => {
    const { runner, sent } = setup(async () => false);
    runner.receive(msg("@ana", "cumbia por favor"));
    await runner[run]();
    assert.deepEqual(replied(sent), []);
  });
}

test("C5: a pass with nothing to answer sends no chat_replied", async () => {
  const { runner, sent } = setup(async () => true);
  await runner.runPass();
  assert.deepEqual(replied(sent), []);
});

test("C5: the reply limiter says whether the post went out: refused by the cap or a repeat, or the sink not posting", async () => {
  let posts = 0;
  const ok = createReplyLimiter({ send: () => void posts++ }, 1);
  assert.equal(await ok("hola gente"), true);
  assert.equal(await ok("otra cosa distinta"), false, "past the day's cap");
  assert.equal(posts, 1);
  const skipped = createReplyLimiter({ send: async () => false }, 5);
  assert.equal(await skipped("hola gente"), false, "the sink skipped it (no live chat, no quota, an error)");
});

test("C5: the scene accepts chat_replied with no fields, and drops anything a forged frame adds", () => {
  assert.deepEqual(messages.validate({ type: "chat_replied" }), { type: "chat_replied" });
  assert.deepEqual(messages.validate({ type: "chat_replied", text: REPLY }), { type: "chat_replied" });
});

test("C5: the strip shows the fixed line at once, over the rotation, and never another text", () => {
  const T0 = 1_000_000;
  const strip = ticker.createStrip({ start: T0 });
  strip.setMessages(stripMessages.defaults(), T0);
  strip.reply(T0 + 60_000);
  const shown = strip.current(T0 + 60_000);
  assert.equal(shown?.kind, "reply");
  assert.equal(shown?.text, "La radio le respondió al chat");
  assert.equal(shown?.text, stripMessages.REPLY_TEXT);
});

test("C5: with the reply kind off, the line does not show", () => {
  const T0 = 1_000_000;
  const strip = ticker.createStrip({ start: T0 });
  strip.setMessages(stripMessages.defaults().map((m: { kind: string }) => (m.kind === "reply" ? { ...m, enabled: false } : m)), T0);
  strip.reply(T0 + 60_000);
  assert.notEqual(strip.current(T0 + 60_000)?.kind, "reply");
});

test("C5: after a pass, the reply line waits for the pass's result and the new track, and then shows", () => {
  const T0 = 1_000_000;
  const strip = ticker.createStrip({ start: T0 });
  strip.setMessages(stripMessages.defaults(), T0);
  const t = T0 + 60_000;
  strip.round("Ganó la cumbia", t);
  strip.reply(t + 100);
  strip.track("♪ Cumbia tranqui · La ola", t + 1600);
  const order: string[] = [];
  for (let s = t; s < t + 60_000; s += 250) {
    const c = strip.current(s);
    if (c && c.kind !== order.at(-1)) order.push(c.kind);
  }
  assert.deepEqual(order.slice(0, 3), ["round", "track", "reply"]);
});
