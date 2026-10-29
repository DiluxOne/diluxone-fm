// Administración, Sala de escucha (simulator/listening.js) in the real control-center page: the tracks that played
// with their metadata, the player (the scene's engine, loaded from /scene/ on the first click) and the rating.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const catalog = { genreLabels: { bossa: "Bossa nova", cumbia: "Cumbia" }, vibeLabels: { chill: "Tranqui" } };
const track = (over = {}) => ({
  id: 7, at: Date.parse("2026-10-25T13:00:00Z"), time: "2026-10-25 10:00:00", number: 12, title: "Mate en la orilla", genre: "bossa", vibe: "chill", bpm: 84,
  style: { key: "D", mode: "dorian", progression: "Dm7 G7 Cmaj7 A7", grooves: [0, 1], instruments: { comp: "nylon", lead: "flute", bass: "upright" } },
  profile: "joao-gilberto", source: "claude", engine: "api", model: "haiku",
  brief: { genre: "bossa", vibe: "chill", bpm: 84, target_bars: 48, controls: { creativity: 0.5, repetition: 0.4, complexity: 0.6, surprises: 0.3 }, title_hint: "La espuma" },
  round: null, block: 3, votes: { genre: { bossa: 4, cumbia: 1 }, vibe: { chill: 2 }, bpm: { up: 1 } }, costUsd: 0.0042, rating: null, ratedAt: null,
  ...over,
});
const SHEET = { ok: true, title: "Mate en la orilla", genre: "bossa", vibe: "chill" };

function open(routes = {}) {
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "listening.js"],
    routes: {
      "GET /api/tracks": { items: [track(), track({ id: 6, number: 11, title: "Gaviotas", source: "procedural", engine: "api", model: null, profile: null, block: null, round: 4, votes: {}, brief: null, style: null, costUsd: 0, rating: 2 })], total: 30, page: 1, pageSize: 25 },
      "GET /api/tracks/7/sheet": SHEET,
      ...routes,
    },
  });
  p.window.FMListening.init({ state: { config: { catalog } } });
  // The scene's engine as the page loads it: each <script> the player adds is recorded and "loads".
  const scripts = [];
  const engine = { started: 0, played: [], set: [] };
  p.document.head.append = (node) => {
    scripts.push(node.getAttribute("src"));
    if (node.getAttribute("src") === "/scene/music.js") {
      const transport = { state: "stopped", start() { this.state = "started"; }, stop() { this.state = "stopped"; } };
      const destination = { mute: false };
      p.window.Tone = { getTransport: () => transport, getDestination: () => destination };
      p.window.FM = {
        sheet: { validate: (raw, context) => (raw && raw.ok && context.genre === raw.genre ? { ...raw, validated: true } : null) },
        music: { create: (options) => ((engine.options = options), { start: async () => engine.started++, set: (m) => engine.set.push(m), playSheet: (s) => engine.played.push(s) }) },
      };
    }
    queueMicrotask(() => node.onload());
  };
  return { ...p, scripts, engine };
}

const row = (p, i) => p.document.querySelectorAll("#listening-table tbody tr")[i];

test("C1: the Listening room lists the tracks with their metadata, newest first, paginated", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  assert.equal(p.sent("GET", "/api/tracks").length, 1);
  assert.match(p.sent("GET", "/api/tracks")[0].url, /page=1&pageSize=25/);
  const first = row(p, 0).textContent;
  for (const text of ["Mate en la orilla", "D dorian", "Dm7 G7 Cmaj7 A7", "nylon, flute, upright", "Bossa nova", "Tranqui", "84", "Claude · api · haiku", "joao-gilberto", "48 compases", "creatividad 0.5", 'título sugerido "La espuma"', "Bloque 3", "Bossa nova 4, Cumbia 1", "Onda: Tranqui 2", "Velocidad: más rápido 1"]) {
    assert.ok(first.includes(text), `the row shows ${text}`);
  }
  assert.match(first, /US\$ 0,0042/);
  const second = row(p, 1).textContent;
  assert.ok(second.includes("Generador (sin Claude)"));
  assert.ok(second.includes("ronda 4"));
  assert.ok(second.includes("Sin votación"));
  assert.equal(row(p, 1).querySelector('[data-rating="2"]').getAttribute("aria-pressed"), "true");
  assert.equal(row(p, 0).querySelectorAll("[data-rating]").length, 5);
  // 30 tracks, 25 a page: the pager goes to the next one.
  assert.match(p.$("listening-table").textContent, /Página 1 de 2/);
  const next = [...p.document.querySelectorAll("#listening-table .pager button")].find((b) => b.textContent === "Siguiente");
  p.click(next);
  await settle();
  assert.match(p.sent("GET", "/api/tracks")[1].url, /page=2/);
  assert.equal(p.$("listening-note").textContent, "30 temas, lo más nuevo primero.");
});

