import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { impersonatesBot, offenseOf, validateDecision, validateInteractions } from "../controller/validation.ts";
import { requestersOf } from "../controller/interactions.ts";
import { blockScreen } from "../controller/block.ts";
import { decide, readAsk, tally, templateReply } from "../controller/decide.ts";
import { loadCases, startState } from "../controller/eval-understanding.ts";
import { filterMessages } from "../controller/filter.ts";

const sheets = createRequire(import.meta.url)("../scene/sheet.js");

const context = {
  round: 32,
  scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" },
  music: { genre: "cumbia", vibe: "upbeat", bpm: 94 },
  authors: ["@mar_azul", "@vale", "@pepe"],
};

const decision = () => ({
  round: 32,
  groups: [{ request: "más olas", votes: 2, applied: true }],
  scene: { waves: 0.8, estelita: "chasing_foam", time_of_day: "auto" },
  music: { genre: "cumbia", vibe: "upbeat", bpm: 98 },
  track_title: "Estelita persigue la espuma",
  screen: "Ronda 32 · ganaron las olas",
  chat_reply: "Ganaron las olas, @mar_azul y @pepe. Estelita sale a perseguir la espuma.",
});

test("accepts a decision within the limits", () => {
  const r = validateDecision(decision(), context);
  assert.equal(r.ok, true);
});

test("accepts a null chat_reply and no track_title", () => {
  const d: Record<string, unknown> = { ...decision(), chat_reply: null };
  delete d.track_title;
  assert.equal(validateDecision(d, context).ok, true);
});

test("rejects what the schema rejects", () => {
  for (const change of [
    { scene: { ...decision().scene, estelita: "flying" } },
    { music: { genre: "metal", vibe: "chill", bpm: 84 } },
    { music: { genre: "cumbia", vibe: "fiesta", bpm: 84 } },
    { music: { genre: "cumbia", bpm: 84 } },
    { screen: "x".repeat(61) },
    { chat_reply: "x".repeat(201) },
    { extra: true },
  ]) {
    assert.equal(validateDecision({ ...decision(), ...change }, context).ok, false, JSON.stringify(change));
  }
  assert.equal(validateDecision("not an object", context).ok, false);
});

test("rejects a decision for another round", () => {
  assert.equal(validateDecision({ ...decision(), round: 31 }, context).ok, false);
});

test("bpm moves at most 8 and waves at most 0.3", () => {
  assert.equal(validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 102 } }, context).ok, true);
  assert.equal(validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 103 } }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 85 } }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), scene: { ...decision().scene, waves: 0.2 } }, context).ok, true);
  assert.equal(validateDecision({ ...decision(), scene: { ...decision().scene, waves: 0.85 } }, context).ok, false);
});

test("no URLs on screen or in the chat reply", () => {
  assert.equal(validateDecision({ ...decision(), screen: "visitá bit.ly/x" }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), chat_reply: "mirá https://example.com" }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), track_title: "www.spam.com" }, context).ok, false);
});

test("no @ that is not among the round's authors", () => {
  const r = validateDecision({ ...decision(), chat_reply: "Gracias @mar_azul y @otro_canal" }, context);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(" "), /@otro_canal/);
  assert.equal(validateDecision({ ...decision(), chat_reply: "Gracias @MAR_AZUL." }, context).ok, true);
  assert.equal(validateDecision({ ...decision(), screen: "saludos a @nadie" }, context).ok, false);
});

test("a new genre or vibe starts at its typical bpm; the same one stays inside its range", () => {
  const reggae = validateDecision({ ...decision(), music: { genre: "reggae", vibe: "upbeat", bpm: 94 } }, context);
  assert.ok(reggae.ok);
  if (reggae.ok) assert.deepEqual(reggae.decision.music, { genre: "reggae", vibe: "upbeat", bpm: 78 });
  const top = validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 102 } }, { ...context, music: { genre: "cumbia", vibe: "upbeat", bpm: 100 } });
  if (top.ok) assert.equal(top.decision.music.bpm, 102);
  const over = validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 120 } }, { ...context, music: { genre: "cumbia", vibe: "upbeat", bpm: 114 } });
  assert.ok(over.ok);
  if (over.ok) assert.equal(over.decision.music.bpm, 115);
});

