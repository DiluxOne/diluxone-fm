// The rest of the dev center's activity feed lines: fisherman, actions, clock, tracks, a viewer's visit steps,
// dog friends, and the shared bus.
const test = require("node:test");
const assert = require("node:assert/strict");
const activity = require("../scene/activity.js");
const catalog = require("../scene/catalog.js");

const d = activity.describe;
const genre = (g) => catalog.GENRE_LABELS[g];
const vibe = (v) => catalog.VIBE_LABELS[v];

test("feed: a fisherman, an action and the beach clearing", () => {
  assert.equal(d({ kind: "fisherman" }), "Llega un pescador al muelle");
  assert.equal(d({ kind: "estelita_action", action: "shake" }), "Estelita se sacude");
  assert.equal(d({ kind: "estelita_action", action: "unlisted" }), "Estelita unlisted");
  assert.equal(d({ kind: "greet", phase: "waiting" }), "Una persona espera para saludar a Estelita");
  assert.equal(d({ kind: "birds", species: "plovers" }), "Llegan chorlitos a la orilla");
  assert.equal(d({ kind: "clear" }), "Se despejó la playa");
  assert.equal(d(null), "");
});

test("feed: the music in automatic, and the clock forced to an hour with its speed", () => {
  assert.equal(d({ kind: "music", manual: false }), "Música: automática");
  assert.equal(d({ kind: "clock", hour: null }), "Reloj: hora real");
  assert.equal(d({ kind: "clock", hour: 21, speed: 1 }), "Reloj: forzado a las 21:00");
  assert.equal(d({ kind: "clock", hour: 21.5, speed: 60 }), "Reloj: forzado a las 21:30 (×60)");
});

test("feed: tracks say what started, what bridges and why one was dropped", () => {
  const base = { genre: "bossa", vibe: "chill" };
  assert.equal(d({ kind: "track_started", track: 4, title: "Mar", ...base }), `Empezó el tema 4 «Mar» (${genre("bossa")} ${vibe("chill")})`);
  assert.equal(d({ kind: "track_bridge", ...base }), `Puente: suena ${genre("bossa")} ${vibe("chill")} mientras se compone el tema nuevo`);
  assert.equal(d({ kind: "watchdog", ...base }), `Sin música por 2 s: arranca el generador con ${genre("bossa")} ${vibe("chill")}`);
  const playing = { genre: "cumbia", vibe: "upbeat" };
  assert.equal(d({ kind: "track_skipped", track: 5, title: "Sol", ...base, playing }), `Tema 5 «Sol» descartado: es ${genre("bossa")} ${vibe("chill")} y suena ${genre("cumbia")} ${vibe("upbeat")}`);
});

test("feed: a viewer's visit, step by step; quiet steps say nothing", () => {
  const v = (phase, visit = "treat") => d({ kind: "visit", visit, name: "Ana", phase });
  assert.equal(v("queued"), "Ana está en la fila para darle un premio");
  assert.equal(v("waiting", "pet"), "Ana espera a Estelita");
  assert.equal(v("with", "pet"), "Ana está con Estelita");
  assert.equal(v("throw", "play"), "Ana le tira la pelota");
  assert.equal(v("treat_given"), "Ana le da el premio a Estelita");
  assert.equal(v("bye"), "Ana se despide de Estelita");
  assert.equal(d({ kind: "visit", visit: "mystery", name: "Ana", phase: "queued" }), "Ana está en la fila para visitar a Estelita");
});

test("feed: a group in the queue or saying goodbye, and the crowd", () => {
  const g = (phase) => d({ kind: "visit", visit: "greet_group", name: "Leo y Caro", phase });
  assert.equal(g("queued"), "Leo y Caro están en la fila para saludarla juntos");
  assert.equal(g("bye"), "Leo y Caro se despiden de Estelita");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", phase: "queued" }), "Toda la tribuna quiere saludarla");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", phase: "arriving" }), "Estelita corre a saludar a la tribuna");
});

test("feed: a dog friend's session, with or without a name", () => {
  const f = (phase, extra = {}) => d({ kind: "friend", phase, ...extra });
  assert.equal(f("arriving", { name: "Rocco" }), "Llega Rocco con su dueño a jugar con Estelita");
  assert.equal(f("arriving"), "Llega alguien con su perro a jugar con Estelita");
  assert.equal(f("unleashed", { name: "Rocco" }), "Rocco queda suelto: ¡a jugar!");
  assert.equal(f("unleashed"), "un amigo queda suelto: ¡a jugar!");
  assert.equal(f("routine", { name: "Rocco", routine: "tug" }), "Estelita y Rocco tiran de un palito");
  assert.equal(f("routine", { name: "Rocco", routine: "unknown" }), "");
  assert.equal(f("leaving", { name: "Rocco" }), "Rocco se vuelve a casa");
  assert.equal(f("sniffing"), "");
});

test("feed: the shared bus stamps events, skips silent ones and survives a broken listener", () => {
  const heard = [];
  const bus = activity.createBus();
  bus.on(() => {
    throw new Error("broken");
  });
  bus.on((e) => heard.push(e));
  bus.emit({ kind: "clear" });
  bus.emit({ kind: "unknown" });
  assert.equal(heard.length, 1);
  assert.equal(heard[0].text, "Se despejó la playa");
  assert.equal(typeof heard[0].at, "number");
  const seen = [];
  activity.on((e) => seen.push(e.text));
  activity.emit({ kind: "fisherman" });
  assert.deepEqual(seen, ["Llega un pescador al muelle"]);
});
