import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner, type RoundPolicy } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";
import { filterMessages } from "../controller/filter.ts";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const messages = require("../scene/messages.js");

type Sent = { type: string; [key: string]: unknown };

let next = 0;
const msg = (author: string, text: string, channel?: string): ChatMessage => ({ id: String(++next), author, channel: channel ?? `UC-${author}`, text, at: 0 });

const policyOff: RoundPolicy = { brainOn: false, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedChannels: [], blockedWords: [] };

// A runner with a fake clock; Claude off unless the policy says otherwise.
function setup(options: { policy?: Partial<RoundPolicy>; brain?: (input: any) => BrainResult; pinned?: () => boolean } = {}) {
  const sent: Sent[] = [];
  const replies: string[] = [];
  const inputs: any[] = [];
  let clock = Date.parse("2026-12-24T20:00:00Z");
  const policy = { ...policyOff, ...options.policy };
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return options.brain ? options.brain(input) : { ok: true, decision: { resolved: [], screen: "", chat_reply: null }, durationMs: 5 };
    },
    broadcast: (m) => sent.push(m as Sent),
    reply: (text) => {
      replies.push(text);
      return true;
    },
    now: () => clock,
    policy: () => policy,
    ...(options.pinned && { pinned: options.pinned }),
  });
  // The controller's 2 s timer (VISITS_CHECK_MS) drives the line between passes.
  const advance = (ms: number) => {
    for (let t = 0; t < ms; t += 2_000) {
      clock += Math.min(2_000, ms - t);
      runner.playInteraction();
    }
  };
  // A state from the line goes as its own scene message (never a round, which would end the scene's autopilot).
  const states = () => sent.filter((m) => m.type === "estelita").map((m) => m.state as string);
  const visits = () => sent.filter((m) => m.type === "interaction").map((m) => m.kind);
  return { runner, sent, replies, inputs, advance, states, visits, now: () => clock };
}

// C1: the 5 states and the 5 kinds of visit, each from a clear message between two passes, Claude off.
const STATES: [string, string][] = [
  ["que corra Estelita", "chasing_foam"],
  ["Estelita sentate", "sitting"],
  ["que mire el mar Estelita", "watching_sea"],
  ["que pasee Estelita", "trotting"],
  ["que duerma Estelita", "sleeping"],
];
const VISITS: [string, string][] = [
  ["quiero jugar con Estelita", "play"],
  ["le traigo un premio a Estelita", "treat"],
  ["quiero hacerle mimos a Estelita", "pet"],
  ["quiero saludar a Estelita", "greet"],
  ["quiero jugar con Estelita con mi perrita", "play_friend"],
];

for (const [text, state] of STATES) {
  test(`C1: "${text}" puts her ${state} within 5 s, with no pass and no call to Claude`, () => {
    const { runner, inputs, advance, states } = setup();
    if (state === "watching_sea") runner.scene = { ...runner.scene, estelita: "sitting" }; // so the change shows
    runner.receive(msg("@ana", text));
    advance(4_000);
    assert.deepEqual(states(), [state]);
    assert.equal(runner.scene.estelita, state);
    assert.equal(inputs.length, 0);
  });
}

for (const [text, kind] of VISITS) {
  test(`C1: "${text}" starts a ${kind} visit within 5 s, with no pass and no call to Claude`, () => {
    const { runner, inputs, advance, visits } = setup();
    runner.receive(msg("@ana", text));
    advance(4_000);
    assert.deepEqual(visits(), [kind]);
    assert.equal(inputs.length, 0);
  });
}

// #630 C4: an order to play without her name, from one viewer on a dry day with nobody in her line, starts the
// play visit within 5 s of being read, with no pass and no call to Claude.
test(`C4 (#630): "juga con la pelotita" starts a play visit within 5 s, with no pass and no call to Claude`, () => {
  const { runner, inputs, advance, visits } = setup();
  runner.receive(msg("@dilo", "juga con la pelotita"));
  advance(4_000);
  assert.deepEqual(visits(), ["play"]);
  assert.equal(inputs.length, 0);
});

// C2: one at a time, in order of arrival; the same request is one place; a viewer has one place.
// #689: an order to play with another dog was read as a vote for reggaetón; it is a friend's visit, at once.
for (const text of ["Estelita, jugá con otro perro", "que juegue con otros perros"]) {
  test(`C1 (#689): "${text}" starts a play_friend visit within 5 s, with no call to Claude and no vote`, () => {
    const { runner, inputs, advance, visits } = setup();
    runner.receive(msg("@ana", text));
    advance(4_000);
    assert.deepEqual(visits(), ["play_friend"]);
    assert.equal(inputs.length, 0);
    assert.deepEqual(runner.tally.counts("music"), {});
  });
}

