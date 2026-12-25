import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { useSecurityLog } from "../controller/store/events.ts";

type Sent = { type: string; [key: string]: unknown };

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

// What Claude adds to a round (schema/brain.schema.json): the texts, and what it resolved.
function answerFor(_input: any, change: Record<string, unknown> = {}) {
  return { resolved: [], screen: "Ganaron las olas", chat_reply: "Ganaron las olas, @mar_azul.", ...change };
}

function setup(brainImpl?: (input: any) => BrainResult | Promise<BrainResult>, options: { maxPerHour?: number; brainTimeoutMs?: number } = {}) {
  const sent: Sent[] = [];
  const replies: string[] = [];
  const inputs: any[] = [];
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return brainImpl ? brainImpl(input) : { ok: true, decision: answerFor(input), durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: (text) => {
      replies.push(text);
    },
    now: () => clock,
    maxPerHour: options.maxPerHour ?? 20,
    ...(options.brainTimeoutMs && { brainTimeoutMs: options.brainTimeoutMs }),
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
  // "más olas" was read clearly: the brain only hears the outcome
  assert.deepEqual(inputs[0].messages, []);
  assert.equal(inputs[0].decided.changes[0].what, "más olas");
  assert.deepEqual(inputs[0].audience, { authors: 1, messages: 1 });
});

test("a greeting with an artist, a link or a promotion stays off screen; the other greetings go on", async () => {
  const { runner, sent } = setup();
  runner.receive(msg("@juancho", "Saludos desde Córdoba, seguime en instagram juancho_dj"));
  runner.receive(msg("@rosarino", "saludos desde Rosario escuchando Soda Stereo"));
  runner.receive(msg("@limeño", "hola desde Lima, entren a mipagina.com"));
  runner.receive(msg("@lean", "saludos desde Mar del Plata!"));
  runner.receive(msg("@mar_azul", "más olas!!"));
  const report = await runner.runRound();
  assert.deepEqual((sent.find((m) => m.type === "greetings") as any).items, [{ author: "@lean", text: "saludos desde Mar del Plata!" }]);
  assert.equal(report.greetingsShown, 1);
  assert.deepEqual(report.greetings.map((m) => m.author), ["@lean"]);
  const reasons = Object.fromEntries(report.dropped.map((d) => [d.message.author, d.reason]));
  assert.deepEqual(reasons, { "@juancho": "link", "@rosarino": "screen", "@limeño": "link" });
  // the round still runs on the vote
  assert.ok(report.decision);
});

test("a greeting kept off screen that also asks for something still votes", async () => {
  const { runner, sent } = setup();
  runner.receive(msg("@rosarino", "saludos desde Rosario escuchando Soda Stereo, pongan cumbia"));
  const report = await runner.runRound();
  assert.ok(!sent.some((m) => m.type === "greetings"));
  assert.equal(report.decision?.music.genre, "cumbia");
});

test("a greeting that also asks for something counts as a request", async () => {
  const { runner, sent } = setup();
  runner.receive(msg("@lean", "saludos desde Córdoba! pongan cumbia"));
  const report = await runner.runRound();
  assert.ok(sent.some((m) => m.type === "greetings"));
  assert.equal(report.decision?.music.genre, "cumbia");
});

test("the round is decided by counting, one vote per author", async () => {
  const { runner, inputs } = setup();
  runner.receive(msg("@mar_azul", "más olas!!"));
  runner.receive(msg("@mar_azul", "MÁS OLAS"));
  runner.receive(msg("@vale", "que estelita persiga la espuma"));
  const report = await runner.runRound();
  const input = inputs[0];
  assert.equal(input.round, 1);
  assert.equal(input.argentina_time, "17:00");
  // Estelita's line (#619) started "que corra" as soon as it was read: the round counts only the rest.
  assert.deepEqual(input.current_state.scene, { waves: 0.5, estelita: "chasing_foam", time_of_day: "auto" });
  assert.deepEqual(input.current_state.music, { genre: "bossa", vibe: "chill", bpm: 64 });
  assert.deepEqual(report.decision?.scene, { waves: 0.8, estelita: "chasing_foam", time_of_day: "auto" });
  assert.deepEqual(report.decision?.groups.map((g) => [g.request, g.votes]), [["más olas", 1]]);
  assert.deepEqual(input.decided.estelita_done, ["chasing_foam"]);
  assert.ok((report.decideMs ?? 99) < 50);
});

test("clear requests go on air before the brain answers; the brain writes the texts", async () => {
  let release: (r: BrainResult) => void = () => {};
  const { runner, sent, replies } = setup(() => new Promise((resolve) => (release = resolve)));
  runner.receive(msg("@mar_azul", "más olas!!"));
  const done = runner.runRound();
  await new Promise((r) => setImmediate(r));
  assert.equal(runner.scene.waves, 0.8);
  assert.equal(sent.filter((m) => m.type === "round").length, 1);
  release({ ok: true, decision: answerFor(null, { screen: "Olas grandes en Mar de Ajó" }), durationMs: 5 });
  const report = await done;
  assert.deepEqual(replies, ["Ganaron las olas, @mar_azul."]);
  assert.equal((sent.filter((m) => m.type === "round").at(-1) as any).screen, "Olas grandes en Mar de Ajó");
  assert.equal(report.fallback, undefined);
});

test("what the classifier couldn't read waits for the brain, and its resolution counts", async () => {
  const { runner, inputs } = setup((input) => ({
    ok: true,
    decision: answerFor(input, { resolved: [{ id: input.messages[0].id, genre: "cumbia", uncovered: "artist", asked: "los wachiturros" }], chat_reply: "¡Va cumbia villera de la nuestra!" }),
    durationMs: 5,
  }));
  runner.receive(msg("@a", "algo de los wachiturros"));
  const report = await runner.runRound();
  assert.equal(inputs[0].messages[0].text, "algo de los wachiturros");
  assert.equal(report.decision?.music.genre, "cumbia");
  assert.deepEqual(report.uncovered, [{ kind: "artist", name: "los wachiturros", mapped_to: "cumbia", votes: 1, example: "algo de los wachiturros" }]);
});