test("C1: Escuchar loads the scene's engine from /scene/ once, plays the validated sheet in the page, and Detener stops it", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  const play = row(p, 0).querySelector("[data-play]");
  assert.equal(play.getAttribute("aria-label"), 'Escuchar "Mate en la orilla"');
  p.click(play);
  await settle();
  await settle();
  assert.deepEqual(p.scripts, ["/scene/vendor/Tone.js", "/scene/genre-data.js", "/scene/genres.js", "/scene/catalog.js", "/scene/sheet.js", "/scene/samples/samples.js", "/scene/instruments.js", "/scene/multisample.js", "/scene/music.js"]);
  assert.equal(p.engine.options.samples, "/scene/samples/");
  assert.equal(p.engine.started, 1);
  assert.equal(JSON.stringify(p.engine.set), JSON.stringify([{ genre: "bossa", vibe: "chill", bpm: 84 }]));
  assert.equal(JSON.stringify(p.engine.played), JSON.stringify([{ ...SHEET, validated: true }]));
  assert.equal(p.window.Tone.getTransport().state, "started");
  assert.equal(p.window.FMListening.isPlaying(), 7);
  const now = row(p, 0).querySelector("[data-play]");
  assert.equal(now.getAttribute("aria-pressed"), "true");
  assert.equal(now.textContent, "■ Detener");
  assert.equal(p.$("listening-now").textContent, "Sonando: Mate en la orilla");

  // The same button stops it; the engine is not loaded again.
  p.click(now);
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.window.Tone.getTransport().state, "stopped");
  assert.equal(p.window.Tone.getDestination().mute, true);
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.scripts.length, 9);
  assert.equal(p.window.Tone.getDestination().mute, false);
  // The page's own Detener button too.
  p.click(p.$("listening-stop"));
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.$("listening-now").textContent, "");
});

test("C1: a sheet that does not validate or does not come is not played, and says why", async () => {
  const p = open({ "GET /api/tracks/7/sheet": { ...SHEET, ok: false }, "GET /api/tracks/6/sheet": { status: 404, body: { error: "no such track" } } });
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.engine.played.length, 0);
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.match(p.document.body.textContent, /No se pudo escuchar: la partitura no se puede tocar/);
  p.click(row(p, 1).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.match(p.document.body.textContent, /No se pudo escuchar: no such track/);
  assert.equal(row(p, 1).querySelector("[data-play]").disabled, false);
});

test("C1: an empty room says so, and a failed read says it could not", async () => {
  const empty = open({ "GET /api/tracks": { items: [], total: 0, page: 1, pageSize: 25 } });
  empty.window.FMListening.load(1);
  await settle();
  assert.match(empty.$("listening-table").textContent, /Todavía no sonó ningún tema/);
  const down = open({ "GET /api/tracks": { status: 500, body: { error: "boom" } } });
  down.window.FMListening.load(1);
  await settle();
  assert.equal(down.$("listening-note").textContent, "No se pudo leer: boom");
});

test("C1: a script of the engine that does not load is reported, and the next click tries again", async () => {
  const p = open();
  let fail = true;
  const append = p.document.head.append;
  p.document.head.append = (node) => (fail ? queueMicrotask(() => node.onerror()) : append(node));
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.match(p.document.body.textContent, /No se pudo escuchar: no se pudo cargar \/scene\/vendor\/Tone.js/);
  fail = false;
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), 7);
});

test("C2: a rating button posts the rating and the list reloads; pressing the chosen one again clears it", async () => {
  let rating = null;
  const p = open({
    "GET /api/tracks": () => ({ items: [track({ rating })], total: 1, page: 1, pageSize: 25 }),
    "POST /api/tracks/rate": (_url, _init, body) => ((rating = body.rating), { id: body.id, old: null, rating: body.rating }),
  });
  p.window.FMListening.load(1);
  await settle();
  const group = row(p, 0).querySelector(".rating");
  assert.equal(group.getAttribute("role"), "group");
  assert.equal(group.getAttribute("aria-label"), 'Puntaje de "Mate en la orilla"');
  p.click(group.querySelector('[data-rating="4"]'));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/tracks/rate").map((c) => c.body), [{ id: 7, rating: 4 }]);
  assert.equal(p.sent("GET", "/api/tracks").length, 2);
  assert.equal(row(p, 0).querySelector('[data-rating="4"]').getAttribute("aria-pressed"), "true");
  p.click(row(p, 0).querySelector('[data-rating="4"]'));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/tracks/rate")[1].body, { id: 7, rating: null });
  assert.equal(row(p, 0).querySelector('[data-rating="4"]').getAttribute("aria-pressed"), "false");
});

test("C2: a refused rating changes nothing on the page", async () => {
  const p = open({ "POST /api/tracks/rate": { status: 400, body: { error: "rating: an integer from 1 to 5, or null" } } });
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector('[data-rating="5"]'));
  await settle();
  assert.equal(p.sent("GET", "/api/tracks").length, 1, "no reload");
  assert.equal(row(p, 0).querySelector('[data-rating="5"]').getAttribute("aria-pressed"), "false");
});