// #697: "perritos" is on the filter's list about breeding dogs; asking her to play with "otros perritos" is not that.
test('C4 (#697): asking her to play with "otros perritos" passes the filter and starts a play_friend visit within 5 s, with no call to Claude and no vote', () => {
  for (const text of ["Estelita, jugá con otros perritos", "que juegue con otros perritos", "que juegue un rato con los otros perritos"]) {
    const { accepted, dropped } = filterMessages([msg("@ana", text)]);
    assert.deepEqual([accepted.length, dropped.map((d) => d.reason)], [1, []], text);
    const { runner, inputs, advance, visits } = setup({ policy: { brainOn: true } });
    runner.receive(msg("@ana", text));
    advance(4_000);
    assert.deepEqual(visits(), ["play_friend"], text);
    assert.equal(inputs.length, 0, text);
    assert.deepEqual(runner.tally.counts("music"), {}, text);
  }
});

test("C2: correr, sentate and correr from 3 viewers: she runs, holds it at least 45 s, then sits; the second correr adds no place", () => {
  const { runner, advance, states } = setup();
  runner.receive(msg("@ana", "correr"));
  runner.receive(msg("@leo", "sentate"));
  runner.receive(msg("@caro", "correr"));
  assert.deepEqual(states(), ["chasing_foam"]);
  assert.deepEqual(runner.waiting(), [{ kind: "state", state: "sitting" }], "one place: sentate");
  advance(44_000);
  assert.deepEqual(states(), ["chasing_foam"], "running holds 45 s");
  advance(2_000);
  assert.deepEqual(states(), ["chasing_foam", "sitting"]);
  advance(120_000);
  assert.deepEqual(states(), ["chasing_foam", "sitting"], "nobody else waits: the last state stays");
  assert.equal(runner.scene.estelita, "sitting");
});

test("C2: one viewer who asks twice while waiting keeps one place, with the newest request", () => {
  const { runner, advance, states } = setup();
  runner.receive(msg("@ana", "correr"));
  runner.receive(msg("@leo", "sentate"));
  runner.receive(msg("@caro", "que duerma Estelita"));
  runner.receive(msg("@leo", "que pasee Estelita"));
  assert.deepEqual(runner.waiting(), [{ kind: "state", state: "trotting" }, { kind: "state", state: "sleeping" }], "Leo's place, now trotting, before Caro's");
  advance(46_000);
  advance(46_000);
  assert.deepEqual(states(), ["chasing_foam", "trotting", "sleeping"]);
});

test("C2: the line on its own: the same request joins the first place, a viewer's new one replaces theirs", async () => {
  const { EstelitaLine } = await import("../controller/estelita-line.ts");
  const line = new EstelitaLine();
  const run = { kind: "state", state: "chasing_foam" } as const;
  const sit = { kind: "state", state: "sitting" } as const;
  assert.equal(line.offer("a", run, 0), "added");
  assert.equal(line.offer("b", sit, 0), "added");
  assert.equal(line.offer("c", run, 0), "joined");
  assert.equal(line.waiting(0).length, 2);
  assert.equal(line.offer("b", { kind: "state", state: "sleeping" }, 1), "replaced");
  assert.deepEqual(line.waiting(1), [run, { kind: "state", state: "sleeping" }]);
  // A visit plays to its end: nothing starts while the beach is busy.
  assert.equal(line.next(2, true), null);
  assert.deepEqual(line.next(2), run);
  assert.equal(line.next(40_000), null, "the state holds");
  assert.deepEqual(line.next(45_002), { kind: "state", state: "sleeping" });
  assert.equal(line.next(200_000), null);
});

// C3: at most 5 places, and nothing waits more than 3 minutes.
test("C3: a line with 5 places takes no sixth different request", () => {
  const { runner } = setup();
  runner.receive(msg("@a", "correr")); // starts at once
  const asks: [string, string][] = [["@b", "sentate"], ["@c", "que duerma Estelita"], ["@d", "que pasee Estelita"], ["@e", "que mire el mar Estelita"], ["@f", "quiero jugar con Estelita"]];
  for (const [author, text] of asks) runner.receive(msg(author, text));
  assert.equal(runner.waiting().length, 5);
  runner.receive(msg("@g", "le traigo un premio a Estelita"));
  assert.equal(runner.waiting().length, 5, "a full line takes nobody new");
  assert.ok(!runner.waiting().some((r) => r.kind === "visit" && r.visit.kind === "treat"));
  // The same request as a place already there still joins it.
  runner.receive(msg("@h", "sentate"));
  assert.equal(runner.waiting().length, 5);
});

