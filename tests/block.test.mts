// Blocks and passes (controller/block.ts, docs/SPEC.md 4.4): the live count, the pass and the block's close.
import test from "node:test";
import assert from "node:assert/strict";
import { BlockTally, Throttle, voteMessage, VOTE_FIELDS } from "../controller/block.ts";
import { decide, readAsk, type Count, type State } from "../controller/decide.ts";
import { summarize } from "../controller/audience.ts";
import { RoundRunner } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

type Sent = { type: string; [key: string]: unknown };
let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });
const ask = (author: string, text: string) => readAsk({ author, text }).ask;
const BLOCK = { endsAt: 1_800_000, closesAt: 1_500_000 };
const ON_AIR = { music: { genre: "bossa", vibe: "chill", bpm: 84 }, scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" as const } };

function fakeTimers(start = 0) {
  let now = start;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
  };
}

export function setup(brainImpl?: (input: any) => BrainResult | Promise<BrainResult>, extra: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const replies: string[] = [];
  const inputs: any[] = [];
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return brainImpl ? brainImpl(input) : { ok: true, decision: { resolved: [], screen: "Piden olas", chat_reply: "¡Va!" }, durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: (text) => {
      replies.push(text);
    },
    now: () => clock,
    ...extra,
  });
  return { runner, sent, replies, inputs, advance: (ms: number) => (clock += ms) };
}

// ---- C1: the live count -------------------------------------------------------------------------------

test("tally: one vote per author per parameter, the latest one winning", () => {
  const t = new BlockTally();
  assert.ok(t.add(ask("@a", "cumbia")));
  assert.ok(t.add(ask("@b", "cumbia")));
  assert.ok(t.add(ask("@a", "jazz"))); // @a changes their mind
  assert.ok(!t.add(ask("@A", "jazz"))); // the same author, the same value: nothing changes
  assert.ok(t.add(ask("@a", "más olas"))); // another parameter is another vote
  const counts = t.counts();
  assert.deepEqual(counts["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia", 1], ["jazz", 1]]);
  assert.deepEqual(counts["scene.waves"]!.map((c) => [c.value, c.votes]), [["up", 1]]);
  assert.equal(t.voters(), 2);
  assert.equal(t.voters("scene"), 1);
});

test("tally: one channel is one vote, whatever display names it writes under (C1)", () => {
  const t = new BlockTally();
  assert.ok(t.add(readAsk({ author: "@pepe", channel: "UC-pepe", text: "cumbia" }).ask));
  assert.ok(!t.add(readAsk({ author: "@Pepe Nuevo", channel: "UC-pepe", text: "cumbia" }).ask)); // renamed: the same vote
  assert.ok(t.add(readAsk({ author: "@otro nombre", channel: "UC-pepe", text: "jazz" }).ask)); // and it can change it
  assert.deepEqual(t.counts()["music.genre"]!.map((c) => [c.value, c.votes]), [["jazz", 1]]);
  assert.equal(t.voters(), 1);
});

test("runner: two messages from one channel under different names count as one vote (C1)", () => {
  const { runner } = setup();
  runner.receive({ ...msg("@pepe", "cumbia"), channel: "UC-pepe" });
  runner.receive({ ...msg("@pepito", "cumbia porfa"), channel: "UC-pepe" });
  assert.deepEqual(runner.tally.counts()["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia", 1]]);
  assert.equal(runner.tally.voters(), 1);
});

test("tally: two channels with the same display name each have their own vote (C2)", () => {
  const t = new BlockTally();
  assert.ok(t.add(readAsk({ author: "@ana", channel: "UC-ana-1", text: "cumbia" }).ask));
  assert.ok(t.add(readAsk({ author: "@Ana", channel: "UC-ana-2", text: "cumbia" }).ask));
  assert.deepEqual(t.counts()["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia", 2]]);
  assert.equal(t.voters(), 2);
});

test("runner: two channels sharing a display name each count, in the live count and the pass (C2)", async () => {
  const { runner } = setup();
  runner.receive({ ...msg("@ana", "más olas"), channel: "UC-ana-1" });
  runner.receive({ ...msg("@ana", "más olas!!"), channel: "UC-ana-2" });
  assert.deepEqual(runner.tally.counts()["scene.waves"]!.map((c) => [c.value, c.votes]), [["up", 2]]);
  const report = await runner.runPass();
  assert.equal(report.accepted.length, 2);
  assert.equal(summarize(report.accepted).audience.authors, 2);
});