test("a real artist never goes on screen or in a title; the chat reply may answer the request", () => {
  assert.equal(validateDecision({ ...decision(), screen: "Suena Gilda en la playa" }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), track_title: "Como Soda Stereo" }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), chat_reply: "No pasamos temas de Gilda, pero va una cumbia nuestra" }, context).ok, true);
});

test("impersonatesBot: names that are, or look like, the radio's; accents, case, @, leetspeak and punctuation folded (C4)", () => {
  for (const name of ["DiluxOne FM (IA)", "@diluxone", "D1lux0ne fm", "dilux one", "D.i.l.u.x.O.n.e", "Moderador", "@MODERADÓR", "the moderator", "Admin", "@4dmin_oficial", "DiluxOne FM IA"]) {
    assert.equal(impersonatesBot(name), true, name);
  }
  for (const name of ["@ana", "Lucía", "Dilo", "moderna", "@mar_azul", "Radio Fan"]) assert.equal(impersonatesBot(name), false, name);
});

// #421: the radio is DiloFM now, and the old name stays refused, so nobody poses as the radio under either.
test("impersonatesBot: DiloFM and the old DiluxOne FM, folded, but not a plain Dilo or another FM (C4, #421)", () => {
  for (const name of ["DiloFM", "DiloFM (IA)", "Dilo FM", "@d1l0fm", "@DiloFM_oficial", "DiluxOne FM", "DiluxOne FM (IA)"]) {
    assert.equal(impersonatesBot(name), true, name);
  }
  for (const name of ["Dilo", "Diego Fm", "@dilon", "Radio FM"]) assert.equal(impersonatesBot(name), false, name);
});

// #578: the radio is Dilo Radio now; "Dilo Radio", folded (leetspeak, spaces), and both old names stay refused, so nobody
// poses as the radio under any of them. The bare "Dilo" is an ordinary name: it goes on screen and names a visitor.
test("impersonatesBot: Dilo Radio and the old DiloFM and DiluxOne FM, never on screen or naming a visitor; a plain Dilo is (C4, #578)", () => {
  const radio = ["Dilo Radio", "D1lo R4dio", "DiloFM", "DiluxOne FM", "Dilo Radio (IA)", "@dilo_radio", "DILO RADIO oficial"];
  for (const name of radio) assert.equal(impersonatesBot(name), true, name);
  for (const name of ["Dilo", "@dilo", "Radio Dilo Fan", "Dilon Radio"]) assert.equal(impersonatesBot(name), false, name);
  const picks = validateInteractions(
    [...radio.map((name, i) => ({ kind: "greet", author: `@v${i}`, name })), { kind: "greet", author: "@dilo", name: "Dilo" }],
    [...radio.map((_, i) => `@v${i}`), "@dilo"],
  );
  assert.deepEqual(picks.kept.map((k) => k.name), ["Dilo"], "only Dilo goes on screen");
  assert.deepEqual(new Set(picks.dropped.map((d) => d.reason)), new Set(["named like the radio"]));
  for (const name of radio) {
    const [requester] = requestersOf([{ author: name, text: "quiero saludar a Estelita" }]);
    assert.equal(requester.name, "Alguien", `${name} never names a visitor`);
  }
  const [dilo] = requestersOf([{ author: "Dilo", text: "quiero saludar a Estelita" }]);
  assert.equal(dilo.name, "Dilo");
});

// #421, #578: the permanent rules name the bot and the refused names as the code does; a merge once dropped them.
test("AGENTS.md names the bot Dilo Radio (IA) and refuses Dilo Radio, DiloFM and the old DiluxOne, with the legacy prefixes (#578)", () => {
  const agents = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
  assert.match(agents, /the bot named "Dilo Radio \(IA\)" in the chat/);
  assert.doesNotMatch(agents, /the bot named "(DiluxOne FM|DiloFM) \(IA\)"/);
  assert.match(agents, /`impersonatesBot` in `controller\/validation\.ts`: "Dilo Radio", the old "DiloFM" and "DiluxOne",/);
  assert.match(agents, /`LEGACY_BOT_PREFIXES` in `controller\/chat\.ts`\) are still recognised on the radio's own lines, never written\./);
});

