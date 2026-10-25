import test from "node:test";
import assert from "node:assert/strict";
import { GAP_MS, InteractionQueue, QUEUE_MAX } from "../controller/interactions.ts";
import { RoundRunner } from "../controller/round.ts";
import { isGreeting } from "../controller/filter.ts";
import { sanitizeName, validateDecision, validateInteractions, type Interaction } from "../controller/validation.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

const visit = (author: string, name: string, kind: Interaction["kind"] = "greet"): Interaction => ({ kind, author, name });

test("names keep letters and spaces only, at most 20 characters", () => {
  assert.equal(sanitizeName("Rogelio"), "Rogelio");
  assert.equal(sanitizeName("  María José  "), "María José");
  assert.equal(sanitizeName("Ana_123!!"), "Ana");
  assert.equal(sanitizeName("Bartolomé Esteban Murillo"), "Bartolomé Esteban Mu");
  assert.equal(sanitizeName("🐶💥"), "");
});

test("the schema takes up to two interactions with a known kind", () => {
  const context = { round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { genre: "bossa", vibe: "chill", bpm: 84 }, authors: ["@rogelio"] };
  const base = { round: 1, groups: [], scene: context.scene, music: context.music, screen: "", chat_reply: null };
  assert.equal(validateDecision({ ...base, interactions: [visit("@rogelio", "Rogelio")] }, context).ok, true);
  assert.equal(validateDecision({ ...base, interactions: [{ kind: "ride", author: "@rogelio", name: "Rogelio" }] }, context).ok, false);
  assert.equal(validateDecision({ ...base, interactions: [1, 2, 3].map(() => visit("@rogelio", "Rogelio")) }, context).ok, false);
});

test("a pick is kept only for a round author, not twice in a row, one per author, two per round", () => {
  const authors = ["@rogelio", "@ana", "@tom", "@spam"];
  const { kept, dropped } = validateInteractions(
    [
      visit("@nadie", "Nadie"),
      visit("@rogelio", "Rogelio"),
      visit("@ROGELIO", "Rogelio", "play"),
      visit("@spam", "www.spam.com"),
      visit("@ana", "Ana", "treat"),
      visit("@tom", "Tom"),
    ],
    authors,
    "@tom",
  );
  // A name with a link falls back to the handle.
  assert.deepEqual(kept, [visit("@rogelio", "Rogelio"), visit("@spam", "spam")]);
  assert.deepEqual(
    dropped.map((d) => d.reason),
    ["author not in this round", "one per author", "too many this round", "same author twice in a row"],
  );
  assert.deepEqual(validateInteractions([visit("@tom", "Tom")], authors, "@tom").dropped[0].reason, "same author twice in a row");
});

test("the queue plays one visit at a time, keeps the line and drops the oldest when full", () => {
  const q = new InteractionQueue();
  q.add([visit("@a", "A"), visit("@b", "B")]);
  assert.deepEqual(q.waiting, ["A", "B"]);
  assert.equal(q.lastAuthor, "@b");
  assert.equal(q.next(0)?.name, "A");
  assert.equal(q.next(GAP_MS - 1), null, "the beach is busy");
  assert.equal(q.next(GAP_MS)?.name, "B");
  const many = Array.from({ length: QUEUE_MAX + 2 }, (_, i) => visit(`@v${i}`, `V${i}`));
  const dropped = q.add(many);
  assert.deepEqual(dropped.map((d) => d.name), ["V0", "V1"]);
  assert.equal(q.waiting.length, QUEUE_MAX);
  assert.equal(q.waiting[0], "V2");
});

test("a visit request is not taken for a greeting", () => {
  assert.equal(isGreeting("hola desde Córdoba"), true);
  assert.equal(isGreeting("hola, soy Ana de Córdoba, quiero jugar con Estelita"), false);
});

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

test("a round sends accepted visits to the scene one at a time and tells the brain who is waiting", async () => {
  const sent: { type: string; [key: string]: unknown }[] = [];
  const inputs: any[] = [];
  let clock = Date.parse("2026-10-25T20:00:00Z");
  const picks: Interaction[][] = [
    [visit("@rogelio", "Rogelio"), visit("@ana", "Ana", "play")],
    [visit("@ana", "Ana", "treat"), visit("@rogelio", "Rogelio", "pet")],
  ];
  const runner = new RoundRunner({
    brain: async (input): Promise<BrainResult> => {
      inputs.push(input);
      const decision = {
        round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music,
        screen: "", chat_reply: "¡Rogelio la saluda ahora, Ana en la próxima!", interactions: picks[inputs.length - 1],
      };
      return { ok: true, decision, durationMs: 1 };
    },
    broadcast: (m) => sent.push(m as any),
    reply: () => {},
    now: () => clock,
  });
  runner.receive(msg("@rogelio", "quiero saludar a Estelita, soy Rogelio"));
  runner.receive(msg("@ana", "quiero jugar con Estelita"));
  const report = await runner.runRound();
  assert.equal(report.interactions?.length, 2);
  assert.deepEqual(inputs[0].interactions, { waiting: [], last_author: null });
  assert.deepEqual(sent.filter((m) => m.type === "interaction"), [{ type: "interaction", kind: "greet", name: "Rogelio" }]);

  runner.playInteraction();
  assert.equal(sent.filter((m) => m.type === "interaction").length, 1, "the next visit waits");
  clock += GAP_MS;
  runner.playInteraction();
  assert.deepEqual(sent.filter((m) => m.type === "interaction").at(-1), { type: "interaction", kind: "play", name: "Ana" });

  // Next round: Ana just had the last pick, so her new request is dropped; Rogelio's is kept.
  runner.receive(msg("@ana", "le doy un premio"));
  runner.receive(msg("@rogelio", "quiero hacerle mimos"));
  const second = await runner.runRound();
  assert.deepEqual(inputs[1].interactions, { waiting: [], last_author: "@ana" });
  assert.deepEqual(second.interactions, [visit("@rogelio", "Rogelio", "pet")]);
});