test("tally: the time of day and unknown values are never counted; music and scene reset apart", () => {
  const t = new BlockTally();
  assert.ok(!t.add({ author: "@a", text: "de noche", values: { "scene.time_of_day": "night" } }));
  assert.ok(!t.add({ author: "@a", text: "x", values: { "music.genre": "polka" } }));
  t.add(ask("@a", "cumbia"));
  t.add(ask("@b", "más olas"));
  assert.deepEqual(Object.keys(t.counts("music")), ["music.genre"]);
  assert.deepEqual(Object.keys(t.counts("scene")), ["scene.waves"]);
  t.reset("scene");
  assert.deepEqual(Object.keys(t.counts()), ["music.genre"]);
  t.reset("music");
  assert.deepEqual(t.counts(), {});
});

test("tally: a genre asked as an artist keeps that artist's votes for the composer's style", () => {
  const t = new BlockTally();
  t.add({ author: "@a", text: "algo tipo x", values: { "music.genre": "rock" }, artist: "calamaro" });
  t.add({ author: "@b", text: "rock", values: { "music.genre": "rock" } });
  assert.deepEqual(t.counts()["music.genre"]![0].artists, { calamaro: 1 });
});

test("vote message: every parameter but the time of day, next to what is on air, with counts and no authors", () => {
  const t = new BlockTally();
  t.add(ask("@ana", "cumbia"));
  t.add(ask("@beto", "cumbia"));
  t.add(ask("@caro", "jazz"));
  t.add(ask("@caro", "que duerma"));
  const m = voteMessage(t, ON_AIR, BLOCK);
  assert.equal(m.type, "vote");
  assert.deepEqual(m.fields.map((f) => f.field), VOTE_FIELDS);
  assert.ok(!m.fields.some((f) => String(f.field).includes("time_of_day") || String(f.field).includes("wind")));
  const genre = m.fields.find((f) => f.field === "music.genre")!;
  assert.deepEqual(genre.onAir.value, "bossa");
  assert.deepEqual(genre.values.map((v) => [v.value, v.votes, v.share]), [["cumbia", 2, 0.67], ["jazz", 1, 0.33]]);
  assert.ok(genre.values.every((v) => v.label.length > 0));
  assert.equal(m.fields.find((f) => f.field === "scene.waves")!.onAir.label, "olas 50 %");
  assert.equal(m.fields.find((f) => f.field === "music.bpm")!.onAir.label, "84 bpm");
  assert.equal(m.endsAt, BLOCK.endsAt);
  assert.equal(m.closesAt, BLOCK.closesAt);
  const json = JSON.stringify(m);
  for (const author of ["ana", "beto", "caro"]) assert.ok(!json.includes(author), `no author in ${json}`);
});

// #619 C7: Estelita is not voted: her line starts what the chat asks of her, so the vote carries no count of hers.
test("C7: the vote message carries no count for Estelita, and still the music's and the waves'", async () => {
  const t = new BlockTally();
  t.add(ask("@ana", "cumbia"));
  t.add(ask("@beto", "que duerma"));
  t.add(ask("@caro", "que corra Estelita"));
  t.add(ask("@dani", "más olas"));
  const m = voteMessage(t, ON_AIR, BLOCK);
  assert.deepEqual(m.fields.map((f) => f.field), ["music.genre", "music.vibe", "music.bpm", "scene.waves"]);
  assert.ok(!JSON.stringify(m).includes("estelita"), "no field, value or label of hers");
  assert.deepEqual(m.fields.find((f) => f.field === "music.genre")!.values.map((v) => [v.value, v.votes]), [["cumbia", 1]]);
  assert.deepEqual(m.fields.find((f) => f.field === "scene.waves")!.values.map((v) => [v.value, v.votes]), [["up", 1]]);
  assert.deepEqual(t.counts("scene"), { "scene.waves": [{ value: "up", votes: 1, text: "más olas", authors: ["@dani"] }] });
  // Through the runner: what the scene receives as the live vote.
  const { runner } = setup();
  runner.receive(msg("@a", "que duerma"));
  runner.receive(msg("@b", "sentate"));
  runner.receive(msg("@c", "más olas"));
  runner.receive(msg("@d", "pongan cumbia"));
  const live = runner.vote(BLOCK);
  assert.ok(!JSON.stringify(live).includes("estelita"));
  assert.equal(live.fields.find((f) => f.field === "scene.waves")!.values[0].votes, 1);
  assert.equal(live.fields.find((f) => f.field === "music.genre")!.values[0].votes, 1);
});

