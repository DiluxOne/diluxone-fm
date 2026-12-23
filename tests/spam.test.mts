// The bot must not look like spam in YouTube's chat (YouTube API Services policies): few replies, never the same
// one over and over, no promotion, no quoting viewers verbatim, never a reply to a round without requests.
import test from "node:test";
import assert from "node:assert/strict";
import { createReplyLimiter, nearlySame, REPLIES_PER_DAY } from "../controller/reply.ts";
import { replyProblem, validateDecision } from "../controller/validation.ts";
import { UsageLog } from "../controller/usage.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { DEFAULTS } from "../controller/settings.ts";
import { RoundRunner } from "../controller/round.ts";
import type { ChatMessage } from "../controller/chat.ts";

test("the daily reply cap defaults to 300", () => {
  assert.equal(REPLIES_PER_DAY, 300);
  assert.equal(DEFAULTS.rounds.repliesPerDay, 300);
});

test("a reply nearly identical to one posted in the last hour is skipped", async () => {
  const sent: string[] = [];
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const reply = createReplyLimiter({ send: (t) => void sent.push(t) }, 300, () => clock);
  assert.equal(await reply("Ronda 3: ganaron las olas, @mar_azul."), true);
  clock += 10 * 60_000;
  assert.equal(await reply("Ronda 4: ¡ganaron las olas, @vale!"), false); // same words, other handle and number
  assert.equal(await reply("Estelita se fue a dormir al médano, @sofi."), true);
  clock += 51 * 60_000; // an hour after the first one
  assert.equal(await reply("Ronda 9: ganaron las olas, @nico."), true);
  assert.deepEqual(sent, ["Ronda 3: ganaron las olas, @mar_azul.", "Estelita se fue a dormir al médano, @sofi.", "Ronda 9: ganaron las olas, @nico."]);
});

test("two replies that differ only in the bot's prefix are the same reply", async () => {
  assert.equal(nearlySame("🤖 DiloFM (IA): Ganaron las olas", "Ganaron las olas"), true);
  assert.equal(nearlySame("Ganaron las olas", "🤖 DiloFM (IA): Ganaron las olas"), true);
  // The prefix's own words never count toward the overlap.
  assert.equal(nearlySame("🤖 DiloFM (IA): Ganaron las olas", "🤖 DiloFM (IA): Estelita duerme la siesta"), false);
  const sent: string[] = [];
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const reply = createReplyLimiter({ send: (t) => void sent.push(t) }, 300, () => clock);
  assert.equal(await reply("🤖 DiloFM (IA): Ganaron las olas"), true);
  clock += 10 * 60_000;
  assert.equal(await reply("Ganaron las olas"), false);
  assert.equal(sent.length, 1);
});

const context = (messages: string[] = []) => ({
  round: 5,
  scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" },
  music: { genre: "bossa", vibe: "chill", bpm: 84 },
  authors: ["@vale", "@mar_azul"],
  messages,
});
const decision = (chat_reply: string) => ({
  round: 5,
  groups: [{ request: "más olas", votes: 2, applied: true }],
  scene: { waves: 0.8, estelita: "watching_sea", time_of_day: "auto" },
  music: { genre: "bossa", vibe: "chill", bpm: 84 },
  screen: "Ronda 5 · ganaron las olas",
  chat_reply,
});

const PROMOS = [
  "¡Suscribite al canal para más olas!",
  "Dale like y compartí, @vale",
  "Activá la campanita así no te perdés nada",
  "Seguinos en Instagram",
  "Don't forget to subscribe!",
  "Smash that like button",
  "Follow us for more",
  "Inscreva-se no canal",
  "Deixe seu like",
  "Mandá un Super Chat para elegir la próxima",
  "Apoyanos en Patreon",
];

