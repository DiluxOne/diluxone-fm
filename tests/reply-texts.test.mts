// The bot's template replies are settings (#528): an admin's text is what the next template reply says, and every
// default fills to the reply the radio wrote before they were settings.
import test from "node:test";
import assert from "node:assert/strict";
import { templateReply, optionsLine, type Outcome } from "../controller/decide.ts";
import { BlockTally, passReply } from "../controller/block.ts";
import { RoundRunner, type RoundPolicy } from "../controller/round.ts";
import { SettingsStore } from "../controller/settings.ts";
import { REPLY_DEFAULTS, OPTIONS_VARIANTS, fillReply, replyTextErrors } from "../controller/reply-texts.ts";
import { optionLabel } from "../controller/vote-options.ts";
import genres from "../scene/genres.js";
import type { ChatMessage } from "../controller/chat.ts";

const NEW_ASK = "Pedí un género con su número, o que Estelita corra o duerma. ¡También más olas!";
const empty = (): Outcome => ({ decision: {} as Outcome["decision"], changes: [], ties: [], held: [], realTime: [] });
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
  assert.equal(D.whatToAsk, "Podés pedir música (rock, cumbia, reggae, jazz, lofi…) o que corra Estelita, que juegue con la pelota o con otro perro. ¡Y más o menos olas!");
  assert.equal(D.whatElse, "Y que corra Estelita, juegue con la pelota o con otro perro. ¡Y más o menos olas!");
  assert.equal(optionsLine([{ n: 1, label: "Cumbia" }, { n: 2, label: "Rock" }, { n: 3, label: "Pop" }]), "¿Qué ponemos después? Puede ser cumbia (1), rock (2) o pop (3): decilo como quieras, con el nombre o el número 🎶");
  assert.equal(fillReply(D.votedFor, { genero: "pop" }), "¡Anotado! El voto por pop ya cuenta 🎶");
  assert.equal(fillReply(D.winCrowd, { cambios: "cumbia y tranqui", votos: 12 }), "¡Ganó cumbia y tranqui con 12 votos!");
  assert.equal(fillReply(D.winFew, { cambios: "cumbia" }), "¡Va cumbia!");
  assert.equal(D.crowdFrom, 31);
  assert.equal(fillReply(D.held, { actual: "cumbia", pedido: "rock" }), "cumbia sigue un rato más; si siguen pidiendo rock, entra en la próxima.");
  assert.equal(fillReply(D.tie, { a: "cumbia", b: "rock" }), "Empate entre cumbia y rock: ¿quién lo define? 🎶");
  assert.equal(fillReply(D.tieCommands, { a: "cumbia", b: "rock", comando_a: "1", comando_b: "2" }), "Empate entre cumbia y rock: ¿quién lo define? Vale 1, 2 o el nombre 🎶");
  assert.equal(D.realTime, "Acá el cielo y la hora son los de verdad: es Mar de Ajó en vivo 🌊");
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

// C2: each refusal names the setting and the reason, and nothing is saved.
function refused(patch: Record<string, string>, reason: RegExp) {
  const store = new SettingsStore();
  const before = store.get();
  assert.throws(() => store.update({ replies: patch }), (err: Error) => {
    assert.match(err.message, reason);
    return true;
  });
  assert.deepEqual(store.get(), before, "nothing saved");
}

test("C2: a reply with a link is refused with its path and the reason", () => {
  refused({ whatToAsk: "Mirá todo en radio.example.com" }, /replies\.whatToAsk: contains a link/);
  refused({ whatElse: "Entrá a www punto radio punto com" }, /replies\.whatElse: contains a link/);
});

test("C2: a reply naming an artist is refused with its path and the reason", () => {
  refused({ visitCrowd: "¡Son un montón, como en un show de Soda Stereo!" }, /replies\.visitCrowd: names /);
});

test("C2: a reply that promotes is refused with its path and the reason", () => {
  refused({ realTime: "Es Mar de Ajó en vivo, seguinos en Instagram" }, /replies\.realTime: promotes/);
});

test("C2: a reply asking to subscribe is refused with its path and the reason", () => {
  refused({ visitCrowd: "Estelita los saluda: suscribite al canal" }, /replies\.visitCrowd: promotes/);
});

test("C2: a reply the chat offense filter turns away is refused with its path and the reason", () => {
  refused({ realTime: "Son todos unos hijos de puta, es Mar de Ajó en vivo" }, /replies\.realTime: abuse/);
  refused({ held: "{actual} sigue: te voy a matar si pedís {pedido}" }, /replies\.held: abuse/);
});

test("C2: a reply missing a placeholder is refused with its name", () => {
  refused({ held: "{actual} sigue un rato más." }, /replies\.held: missing \{pedido\}/);
});