test("throttle: at once, then at most one a second, and nothing after stop", () => {
  const timers = fakeTimers(10_000);
  let sent = 0;
  const th = new Throttle(timers, () => sent++);
  th.poke();
  assert.equal(sent, 1);
  th.poke();
  th.poke();
  assert.equal(sent, 1);
  timers.advance(999);
  assert.equal(sent, 1);
  timers.advance(1);
  assert.equal(sent, 2); // the pokes in between go out once, within a second
  timers.advance(5000);
  th.poke();
  assert.equal(sent, 3);
  th.poke();
  th.stop();
  timers.advance(2000);
  assert.equal(sent, 3);
});

test("runner: each valid message counts as it arrives and announces the vote; greetings and filtered ones don't", () => {
  const { runner } = setup();
  let votes = 0;
  runner.on("vote", () => votes++);
  runner.receive(msg("@a", "cumbia!!"));
  runner.receive(msg("@b", "saludos desde Córdoba!"));
  runner.receive(msg("@c", "cumbia www.spam.com"));
  runner.receive(msg("@d", "más olas"));
  runner.receive(msg("@a", "cumbia porfa")); // the same vote again
  assert.equal(votes, 2);
  const m = runner.vote(BLOCK);
  assert.deepEqual(m.fields.find((f) => f.field === "music.genre")!.values.map((v) => [v.value, v.votes]), [["cumbia", 1]]);
  assert.deepEqual(m.fields.find((f) => f.field === "scene.waves")!.values.map((v) => [v.value, v.votes]), [["up", 1]]);
});

test("runner: blocked authors and blocked words never vote", () => {
  const { runner } = setup(undefined, { policy: () => ({ brainOn: true, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: ["@troll"], blockedWords: ["feo"] }) });
  runner.receive(msg("@troll", "cumbia"));
  runner.receive(msg("@x", "cumbia feo"));
  assert.deepEqual(runner.tally.counts(), {});
});

test("controller: a valid message reaches the scene as a `vote` within a second, without its author", async () => {
  const { WebSocket } = await import("ws");
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startController } = await import("../controller/controller.ts");
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {} });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  try {
    const messages: any[] = [];
    ws.on("message", (data) => messages.push(JSON.parse(String(data))));
    await new Promise((r) => ws.on("open", r));
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(messages.some((m) => m.type === "vote"), "a fresh scene gets the count");
    const before = messages.length;
    const at = Date.now();
    chat.post("@mar_azul", "pongan cumbia");
    chat.post("@lean", "cumbia!");
    for (let i = 0; i < 40 && !messages.slice(before).some((m) => m.type === "vote"); i++) await new Promise((r) => setTimeout(r, 25));
    const vote = messages.slice(before).find((m) => m.type === "vote");
    assert.ok(vote && Date.now() - at < 1000, "the vote went out within a second");
    for (let i = 0; i < 60 && messages.filter((m) => m.type === "vote").at(-1).fields[0].values[0]?.votes !== 2; i++) await new Promise((r) => setTimeout(r, 25));
    const last = messages.filter((m) => m.type === "vote").at(-1);
    assert.deepEqual(last.fields.find((f: any) => f.field === "music.genre").values.map((v: any) => [v.value, v.votes]), [["cumbia", 2]]);
    assert.ok(!JSON.stringify(messages.filter((m) => m.type === "vote")).match(/mar_azul|lean/));
  } finally {
    ws.terminate();
    controller.close();
  }
});

// ---- C2: a pass sends the brain only what the classifier could not read ----------------------------------

test("pass: only the unread messages since the last pass reach the brain, deduplicated, and the clear ones are counted", async () => {
  const { runner, inputs } = setup();
  runner.receive(msg("@a", "pongan cumbia"));
  runner.receive(msg("@b", "algo para mirar el atardecer con mate"));
  runner.receive(msg("@c", "algo para mirar el atardecer con mate!!"));
  const first = await runner.runPass();
  assert.equal(first.kind, "pass");
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].pass, 1);
  assert.equal(inputs[0].round, undefined);
  assert.deepEqual(inputs[0].messages.map((m: any) => [m.text, m.authors]), [["algo para mirar el atardecer con mate", 2]]);
  // The block's music vote goes as counts and labels.
  assert.deepEqual(inputs[0].decided.block, { voters: 1, leading: [{ field: "music.genre", what: "cumbia", votes: 1 }] });

  // The next pass sees only what came in after the first.
  runner.receive(msg("@d", "me encanta ver el mar desde acá"));
  await runner.runPass();
  assert.equal(inputs.length, 2);
  assert.deepEqual(inputs[1].messages.map((m: any) => m.text), ["me encanta ver el mar desde acá"]);
  assert.equal(inputs[1].pass, 2);
});

