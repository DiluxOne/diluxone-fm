import test from "node:test";
import assert from "node:assert/strict";
import { validateDecision } from "../controller/validation.ts";

const context = {
  round: 32,
  scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" },
  music: { genre: "bossa", vibe: "chill", bpm: 84 },
  authors: ["@mar_azul", "@vale", "@pepe"],
};

const decision = () => ({
  round: 32,
  groups: [{ request: "más olas", votes: 2, applied: true }],
  scene: { waves: 0.8, estelita: "chasing_foam", time_of_day: "auto" },
  music: { genre: "bossa", vibe: "chill", bpm: 88 },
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
    { music: { genre: "rock", vibe: "chill", bpm: 84 } },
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
  assert.equal(validateDecision({ ...decision(), music: { genre: "bossa", vibe: "chill", bpm: 92 } }, context).ok, true);
  assert.equal(validateDecision({ ...decision(), music: { genre: "bossa", vibe: "chill", bpm: 93 } }, context).ok, false);
  assert.equal(validateDecision({ ...decision(), music: { genre: "bossa", vibe: "chill", bpm: 75 } }, context).ok, false);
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