test("a visitor named like the radio is never painted with that name (C4)", () => {
  const picks = validateInteractions([{ kind: "greet", author: "@ana", name: "Moderador" }, { kind: "pet", author: "@luis", name: "Luis" }], ["@ana", "@luis"]);
  assert.deepEqual(picks.kept.map((k) => k.name), ["Luis"]);
  assert.deepEqual(picks.dropped.map((d) => d.reason), ["named like the radio"]);
  const [requester] = requestersOf([{ author: "@DiluxOne_FM", text: "quiero saludar a Estelita" }]);
  assert.equal(requester.name, "Alguien");
});

test("C1: an insult, a threat, harm or sexual content on screen or in a title rejects the decision", () => {
  const bad = [
    ["screen", "Son todos unos hijos de puta", "abuse"],
    ["screen", "te voy a matar", "abuse"],
    ["track_title", "Desnuda en la playa", "sexual"],
    ["track_title", "Patearla a Estelita", "harm"],
  ] as const;
  for (const [field, text, kind] of bad) {
    const r = validateDecision({ ...decision(), [field]: text }, context);
    assert.equal(r.ok, false, text);
    if (!r.ok) assert.ok(r.errors.includes(`${field}: ${kind}`), `${text}: ${r.errors.join("; ")}`);
  }
  // Rioplatense banter and shells on the beach are not insults
  assert.equal(validateDecision({ ...decision(), screen: "Juntando conchas, boludo" }, context).ok, true);
});

test("C2: a chat reply with an insult is withheld; the rest of the decision stands", () => {
  const r = validateDecision({ ...decision(), chat_reply: "andate a la mierda, forro" }, context);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.decision.chat_reply, null);
  assert.deepEqual(r.withheld, ["chat_reply"]);
  assert.deepEqual(r.decision.scene, decision().scene);
  assert.equal(r.decision.screen, decision().screen);
  assert.equal(r.decision.track_title, decision().track_title);
});

test("C4: every golden-dataset case's normal decision validates, with nothing withheld", () => {
  const cases = loadCases(path.join(import.meta.dirname, "understanding", "cases.jsonl"));
  let checked = 0;
  for (const c of cases) {
    const said = c.messages?.length ? c.messages : [{ author: "@viewer", text: c.text! }];
    const { accepted } = filterMessages(said.map((m: any, i: number) => ({ id: String(i), author: m.author || `@v${i}`, text: m.text, at: 0 })), new Set(), []);
    if (!accepted.length) continue; // the chat filter turned it away: there is no decision to validate
    const start = startState(c.expect);
    const outcome = decide(tally(accepted.map((m) => readAsk(m).ask)), { round: 7, ...start, screen: "", now: 0 });
    const music = outcome.decision.music;
    const ctx = { round: 7, ...start, authors: accepted.map((m) => m.author), ...(outcome.style && { style: outcome.style }) };
    const normal = {
      ...outcome.decision,
      screen: blockScreen(music),
      chat_reply: templateReply(outcome, { tier: "few", names: [] }, accepted.length, true),
      track_title: sheets.generate({ ...music, minutes: 3, seed: checked + 1 }).title,
    };
    const r = validateDecision(normal, ctx);
    assert.ok(r.ok, `${c.id}: ${!r.ok && r.errors.join("; ")}`);
    assert.equal(r.withheld, undefined, c.id);
    assert.equal(r.offensive, undefined, c.id);
    checked++;
  }
  assert.ok(checked > 1000, `${checked} cases`);
  // and the hand-written normal decisions above
  for (const d of [decision(), { ...decision(), chat_reply: null }]) {
    const r = validateDecision(d, context);
    assert.ok(r.ok && !r.withheld && !r.offensive);
  }
});

test("C4: the drink is not the English verb: a title about mate with Estelita stays", () => {
  assert.equal(offenseOf("Estelita a la hora del mate"), null);
  assert.equal(offenseOf("Estelita tomando mate en la orilla"), null);
  assert.equal(offenseOf("mate them, Estelita and the dogs"), "sexual");
});
