const test = require("node:test");
const assert = require("node:assert/strict");
const activity = require("../scene/activity.js");

test("describes what happens on the beach in plain Spanish", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "dog", breed: "lab", dir: 1, leashed: false }), "Pasa un perro suelto (labrador) →");
  assert.equal(d({ kind: "dog", breed: "dachshund", dir: -1, leashed: true }), "← Pasa un perro con correa (salchicha)");
  assert.equal(d({ kind: "person", style: "jog", dir: 1, greets: false }), "Pasa alguien corriendo →");
  assert.equal(d({ kind: "person", style: "walk", dir: -1, greets: true }), "← Viene alguien a saludar a Estelita");
  assert.equal(d({ kind: "birds", species: "gulls" }), "Aterrizan gaviotas");
  assert.equal(d({ kind: "greet", phase: "petting" }), "Una persona acaricia a Estelita");
  assert.equal(d({ kind: "bark" }), "Estelita ladró");
  assert.equal(d({ kind: "bark", asleep: true }), "Estelita está dormida: no ladra");
  assert.equal(d({ kind: "estelita_state", state: "sleeping", manual: true }), "Estelita: a mano · durmiendo");
  assert.equal(d({ kind: "estelita_state", state: null, manual: false }), "Estelita: automático");
  assert.equal(d({ kind: "music", genre: "cumbia", vibe: "upbeat", bpm: 90, manual: true }), "Música: a mano · cumbia arriba · 90 BPM");
  assert.equal(d({ kind: "wake", action: "zoomies", asleep: true }), "Estelita estaba durmiendo: se despierta y corre como loca");
  assert.equal(d({ kind: "wake", action: "sniff", asleep: false }), "Estelita se levanta y olfatea");
  assert.equal(d({ kind: "visit", visit: "play", name: "Ana", phase: "arriving" }), "Ana entra a la playa para jugar con ella");
  assert.equal(d({ kind: "visit", visit: "play", name: "Ana", phase: "fetched" }), "Estelita le trae la pelota a Ana");
  assert.equal(d({ kind: "visit", visit: "greet", name: "Ana", phase: "pickup" }), "");
  assert.equal(d({ kind: "unknown" }), "");
});

test("listeners hear every event, and a broken listener does not stop the others", () => {
  const bus = activity.createBus();
  const heard = [];
  bus.on(() => {
    throw new Error("boom");
  });
  bus.on((e) => heard.push(e));
  bus.emit({ kind: "bark" });
  assert.equal(heard.length, 1);
  assert.equal(heard[0].text, "Estelita ladró");
  assert.ok(Number.isFinite(heard[0].at));
});

test("group visits and the crowd greeting read well in the feed", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "visit", visit: "greet_group", name: "Leo, Caro y Meli", phase: "arriving" }), "Leo, Caro y Meli entran juntos a saludarla");
  assert.equal(d({ kind: "visit", visit: "greet_group", name: "Leo, Caro y Meli", phase: "with" }), "Estelita va de uno a otro");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", name: "Estelita saluda a Ana, Leo, Caro y 9 más", phase: "greet" }), "Estelita saluda a Ana, Leo, Caro y 9 más");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", phase: "done" }), "");
});

test("the feed says when a composed track starts, or why it was dropped", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "track_started", track: 5, title: "Brisa", genre: "reggae", vibe: "night" }), "Empezó el tema 5 «Brisa» (reggae de noche)");
  assert.equal(
    d({ kind: "track_skipped", track: 4, title: "Neón", genre: "electronic", vibe: "night", playing: { genre: "reggae", vibe: "night" } }),
    "Tema 4 «Neón» descartado: es electrónica de noche y suena reggae de noche",
  );
});
