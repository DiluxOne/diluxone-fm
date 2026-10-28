// Blocks and passes (controller/block.ts, docs/SPEC.md 4.4): the live vote counted with no AI, the pass that
// only asks Claude about what the classifier could not read, and the music that changes only per block.
import test from "node:test";
import assert from "node:assert/strict";
import { BlockTally, BLOCK_DEFAULTS, blockTimes, throttle, voteMessage, type Clock } from "../controller/block.ts";
import { RoundRunner } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

type Sent = { type: string; [key: string]: any };
let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

function fakeClock(start = Date.parse("2026-10-24T20:00:00Z")) {
  let now = start;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const t = { at: now + ms, fn, id: ++ids };
      timers.push(t);
      return t.id;
    },
    clearTimeout: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      now = due.at;
      due.fn();
    }
    now = until;
  };
  return { clock, advance };
}

export function setup(brainImpl?: (input: any) => BrainResult | Promise<BrainResult>, extra: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const replies: string[] = [];
  const inputs: any[] = [];
  const { clock, advance } = fakeClock();
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return brainImpl ? brainImpl(input) : { ok: true, decision: { resolved: [], screen: "Piden cumbia", chat_reply: "¡Dale!" }, durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: (text) => {
      replies.push(text);
    },
    now: clock.now,
    ...extra,
  });
  return { runner, sent, replies, inputs, clock, advance };
}

// ---- C1: the live vote ----------------------------------------------------------------------------------

test("C1: one vote per author per parameter, the latest one winning", () => {
  const t = new BlockTally();
  t.add("@a", { "music.genre": "cumbia" });
  t.add("@A", { "music.genre": "jazz", "music.vibe": "night" }); // the same author, another case
  t.add("@b", { "music.genre": "jazz" });
  t.add("@c", { "music.genre": "cumbia", "scene.waves": "up" });
  t.add("@d", { "scene.time_of_day": "night" }); // never counted: the hour is real
  const tally = t.tally();
  assert.deepEqual(tally["music.genre"]!.map((c) => [c.value, c.votes]), [["jazz", 2], ["cumbia", 1]]);
  assert.deepEqual(tally["music.vibe"]!.map((c) => [c.value, c.votes]), [["night", 1]]);
  assert.equal(tally["scene.time_of_day"], undefined);
  assert.equal(t.voters(), 3);
  t.clear(["scene.waves"]);
  assert.equal(t.tally()["scene.waves"], undefined);
});