test("pass: at most 50 items reach the brain however many unread messages came in", async () => {
  const { runner, inputs } = setup();
  for (let i = 0; i < 120; i++) runner.receive(msg(`@v${i}`, `mensaje raro numero ${i} sobre la playa`));
  await runner.runPass();
  assert.ok(inputs[0].messages.length <= 50);
  assert.ok(inputs[0].messages.length > 0);
});

test("pass: nothing unread and no question means no brain call; nothing valid means no reply at all", async () => {
  const { runner, inputs, replies, sent } = setup();
  runner.receive(msg("@a", "más olas"));
  runner.receive(msg("@b", "cumbia"));
  const report = await runner.runPass();
  assert.equal(inputs.length, 0);
  assert.equal(report.brainMs, undefined);
  assert.equal(report.skipped, undefined);
  // The code writes the summary and the reply.
  assert.equal(sent.filter((m) => m.type === "round").at(-1)!.screen, "El chat pide cumbia y más olas");
  assert.equal(replies.length, 1);
  assert.match(replies[0], /La música se vota por bloque: va ganando cumbia/i);
  runner.receive(msg("@x", "www.spam.com"));
  const quiet = await runner.runPass();
  assert.equal(quiet.skipped, "no-requests");
  assert.equal(replies.length, 1);
  assert.equal(inputs.length, 0);
});

test("pass: the brain's resolutions join the live count, one vote per author", async () => {
  const { runner, inputs } = setup((input) => ({
    ok: true,
    durationMs: 5,
    decision: { resolved: input.messages.map((m: any) => ({ id: m.id, genre: "jazz", estelita: "sleeping" })), screen: "Piden jazz", chat_reply: null },
  }));
  runner.receive(msg("@a", "algo para mirar el atardecer con mate"));
  runner.receive(msg("@b", "algo para mirar el atardecer con mate"));
  runner.receive(msg("@c", "cumbia"));
  await runner.runPass();
  assert.equal(inputs.length, 1);
  const genre = runner.tally.counts("music")["music.genre"]!;
  assert.deepEqual(genre.map((c) => [c.value, c.votes]), [["jazz", 2], ["cumbia", 1]]);
  // What the brain read as a state of hers joins her line at the pass and starts (#619); the scene's bars start over.
  assert.equal(runner.scene.estelita, "sleeping");
  assert.deepEqual(runner.tally.counts("scene"), {});
});

test("pass: a brain resolution with an unknown id or an hour of the day adds nothing", async () => {
  const { runner } = setup((input) => ({
    ok: true,
    durationMs: 5,
    decision: { resolved: [{ id: 99, genre: "jazz" }, { id: input.messages[0].id, time_of_day: "night" }, { id: input.messages[0].id, genre: "rock" }], screen: "Piden la noche", chat_reply: null },
  }));
  runner.receive(msg("@a", "algo para mirar el atardecer con mate"));
  await runner.runPass();
  assert.deepEqual(runner.tally.counts("music"), {});
});

test("pass: the daily summary counts a pass without a call as a pass, not a brain call", async () => {
  const { UsageLog } = await import("../controller/usage.ts");
  const usage = new UsageLog({ now: () => Date.parse("2026-10-24T20:00:00Z") });
  const { runner } = setup();
  runner.on("report", (r) => usage.record(r));
  runner.receive(msg("@a", "más olas"));
  await runner.runPass();
  runner.receive(msg("@b", "me encanta ver el mar desde acá"));
  await runner.runPass();
  const day = usage.today();
  assert.equal(day.rounds, 2);
  assert.equal(day.brainCalls, 1);
});

// ---- C3: the pass's summary, the viewers' messages on screen and one reply ------------------------------------

const KIND = "qué lindo día para estar en la playa con Estelita";
test("pass: the screen gets the brain's summary and only the filtered, enabled-category viewer messages", async () => {
  const { runner, sent, replies } = setup(() => ({
    ok: true,
    durationMs: 5,
    decision: {
      resolved: [],
      screen: "El chat pide calma y olas",
      chat_reply: "¡Gracias por pasar!",
      on_screen: [
        { author: "@ana", text: KIND, category: "kind" }, // her own words, an enabled category
        { author: "@ana", text: "para mi vieja que cumple años", category: "dedication" }, // dedications are off
        { author: "@spam", text: "pasen por la playa", category: "kind" }, // filtered before the pass: not in it
      ],
    },
  }), { policy: () => ({ brainOn: true, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedWords: [] }) });
  runner.receive(msg("@ana", KIND));
  runner.receive(msg("@beto", "me encanta ver el mar desde acá"));
  runner.receive(msg("@spam", "pasen por la playa www.algo.com"));
  const report = await runner.runPass();
  assert.equal(report.errors, undefined, String(report.errors));
  const round = sent.filter((m) => m.type === "round").at(-1)!;
  assert.equal(round.screen, "El chat pide calma y olas");
  assert.deepEqual(report.shown, [{ author: "@ana", text: KIND, category: "kind" }]);
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1)!.items, [{ author: "@ana", text: KIND }]);
  assert.deepEqual(replies, ["¡Gracias por pasar!"]);
});

