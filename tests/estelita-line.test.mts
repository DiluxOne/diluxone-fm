import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner, type RoundPolicy } from "../controller/round.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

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
  const states = () => sent.filter((m) => m.type === "round").map((m) => (m.scene as { estelita: string }).estelita);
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