test("C2: a reply with an unknown placeholder is refused with its name", () => {
  refused({ realTime: "Son las {hora} de verdad en Mar de Ajó" }, /replies\.realTime: unknown \{hora\}/);
});

test("C2: empty, too long, multi-line or out-of-range values are refused; the defaults pass", () => {
  refused({ winFew: "" }, /replies\.winFew: empty/);
  refused({ winFew: `¡Va {cambios}! ${"a".repeat(200)}` }, /replies\.winFew: at most 200 characters/);
  refused({ tie: "Empate entre {a}\ny {b}" }, /replies\.tie: no line breaks/);
  refused({ tie: "Empate entre {a} y {b} }" }, /replies\.tie: a brace without its pair/);
  const store = new SettingsStore();
  assert.throws(() => store.update({ replies: { crowdFrom: 4 } }), /replies\.crowdFrom: an integer from 5 to 200/);
  assert.throws(() => store.update({ replies: { crowdFrom: 201 } }), /replies\.crowdFrom/);
  assert.equal(store.update({ replies: { crowdFrom: 5 } }).replies.crowdFrom, 5);
  assert.deepEqual(replyTextErrors({ ...REPLY_DEFAULTS }), []);
});

test("C2: an old settings file without replies loads with the defaults, and a hand-edited bad one is ignored whole", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replies-"));
  const file = path.join(dir, "settings.json");
  const old = new SettingsStore().get() as any;
  delete old.replies;
  delete old.moderation.strikesToBlock;
  delete old.moderation.blockDays;
  fs.writeFileSync(file, JSON.stringify({ ...old, rounds: { repliesPerDay: 120 } }));
  const loaded = new SettingsStore({ file }).get();
  assert.deepEqual(loaded.replies, { ...REPLY_DEFAULTS });
  assert.equal(loaded.rounds.repliesPerDay, 120);
  fs.writeFileSync(file, JSON.stringify({ ...old, rounds: { repliesPerDay: 120 }, replies: { whatToAsk: "Mirá radio.example.com" } }));
  const lines: string[] = [];
  assert.equal(new SettingsStore({ file, log: (l) => lines.push(l) }).get().rounds.repliesPerDay, 300);
  assert.match(lines.join("\n"), /replies\.whatToAsk: contains a link/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- #562: the options line is an invitation, in a few variants that take turns ----------------------------------

const CUMBIA_ROCK_POP = [{ n: 1, label: "Cumbia" }, { n: 2, label: "Rock" }, { n: 3, label: "Pop" }];

test("#562 C1: every variant names the options with their numbers, says the name or the number works, and fits", () => {
  assert.ok(OPTIONS_VARIANTS.length >= 3, "a few variants");
  assert.equal(REPLY_DEFAULTS.optionsLine, OPTIONS_VARIANTS[0]);
  const longest = [...genres.ORDER].map(optionLabel).sort((a, b) => b.length - a.length).slice(0, 3).map((label, i) => ({ n: i + 1, label }));
  OPTIONS_VARIANTS.forEach((variant, turn) => {
    assert.deepEqual(replyTextErrors({ ...REPLY_DEFAULTS, optionsLine: variant }), [], variant);
    const line = optionsLine(CUMBIA_ROCK_POP, REPLY_DEFAULTS, turn);
    assert.equal(line, fillReply(variant, { opciones: "cumbia (1), rock (2) o pop (3)" }));
    assert.match(line, /cumbia \(1\), rock \(2\) o pop \(3\)/);
    assert.match(line, /nombre/);
    assert.match(line, /número/);
    assert.doesNotMatch(line, /Para la próxima: escribí/i);
    assert.ok(optionsLine(longest, REPLY_DEFAULTS, turn).length <= 200, `${variant} with the longest labels`);
  });
});

test("#562 C2: optionsLine with consecutive turns says different variants; an admin's own text is kept every time", () => {
  for (let turn = 0; turn < OPTIONS_VARIANTS.length * 2; turn++) assert.notEqual(optionsLine(CUMBIA_ROCK_POP, REPLY_DEFAULTS, turn), optionsLine(CUMBIA_ROCK_POP, REPLY_DEFAULTS, turn + 1));
  const own = { ...REPLY_DEFAULTS, optionsLine: "Elegí entre {opciones}." };
  assert.equal(optionsLine(CUMBIA_ROCK_POP, own, 0), "Elegí entre cumbia (1), rock (2) o pop (3).");
  assert.equal(optionsLine(CUMBIA_ROCK_POP, own, 1), "Elegí entre cumbia (1), rock (2) o pop (3).");
});

test("#562 C5: a saved file holding the old order-like defaults gets the new ones on load; an admin's text stays", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replies-562-"));
  const file = path.join(dir, "settings.json");
  const saved = new SettingsStore().get() as any;
  const { votedFor: _new, ...before562 } = saved.replies;
  fs.writeFileSync(file, JSON.stringify({ ...saved, replies: { ...before562, optionsLine: "Para la próxima: escribí {opciones}.", tie: "Empate entre {a} y {b}: ¡desempaten!", tieCommands: "Empate entre {a} y {b}: escribí {comando_a} o {comando_b}.", held: "{actual} sigue; {pedido} después" } }));
  const loaded = new SettingsStore({ file }).get().replies;
  assert.equal(loaded.optionsLine, REPLY_DEFAULTS.optionsLine);
  assert.equal(loaded.tie, REPLY_DEFAULTS.tie);
  assert.equal(loaded.tieCommands, REPLY_DEFAULTS.tieCommands);
  assert.equal(loaded.votedFor, REPLY_DEFAULTS.votedFor);
  assert.equal(loaded.held, "{actual} sigue; {pedido} después", "an admin's text stays");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).replies.optionsLine, REPLY_DEFAULTS.optionsLine, "saved");
  fs.writeFileSync(file, JSON.stringify({ ...saved, replies: { ...saved.replies, optionsLine: "Elegí entre {opciones}." } }));
  assert.equal(new SettingsStore({ file }).get().replies.optionsLine, "Elegí entre {opciones}.");
  fs.rmSync(dir, { recursive: true, force: true });
});