test("pass: a summary that fails validation falls back to the code's line, and the bot still writes once", async () => {
  const { runner, sent, replies } = setup(() => ({ ok: true, durationMs: 5, decision: { resolved: [], screen: "x".repeat(200), chat_reply: "Mirá https://spam.com" } }));
  runner.receive(msg("@a", "más olas"));
  runner.receive(msg("@b", "me encanta ver el mar desde acá"));
  const report = await runner.runPass();
  assert.equal(report.fallback, true);
  assert.equal(sent.filter((m) => m.type === "round").at(-1)!.screen, "El chat pide más olas");
  assert.equal(replies.length, 1);
  assert.ok(!replies[0].includes("http"));
});

test("pass: at most one reply a pass, and none past the daily cap", async () => {
  const { createReplyLimiter } = await import("../controller/reply.ts");
  const out: string[] = [];
  const sink = { send: async (text: string) => void out.push(text) } as any;
  let clock = Date.parse("2026-10-24T20:00:00Z");
  const limited = createReplyLimiter(sink, () => 2, () => clock);
  const replies = ["¡Qué lindo verlos por acá!", "Estelita mira el mar con ustedes.", "Sigue la tarde en Mar de Ajó.", "Gracias por la compañía."];
  const { runner } = setup((input) => ({ ok: true, durationMs: 5, decision: { resolved: [], screen: "Piden cumbia", chat_reply: replies[input.pass - 1] } }), { reply: limited, now: () => clock });
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < 5; i++) runner.receive(msg(`@p${pass}_${i}`, i % 2 ? "cumbia" : "me encanta ver el mar desde acá"));
    const before = out.length;
    await runner.runPass();
    assert.ok(out.length - before <= 1, "one reply a pass at most");
    clock += 5 * 60_000;
  }
  assert.equal(out.length, 2); // the daily cap
});

test("pass: with Claude off there is no call and no reply, and the scene runs on its own", async () => {
  const { runner, inputs, replies, sent } = setup(undefined, { policy: () => ({ brainOn: false, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedWords: [] }) });
  runner.receive(msg("@a", "que duerma"));
  runner.receive(msg("@b", "me encanta ver el mar desde acá"));
  // Estelita's line (#619) is all code: she goes to sleep as soon as it is read, Claude off or not, as her state
  // alone (no round, so the scene's own autopilot keeps going).
  assert.deepEqual(sent.filter((m) => m.type === "estelita"), [{ type: "estelita", state: "sleeping" }]);
  const report = await runner.runPass();
  assert.equal(report.skipped, "brain-off");
  assert.equal(inputs.length, 0);
  assert.equal(replies.length, 0);
  assert.equal(sent.filter((m) => m.type === "round").length, 0);
  // The bars still start over each pass.
  assert.deepEqual(runner.tally.counts("scene"), {});
});

// ---- C4: waves and Estelita apply at a pass, the music only when the block ends --------------------------------

test("pass: the waves move at most 0.3 and Estelita follows the count, while genre, vibe and bpm stay", async () => {
  const { runner, sent } = setup();
  const music = { ...runner.music };
  for (const a of ["@a", "@b", "@c"]) runner.receive(msg(a, "más olas"));
  for (const a of ["@d", "@e"]) runner.receive(msg(a, "que duerma"));
  for (const a of ["@f", "@g", "@h", "@i"]) runner.receive(msg(a, "cumbia más rápido"));
  await runner.runPass();
  assert.equal(runner.scene.waves, 0.8);
  assert.equal(runner.scene.estelita, "sleeping");
  assert.deepEqual(runner.music, music);
  assert.deepEqual(sent.filter((m) => m.type === "round").at(-1)!.music, music);
  // The music's votes stay for the block; the scene's start over.
  assert.equal(runner.tally.counts("music")["music.genre"]![0].votes, 4);
  assert.deepEqual(runner.tally.counts("scene"), {});

  // The block's vote closes: the music is decided but does not play yet.
  const next = runner.closeBlock();
  assert.equal(next.music.genre, "cumbia");
  assert.deepEqual(runner.music, music);
  assert.deepEqual(runner.tally.counts("music"), {});
  // At the boundary it goes on air.
  const started = runner.startBlock();
  assert.equal(started!.music.genre, "cumbia");
  assert.equal(runner.music.genre, "cumbia");
  assert.equal(sent.filter((m) => m.type === "round").at(-1)!.music.genre, "cumbia");
  assert.equal(runner.startBlock(), null); // once
});

