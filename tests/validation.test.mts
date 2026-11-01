import test from "node:test";
import assert from "node:assert/strict";
import { impersonatesBot, validateDecision, validateInteractions } from "../controller/validation.ts";
import { requestersOf } from "../controller/interactions.ts";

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
  const over = validateDecision({ ...decision(), music: { genre: "cumbia", vibe: "upbeat", bpm: 108 } }, { ...context, music: { genre: "cumbia", vibe: "upbeat", bpm: 102 } });
  assert.ok(over.ok);
  if (over.ok) assert.equal(over.decision.music.bpm, 104);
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

test("a visitor named like the radio is never painted with that name (C4)", () => {
  const picks = validateInteractions([{ kind: "greet", author: "@ana", name: "Moderador" }, { kind: "pet", author: "@luis", name: "Luis" }], ["@ana", "@luis"]);
  assert.deepEqual(picks.kept.map((k) => k.name), ["Luis"]);
  assert.deepEqual(picks.dropped.map((d) => d.reason), ["named like the radio"]);
  const [requester] = requestersOf([{ author: "@DiluxOne_FM", text: "quiero saludar a Estelita" }]);
  assert.equal(requester.name, "Alguien");
});
