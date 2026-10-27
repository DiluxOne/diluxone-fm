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
  assert.equal(d({ kind: "watchdog", ...base, scene: { id: "a3f9", embed: "monitor" } }), `Sin música por 2 s en el Monitor (escena a3f9): arranca el generador con ${genre("bossa")} ${vibe("chill")}`);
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

test("feed: the watchdog line says which scene went quiet and where it is embedded, within the 120 characters", () => {
  const where = (embed) => d({ kind: "watchdog", genre: "rock", vibe: "chill", scene: { id: "a3f9", embed } });
  assert.match(where("monitor"), /^Sin música por 2 s en el Monitor \(escena a3f9\): arranca el generador con /);
  assert.match(where("preview"), / en la vista previa de Inicio \(escena a3f9\): /);
  assert.match(where("lab"), / en el Laboratorio \(escena a3f9\): /);
  assert.match(where("standalone"), / en una escena suelta \(escena a3f9\): /);
  assert.match(where("elsewhere"), / en una escena suelta \(escena a3f9\): /);
  // The longest place with the longest genre and vibe still fits the controller's cap.
  const longest = (field) => Object.values(field).reduce((a, b) => (b.length > a.length ? b : a));
  const line = `Sin música por 2 s en la vista previa de Inicio (escena a3f9): arranca el generador con ${longest(catalog.GENRE_LABELS)} ${longest(catalog.VIBE_LABELS)}`;
  assert.ok(line.length <= 120, line);
});

test("feed: each scene has a short id for the page's life and its embedding from the ?embed parameter", () => {
  assert.equal(activity.embedFrom("?embed=monitor"), "monitor");
  assert.equal(activity.embedFrom("?ws=x&embed=preview"), "preview");
  assert.equal(activity.embedFrom("?embed=lab"), "lab");
  assert.equal(activity.embedFrom("?embed=standalone"), "standalone");
  assert.equal(activity.embedFrom("?embed=tv"), "standalone");
  assert.equal(activity.embedFrom("?xembed=lab"), "standalone");
  assert.equal(activity.embedFrom("?embed=toString"), "standalone");
  assert.equal(activity.embedFrom(""), "standalone");
  assert.equal(activity.embedFrom(undefined), "standalone");
  assert.equal(activity.newId(() => 0), "0000");
  assert.equal(activity.newId(() => 0.999999), "ffff");
  assert.match(activity.newId(), /^[0-9a-f]{4}$/);
  // In Node there is no page: a scene by itself.
  assert.match(activity.source.id, /^[0-9a-f]{4}$/);
  assert.equal(activity.source.embed, "standalone");
  assert.equal(activity.source, activity.source, "kept for the page's life");
});

test("feed: the report to the controller carries the line, the track, and the watchdog's scene, level and audio state", () => {
  const scene = { id: "a3f9", embed: "lab" };
  const bus = activity.createBus();
  const sent = [];
  bus.on((e) => sent.push(activity.report(e)));
  bus.emit({ kind: "watchdog", genre: "cumbia", vibe: "chill", scene, db: -84.2, running: true });
  bus.emit({ kind: "watchdog", genre: "cumbia", vibe: "chill", scene, db: null, running: true });
  bus.emit({ kind: "track_started", track: 3, title: "Mar", genre: "cumbia", vibe: "chill" });
  bus.emit({ kind: "clear" });
  assert.deepEqual(sent[0], { type: "activity", kind: "watchdog", text: `Sin música por 2 s en el Laboratorio (escena a3f9): arranca el generador con ${genre("cumbia")} ${vibe("chill")}`, scene, db: -84.2, running: true });
  assert.equal(sent[1].db, null);
  assert.deepEqual(sent[2], { type: "activity", kind: "track_started", text: `Empezó el tema 3 «Mar» (${genre("cumbia")} ${vibe("chill")})`, track: 3 });
  assert.deepEqual(sent[3], { type: "activity", kind: "clear", text: "Se despejó la playa" });
  assert.equal(activity.report({ kind: "dog", text: "x".repeat(200) }).text.length, 120);
});

test("feed: the measured level is rounded to 0.1 dB, and silence below any number is null", () => {
  assert.equal(activity.roundDb(-84.237), -84.2);
  assert.equal(activity.roundDb(-3), -3);
  assert.equal(activity.roundDb(-Infinity), null);
  assert.equal(activity.roundDb(NaN), null);
  assert.equal(activity.roundDb(undefined), null);
});