test("pass: the waves stay within what the real weather allows", async () => {
  const calm = { type: "weather" as const, temperature: 20, description: "despejado", code: 0, wind: { speed: 2, direction: 90 } };
  const { runner } = setup(undefined, { weather: () => calm });
  for (let i = 0; i < 3; i++) {
    for (const a of ["@a", "@b", "@c"]) runner.receive(msg(`${a}${i}`, "más olas"));
    await runner.runPass();
  }
  const { default: weatherModel } = await import("../scene/weather-model.js");
  assert.ok(runner.scene.waves <= weatherModel.clampWaves(1, calm), `${runner.scene.waves} within the calm sea`);
  assert.ok(runner.scene.waves < 1);
});

test("pass: in the rain she goes out when asked, and the scene is told to take her out (#618)", async () => {
  const rain = { type: "weather" as const, temperature: 14, description: "lluvia", code: 63, precipitation: { rain: 3, showers: 0, snow: 0 }, wind: { speed: 10, direction: 90 } };
  const { runner, sent } = setup(undefined, { weather: () => rain });
  for (const a of ["@a", "@b", "@c"]) runner.receive(msg(a, "que corra"));
  // Her line (#619) takes her out as soon as it is read, once for the three of them.
  assert.equal(runner.scene.estelita, "chasing_foam");
  await runner.runPass();
  assert.equal(runner.scene.estelita, "chasing_foam");
  assert.deepEqual(sent.filter((m) => m.type === "estelita_outing"), [{ type: "estelita_outing", state: "chasing_foam" }]);
});

test("pass: in a storm she goes out when asked too, and the scene is told to take her out (#631)", async () => {
  const storm = { type: "weather" as const, temperature: 14, description: "tormenta", code: 95, precipitation: { rain: 3, showers: 0, snow: 0 }, wind: { speed: 10, direction: 90 } };
  const { runner, replies, sent } = setup(undefined, { weather: () => storm });
  for (const a of ["@a", "@b", "@c"]) runner.receive(msg(a, "que corra"));
  assert.equal(runner.scene.estelita, "chasing_foam");
  await runner.runPass();
  assert.equal(runner.scene.estelita, "chasing_foam");
  assert.doesNotMatch(replies[0] || "", /tormenta/);
  assert.deepEqual(sent.filter((m) => m.type === "estelita_outing"), [{ type: "estelita_outing", state: "chasing_foam" }]);
});

test("block: a tie keeps the music, and a block with no music votes keeps it too", () => {
  const { runner } = setup();
  const music = { ...runner.music };
  runner.receive(msg("@a", "cumbia"));
  runner.receive(msg("@b", "jazz"));
  assert.deepEqual(runner.closeBlock().music, music);
  assert.equal(runner.startBlock(), null);
  assert.deepEqual(runner.closeBlock().music, music);
  assert.equal(runner.startBlock(), null);
  assert.deepEqual(runner.music, music);
});

test("pass: scene votes that arrive while the brain thinks wait for the next pass instead of being lost", async () => {
  let release: () => void = () => {};
  const { runner } = setup(() => new Promise((r) => (release = () => r({ ok: true, durationMs: 5, decision: { resolved: [], screen: "Piden olas", chat_reply: null } }))));
  runner.receive(msg("@a", "me encanta ver el mar desde acá"));
  const pass = runner.runPass();
  await new Promise((r) => setImmediate(r));
  runner.receive(msg("@late", "que duerma")); // while the pass waits: Estelita's line starts it at once (#619)
  runner.receive(msg("@late2", "más olas"));
  assert.equal(runner.scene.estelita, "sleeping");
  release();
  await pass;
  assert.equal(runner.scene.estelita, "sleeping", "the pass does not undo it");
  assert.deepEqual(runner.tally.counts("scene")["scene.waves"]!.map((c) => [c.value, c.votes]), [["up", 1]]);
  await runner.runPass();
  assert.equal(runner.scene.waves, 0.8);
  assert.deepEqual(runner.tally.counts("scene"), {});
});

