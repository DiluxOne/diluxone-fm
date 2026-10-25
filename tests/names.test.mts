import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readAsk, visitsOf } from "../controller/decide.ts";
import { ageOf, fromName, genderOf } from "../controller/names.ts";
import { understand } from "../controller/understand.ts";

const require = createRequire(import.meta.url);
const { load, seeded } = require("./helpers/scene-sandbox.js");
const low = () => 0.1;
const high = () => 0.9;

test("the name says who walks in, in Spanish, English, Portuguese and Italian", () => {
  for (const n of ["Sofía", "sofi_88", "María José", "Valentina", "Jennifer", "Joana", "Giulia", "Florencia"]) assert.equal(genderOf(n, high), "female", n);
  for (const n of ["John", "Rogelio", "Juan Pablo", "Tano", "João", "Matteo", "Luca", "Nacho"]) assert.equal(genderOf(n, low), "male", n);
  // names that go either way, or that aren't listed and don't tell, get a pick
  assert.equal(genderOf("Andrea", low), "female");
  assert.equal(genderOf("Andrea", high), "male");
  assert.equal(genderOf("Sasha", high), "male");
  // not listed, but a Spanish -a or -o ending tells
  assert.equal(genderOf("Zulmira", high), "female");
  assert.equal(genderOf("Fausto", low), "male");
});

test("mostly adults; names of another generation lean older", () => {
  assert.equal(ageOf("Sofía", () => 0.5), "adult");
  assert.equal(ageOf("Sofía", () => 0.05), "young");
  assert.equal(ageOf("Rogelio", () => 0.3), "older");
  assert.equal(ageOf("Norma", () => 0.3), "older");
  assert.deepEqual(fromName("John", () => 0.5), { gender: "male", age: "adult" });
});

test("what they say about themselves wins over the name", () => {
  assert.deepEqual(understand("soy Andrea, una señora, quiero saludar a estelita").visit?.look, { age: "older", gender: "female" });
  assert.deepEqual(understand("soy Alex, morocho y con barba, quiero saludarla").visit?.look, { hair: "black", beard: true, gender: "male" });
  const visits = visitsOf([readAsk({ author: "@j", text: "soy John, una señora de anteojos, quiero saludar a estelita" }).ask], () => 0.5);
  assert.deepEqual(visits[0].look, { gender: "female", age: "older", glasses: true });
  const named = visitsOf([readAsk({ author: "@s", text: "hola soy Sofía y quiero jugar con estelita" }).ask], () => 0.5);
  assert.deepEqual(named[0].look, { gender: "female", age: "adult" });
});

test("the scene draws it: a woman never has a beard, a man is a bit taller on average", () => {
  const FM = load(["estelita.js", "human.js"]);
  const [short, tall] = FM.space.SIZE.adult;
  const mid = (short + tall) / 2 / FM.estelita.UNIT_M;
  let women = 0;
  let men = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const w = FM.human.lookFrom({ gender: "female" }, seeded(seed), false);
    const m = FM.human.lookFrom({ gender: "male" }, seeded(seed), false);
    assert.equal(w.beard, false);
    assert.notEqual(w.hairStyle, "bald");
    assert.notEqual(m.hairStyle, "bun");
    women += w.H;
    men += m.H;
  }
  assert.ok(women / 40 < mid && men / 40 > mid, `${women / 40} < ${mid} < ${men / 40}`);
  // a bearded woman isn't drawn even when the dice say beard; a man with "beard: true" keeps it
  assert.equal(FM.human.lookFrom({ gender: "male", beard: true }, seeded(3), false).beard, true);
});