test("a reply with promotion or calls to subscribe, like or follow is a reply problem, in any language", () => {
  for (const reply of PROMOS) assert.equal(replyProblem(reply, []), "promotion", reply);
  for (const reply of ["Ganaron las olas, @vale. Gracias por estar.", "Estelita te saluda, @mar_azul", "Seguimos con bossa un rato más"]) {
    assert.equal(replyProblem(reply, []), null, reply);
  }
});

test("a reply that quotes a viewer's message verbatim is a reply problem; names and its own words are not", () => {
  const messages = ["que estelita persiga la espuma por favor", "pongan algo de cumbia", "más olas"];
  for (const reply of ["@vale pidió que estelita persiga la espuma por favor y se la doy", "Ya está: pongan algo de cumbia, dijeron"]) {
    assert.equal(replyProblem(reply, messages), "quote", reply);
  }
  for (const reply of ["Estelita sale a perseguir la espuma, @vale", "Ganaron más olas, @mar_azul", "Cumbia suave para todos"]) {
    assert.equal(replyProblem(reply, messages), null, reply);
  }
});

test("validation does not turn the round down for its reply; it does for promotion on screen", () => {
  assert.equal(validateDecision(decision(PROMOS[0]), context()).ok, true);
  const onScreen = validateDecision({ ...decision("Ganaron las olas"), screen: "Suscribite al canal" }, context());
  assert.equal(onScreen.ok, false);
  if (!onScreen.ok) assert.match(onScreen.errors.join(" "), /promot/);
});

test("a bad reply is dropped and the rest of the round stands, counted and recorded", async () => {
  // The round is decided by counting (controller/decide.ts); Claude only writes the texts (schema/brain.schema.json).
  // Its reply asks to subscribe: the template reply goes out instead, and the decision stands.
  const replies: string[] = [];
  const sent: any[] = [];
  const runner = new RoundRunner({
    brain: async () => ({ ok: true, decision: { resolved: [], screen: "Ganaron las olas", chat_reply: "¡Ganaron las olas! Suscribite al canal" }, durationMs: 1 }),
    broadcast: (m) => sent.push(m),
    reply: (t) => void replies.push(t),
    now: () => Date.parse("2026-10-24T20:00:00Z"),
  });
  runner.receive({ id: "1", author: "@mar_azul", text: "más olas", at: 0 });
  const report = await runner.runRound();
  assert.equal(report.errors, undefined);
  assert.equal(report.replyDropped, "promotion");
  assert.equal(report.fallback, true);
  assert.ok(report.normalized?.includes("chat_reply dropped (promotion)"));
  assert.equal(replies.length, 1);
  assert.doesNotMatch(replies[0], /suscrib/i);
  assert.ok(sent.find((m) => m.type === "round")?.scene.waves > 0.5); // the counted decision stands
  assert.equal(runner.mode, "normal"); // not a failure: no step toward the autopilot

  const usage = new UsageLog({});
  usage.record(report as any);
  const day = usage.day("2026-10-24");
  assert.equal(day.repliesDropped, 1);
  assert.equal(day.normalizations, 1);

  const storage = await openTestStorage();
  try {
    assert.ok((await storage.security.fromReport(report as any)).some((e) => e.type === "reply_dropped"));
  } finally {
    await storage.close();
  }
});

test("a round without valid requests never replies", async () => {
  const replies: string[] = [];
  let brainCalls = 0;
  const runner = new RoundRunner({
    brain: async (input: any) => {
      brainCalls++;
      return { ok: true, decision: { ...decision("hola a todos"), round: input.round }, durationMs: 1 };
    },
    broadcast: () => {},
    reply: (t) => void replies.push(t),
    now: () => Date.parse("2026-10-24T20:00:00Z"),
  });
  const msg = (author: string, text: string): ChatMessage => ({ id: author, author, text, at: 0 });
  runner.receive(msg("@lean", "saludos desde Córdoba!")); // a greeting
  runner.receive(msg("@spam", "bit.ly/regalo")); // filtered
  const report = await runner.runRound();
  assert.equal(report.skipped, "no-requests");
  assert.equal(brainCalls, 0);
  assert.deepEqual(replies, []);
});
