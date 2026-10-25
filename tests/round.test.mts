import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

type Sent = { type: string; [key: string]: unknown };

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

function decisionFor(input: any, change: Record<string, unknown> = {}) {
  return {
    round: input.round,
    groups: [{ request: "más olas", votes: 2, applied: true }, { request: "algo más tranquilo", votes: 1, applied: false }],
    scene: { ...input.current_state.scene, waves: 0.8 },
    music: input.current_state.music,
    screen: `Ronda ${input.round} · ganaron las olas`,
    chat_reply: "Ganaron las olas, @mar_azul.",
    ...change,
  };
}

function setup(brainImpl?: (input: any) => BrainResult, options: { maxPerHour?: number } = {}) {
  const sent: Sent[] = [];
  const replies: string[] = [];
  const inputs: any[] = [];
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return brainImpl ? brainImpl(input) : { ok: true, decision: decisionFor(input), durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: (text) => {
      replies.push(text);
    },
    now: () => clock,
    maxPerHour: options.maxPerHour ?? 20,
  });
  return { runner, sent, replies, inputs, advance: (ms: number) => (clock += ms) };
}

test("no valid messages: the brain is not called", async () => {
  const { runner, inputs } = setup();
  runner.receive(msg("@a", "www.spam.com"));
  const report = await runner.runRound();
  assert.equal(report.skipped, "no-requests");
  assert.equal(inputs.length, 0);
});

test("greetings go to the scene and never to the brain", async () => {
  const { runner, sent, inputs } = setup();
  runner.receive(msg("@lean", "saludos desde Córdoba!"));
  runner.receive(msg("@mar_azul", "más olas!!"));
  await runner.runRound();
  assert.deepEqual(sent.find((m) => m.type === "greetings"), { type: "greetings", items: [{ author: "@lean", text: "saludos desde Córdoba!" }] });
  assert.deepEqual(inputs[0].messages, [{ text: "más olas!!", authors: 1, sample_authors: ["@mar_azul"] }]);
  assert.deepEqual(inputs[0].audience, { authors: 1, messages: 1 });
});