test("pass: a block that starts while the pass waits for the brain keeps its new music", async () => {
  let release: () => void = () => {};
  const music: any[] = [];
  const { runner, sent } = setup(() => new Promise((r) => (release = () => r({ ok: true, durationMs: 5, decision: { resolved: [], screen: "Piden olas", chat_reply: null } }))), { onMusic: (m: any) => music.push(m) });
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "pongan jazz"));
  runner.receive(msg("@c", "me encanta ver el mar desde acá"));
  runner.closeBlock();
  const pass = runner.runPass();
  await new Promise((r) => setImmediate(r));
  assert.equal(runner.startBlock()!.music.genre, "jazz"); // the block timer does not wait for the pass
  release();
  await pass;
  assert.equal(runner.music.genre, "jazz");
  assert.equal(sent.filter((m) => m.type === "round").at(-1)!.music.genre, "jazz");
  assert.ok(music.every((m) => m.music.genre === "jazz"), "no track for the old music");
});

test("block: the new music's line goes on screen when the block starts", () => {
  const { runner, sent } = setup();
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "pongan jazz"));
  runner.closeBlock();
  runner.startBlock();
  assert.match(String(sent.filter((m) => m.type === "round").at(-1)!.screen), /^Arranca un bloque de jazz /);
});

// ---- a genre's styles (#350) ---------------------------------------------------------------------------

test("vote: votes for cumbia villera count under music.genre, labelled with the style and its count, never an author (C4)", () => {
  const t = new BlockTally();
  for (const a of ["@ana", "@beto", "@caro"]) t.add(ask(a, "pongan cumbia villera"));
  for (const a of ["@dani", "@eli"]) t.add(ask(a, "cumbia"));
  assert.deepEqual(t.counts()["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia/villera", 3], ["cumbia", 2]]);
  const genre = voteMessage(t, ON_AIR, BLOCK).fields.find((f) => f.field === "music.genre")!;
  assert.deepEqual(genre.values.map((v) => [v.label, v.votes]), [["cumbia villera", 3], ["cumbia", 2]]);
  for (const v of genre.values) assert.deepEqual(Object.keys(v).sort(), ["label", "share", "value", "votes"]);
  const json = JSON.stringify(genre);
  for (const author of ["ana", "beto", "caro", "dani", "eli"]) assert.ok(!json.includes(author), `no author in ${json}`);
});

test("vote: the genre is decided on the sum over its styles, then its most voted style plays (C4)", () => {
  const { runner } = setup();
  for (const a of ["@a", "@b", "@c"]) runner.receive(msg(a, "cumbia villera"));
  for (const a of ["@d", "@e"]) runner.receive(msg(a, "cumbia"));
  for (const a of ["@f", "@g", "@h"]) runner.receive(msg(a, "pongan rock")); // more than villera, fewer than cumbia
  const next = runner.closeBlock();
  assert.deepEqual([next.music.genre, next.music.style], ["cumbia", "villera"]);
  assert.ok(next.changes.some((c) => c.field === "music.genre"));
  runner.startBlock();
  assert.equal(runner.music.style, "villera");
  // The same genre, another style: the music changes at the block's end too.
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "cumbia pop"));
  assert.deepEqual([runner.closeBlock().music.genre, runner.startBlock()?.music.style], ["cumbia", "pop"]);
  // A bare cumbia while a style plays asks for clásica, the genre's first style: no style field.
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "cumbia"));
  runner.closeBlock();
  runner.startBlock();
  assert.deepEqual([runner.music.genre, runner.music.style], ["cumbia", undefined]);
});

test("vote: a tie between two styles keeps the one on air, else clásica (C4)", () => {
  const { runner } = setup();
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "cumbia villera"));
  for (const a of ["@c", "@d"]) runner.receive(msg(a, "cumbia pop"));
  runner.closeBlock();
  runner.startBlock();
  assert.deepEqual([runner.music.genre, runner.music.style], ["cumbia", undefined]);
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "santafesina"));
  runner.closeBlock();
  runner.startBlock();
  assert.equal(runner.music.style, "santafesina");
  for (const a of ["@a", "@b"]) runner.receive(msg(a, "santafesina"));
  for (const a of ["@c", "@d"]) runner.receive(msg(a, "chicha"));
  runner.closeBlock();
  assert.equal(runner.startBlock(), null); // santafesina stays
});