test("a clear round goes on air at once, and a chatter item the brain resolves updates it", async () => {
  let release: (r: BrainResult) => void = () => {};
  let seen: any = null;
  const { runner } = setup((input) => ((seen = input), new Promise((resolve) => (release = resolve))));
  runner.music = { genre: "jazz", vibe: "chill", bpm: 84 };
  runner.receive(msg("@a", "más olas"));
  runner.receive(msg("@b", "bossita para la tarde"));
  runner.receive(msg("@c", "bossita para la tarde"));
  const done = runner.runRound();
  await new Promise((r) => setImmediate(r));
  assert.equal(runner.scene.waves, 0.8);
  const id = seen.messages.find((m: any) => m.text === "bossita para la tarde").id;
  release({ ok: true, decision: answerFor(null, { resolved: [{ id, genre: "bossa" }] }), durationMs: 5 });
  const report = await done;
  assert.equal(report.decision?.music.genre, "bossa");
  assert.equal(runner.music.genre, "bossa");
  assert.equal(runner.scene.waves, 0.8);
});

test("a reply that names an artist is replaced by the template; the changes stand", async () => {
  const { runner, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { chat_reply: "¡Va Gilda para todos!" }), durationMs: 5 }));
  runner.receive(msg("@a", "una de la gilda porfa"));
  const report = await runner.runRound();
  assert.equal(report.decision?.music.genre, "cumbia");
  assert.ok(report.fallback);
  assert.deepEqual(replies, ["¡Va cumbia!"]);
});

test("when the brain fails or is late, the decision stands with the template reply", async () => {
  const { runner, replies } = setup(() => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 60000 }));
  runner.receive(msg("@a", "MÁS OLAS!!!"));
  runner.receive(msg("@b", "más olas porfa"));
  runner.receive(msg("@c", "que duerma la perri"));
  const report = await runner.runRound();
  assert.deepEqual(report.errors, ["timeout"]);
  assert.ok(report.fallback);
  assert.deepEqual(runner.scene, { waves: 0.8, estelita: "sleeping", time_of_day: "auto" });
  assert.deepEqual(replies, ["¡Va más olas! Estelita ya se echó a dormir."]);

  const slow = setup(() => new Promise(() => {}), { brainTimeoutMs: 30 });
  slow.runner.receive(msg("@a", "cumbia!!"));
  const late = await slow.runner.runRound();
  assert.match(late.errors?.[0] || "", /no answer in 30 ms/);
  assert.equal(slow.runner.music.genre, "cumbia");
  assert.deepEqual(slow.replies, ["¡Va cumbia!"]);
});

test("rounds never overlap: a round waiting for the brain keeps the next one out, and its messages wait", async () => {
  let release: (r: BrainResult) => void = () => {};
  let calls = 0;
  const { runner } = setup(() => (calls++, new Promise((resolve) => (release = resolve))));
  runner.receive(msg("@a", "algo raro que nadie entiende"));
  const first = runner.runRound();
  await new Promise((r) => setImmediate(r));
  runner.receive(msg("@b", "más olas"));
  assert.equal((await runner.runRound()).skipped, "running");
  release({ ok: true, decision: answerFor(null), durationMs: 40_000 });
  await first;
  const next = runner.runRound();
  await new Promise((r) => setImmediate(r));
  release({ ok: true, decision: answerFor(null), durationMs: 5 });
  assert.equal((await next).decision?.scene.waves, 0.8);
  assert.equal(calls, 2);
});

test("a tie keeps it as it is and asks the chat to break it", async () => {
  const { runner, inputs } = setup();
  runner.receive(msg("@a", "más rápido"));
  runner.receive(msg("@b", "más lento"));
  const report = await runner.runRound();
  assert.equal(runner.music.bpm, 64);
  assert.deepEqual(inputs[0].decided.ties, [{ field: "music.bpm", between: ["más rápido", "más lento"], commands: ["!rapido", "!lento"] }]);
  assert.equal(report.decided?.ties.length, 1);
});

test("a new genre holds a few minutes unless a clear majority asks again", async () => {
  const { runner, advance, inputs } = setup();
  runner.receive(msg("@a", "cumbia!!"));
  await runner.runRound();
  assert.equal(runner.music.genre, "cumbia");
  advance(60_000);
  // one person can't flip it back within the hold
  runner.receive(msg("@b", "lofi porfa"));
  await runner.runRound();
  assert.equal(runner.music.genre, "cumbia");
  assert.deepEqual(inputs[1].decided.held, [{ field: "music.genre", stays: "cumbia", asked: "lofi", votes: 1 }]);
  // a clear majority: 60 % of the votes and twice the current genre's
  advance(30_000);
  for (const a of ["@e", "@f", "@g", "@h"]) runner.receive(msg(a, "lofi"));
  runner.receive(msg("@i", "cumbia"));
  await runner.runRound();
  assert.equal(runner.music.genre, "lofi");
  // and past the hold, a plain win is enough
  advance(4 * 60_000);
  runner.receive(msg("@j", "jazz"));
  await runner.runRound();
  assert.equal(runner.music.genre, "jazz");
});