test("C3: a request that waited more than 3 minutes is dropped and never starts", async () => {
  const { EstelitaLine, WAIT_MAX_MS } = await import("../controller/estelita-line.ts");
  const line = new EstelitaLine();
  line.offer("a", { kind: "state", state: "chasing_foam" }, 0);
  line.offer("b", { kind: "state", state: "sitting" }, 0);
  assert.deepEqual(line.next(0), { kind: "state", state: "chasing_foam" });
  // Busy past the 3 minutes: sentate expires while it waits.
  assert.equal(line.next(WAIT_MAX_MS, true), null);
  assert.equal(line.waiting(WAIT_MAX_MS).length, 1, "3 minutes exactly still waits");
  assert.equal(line.next(WAIT_MAX_MS + 1, true), null);
  assert.deepEqual(line.waiting(WAIT_MAX_MS + 1), []);
  assert.equal(line.next(WAIT_MAX_MS + 2), null, "it never starts");

  // Through the runner: the fifth state would start at about 184 s, past its 3 minutes.
  const { runner, advance, states } = setup();
  runner.receive(msg("@a", "correr"));
  runner.receive(msg("@b", "sentate"));
  runner.receive(msg("@c", "que duerma Estelita"));
  runner.receive(msg("@d", "que pasee Estelita"));
  runner.receive(msg("@e", "que mire el mar Estelita"));
  advance(200_000);
  assert.deepEqual(states(), ["chasing_foam", "sitting", "sleeping", "trotting"], "the fifth waited past 3 minutes");
  assert.deepEqual(runner.waiting(), []);
});

// C5: the pass after the line served a request: not played again, one reply that says what she did, and the waves
// and the music decided as before.
test("C5: a request the line served is not played again at the pass; the one reply says what she did", async () => {
  const { runner, sent, replies, inputs, advance, states, visits } = setup({ policy: { brainOn: true } });
  runner.receive(msg("@ana", "que corra Estelita"));
  runner.receive(msg("@leo", "quiero jugar con Estelita"));
  runner.receive(msg("@caro", "más olas"));
  runner.receive(msg("@sol", "pongan cumbia"));
  advance(46_000); // running holds 45 s, then the visit starts
  assert.deepEqual(states(), ["chasing_foam"]);
  assert.deepEqual(visits(), ["play"]);
  const report = await runner.runPass();
  // Not served again: no other visit planned or sent, no state sent again by the pass.
  assert.deepEqual(report.visits?.planned, []);
  advance(60_000);
  assert.deepEqual(visits(), ["play"]);
  assert.ok(sent.filter((m) => m.type === "round").every((m) => (m.scene as any).estelita === "chasing_foam"));
  // One reply, which says what she did; all of it read by code, so no call to Claude.
  assert.equal(inputs.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Estelita ya corrió y jugó con leo/);
  // The waves at the pass, the music only when the block ends.
  assert.equal(runner.scene.waves, 0.8);
  assert.equal(runner.music.genre, "bossa");
  assert.deepEqual(runner.tally.counts("music")["music.genre"]!.map((c) => [c.value, c.votes]), [["cumbia", 1]]);
  // The report keeps the visit the line started (for the daily summary), never a channel.
  assert.deepEqual(report.interactions?.map((i) => [i.kind, i.name]), [["play", "leo"]]);
  // The next pass has nothing of hers left to tell.
  runner.receive(msg("@mar", "menos olas"));
  await runner.runPass();
  assert.equal(replies.length, 2);
  assert.doesNotMatch(replies[1], /Estelita ya/);
});

test("C5: Claude hears what she did and what waits as catalog values only", async () => {
  const { runner, inputs } = setup({ policy: { brainOn: true } });
  runner.receive(msg("@ana", "que corra Estelita"));
  runner.receive(msg("@leo", "sentate"));
  runner.receive(msg("@caro", "algo para mirar el atardecer con mate"));
  await runner.runPass();
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].decided.estelita_done, ["chasing_foam"]);
  assert.deepEqual(inputs[0].decided.estelita_waiting, ["sitting"]);
  assert.equal(JSON.stringify(inputs[0].decided).includes("@leo"), false);
});