test("vote: while the music holds, another style of the genre on air needs twice that style's votes, not the genre's total (C4)", () => {
  const count = (value: string, votes: number): Count => ({ value, votes, text: value, authors: [] });
  const state: State = { round: 1, now: 60_000, lastMusicChangeAt: 0, screen: "", music: { genre: "cumbia", style: "villera", vibe: "chill", bpm: 96 }, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } };
  // pop 5 against villera 4: the genre adds up to 9, but pop alone never reached twice villera.
  const close = decide({ "music.genre": [count("cumbia/pop", 5), count("cumbia/villera", 4)] }, state, "music");
  assert.deepEqual([close.decision.music.style, close.held.map((h) => [h.asked, h.votes])], ["villera", [["cumbia/pop", 5]]]);
  // pop 8 against villera 4: twice its votes and two thirds of the genre's, so it switches.
  const clear = decide({ "music.genre": [count("cumbia/pop", 8), count("cumbia/villera", 4)] }, state, "music");
  assert.deepEqual([clear.decision.music.style, clear.held], ["pop", []]);
  // Once the hold is over, a plain majority is enough.
  const free = decide({ "music.genre": [count("cumbia/pop", 5), count("cumbia/villera", 3)] }, { ...state, now: 3_600_000 }, "music");
  assert.equal(free.decision.music.style, "pop");
});

test("pass: the brain's style joins the count under its genre; a style its genre lacks is the genre alone (C5)", async () => {
  const { runner } = setup((input) => ({
    ok: true,
    durationMs: 5,
    decision: { resolved: input.messages.map((m: any) => (m.text.includes("guitarra") ? { id: m.id, genre: "cumbia", style: "peruana" } : { id: m.id, genre: "jazz", style: "villera" })), screen: "Piden cumbia", chat_reply: null },
  }));
  runner.receive(msg("@a", "esa con guitarra psicodélica de Lima"));
  runner.receive(msg("@b", "algo para mirar el atardecer con mate"));
  await runner.runPass();
  assert.deepEqual(runner.tally.counts("music")["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia/peruana", 1], ["jazz", 1]]);
});

test("C3 (#486): the vote message carries the options with their live counts, a style counting for its genre", () => {
  const t = new BlockTally();
  t.add({ ...ask("@a", "cumbia villera"), channel: "UCa" });
  t.add({ ...ask("@b", "cumbia"), channel: "UCb" });
  t.add({ ...ask("@c", "rock"), channel: "UCc" });
  const options = [
    { n: 1 as const, value: "cumbia", label: "Cumbia" },
    { n: 2 as const, value: "rock", label: "Rock" },
    { n: 3 as const, value: "pop", label: "Pop" },
  ];
  const m = voteMessage(t, ON_AIR, BLOCK, options);
  assert.deepEqual(m.options, [
    { n: 1, value: "cumbia", label: "Cumbia", votes: 2 },
    { n: 2, value: "rock", label: "Rock", votes: 1 },
    { n: 3, value: "pop", label: "Pop", votes: 0 },
  ]);
  assert.ok(!JSON.stringify(m).includes("@a"));
  // The open vote: no options.
  assert.equal(voteMessage(t, ON_AIR, BLOCK).options, null);
});

test("a message the brain read as a greeting votes for nothing, whatever else its resolution says (#514)", async () => {
  const { greetingsVoteNothing, withResolved } = await import("../controller/decide.ts");
  const resolved = greetingsVoteNothing([{ id: 1, greeting: "estelita", genre: "cumbia", vibe: "arriba" }, { id: 2, genre: "rock" }]);
  assert.deepEqual(resolved, [{ id: 1, greeting: "estelita" }, { id: 2, genre: "rock" }]);
  const items = [1, 2].map((id) => ({ id, text: `t${id}`, authors: 1, sample_authors: ["@a"] })) as Parameters<typeof withResolved>[1];
  const t = withResolved({}, items, resolved);
  assert.deepEqual(t["music.genre"]?.map((c) => c.value), ["rock"]);
  assert.equal(t["music.vibe"], undefined);
});

test("block: with no votes the schedule's music is fitted to what plays, like a voted one (#605 with #569)", () => {
  // The library plays only pop: any music is fitted to pop in its vibe.
  const fitMusic = <M extends { genre: string }>(m: M): M => ({ ...m, genre: "pop" });
  const { runner } = setup(undefined, { fitMusic });
  const next = runner.closeBlock({ genre: "reggae", vibe: "chill", bpm: 80 });
  assert.equal(next.music.genre, "pop", "the schedule's reggae is fitted to the playable pop");
  assert.equal(next.music.vibe, "chill");
});