// #631: a storm keeps her in no more, so no reply says the weather keeps her in, and the setting is gone.
const KEPT_IN = /sombrilla|tormenta|no sale|se queda/i;
const stormWeather = { type: "weather" as const, temperature: 14, description: "tormenta", code: 95, precipitation: { rain: 3, showers: 0, snow: 0 }, wind: { speed: 10, direction: 90 } };

test("#631 C4: in a storm no reply says the weather keeps her in, for a state or a visit, Claude on or off", async () => {
  assert.equal(Object.hasOwn(REPLY_DEFAULTS, "sheltered"), false, "no sheltered reply");
  for (const value of Object.values(REPLY_DEFAULTS)) if (typeof value === "string") assert.doesNotMatch(value, /tormenta/);
  for (const text of ["que corra Estelita", "que pasee Estelita", "que mire el mar Estelita", "soy Ana y le tiro la pelota a estelita", "quiero saludar a Estelita"]) {
    for (const failing of [true, false]) {
      const replies: string[] = [];
      const inputs: any[] = [];
      let now = Date.parse("2026-12-25T22:36:00Z");
      const runner = new RoundRunner({
        brain: async (input) => {
          inputs.push(input);
          return failing ? { ok: false, error: "down", durationMs: 1 } : { ok: true, decision: { resolved: [], screen: "", chat_reply: null }, durationMs: 5 };
        },
        broadcast: () => {},
        reply: (t) => {
          replies.push(t);
          return true;
        },
        now: () => now,
        maxPerHour: 20,
        weather: () => stormWeather,
      });
      runner.receive(msg(text));
      for (let i = 0; i < 3; i++) {
        now += 2_000;
        runner.playInteraction();
      }
      await runner.runPass();
      for (const said of replies) assert.doesNotMatch(said, KEPT_IN, `${text}: ${said}`);
      for (const input of inputs) assert.equal(Object.hasOwn(input.decided || {}, "sheltered"), false, `${text}: the brain is told nothing is held`);
    }
  }
});

test("#631 C4: a settings file saved with the old sheltered reply still loads, without it, and is saved again without it", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replies-631-"));
  const file = path.join(dir, "settings.json");
  const saved = new SettingsStore().get() as any;
  const own = "Hola {nombres}, Estelita ya va";
  for (const sheltered of [
    "Con esta tormenta Estelita se queda abajo de la sombrilla ⛈️ Cuando pase, sale.",
    "Con esta lluvia Estelita no sale de abajo de la sombrilla ☔ Cuando pare, sale.",
    "Hay tormenta: Estelita espera abajo de la sombrilla.",
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...saved, replies: { ...saved.replies, visitOne: own, sheltered } }));
    const logs: string[] = [];
    const loaded = new SettingsStore({ file, log: (line: string) => logs.push(line) }).get().replies as any;
    assert.equal(loaded.visitOne, own, "the rest of the file loaded");
    assert.equal(Object.hasOwn(loaded, "sheltered"), false, "the retired key is dropped");
    assert.ok(logs.some((l) => l === "settings: retired reply text dropped: sheltered"), `logged by key only (${logs.join(" | ")})`);
    assert.ok(!logs.some((l) => l.includes(sheltered)), "never its text");
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(file, "utf8")).replies, "sheltered"), false, "saved again without it");
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