test("builds the brain input from the current state, one message per author", async () => {
  const { runner, inputs } = setup();
  runner.receive(msg("@mar_azul", "más olas!!"));
  runner.receive(msg("@mar_azul", "MÁS OLAS"));
  runner.receive(msg("@vale", "que estelita persiga la espuma"));
  await runner.runRound();
  const input = inputs[0];
  assert.equal(input.round, 1);
  assert.equal(input.argentina_time, "17:00");
  assert.deepEqual(input.current_state.scene, { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" });
  assert.deepEqual(input.current_state.music, { genre: "bossa", vibe: "chill", bpm: 64 });
  assert.equal(typeof input.current_state.current_track, "string");
  assert.deepEqual(input.pending_requests, []);
  assert.equal(input.messages.length, 2);
});

test("a valid decision changes the scene, replies once and becomes the new state", async () => {
  const { runner, sent, replies, inputs } = setup((input) => ({
    ok: true,
    decision: decisionFor(input, { track_title: "Siesta en el médano" }),
    durationMs: 5,
  }));
  runner.receive(msg("@mar_azul", "más olas!!"));
  const report = await runner.runRound();
  assert.equal(report.decision?.scene.waves, 0.8);
  const round = sent.find((m) => m.type === "round");
  assert.deepEqual(round, {
    type: "round",
    round: 1,
    scene: { waves: 0.8, estelita: "watching_sea", time_of_day: "auto" },
    music: { genre: "bossa", vibe: "chill", bpm: 64 },
    screen: "Ronda 1 · ganaron las olas",
  });
  assert.deepEqual(sent.find((m) => m.type === "track"), { type: "track", title: "Siesta en el médano", number: 2 });
  assert.deepEqual(replies, ["Ganaron las olas, @mar_azul."]);

  runner.receive(msg("@ana", "algo más tranquilo"));
  await runner.runRound();
  assert.equal(inputs[1].round, 2);
  assert.equal(inputs[1].current_state.scene.waves, 0.8);
  assert.equal(inputs[1].current_state.current_track, "Siesta en el médano");
  assert.deepEqual(inputs[1].pending_requests, ["algo más tranquilo"]);
});

test("an invalid decision is discarded and the scene stays as it is", async () => {
  const { runner, sent, replies } = setup((input) => ({
    ok: true,
    decision: decisionFor(input, { music: { genre: "bossa", vibe: "chill", bpm: 110 } }),
    durationMs: 5,
  }));
  runner.receive(msg("@mar_azul", "más rápido"));
  const report = await runner.runRound();
  assert.ok(report.errors?.some((e) => /bpm/.test(e)));
  assert.equal(sent.filter((m) => m.type === "round").length, 0);
  assert.equal(replies.length, 0);
});

test("three failures in a row hand over to the autopilot, a good round takes it back", async () => {
  let fail = true;
  const { runner, sent } = setup((input) =>
    fail ? { ok: false, error: "timeout", usageLimit: false, durationMs: 60000 } : { ok: true, decision: decisionFor(input), durationMs: 5 },
  );
  for (let i = 0; i < 2; i++) {
    runner.receive(msg("@mar_azul", "más olas"));
    await runner.runRound();
  }
  assert.equal(sent.filter((m) => m.type === "status").length, 0);
  runner.receive(msg("@mar_azul", "más olas"));
  await runner.runRound();
  assert.deepEqual(sent.at(-1), { type: "status", mode: "autopilot" });
  assert.equal(runner.mode, "autopilot");

  fail = false;
  runner.receive(msg("@mar_azul", "más olas"));
  await runner.runRound();
  assert.ok(sent.some((m) => m.type === "status" && m.mode === "normal"));
  assert.equal(runner.mode, "normal");
});

test("a usage limit error hands over to the autopilot at once", async () => {
  const { runner, sent } = setup(() => ({ ok: false, error: "usage limit reached", usageLimit: true, durationMs: 900 }));
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  assert.deepEqual(sent.at(-1), { type: "status", mode: "autopilot" });
});

test("while on autopilot the brain sees what the scene is showing", async () => {
  let fail = true;
  const { runner, inputs } = setup((input) =>
    fail ? { ok: false, error: "x", usageLimit: true, durationMs: 1 } : { ok: true, decision: decisionFor(input), durationMs: 5 },
  );
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  fail = false;
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  // 17:00 in Argentina is the afternoon slot of the autopilot: cumbia or reggae, "arriba".
  assert.equal(inputs[1].current_state.music.vibe, "upbeat");
  assert.ok(["cumbia", "reggae"].includes(inputs[1].current_state.music.genre));
  assert.equal(inputs[1].current_state.scene.time_of_day, "auto");
});

test("caps the rounds per hour", async () => {
  const { runner, inputs, advance } = setup(undefined, { maxPerHour: 2 });
  for (let i = 0; i < 3; i++) {
    runner.receive(msg("@a", "más olas"));
    await runner.runRound();
    advance(60_000);
  }
  assert.equal(inputs.length, 2);
  advance(60 * 60_000);
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  assert.equal(inputs.length, 3);
});

test("the snapshot brings a new scene up to date", async () => {
  const { runner } = setup();
  runner.receive(msg("@mar_azul", "más olas!!"));
  await runner.runRound();
  const types = runner.snapshot().map((m) => m.type);
  assert.deepEqual(types, ["status", "track", "round"]);
});

test("the bot replies at most the daily cap, counted per Argentina day", async () => {
  const { createReplyLimiter } = await import("../controller/reply.ts");
  const sent: string[] = [];
  let clock = Date.parse("2026-10-25T02:00:00Z"); // 23:00 in Argentina
  const reply = createReplyLimiter({ send: (t) => void sent.push(t) }, 2, () => clock);
  assert.equal(await reply("a"), true);
  assert.equal(await reply("b"), true);
  assert.equal(await reply("c"), false);
  clock = Date.parse("2026-10-25T03:00:00Z"); // midnight in Argentina
  assert.equal(await reply("d"), true);
  assert.deepEqual(sent, ["a", "b", "d"]);
});

test("answers a question even when nothing changes", async () => {
  const answer = "Podés pedir cumbia, bossa, reggae, lofi, electrónica o jazz, tranqui, arriba o de noche.";
  const { runner, replies, sent } = setup((input) => ({
    ok: true,
    decision: {
      ...decisionFor(input, { chat_reply: answer }),
      groups: [],
      scene: input.current_state.scene,
      screen: "",
    },
    durationMs: 5,
  }));
  runner.receive(msg("@pablo", "¿qué música hay?"));
  await runner.runRound();
  assert.deepEqual(replies, [answer]);
  assert.ok(sent.some((m) => m.type === "round"));
});

test("a crowd of 1000 costs one brain call with a short summary", async () => {
  const { runner, inputs } = setup();
  const kinds = ["más olas", "cumbia!!", "que duerma Estelita", "más tranqui", "¿qué música hay?", "jazz de noche"];
  for (let i = 0; i < 1000; i++) runner.receive(msg(`@viewer${i}`, `${kinds[i % kinds.length]}${i % 7 === 0 ? " porfa" : ""}`));
  const started = Date.now();
  await runner.runRound();
  assert.ok(Date.now() - started < 500);
  assert.equal(inputs.length, 1);
  assert.ok(inputs[0].messages.length <= 50);
  assert.deepEqual(inputs[0].audience, { authors: 1000, messages: 1000 });
  assert.ok(inputs[0].messages.some((m: any) => m.text.startsWith("¿qué música hay?")));
});
