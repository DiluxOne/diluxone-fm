// The bot's template replies are settings (#528): an admin's text is what the next template reply says, and every
// default fills to the reply the radio wrote before they were settings.
import test from "node:test";
import assert from "node:assert/strict";
import { templateReply, optionsLine, type Outcome } from "../controller/decide.ts";
import { BlockTally, passReply } from "../controller/block.ts";
import { RoundRunner, type RoundPolicy } from "../controller/round.ts";
import { SettingsStore } from "../controller/settings.ts";
import { REPLY_DEFAULTS, fillReply } from "../controller/reply-texts.ts";
import type { ChatMessage } from "../controller/chat.ts";

const NEW_ASK = "Pedí un género con su número, o que Estelita corra o duerma. ¡También más olas!";
const empty = (): Outcome => ({ decision: {} as Outcome["decision"], changes: [], ties: [], held: [], realTime: [], sheltered: [] });
const none = { names: [], tier: "none" };

test("C1: a whatToAsk saved through the settings is what the template and the pass reply say next", () => {
  const store = new SettingsStore();
  assert.match(templateReply(empty(), none, 3, true) || "", /^Podés pedir música/);
  const saved = store.update({ replies: { whatToAsk: NEW_ASK } });
  assert.equal(templateReply(empty(), none, 3, true, null, 0, saved.replies), NEW_ASK);
  assert.equal(passReply(empty(), none, 3, true, new BlockTally(), { options: null, outside: 0 }, saved.replies), NEW_ASK);
});

let next = 0;
const msg = (text: string): ChatMessage => ({ id: String(++next), author: `@v${next}`, channel: `UCv${next}`, text, at: 0 });

test("C1: a RoundRunner pass with a question writes the saved whatToAsk, live, when Claude fails", async () => {
  const store = new SettingsStore();
  const replies: string[] = [];
  const policy = (): RoundPolicy => {
    const s = store.get();
    return { brainOn: true, onScreen: s.onScreen, blockedAuthors: [], blockedChannels: [], blockedWords: [], replies: s.replies, strikesToBlock: s.moderation.strikesToBlock };
  };
  const runner = new RoundRunner({
    brain: async () => ({ ok: false, error: "off", usageLimit: false, durationMs: 0 }),
    broadcast: () => {},
    reply: (text) => void replies.push(text),
    now: () => Date.parse("2026-10-24T20:00:00Z"),
    policy,
  });
  store.update({ replies: { whatToAsk: NEW_ASK } });
  runner.receive(msg("¿qué puedo pedir?"));
  await runner.runPass();
  assert.equal(replies.length, 1);
  assert.match(replies[0], new RegExp(`^${NEW_ASK.replace(/[.*+?^${}()|[\]\\¡!]/g, "\\$&")}`));
});

test("C1: every default fills to the reply the radio wrote before", () => {
  const D = REPLY_DEFAULTS;
  assert.equal(D.whatToAsk, "Podés pedir música (rock, cumbia, reggae, jazz, lofi…) o que Estelita corra, duerma o mire el mar. ¡Y más o menos olas!");
  assert.equal(D.whatElse, "También podés pedir que Estelita corra, duerma o mire el mar. ¡Y más o menos olas!");
  assert.equal(optionsLine([{ n: 1, label: "Cumbia" }, { n: 2, label: "Rock" }, { n: 3, label: "Pop" }]), "Para la próxima: escribí 1 Cumbia, 2 Rock o 3 Pop.");
  assert.equal(fillReply(D.winCrowd, { cambios: "cumbia y tranqui", votos: 12 }), "¡Ganó cumbia y tranqui con 12 votos!");
  assert.equal(fillReply(D.winFew, { cambios: "cumbia" }), "¡Va cumbia!");
  assert.equal(D.crowdFrom, 31);
  assert.equal(fillReply(D.held, { actual: "cumbia", pedido: "rock" }), "cumbia sigue un rato más; si siguen pidiendo rock, entra en la próxima.");
  assert.equal(fillReply(D.tie, { a: "cumbia", b: "rock" }), "Empate entre cumbia y rock: ¡desempaten!");
  assert.equal(fillReply(D.tieCommands, { a: "cumbia", b: "rock", comando_a: "1", comando_b: "2" }), "Empate entre cumbia y rock: escribí 1 o 2.");
  assert.equal(D.realTime, "Acá el cielo y la hora son los de verdad: es Mar de Ajó en vivo 🌊");
  assert.equal(D.sheltered, "Con esta lluvia Estelita no sale de abajo de la sombrilla ☔ Cuando pare, sale.");
  assert.equal(D.visitCrowd, "¡Son un montón! Estelita los saluda a todos desde la orilla.");
  assert.equal(fillReply(D.visitOne, { nombres: "@ana" }), "¡@ana pasa a saludar a Estelita!");
  assert.equal(fillReply(D.visitMany, { nombres: "@ana, @beto" }), "¡@ana, @beto pasan a saludar a Estelita!");
  // The crowd cut-off: today's "more than 30" is "31 and up".
  const won: Outcome = { ...empty(), changes: [{ field: "scene.waves", from: 0.5, to: 0.8, value: "more", votes: 7, authors: [] }] };
  assert.match(templateReply(won, none, 30) || "", /^¡Va /);
  assert.match(templateReply(won, none, 31) || "", /^¡Ganó .* con 7 votos!$/);
  // A held sentence is capitalised after filling.
  const held: Outcome = { ...empty(), held: [{ field: "music.genre", current: "cumbia", asked: "rock", votes: 2 }] };
  assert.match(templateReply(held, none, 3) || "", /^Cumbia sigue un rato más; si siguen pidiendo rock, entra en la próxima\.$/);
  assert.equal(templateReply(empty(), { names: ["@ana", "@beto"], tier: "few" }, 3), "¡@ana, @beto pasan a saludar a Estelita!");
});

test("C1: a filled value holding braces is never filled again", () => {
  assert.equal(fillReply("¡{nombres} pasa!", { nombres: "{nombres} $& x" }), "¡{nombres} $& x pasa!");
});