// C6: only what the filter keeps enters the line, and a state pinned by hand wins over it.
test("C6: a message the filter drops, or from a blocked channel or name, puts nothing in the line", () => {
  const { runner, advance, states, visits } = setup({ policy: { blockedChannels: ["UC-troll"], blockedAuthors: ["@malo"], blockedWords: ["boludo"] } });
  runner.receive(msg("@troll", "que corra Estelita", "UC-troll"));
  runner.receive(msg("@otro", "quiero jugar con Estelita", "UC-troll")); // a new name, the same channel
  runner.receive(msg("@malo", "sentate", "UC-malo"));
  runner.receive(msg("@x", "que corra Estelita, boludo"));
  runner.receive(msg("@y", "que duerma Estelita www.spam.com"));
  runner.receive(msg("@z", "quiero pegarle a Estelita"));
  advance(10_000);
  assert.deepEqual(runner.waiting(), []);
  assert.deepEqual(states(), []);
  assert.deepEqual(visits(), []);
});

test("C6: a state pinned by hand is never changed by the line; visits still come, and the states wait their turn", () => {
  let pinned = true;
  const { runner, advance, states, visits } = setup({ pinned: () => pinned });
  runner.receive(msg("@ana", "que corra Estelita"));
  runner.receive(msg("@leo", "quiero jugar con Estelita"));
  advance(10_000);
  assert.deepEqual(states(), []);
  assert.equal(runner.scene.estelita, "watching_sea");
  assert.deepEqual(visits(), ["play"]);
  assert.deepEqual(runner.waiting(), [{ kind: "state", state: "chasing_foam" }]);
  pinned = false; // "Automático": once the visit on the beach ends
  advance(30_000);
  assert.deepEqual(states(), ["chasing_foam"]);
});

test("C6: the controller tells the runner when the Laboratorio pins her state", async () => {
  const { createDevOverrides } = await import("../controller/dev-overrides.ts");
  const overrides = createDevOverrides();
  assert.equal(overrides.holds("estelita_state"), false);
  overrides.remember({ type: "dev", command: "estelita_state", state: "sleeping" });
  assert.equal(overrides.holds("estelita_state"), true);
  overrides.remember({ type: "dev", command: "estelita_state", state: "auto" });
  assert.equal(overrides.holds("estelita_state"), false);
});

// Review of #621: a state the line starts before any round or block decided is no round. The schedule keeps the
// music (followSchedule), the scene keeps its own autopilot (no round message, so no roundSeen), and a scene that
// reconnects gets her state back.
test("C1: a line state before any round leaves the runner undecided, the schedule followed and no round sent", () => {
  const { runner, sent, advance, states } = setup();
  assert.equal(runner.decided, false);
  runner.receive(msg("@ana", "que duerma Estelita"));
  advance(4_000);
  assert.deepEqual(states(), ["sleeping"]);
  assert.equal(sent.filter((m) => m.type === "round").length, 0, "no round message: the scene's autopilot keeps going");
  assert.equal(runner.decided, false);
  assert.equal(runner.followSchedule({ genre: "jazz", vibe: "tranqui", bpm: 80 }), true);
  assert.equal(runner.music.genre, "jazz");
  assert.deepEqual(runner.snapshot().filter((m) => m.type === "estelita"), [{ type: "estelita", state: "sleeping" }]);
  assert.equal(runner.snapshot().some((m) => m.type === "round"), false);
});

test("C1: after a round, a line state goes alone and a reconnecting scene's round carries it", async () => {
  const { runner, sent, advance } = setup({ policy: { brainOn: true } });
  runner.receive(msg("@leo", "mas olas"));
  await runner.runPass();
  const rounds = sent.filter((m) => m.type === "round").length;
  runner.receive(msg("@ana", "Estelita sentate"));
  advance(4_000);
  assert.equal(sent.filter((m) => m.type === "round").length, rounds, "the line sends no round");
  const round = runner.snapshot().find((m) => m.type === "round") as any;
  assert.equal(round.scene.estelita, "sitting");
  assert.equal(runner.snapshot().some((m) => m.type === "estelita"), false, "the round already says it");
});

test("C1: the scene accepts an estelita message with a catalog state only, and drops what a forged frame adds", () => {
  assert.deepEqual(messages.validate({ type: "estelita", state: "sleeping", text: "hola" }), { type: "estelita", state: "sleeping" });
  for (const state of ["dancing", "<b>", 3, undefined]) assert.equal(messages.validate({ type: "estelita", state }), null);
});