test("three failures in a row hand over to the autopilot, a good round takes it back", async () => {
  let fail = true;
  const { runner, sent } = setup((input) =>
    fail ? { ok: false, error: "timeout", usageLimit: false, durationMs: 60000 } : { ok: true, decision: answerFor(input), durationMs: 5 },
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
    fail ? { ok: false, error: "x", usageLimit: true, durationMs: 1 } : { ok: true, decision: answerFor(input), durationMs: 5 },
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

test("#561: on autopilot the brain sees the schedule at the dev clock's hour, the one the scene hears", async (t) => {
  const { autopilotState } = await import("../controller/autopilot.ts");
  const sceneClock = (await import("../scene/clock.js")).default;
  let fail = true;
  const { runner, inputs } = setup((input) =>
    fail ? { ok: false, error: "x", usageLimit: true, durationMs: 1 } : { ok: true, decision: answerFor(input), durationMs: 5 },
  );
  const real = Date.parse("2026-10-24T20:00:00Z"); // 17:00 in Argentina
  sceneClock.setFake({ hour: 3, speed: 1 }, real);
  t.after(() => sceneClock.setFake(null));
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  fail = false;
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  const simulated = autopilotState(sceneClock.now(real).getTime()).music;
  assert.notDeepEqual(simulated, autopilotState(real).music, "3:00 and 17:00 play different music");
  assert.deepEqual(inputs[1].current_state.music, simulated);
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

test("C3: with the default runner a busy chat and a pass every minute run at most 20 brain calls an hour, the rest capped", async () => {
  const { UsageLog } = await import("../controller/usage.ts");
  const start = Date.parse("2026-10-24T20:00:00Z");
  let clock = start;
  const inputs: any[] = [];
  const replies: string[] = [];
  // No maxPerHour: the default (ROUNDS_PER_HOUR).
  const runner = new RoundRunner({
    brain: async (input) => (inputs.push(input), { ok: true, decision: answerFor(input, { chat_reply: `Gracias por estar, son ${input.pass}.` }), durationMs: 5 }),
    broadcast: () => {},
    reply: (text) => void replies.push(text),
    now: () => clock,
  });
  const usage = new UsageLog({ now: () => clock });
  const reports: any[] = [];
  runner.on("report", (r) => (reports.push(r), usage.record(r)));
  const kinds = ["más olas", "me encanta ver el mar desde acá", "¿qué se puede pedir?", "que duerma Estelita"];
  for (let minute = 0; minute < 60; minute++) {
    // 32 different people every minute, some of whom the classifier cannot read.
    for (let i = 0; i < 32; i++) runner.receive(msg(`@viewer${minute}_${i}`, kinds[i % kinds.length]));
    await runner.runPass();
    clock += 60_000;
  }
  assert.equal(reports.length, 60);
  assert.equal(inputs.length, 20);
  const capped = reports.filter((r) => r.capped);
  assert.equal(capped.length, 40);
  // A capped pass still runs without Claude: the count applies and the bot gives the template reply.
  for (const r of capped) {
    assert.equal(r.skipped, undefined);
    assert.equal(r.brainMs, undefined);
    assert.ok(r.decision);
  }
  assert.equal(replies.length, 60);
  assert.equal(usage.today().skippedCap, 40);
  assert.equal(usage.today().brainCalls, 20);
  // The window slides: an hour after the first call, Claude is asked again.
  clock = start + 61 * 60_000;
  runner.receive(msg("@later", "me encanta ver el mar desde acá"));
  const later = await runner.runPass();
  assert.equal(later.capped, undefined);
  assert.equal(inputs.length, 21);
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
  const { runner, replies, inputs } = setup((input) => ({ ok: true, decision: answerFor(input, { chat_reply: answer, screen: "" }), durationMs: 5 }));
  runner.receive(msg("@pablo", "¿qué música hay?"));
  await runner.runRound();
  assert.equal(inputs[0].messages[0].text, "¿qué música hay?");
  assert.deepEqual(replies, [answer]);
});

test("a crowd of 1000 costs one brain call with a short summary", async () => {
  const { runner, inputs } = setup();
  const kinds = ["más olas", "cumbia!!", "que duerma Estelita", "más tranqui", "¿qué música hay?", "jazz de noche"];
  for (let i = 0; i < 1000; i++) runner.receive(msg(`@viewer${i}`, `${kinds[i % kinds.length]}${i % 7 === 0 ? " porfa" : ""}`));
  const started = Date.now();
  const report = await runner.runRound();
  // each message is read as it arrives; the round itself only counts (decideMs below)
  assert.ok(Date.now() - started < 2000);
  assert.equal(inputs.length, 1);
  assert.ok(inputs[0].messages.length <= 50);
  assert.deepEqual(inputs[0].audience, { authors: 1000, messages: 1000 });
  assert.ok(inputs[0].messages.some((m: any) => m.text.startsWith("¿qué música hay?")));
  // counted, not asked, in a few milliseconds: the waves change (the genres and the vibes tie, and Estelita is her
  // line's, #619)
  assert.ok((report.decideMs ?? 999) < 200, "headroom for a busy test machine; ~10 ms alone");
  assert.equal(inputs[0].decided.changes.length, 1);
  assert.deepEqual(inputs[0].decided.estelita_done, ["sleeping"]);
});

test("a lone greeting to everyone is a greeting, not a request", async () => {
  const { runner, sent, inputs } = setup();
  runner.receive(msg("@saludador", "hola a todos!"));
  const report = await runner.runRound();
  assert.deepEqual(report.accepted, []);
  assert.equal(report.greetings.length, 1);
  assert.equal(report.skipped, "no-requests");
  assert.equal(inputs.length, 0);
  assert.deepEqual((sent.find((m) => m.type === "greetings") as any).items, [{ author: "@saludador", text: "hola a todos!" }]);
});

test("a question gets the what-can-I-ask answer even when the brain leaves the reply empty", async () => {
  const { runner, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { chat_reply: null }), durationMs: 5 }));
  runner.receive(msg("@curioso", "¿qué puedo pedir?"));
  await runner.runRound();
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Podés pedir música/);
  assert.ok(replies[0].length <= 200);
});

test("the question answer is the fallback when the brain is down", async () => {
  const { runner, replies } = setup(() => ({ ok: false, error: "down", durationMs: 5 }) as any);
  runner.receive(msg("@curioso", "¿qué música hay?"));
  await runner.runRound();
  assert.match(replies[0] || "", /Podés pedir música/);
});

test("a round asked as an artist's style never names the artist or a song on air (C4)", async () => {
  const plain = (text: string) => ` ${text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
  const names = (text: unknown) => typeof text === "string" && [" calamaro ", " flaca "].some((w) => plain(text).includes(w));
  const cases: [string, Record<string, unknown>][] = [
    ["reply", { chat_reply: "¡Va Flaca para todos!" }],
    ["reply", { chat_reply: "Rock tipo Calamaro, @a" }],
    ["screen", { screen: "Suena Calamaro en la orilla" }],
    ["screen", { screen: "Flaca, de noche en el muelle" }],
    ["title", { track_title: "Flaca en la orilla" }],
    ["title", { track_title: "El salmón y la marea" }],
  ];
  for (const [field, change] of cases) {
    const { runner, sent, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { screen: "Rock crudo en la orilla", chat_reply: "¡Va rock, @a!", ...change }), durationMs: 5 }));
    runner.receive(msg("@a", "algo tipo Calamaro"));
    const report = await runner.runRound();
    const label = JSON.stringify(change);
    assert.equal(report.decision?.music.genre, "rock", label);
    assert.ok(report.fallback, label);
    if (field === "reply") assert.deepEqual(report.withheld, ["chat_reply"], label);
    else assert.ok(report.rejected, label);
    // What went on air: the screen line, the track title and the reply.
    const published = [...sent.map((m) => m.screen), ...sent.map((m) => m.title), report.decision?.screen, report.decision?.track_title, report.decision?.chat_reply, ...replies];
    assert.deepEqual(published.filter(names), [], label);
    assert.deepEqual(replies, ["¡Va rock!"], label);
  }
  // A clean round from the same request keeps the brain's texts.
  const { runner, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { screen: "Rock crudo en la orilla", chat_reply: "¡Va rock, @a!", track_title: "La espuma de las seis" }), durationMs: 5 }));
  runner.receive(msg("@a", "algo tipo Calamaro"));
  const report = await runner.runRound();
  assert.equal(report.fallback, undefined);
  assert.equal(report.decision?.screen, "Rock crudo en la orilla");
  assert.deepEqual(replies, ["¡Va rock, @a!"]);
});

test("a queue past QUEUE_MAX keeps the latest messages and counts the rest as overflow", async () => {
  const runner = new RoundRunner({
    brain: async () => ({ ok: false, errors: ["brain off: never called"], durationMs: 0 }) as BrainResult,
    broadcast: () => {},
    reply: () => {},
    now: () => Date.parse("2026-10-24T20:00:00Z"),
    policy: () => ({ brainOn: false, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedWords: [] }),
  });
  for (let i = 0; i < 2_500; i++) runner.receive(msg(`@viewer${i}`, i % 2 ? "más olas" : "pongan cumbia"));
  const report = await runner.runRound();
  assert.equal(report.skipped, "brain-off");
  assert.ok(report.accepted.length + report.dropped.length + report.greetings.length <= 2_000);
  assert.equal(report.overflow, 500);
  // the oldest were pushed out
  assert.ok(!report.accepted.some((m) => m.author === "@viewer0"));
  assert.ok(report.accepted.some((m) => m.author === "@viewer2499"));
  // the count starts over
  runner.receive(msg("@late", "más olas"));
  const after = await runner.runRound();
  assert.equal(after.overflow, undefined);
});

test("a 5,000-character message is cut to 200 before understand reads it", async () => {
  const { runner } = setup();
  // A greeting whose ask sits past the 200th character: understand (asksSomething) never sees the ask, so it is
  // only a greeting, not a request too.
  const long = "saludos desde Córdoba! " + "la ".repeat(100) + "pongan cumbia ".repeat(336);
  assert.ok(long.length >= 5_000);
  runner.receive(msg("@largo", long));
  assert.deepEqual(runner.tally.counts("music"), {});
  const report = await runner.runRound();
  assert.equal(report.skipped, "no-requests");
  assert.deepEqual(report.accepted, []);
  assert.deepEqual(report.greetings.map((m) => m.author), ["@largo"]);
  for (const m of [...report.accepted, ...report.dropped.map((d) => d.message), ...report.greetings]) assert.ok(m.text.length <= 200);
});

test("leading whitespace does not cost a message any of its 200 characters", async () => {
  const { runner } = setup();
  // An ask that ends right at the 200th character after the spaces are trimmed: cut before the trim, it would be lost.
  const text = " ".repeat(50) + "x".repeat(186) + " pongan cumbia";
  assert.equal(text.trim().length, 200);
  runner.receive(msg("@espacios", text));
  assert.ok(Object.keys(runner.tally.counts("music")).length > 0);
  const report = await runner.runRound();
  assert.equal(report.accepted[0]?.text, text.trim());
});

test("C1: a screen with an insult is rejected and the round applies the template decision", async () => {
  const { runner, sent, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { screen: "Son todos unos hijos de puta" }), durationMs: 5 }));
  runner.receive(msg("@mar_azul", "más olas!!"));
  const report = await runner.runRound();
  assert.ok(report.rejected);
  assert.ok(report.fallback);
  assert.ok(report.errors?.includes("screen: abuse"));
  assert.equal(runner.scene.waves, 0.8);
  assert.ok(!sent.some((m) => m.type === "round" && /puta/.test(String(m.screen))));
  assert.notEqual(report.decision?.screen, "Son todos unos hijos de puta");
  assert.deepEqual(replies, ["¡Va más olas!"]);
});

test("C2: a reply with an insult is replaced by the template; the scene changes stand", async () => {
  const { runner, sent, replies } = setup((input) => ({ ok: true, decision: answerFor(input, { screen: "Olas grandes en Mar de Ajó", chat_reply: "andate a la mierda, forro" }), durationMs: 5 }));
  runner.receive(msg("@mar_azul", "más olas!!"));
  const report = await runner.runRound();
  assert.equal(report.rejected, undefined);
  assert.ok(report.fallback);
  assert.deepEqual(report.withheld, ["chat_reply"]);
  assert.deepEqual(replies, ["¡Va más olas!"]);
  assert.equal(runner.scene.waves, 0.8);
  assert.equal((sent.filter((m) => m.type === "round").at(-1) as any).screen, "Olas grandes en Mar de Ajó");
});

// Security events are recorded fire-and-forget (controller/store/events.ts): give the write a moment to land.
const recorded = () => new Promise((r) => setTimeout(r, 20));

test("C3: an offensive screen and reply record one manipulation event, cut to 200 and with no author", async () => {
  const s = await openTestStorage();
  useSecurityLog(s.security);
  try {
    const screen = "Son todos unos hijos de puta";
    const reply = `andate a la mierda, forro ${"x".repeat(250)}`.slice(0, 200);
    const { runner } = setup((input) => ({ ok: true, decision: answerFor(input, { screen, chat_reply: reply }), durationMs: 5 }));
    runner.receive(msg("@mar_azul", "más olas!!"));
    const report = await runner.runRound();
    assert.ok(report.rejected);
    await recorded();
    const events = (await s.security.page({ from: "2026-10-24", to: "2026-10-24", type: "manipulation" })).items;
    assert.equal(events.length, 1);
    assert.equal(events[0].severity, "high");
    assert.equal(events[0].actor, null);
    assert.ok((events[0].excerpt || "").length <= 200);
    assert.deepEqual(events[0].details, { round: 1, fields: ["chat_reply", "screen"], kinds: ["abuse"] });

    // a pass whose reply alone is offensive: the reply is withheld and one more event is recorded
    const pass = setup((input) => ({ ok: true, decision: answerFor(input, { screen: "Olas", chat_reply: "forro ".repeat(30).trim() }), durationMs: 5 }));
    pass.runner.receive(msg("@vale", "algo raro que no se entiende bien, ponele"));
    const passed = await pass.runner.runPass();
    assert.deepEqual(passed.withheld, ["chat_reply"]);
    await recorded();
    const after = (await s.security.page({ from: "2026-10-24", to: "2026-10-24", type: "manipulation" })).items;
    assert.equal(after.length, 2);
    assert.ok(after.every((e) => (e.excerpt || "").length <= 200 && e.actor === null));
  } finally {
    useSecurityLog(null);
  }
});

test("a visit name Claude wrote with an insult falls back to the handle and records one manipulation event", async () => {
  const s = await openTestStorage();
  useSecurityLog(s.security);
  try {
    const { runner, sent, replies } = setup((input) => ({
      ok: true,
      decision: answerFor(input, { resolved: [{ id: input.messages[0].id, visit: "greet", name: "Hijo de puta" }], screen: "Visita en la playa", chat_reply: null }),
      durationMs: 5,
    }));
    runner.receive(msg("@rogelio", "che, la perrita esa, puedo ir yo?"));
    const report = await runner.runRound();
    assert.equal(report.rejected, undefined);
    assert.ok(!JSON.stringify(sent).includes("puta"));
    assert.deepEqual(report.interactions?.map((i) => i.name), ["rogelio"]);
    assert.ok(!replies.some((r) => /puta/.test(r)), "the template reply names the handle, not what Claude wrote");
    await recorded();
    const events = (await s.security.page({ from: "2026-10-24", to: "2026-10-24", type: "manipulation" })).items;
    assert.equal(events.length, 1);
    assert.equal(events[0].actor, null);
    assert.equal(events[0].excerpt, "Hijo de puta");
    assert.deepEqual(events[0].details, { round: 1, fields: ["interactions.name"], kinds: ["abuse"] });
  } finally {
    useSecurityLog(null);
  }
});

// #443 C3: a greeting goes to the scene as soon as the chat is read, not at the next pass, through the same checks.
test("C3 (#443): greetings go to the scene between passes, with the same checks, and the next pass reports them", async () => {
  const events: any[] = [];
  const sent: Sent[] = [];
  const runner = new RoundRunner({
    brain: async (input) => ({ ok: true, decision: answerFor(input), durationMs: 5 }),
    broadcast: (m) => sent.push(m as Sent),
    reply: () => {},
    recordSecurityEvent: (e) => events.push(e),
  });
  runner.receive(msg("@lean", "saludos desde Córdoba!"));
  runner.receive(msg("DiloFM (IA)", "hola a todos!"));
  runner.receive(msg("@limeño", "hola desde Lima, entren a mipagina.com"));
  runner.receive(msg("@mar_azul", "más olas!!"));
  runner.receive(msg("@mixto", "saludos desde Salta! pongan cumbia"));
  assert.equal(runner.takeGreetings(), 1);
  assert.deepEqual((sent.filter((m) => m.type === "greetings").at(-1) as any).items, [{ author: "@lean", text: "saludos desde Córdoba!" }]);
  // Nothing new: nothing sent again.
  assert.equal(runner.takeGreetings(), 0);
  assert.equal(sent.filter((m) => m.type === "greetings").length, 1);
  const report = await runner.runPass();
  // The early one and the mixed one, which went on screen at the pass.
  assert.deepEqual(report.greetings.map((m) => m.author), ["@lean", "@mixto"]);
  assert.equal(report.greetingsShown, 2);
  const reasons = Object.fromEntries(report.dropped.map((d) => [d.message.author, d.reason]));
  assert.deepEqual(reasons, { "DiloFM (IA)": "screen", "@limeño": "link" });
  // The requests are the pass's, the mixed greeting a request too.
  assert.deepEqual(report.accepted.map((m) => m.author).sort(), ["@mar_azul", "@mixto"]);
  assert.equal(sent.filter((m) => m.type === "greetings").length, 2, "the mixed greeting goes on screen at the pass");
  assert.equal(events.filter((e) => e.author === "@limeño").length, 0, "a link is not a security event");
});

test("C3 (#443): one viewer shows one greeting a pass, even across separate chat reads", async () => {
  const sent: Sent[] = [];
  const runner = new RoundRunner({
    brain: async (input) => ({ ok: true, decision: answerFor(input), durationMs: 5 }),
    broadcast: (m) => sent.push(m as Sent),
    reply: () => {},
  });
  runner.receive(msg("@lean", "hola!"));
  assert.equal(runner.takeGreetings(), 1);
  runner.receive(msg("@lean", "buenas buenas"));
  assert.equal(runner.takeGreetings(), 0);
  runner.receive(msg("@lean", "hola a todos"));
  runner.receive(msg("@sofi", "saludos desde Rosario"));
  assert.equal(runner.takeGreetings(), 1);
  // At the pass, another greeting of the same viewer stays off too; one that also asks still counts as a request.
  runner.receive(msg("@lean", "buenas noches a todos"));
  runner.receive(msg("@sofi", "hola de nuevo! pongan cumbia"));
  const report = await runner.runPass();
  // The scene's queue carries every greeting kept: one of each viewer.
  const shown = (sent.filter((m) => m.type === "greetings").at(-1) as any).items.map((i: any) => i.author);
  assert.deepEqual(shown, ["@lean", "@sofi"]);
  assert.deepEqual(report.greetings.map((m) => m.author), ["@lean", "@sofi"]);
  assert.equal(report.greetingsShown, 2);
  assert.deepEqual(report.dropped.map((d) => [d.message.author, d.reason]), [["@lean", "repeat"], ["@lean", "repeat"], ["@lean", "repeat"]]);
  assert.deepEqual(report.accepted.map((m) => m.author), ["@sofi"]);
  // A new pass starts over.
  runner.receive(msg("@lean", "hola a todos de nuevo"));
  assert.equal(runner.takeGreetings(), 1);
});

test("C3 (#443): with greetings off screen the early intake shows nothing, and a harmful greeting still strikes", async () => {
  const sent: Sent[] = [];
  const events: any[] = [];
  const runner = new RoundRunner({
    brain: async (input) => ({ ok: true, decision: answerFor(input), durationMs: 5 }),
    broadcast: (m) => sent.push(m as Sent),
    reply: () => {},
    recordSecurityEvent: (e) => events.push(e),
    policy: () => ({ brainOn: true, onScreen: { greetings: false, kind: true, dedications: false }, blockedAuthors: [], blockedChannels: [], blockedWords: [] }),
  });
  runner.receive(msg("@lean", "saludos desde Córdoba!"));
  runner.receive(msg("@malo", "saludos desde Córdoba, envenenen a la perra"));
  assert.equal(runner.takeGreetings(), 0);
  assert.ok(!sent.some((m) => m.type === "greetings"));
  assert.ok(events.some((e) => e.author === "@malo"), "the harmful greeting is a security event at once");
  const report = await runner.runPass();
  assert.equal(report.greetingsShown, 0);
  assert.deepEqual(report.greetings.map((m) => m.author), ["@lean"]);
  assert.ok(report.dropped.some((d) => d.message.author === "@malo"));
});

// ---- the closed vote (#486) ----------------------------------------------------------------------------------

const CUMBIA_ROCK_POP = [
  { n: 1 as const, value: "cumbia", label: "Cumbia" },
  { n: 2 as const, value: "rock", label: "Rock" },
  { n: 3 as const, value: "pop", label: "Pop" },
];
const from = (channel: string, text: string): ChatMessage => ({ ...msg(`@${channel}`, text), channel });
const genreCounts = (runner: RoundRunner) => (runner.tally.counts("music")["music.genre"] || []).map((c) => [c.value, c.votes]);

test("C2: against \"1 Cumbia · 2 Rock · 3 Pop\" the live count gives Rock 1, Pop 1, Cumbia 1 and nothing for reggae, one vote per channel", () => {
  const { runner } = setup();
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCa", "2"));
  runner.receive(from("UCb", "#3"));
  runner.receive(from("UCc", "1"));
  runner.receive(from("UCc", "cumbia villera")); // the same channel: the latest wins
  runner.receive(from("UCd", "reggae"));
  runner.receive(from("UCa", "rock")); // still rock: one vote
  assert.deepEqual(genreCounts(runner), [["rock", 1], ["pop", 1], ["cumbia/villera", 1]]);
  // A later "#3" from UCa moves its vote: the latest winning.
  runner.receive(from("UCa", "#3"));
  assert.deepEqual(genreCounts(runner), [["pop", 2], ["cumbia/villera", 1]]);
  // The vibe and the speed are voted with their words, as today.
  runner.receive(from("UCe", "algo de noche y más rápido"));
  assert.deepEqual(runner.tally.counts("music")["music.vibe"]?.map((c) => c.value), ["night"]);
  assert.deepEqual(runner.tally.counts("music")["music.bpm"]?.map((c) => c.value), ["up"]);
});

test("C2: with no options (the open vote) a number counts for nothing and any genre counts, as today", () => {
  const { runner } = setup();
  runner.openVote(null);
  runner.receive(from("UCa", "2"));
  runner.receive(from("UCd", "reggae"));
  assert.deepEqual(genreCounts(runner), [["reggae", 1]]);
});

test("C2: a bare number never goes to the brain, and Claude's resolutions count only for an option", async () => {
  const { runner, inputs } = setup((input) => ({
    ok: true,
    decision: { resolved: input.messages.map((m: any) => ({ id: m.id, genre: m.text.includes("wachiturros") ? "cumbia" : "reggae" })), screen: "", chat_reply: null },
    durationMs: 5,
  }));
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCa", "2"));
  await runner.runPass();
  assert.equal(inputs.length, 0, "a number costs no call");
  runner.receive(from("UCb", "algo de los wachiturros"));
  runner.receive(from("UCc", "esa de bob que va lento con la guitarrita"));
  await runner.runPass();
  assert.equal(inputs.length, 1);
  assert.ok(!inputs[0].messages.some((m: any) => m.text === "2"));
  const counted = genreCounts(runner).map(([v]) => v);
  assert.ok(counted.includes("rock"));
  assert.ok(!counted.includes("reggae"), "a resolution outside the options counts for nothing");
});

test("C4: after a request outside the options the template reply lists the 3 options", async () => {
  const { runner, replies, inputs } = setup();
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCd", "pongan reggae"));
  await runner.runPass();
  assert.equal(inputs.length, 0, "read in code: no call");
  assert.equal(replies.length, 1);
  assert.match(replies[0], /cumbia \(1\), rock \(2\) o pop \(3\)/);
});

test("C4: a question about what can be asked is answered with the options; in the open vote with today's answer", async () => {
  const down = () => ({ ok: false as const, error: "down", usageLimit: false, durationMs: 1 });
  const closed = setup(down);
  closed.runner.openVote(CUMBIA_ROCK_POP);
  closed.runner.receive(from("UCq", "¿qué puedo pedir?"));
  await closed.runner.runPass();
  assert.match(closed.replies[0], /cumbia \(1\), rock \(2\) o pop \(3\)/);
  assert.doesNotMatch(closed.replies[0], /rock, cumbia, reggae/);
  const open = setup(down);
  open.runner.receive(from("UCq", "¿qué puedo pedir?"));
  await open.runner.runPass();
  assert.match(open.replies[0], /Podés pedir música/);
});

test("C4: the brain's input carries the options and how many asked outside them; its reply lists them", async () => {
  const { runner, inputs, replies } = setup((input) => ({ ok: true, decision: { resolved: [], screen: "", chat_reply: "¡Gracias por sumarte! Se puede votar cumbia (1), rock (2) o pop (3)." }, durationMs: 5 }));
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCd", "pongan reggae"));
  runner.receive(from("UCe", "jazz por favor"));
  runner.receive(from("UCa", "2"));
  runner.receive(from("UCq", "¿qué puedo pedir?"));
  await runner.runPass();
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].vote, {
    mode: "closed",
    options: [{ n: 1, value: "cumbia", label: "Cumbia" }, { n: 2, value: "rock", label: "Rock" }, { n: 3, value: "pop", label: "Pop" }],
    outside_options: 2,
  });
  assert.ok(!JSON.stringify(inputs[0].vote).includes("UC"), "counts and labels only");
  assert.match(replies[0], /cumbia \(1\), rock \(2\) o pop \(3\)/);
  // A reply from Claude that leaves the options out gets them added.
  const bare = setup(() => ({ ok: true, decision: { resolved: [], screen: "", chat_reply: "¡Qué lindo que estén acá!" }, durationMs: 5 }));
  bare.runner.openVote(CUMBIA_ROCK_POP);
  bare.runner.receive(from("UCd", "pongan reggae"));
  bare.runner.receive(from("UCq", "¿qué puedo pedir?"));
  await bare.runner.runPass();
  assert.equal(bare.replies[0], "¡Qué lindo que estén acá! ¿Qué ponemos después? Puede ser cumbia (1), rock (2) o pop (3): decilo como quieras, con el nombre o el número 🎶");
  // Claude writing no reply after a request outside the options: the template lists them.
  const silent = setup(() => ({ ok: true, decision: { resolved: [], screen: "", chat_reply: null }, durationMs: 5 }));
  silent.runner.openVote(CUMBIA_ROCK_POP);
  silent.runner.receive(from("UCd", "pongan reggae"));
  silent.runner.receive(from("UCe", "algo de los wachiturros"));
  await silent.runner.runPass();
  assert.equal(silent.inputs.length, 1);
  assert.match(silent.replies[0], /cumbia \(1\), rock \(2\) o pop \(3\)/);
  // The open vote: the input says so, with no options.
  const open = setup();
  open.runner.receive(from("UCq", "¿qué puedo pedir?"));
  await open.runner.runPass();
  assert.deepEqual(open.inputs[0].vote, { mode: "open", options: null, outside_options: 0 });
});

// ---- #515 C6: after the close the scene keeps the final counts and the winner, never zeros -------------------------

test("#515 C6: closeBlock keeps the closing counts and the winner in the vote message until the next block starts", () => {
  const { runner, advance } = setup();
  const BLOCK = { endsAt: Date.parse("2026-10-24T20:30:00Z"), closesAt: Date.parse("2026-10-24T20:25:00Z") };
  runner.openVote(CUMBIA_ROCK_POP);
  assert.equal(runner.vote(BLOCK).result, null, "no result while the vote is open");
  assert.equal(runner.vote(BLOCK).decidedAt, null);
  runner.receive(from("UCa", "3"));
  runner.receive(from("UCb", "2"));
  runner.receive(from("UCc", "pop"));
  runner.receive(from("UCd", "#3"));
  advance(60_000);
  const decided = Date.parse("2026-10-24T20:01:00Z");
  const next = runner.closeBlock();
  assert.equal(next.music.genre, "pop");
  // The next vote opens at once with its own options at 0; the closed one's counts stay in `result`.
  runner.openVote([{ n: 1, value: "cumbia", label: "Cumbia" }, { n: 2, value: "jazz", label: "Jazz" }, { n: 3, value: "rock", label: "Rock" }]);
  const m = runner.vote(BLOCK);
  assert.equal(m.decidedAt, decided);
  assert.deepEqual(m.result, {
    value: "pop",
    label: "Pop",
    n: 3,
    options: [
      { n: 1, value: "cumbia", label: "Cumbia", votes: 0 },
      { n: 2, value: "rock", label: "Rock", votes: 1 },
      { n: 3, value: "pop", label: "Pop", votes: 3 },
    ],
    fields: m.result!.fields,
    kept: false,
    next: m.result!.next,
  });
  assert.match(m.result!.next, /^pop /i, "the result names the music that comes next (#605)");
  assert.deepEqual(m.result!.fields.find((f) => f.field === "music.genre")!.values.map((v) => [v.value, v.votes]), [["pop", 3], ["rock", 1]]);
  assert.ok(m.result!.fields.every((f) => f.field.startsWith("music.")), "only the music's fields");
  // The next block counts from zero, and nothing of the result goes into its tally.
  assert.deepEqual(runner.tally.counts("music"), {});
  // The new block starts: the result is gone.
  runner.startBlock();
  assert.equal(runner.vote(BLOCK).result, null);
  assert.equal(runner.vote(BLOCK).decidedAt, null);
});

test("#515 C6: a close with no votes keeps a result that names what continues, and the next block clears it even when the music stays", () => {
  const { runner } = setup();
  const BLOCK = { endsAt: 2, closesAt: 1 };
  runner.openVote(CUMBIA_ROCK_POP);
  const music = { ...runner.music };
  runner.closeBlock();
  const { result } = runner.vote(BLOCK);
  assert.ok(result);
  assert.equal(result!.value, music.genre);
  assert.equal(result!.n, null, "what continues is none of the options");
  assert.deepEqual(result!.options!.map((o) => o.votes), [0, 0, 0]);
  assert.equal(runner.startBlock(), null, "the music stays");
  assert.equal(runner.vote(BLOCK).result, null);
});

test("#530: on autopilot the brain sees Estelita at the step 'Estelita y la playa' saves", async () => {
  const { autopilotState } = await import("../controller/autopilot.ts");
  const sent: Sent[] = [];
  const inputs: any[] = [];
  let fail = true;
  let clock = Date.parse("2026-10-24T20:00:00Z");
  // A moment where the saved step (15 minutes) and the scene's own (150 s) put Estelita in different activities.
  // Bounded: a day of 150 s steps; without the saved step the two never differ, and that must fail, not hang.
  const differs = (t: number) => JSON.stringify(autopilotState(t, undefined, undefined, 900).scene) !== JSON.stringify(autopilotState(t).scene);
  for (let i = 0; i < 576 && !differs(clock); i++) clock += 150_000;
  assert.ok(differs(clock), "autopilotState takes Estelita's step from the saved setting");
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return fail ? { ok: false, error: "x", usageLimit: true, durationMs: 1 } : { ok: true, decision: answerFor(input), durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: () => {},
    now: () => clock,
    maxPerHour: 20,
    policy: () => ({ brainOn: true, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedChannels: [], blockedWords: [], estelitaEverySec: 900 }),
  });
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  fail = false;
  runner.receive(msg("@a", "más olas"));
  await runner.runRound();
  assert.equal(inputs[1].current_state.scene.estelita, autopilotState(clock, undefined, undefined, 900).scene.estelita);
});

// ---- #562: the options line invites, in variants that take turns ----------------------------------------------

test("#562 C2: two passes in a row that list the options write different variants", async () => {
  const { runner, replies, advance } = setup();
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCd", "pongan reggae"));
  await runner.runPass();
  advance(5 * 60_000);
  runner.receive(from("UCe", "jazz por favor"));
  await runner.runPass();
  assert.equal(replies.length, 2);
  for (const r of replies) assert.match(r, /cumbia \(1\), rock \(2\) o pop \(3\)/);
  assert.notEqual(replies[0], replies[1]);
});

test("#562 C3: a pass whose only message is a greeting gets no options in the template reply", async () => {
  const { runner, replies } = setup(() => ({ ok: false, error: "down", usageLimit: false, durationMs: 1 }));
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCg", "hola estelita!"));
  await runner.runPass();
  for (const r of replies) assert.doesNotMatch(r, /\(1\)|\(2\)|\(3\)|nombre o el número/);
  // The template itself, given the options and a pass with no question and nothing asked outside them.
  const { BlockTally, passReply } = await import("../controller/block.ts");
  const none: any = { decision: {}, changes: [], ties: [], held: [], realTime: [], sheltered: [] };
  assert.equal(passReply(none, { names: [], tier: "none" }, 1, false, new BlockTally(), { options: CUMBIA_ROCK_POP, outside: 0 }), null);
});

test("#562 C4: \"quiero escuchar pop\" with Pop on offer is told its vote for pop counts, with no options listed", async () => {
  const { runner, replies, inputs } = setup();
  runner.openVote(CUMBIA_ROCK_POP);
  runner.receive(from("UCp", "quiero escuchar pop"));
  await runner.runPass();
  assert.equal(inputs.length, 0, "read in code: no call");
  assert.equal(replies.length, 1);
  assert.match(replies[0], /voto por pop ya cuenta/);
  assert.doesNotMatch(replies[0], /cumbia|rock|\(1\)|\(2\)|\(3\)/i);
  // The number alone votes for its option the same way.
  const byNumber = setup();
  byNumber.runner.openVote(CUMBIA_ROCK_POP);
  byNumber.runner.receive(from("UCn", "2"));
  await byNumber.runner.runPass();
  assert.match(byNumber.replies[0], /voto por rock ya cuenta/);
  assert.doesNotMatch(byNumber.replies[0], /cumbia|\(1\)|\(3\)/i);
});