test("C1: the vote message carries counts and labels next to what is on air, never authors", () => {
  const t = new BlockTally();
  t.add("@secret_author", { "music.genre": "cumbia", "music.bpm": "up" });
  t.add("@b", { "music.genre": "cumbia", "scene.estelita": "sleeping" });
  t.add("@c", { "music.genre": "electronic", "scene.waves": "down" });
  const onAir = { scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" }, music: { genre: "bossa", vibe: "chill", bpm: 84 } };
  const m = voteMessage(t.tally(), onAir, { endsAt: 2000, closesAt: 1000, open: true });
  assert.equal(m.type, "vote");
  assert.deepEqual(m.fields.map((f) => f.field), ["music.genre", "music.bpm", "scene.waves", "scene.estelita"]);
  const genre = m.fields[0];
  assert.equal(genre.onAir, "bossa");
  assert.deepEqual(genre.values.map((v) => [v.value, v.votes, v.share]), [["cumbia", 2, 0.67], ["electronic", 1, 0.33]]);
  assert.equal(m.fields[1].onAir, "84 bpm");
  assert.equal(m.fields[2].onAir, "50%");
  assert.equal(m.fields[3].values[0].label, "que duerma");
  assert.doesNotMatch(JSON.stringify(m), /@|secret_author/);
});

test("C1: the throttle sends at once, then at most once a second with the latest state", () => {
  const { clock, advance } = fakeClock();
  const out: number[] = [];
  const t = throttle(() => out.push(clock.now()), clock);
  const start = clock.now();
  t.poke();
  t.poke();
  advance(300);
  t.poke();
  assert.deepEqual(out, [start]);
  advance(700);
  assert.deepEqual(out, [start, start + 1000]);
  t.poke();
  t.cancel();
  advance(5000);
  assert.equal(out.length, 2);
});

test("C1: a valid message reaches the scene's bars within a second; greetings and filtered ones do not vote", () => {
  const { runner, sent, clock, advance } = setup();
  const block = blockTimes(clock.now(), BLOCK_DEFAULTS);
  assert.equal(block.endsAt - block.closesAt, 5 * 60_000);
  const out = throttle(() => sent.push(runner.vote(block)), clock);
  runner.on("vote", () => out.poke());
  runner.receive(msg("@lean", "saludos desde Córdoba!"));
  runner.receive(msg("@spam", "cumbia www.spam.com"));
  assert.equal(sent.length, 0);
  runner.receive(msg("@a", "pongan cumbia"));
  runner.receive(msg("@b", "jazz de noche"));
  advance(1000);
  const votes = sent.filter((m) => m.type === "vote");
  assert.ok(votes.length >= 1);
  const last = votes.at(-1)!;
  const genre = last.fields.find((f: any) => f.field === "music.genre");
  assert.deepEqual(genre.values.map((v: any) => [v.value, v.votes]), [["cumbia", 1], ["jazz", 1]]);
  assert.equal(last.closesAt, block.closesAt);
  assert.doesNotMatch(JSON.stringify(votes), /@a|@b|@lean|@spam/);
  // the music stays on air while the vote runs
  assert.equal(runner.music.genre, "bossa");
});

// ---- C2: the pass asks Claude only about what was not read -------------------------------------------------

test("C2: a pass sends Claude only the unread messages since the last pass, deduplicated, and its answer joins the count", async () => {
  const { runner, inputs, sent } = setup((input) => ({
    ok: true,
    durationMs: 5,
    decision: { resolved: [{ id: input.messages.find((m: any) => /verano/.test(m.text)).id, genre: "cumbia" }], screen: "Piden cumbia para el próximo bloque", chat_reply: null },
  }));
  let votes = 0;
  runner.on("vote", () => votes++);
  runner.receive(msg("@a", "pongan cumbia"));
  runner.receive(msg("@b", "ponele algo que me haga acordar al verano"));
  runner.receive(msg("@c", "ponele algo que me haga acordar al verano!!"));
  runner.receive(msg("@d", "más olas"));
  const report = await runner.runPass();
  assert.equal(report.kind, "pass");
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].pass, 1);
  assert.equal(inputs[0].round, undefined);
  const unread = inputs[0].messages;
  assert.equal(unread.length, 1, "the clear ones never go, the same one twice goes once");
  assert.equal(unread[0].authors, 2);
  assert.deepEqual(inputs[0].decided.block_vote["music.genre"].asked, [{ what: "cumbia", votes: 1 }]);
  // the resolution counts for both senders, one vote each
  assert.deepEqual(runner.tally.tally()["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia", 3]]);
  assert.ok(votes >= 2, "the bars update with the resolutions");
  assert.equal(sent.filter((m) => m.type === "round").at(-1)!.screen, "Piden cumbia para el próximo bloque");
  // nothing unread in the next pass: no call at all
  runner.receive(msg("@e", "más olas"));
  const quiet = await runner.runPass();
  assert.equal(inputs.length, 1);
  assert.equal(quiet.brainMs, undefined);
  assert.equal(quiet.round, 2);
  // and an empty pass is skipped
  assert.equal((await runner.runPass()).skipped, "no-requests");
});

test("C2: the unread batch of a crowd is capped at 50 items", async () => {
  const { runner, inputs } = setup();
  for (let i = 0; i < 80; i++) runner.receive(msg(`@p${i}`, `ponele algo raro número ${i} xq ${"z".repeat(i % 7)}`));
  await runner.runPass();
  assert.ok(inputs[0].messages.length <= 50);
  assert.equal(inputs[0].audience.authors, 80);
});

test("C2: a failed or late brain leaves the count and the template; a question is still answered", async () => {
  const { runner, replies, inputs } = setup(() => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 20_000 }));
  runner.receive(msg("@a", "qué se puede pedir?"));
  runner.receive(msg("@b", "más olas"));
  const report = await runner.runPass();
  assert.equal(inputs.length, 1);
  assert.ok(report.fallback);
  assert.deepEqual(report.errors, ["timeout"]);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Podés pedir/);
});

test("C2: with Claude off the pass makes no call and the counting still applies", async () => {
  const { runner, inputs } = setup(undefined, { policy: () => ({ brainOn: false, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedWords: [] }) });
  runner.receive(msg("@a", "ponele algo que me haga acordar al verano"));
  runner.receive(msg("@b", "más olas"));
  runner.receive(msg("@c", "más olas porfa"));
  await runner.runPass();
  assert.equal(inputs.length, 0);
  assert.equal(runner.scene.waves, 0.8);
});
