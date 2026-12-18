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
  round: null, block: 3, votes: { genre: { bossa: 4, cumbia: 1 }, vibe: { chill: 2 }, bpm: { up: 1 } }, costUsd: 0.0042, rating: null, ratedAt: null, plays: 2, lastPlayedAt: Date.parse("2026-10-26T13:00:00Z"),
  ...over,
});
const SHEET = { ok: true, title: "Mate en la orilla", genre: "bossa", vibe: "chill" };

function open(routes = {}) {
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "listening.js"],
    routes: {
      "GET /api/tracks": { items: [track(), track({ id: 6, number: 11, title: "Gaviotas", source: "procedural", plays: 0, engine: "api", model: null, profile: null, block: null, round: 4, votes: {}, brief: null, style: null, costUsd: 0, rating: 2 })], total: 30, page: 1, pageSize: 25 },
      "GET /api/tracks/7/sheet": SHEET,
      ...routes,
    },
  });
  p.window.FMListening.init({ state: { config: { catalog } } });
  // The scene's engine as the page loads it: each <script> the player adds is recorded and "loads".
  const scripts = [];
  const engine = { started: 0, played: [], set: [], generated: [], samples: { ready: 0, total: 0, failed: 0 }, running: true, start: async () => {} };
  p.document.head.append = (node) => {
    scripts.push(node.getAttribute("src"));
    if (node.getAttribute("src") === "/scene/music.js") {
      const transport = { state: "stopped", start() { this.state = "started"; }, stop() { this.state = "stopped"; } };
      const destination = { mute: false };
      p.window.Tone = { getTransport: () => transport, getDestination: () => destination };
      p.window.FM = {
        sheet: {
          validate: (raw, context) => (raw && raw.ok && context.genre === raw.genre ? { ...raw, validated: true } : null),
          generate: (context) => (engine.generated.push(context), { generated: true, genre: context.genre, style: context.style, vibe: context.vibe }),
        },
        genres: { get: (genre, style) => ({ id: genre, style, vibes: { upbeat: { bpm: genre === "zamba" ? 70 : 96 } }, instruments: { comp: ["keyboard", "piano"], lead: [`${style || genre}-lead`, "accordion"], bass: ["finger", "electric"] } }) },
        music: { create: (options) => ((engine.options = options), { start: () => (engine.started++, engine.start()), running: () => engine.running, set: (m) => engine.set.push(m), playSheet: (s) => engine.played.push(s), samples: () => engine.samples }) },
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
  assert.ok(second.includes("pasada 4"));
  assert.ok(second.includes("Sin votación"));
  // Replays from the repertoire (#333): how many times and the last one, only on a replayed track.
  assert.match(first, /Repertorio: 2 veces · última \d\d:\d\d/);
  assert.doesNotMatch(second, /Repertorio/);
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
  assert.equal(group.getAttribute("aria-label"), "Sin puntaje");
  assert.equal(group.getAttribute("title"), 'Puntaje de "Mate en la orilla"');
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

// #531 C5: a score shows as filled stars up to it and empty ones after, the group named "4 de 5"; each star keeps
// "Ponerle N de 5", the chosen one says pressing it again clears it.
test("#531 C5: a track rated 4 shows 4 filled stars, the group named \"4 de 5\"", async () => {
  const p = open({ "GET /api/tracks": { items: [track({ rating: 4 }), track({ id: 8, title: "Sin nota", rating: null })], total: 2, page: 1, pageSize: 25 } });
  p.window.FMListening.load(1);
  await settle();
  const group = row(p, 0).querySelector(".rating");
  assert.equal(group.getAttribute("role"), "group");
  assert.equal(group.getAttribute("aria-label"), "4 de 5");
  const stars = [...group.querySelectorAll("button")];
  assert.deepEqual(stars.map((b) => b.textContent), ["★", "★", "★", "★", "☆"]);
  assert.deepEqual(stars.map((b) => b.classList.contains("filled")), [true, true, true, true, false]);
  assert.deepEqual(stars.map((b) => b.getAttribute("aria-label")), [1, 2, 3, 4, 5].map((n) => `Ponerle ${n} de 5`));
  assert.equal(stars[3].getAttribute("aria-pressed"), "true");
  assert.equal(stars[3].title, "Tocá de nuevo para borrar el puntaje");
  const none = row(p, 1).querySelector(".rating");
  assert.equal(none.getAttribute("aria-label"), "Sin puntaje");
  assert.deepEqual([...none.querySelectorAll("button")].map((b) => b.textContent), ["☆", "☆", "☆", "☆", "☆"]);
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

// The demos (#372): a 30-second demo of each cumbia style, cuarteto, chacarera and zamba, generated and played in
// the page itself with the scene's engine, never through the server or the stream.
const DEMOS = [["cumbia", "clasica", "Cumbia"], ["cumbia", "villera", "Cumbia villera"], ["cumbia", "pop", "Cumbia pop"], ["cumbia", "santafesina", "Cumbia santafesina"], ["cumbia", "peruana", "Cumbia peruana"], ["cumbia", "colombiana", "Cumbia colombiana"], ["cuarteto", null, "Cuarteto"], ["chacarera", null, "Chacarera"], ["zamba", null, "Zamba"]];
const demoRows = (p) => [...p.document.querySelectorAll("#listening-demos [data-demo]")];

test("C3: the Sala de escucha has a 30-second demo for each cumbia style, cuarteto, chacarera and zamba", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  const buttons = demoRows(p);
  assert.deepEqual(buttons.map((b) => b.dataset.demo), DEMOS.map(([g, s]) => (s ? `${g}/${s}` : g)));
  for (const [i, [, , label]] of DEMOS.entries()) {
    assert.equal(buttons[i].getAttribute("aria-label"), `Escuchar la demo de ${label}`);
    assert.ok(buttons[i].closest("li").textContent.includes(label), label);
  }
  // The demos sit above the list of tracks.
  const demos = p.$("listening-demos");
  assert.ok(demos.compareDocumentPosition(p.$("listening-table")) & p.window.Node.DOCUMENT_POSITION_FOLLOWING);
});

test("C3: Escuchar loads the engine from /scene/, plays a generated sheet of that genre and style in the page and stops it at 30 s; nothing goes to the server", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  const before = p.calls.length;
  const villera = demoRows(p).find((b) => b.dataset.demo === "cumbia/villera");
  p.click(villera);
  await settle();
  await settle();
  assert.equal(p.scripts[0], "/scene/vendor/Tone.js");
  assert.equal(p.scripts[p.scripts.length - 1], "/scene/music.js");
  assert.equal(p.engine.options.samples, "/scene/samples/");
  assert.deepEqual(JSON.parse(JSON.stringify(p.engine.generated)), [{ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 96, minutes: 0.5, seed: 1 }]);
  assert.equal(JSON.stringify(p.engine.set), JSON.stringify([{ genre: "cumbia", vibe: "upbeat", bpm: 96 }]));
  // With the style's own instruments: the first of each role in its preset.
  assert.equal(JSON.stringify(p.engine.played), JSON.stringify([{ generated: true, genre: "cumbia", style: "villera", vibe: "upbeat", instruments: { comp: "keyboard", lead: "villera-lead", bass: "finger" } }]));
  assert.equal(p.window.Tone.getTransport().state, "started");
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/villera");
  assert.equal(villera.getAttribute("aria-pressed"), "true");
  assert.equal(villera.textContent, "■ Detener");
  assert.equal(p.$("listening-now").textContent, "Sonando: demo de Cumbia villera");
  assert.equal(p.calls.length, before, "nothing is sent to the server to play it");
  // 30 seconds later it stops by itself.
  p.timers.tick(29999);
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/villera");
  p.timers.tick(1);
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.window.Tone.getTransport().state, "stopped");
  assert.equal(p.window.Tone.getDestination().mute, true);
  assert.equal(villera.textContent, "▶ Escuchar");
});

test("C3: one sound at a time: a demo stops the track that sounds and another demo, and Detener stops a demo", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), 7);
  const [clasica, villera] = demoRows(p);
  p.click(clasica);
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/clasica");
  assert.equal(row(p, 0).querySelector("[data-play]").getAttribute("aria-pressed"), "false");
  p.click(villera);
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/villera");
  assert.equal(clasica.getAttribute("aria-pressed"), "false");
  // The first demo's 30 s timer is gone: it does not cut the second one short.
  p.timers.tick(20000);
  p.click(villera);
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), null, "the same button stops it");
  p.click(clasica);
  await settle();
  await settle();
  p.timers.tick(15000);
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/clasica");
  p.click(p.$("listening-stop"));
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.timers.pending(), 0, "no timer left behind");
});

test("the demos' ratings: each demo shows its stars, a click posts it with its genre and style and reloads them, the chosen one again clears it", async () => {
  const ratings = { "cumbia/villera": 4 };
  const p = open({
    "GET /api/demos": () => ({ samples: "abc123", items: Object.entries(ratings).map(([k, rating]) => ({ genre: k.split("/")[0], style: k.split("/")[1] || null, rating, ratedAt: 1 })) }),
    "POST /api/demos/rate": (_url, _init, body) => {
      const key = body.style ? `${body.genre}/${body.style}` : body.genre;
      if (body.rating === null) delete ratings[key];
      else ratings[key] = body.rating;
      return { ...body, old: null, samples: "abc123" };
    },
  });
  p.window.FMListening.load(1);
  await settle();
  const item = (key) => p.$("listening-demos").querySelector(`[data-demo="${key}"]`).closest("li");
  const group = item("cumbia/villera").querySelector(".rating");
  assert.equal(group.getAttribute("aria-label"), "4 de 5");
  assert.equal(group.getAttribute("title"), "Puntaje de la demo de Cumbia villera");
  assert.equal(group.querySelectorAll("[data-rating]").length, 5);
  assert.equal(group.querySelector('[data-rating="4"]').getAttribute("aria-pressed"), "true");
  assert.equal(item("zamba").querySelector('[data-rating="4"]').getAttribute("aria-pressed"), "false");
  p.click(item("zamba").querySelector('[data-rating="2"]'));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/demos/rate").map((c) => c.body), [{ genre: "zamba", style: null, rating: 2 }]);
  assert.equal(p.sent("GET", "/api/demos").length, 2, "reloaded");
  assert.equal(item("zamba").querySelector('[data-rating="2"]').getAttribute("aria-pressed"), "true");
  p.click(item("cumbia/villera").querySelector('[data-rating="4"]'));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/demos/rate")[1].body, { genre: "cumbia", style: "villera", rating: null });
  assert.equal(item("cumbia/villera").querySelector('[data-rating="4"]').getAttribute("aria-pressed"), "false");
});

test("the demos' ratings: a refused one or a failed read changes nothing, and the demos still play", async () => {
  const p = open({ "GET /api/demos": { status: 500, body: { error: "boom" } }, "POST /api/demos/rate": { status: 400, body: { error: "no such demo" } } });
  p.window.FMListening.load(1);
  await settle();
  const zamba = p.$("listening-demos").querySelector('[data-demo="zamba"]').closest("li");
  p.click(zamba.querySelector('[data-rating="5"]'));
  await settle();
  assert.equal(p.sent("GET", "/api/demos").length, 1, "no reload");
  assert.equal(zamba.querySelector('[data-rating="5"]').getAttribute("aria-pressed"), "false");
  p.click(zamba.querySelector("[data-demo]"));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), "demo:zamba");
});

// #389: a sample or an engine file that does not load (a 429, a server error) never leaves a track silent with no
// explanation: the row or the demo that was asked for shows the error, and no other one does.
const SAMPLES_FAILED = "No se pudieron cargar 2 sonidos de los instrumentos (error del servidor); probá de nuevo en un minuto";
const alerts = (p) => [...p.document.querySelectorAll("#listening-table [role=alert], #listening-demos [role=alert]")].filter((a) => a.textContent);
const demoItem = (p, key) => p.$("listening-demos").querySelector(`[data-demo="${key}"]`).closest("li");

test("C3 #389: samples that fail to load show a visible error on that track's row and that demo's item, and no other", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  p.engine.samples = { ready: 1, total: 4, failed: 0 };
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), 7);
  assert.equal(alerts(p).length, 0, "still loading: no error yet");
  // The samples come back refused: within a second the row says so.
  p.engine.samples = { ready: 2, total: 4, failed: 2 };
  p.timers.tick(1000);
  const shown = alerts(p);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].textContent, SAMPLES_FAILED);
  assert.ok(row(p, 0).contains(shown[0]), "on the track's own row");
  // Stopping it clears the error, and the polling ends.
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  assert.equal(alerts(p).length, 0);
  assert.equal(p.timers.pending(), 0, "no polling left behind");

  // The same for a demo.
  p.click(demoItem(p, "zamba").querySelector("[data-demo]"));
  await settle();
  await settle();
  p.timers.tick(1000);
  const demo = alerts(p);
  assert.equal(demo.length, 1);
  assert.equal(demo[0].textContent, SAMPLES_FAILED);
  assert.ok(demoItem(p, "zamba").contains(demo[0]), "on the demo's own item");
  // Playing another one moves the error with what plays: the old one is cleared.
  p.engine.samples = { ready: 4, total: 4, failed: 0 };
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), 7);
  p.timers.tick(1000);
  assert.equal(alerts(p).length, 0);
  // Every instrument loaded: the polling stops by itself.
  assert.equal(p.timers.pending(), 0);
});

test("C3 #389: an engine script that fails to load shows the error on the track's row and on the demo's item", async () => {
  const p = open();
  p.document.head.append = (node) => queueMicrotask(() => node.onerror());
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  let shown = alerts(p);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].textContent, "No se pudo escuchar: no se pudo cargar /scene/vendor/Tone.js");
  assert.ok(row(p, 0).contains(shown[0]));
  p.click(demoItem(p, "cumbia/pop").querySelector("[data-demo]"));
  await settle();
  await settle();
  shown = alerts(p);
  assert.equal(shown.length, 1, "the track's error is gone, the demo's is shown");
  assert.equal(shown[0].textContent, "No se pudo escuchar: no se pudo cargar /scene/vendor/Tone.js");
  assert.ok(demoItem(p, "cumbia/pop").contains(shown[0]));
});

// #457: every demo the page lists plays, and the button says "■ Detener" only once the audio really runs.
test("C1 #457: each demo's ▶ plays it, its button shows ■ Detener only once the audio runs, and a second press or 30 s stop it", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  const keys = demoRows(p).map((b) => b.dataset.demo);
  assert.ok(keys.length >= DEMOS.length, "every demo is listed");
  for (const key of keys) {
    p.engine.running = false; // the browser has not let the audio run yet
    const before = p.engine.played.length;
    p.click(demoRows(p).find((b) => b.dataset.demo === key));
    await settle();
    await settle();
    const button = () => demoRows(p).find((b) => b.dataset.demo === key);
    assert.equal(button().textContent, "Cargando…", `${key}: not ■ Detener while the audio does not run`);
    assert.equal(p.window.FMListening.isPlaying(), null);
    p.engine.running = true;
    p.timers.tick(200);
    await settle();
    assert.equal(button().textContent, "■ Detener", `${key} plays`);
    assert.equal(p.window.FMListening.isPlaying(), `demo:${key}`);
    assert.equal(p.engine.played.length, before + 1);
    assert.equal(p.window.Tone.getDestination().mute, false, "the page's audio is not muted");
    assert.equal(p.window.Tone.getTransport().state, "started");
    p.click(button());
    await settle();
    assert.equal(p.window.FMListening.isPlaying(), null, `${key}: a second press stops it`);
    assert.equal(button().textContent, "▶ Escuchar");
  }
  // And 30 seconds stop one by itself.
  p.click(demoRows(p)[0]);
  await settle();
  await settle();
  assert.equal(demoRows(p)[0].textContent, "■ Detener");
  p.timers.tick(30000);
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.timers.pending(), 0, "no timer left behind");
});

// #457: loading never waits forever. A script, the sheet, the audio's start and the first samples share one 15-second
// budget from the click; past it the button goes back to "▶ Escuchar" and the row says why, with "Reintentar".
// The browser's console gets the step and the file, never user data.
function holdScript(p, file) {
  const append = p.document.head.append;
  const held = [];
  let holding = true;
  p.document.head.append = (node) => (holding && node.getAttribute("src") === file ? held.push(node) : append(node));
  return { held, release: () => (holding = false) };
}
const warnings = (p) => {
  const seen = [];
  p.window.console.warn = (...args) => seen.push(args);
  return seen;
};
const retryButton = (p) => p.document.querySelector(".listen-error button");

test("C3 #457: a demo whose engine script never answers gives up at 15 s, names the file, and Reintentar plays it once it loads", async () => {
  const p = open();
  const seen = warnings(p);
  const hold = holdScript(p, "/scene/genres.js");
  p.window.FMListening.load(1);
  await settle();
  const demo = () => demoItem(p, "zamba").querySelector("[data-demo]");
  p.click(demo());
  await settle();
  assert.equal(demo().textContent, "Cargando…");
  p.timers.tick(14999);
  await settle();
  assert.equal(demo().textContent, "Cargando…", "still waiting before 15 s");
  p.timers.tick(1);
  await settle();
  assert.equal(demo().textContent, "▶ Escuchar");
  assert.equal(p.window.FMListening.isPlaying(), null);
  const shown = alerts(p);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].textContent, "No se pudo escuchar: no se pudo cargar /scene/genres.js (se cortó a los 15 segundos)");
  assert.ok(demoItem(p, "zamba").contains(shown[0]));
  assert.equal(hold.held[0].isConnected, false, "the hanging <script> is taken out");
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [["[listening] load failed", { step: "script", file: "/scene/genres.js", elapsedMs: 15000 }]]);
  assert.equal(p.timers.pending(), 0, "no timer left behind");
  // The request goes through: Reintentar loads what was missing, not the files that loaded, and plays it.
  hold.release();
  const before = p.scripts.length;
  assert.equal(retryButton(p).textContent, "Reintentar");
  assert.ok(demoItem(p, "zamba").contains(retryButton(p)));
  p.click(retryButton(p));
  await settle();
  await settle();
  assert.equal(p.scripts[before], "/scene/genres.js", "it starts again from the file that did not load");
  assert.ok(!p.scripts.slice(before).includes("/scene/vendor/Tone.js"));
  assert.equal(p.window.FMListening.isPlaying(), "demo:zamba");
  assert.equal(demo().textContent, "■ Detener");
  assert.equal(alerts(p).length, 0);
});

test("C3 #457: no instrument sample 15 s after the click says so with Reintentar, and the synths keep playing", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  p.engine.samples = { ready: 0, total: 4, failed: 0 };
  p.click(demoItem(p, "cuarteto").querySelector("[data-demo]"));
  await settle();
  await settle();
  p.timers.tick(14000);
  assert.equal(alerts(p).length, 0);
  p.timers.tick(1000);
  const shown = alerts(p);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].textContent, "Los sonidos de los instrumentos no llegaron en 15 segundos: suena con sintetizadores");
  assert.equal(p.window.FMListening.isPlaying(), "demo:cuarteto", "it keeps playing");
  p.engine.samples = { ready: 4, total: 4, failed: 0 };
  p.click(retryButton(p));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), "demo:cuarteto", "Reintentar plays it again");
  assert.equal(alerts(p).length, 0);
});

const NO_START = "No se pudo escuchar: el navegador no dejó arrancar el audio";
test("C4 #457: engine.start() that never resolves gives up at 15 s and says the browser did not let the audio start", async () => {
  const p = open();
  const seen = warnings(p);
  p.window.FMListening.load(1);
  await settle();
  p.engine.start = () => new Promise(() => {});
  const demo = () => demoItem(p, "chacarera").querySelector("[data-demo]");
  p.click(demo());
  await settle();
  await settle();
  p.timers.tick(14999);
  await settle();
  assert.equal(demo().textContent, "Cargando…");
  p.timers.tick(1);
  await settle();
  assert.equal(demo().textContent, "▶ Escuchar");
  assert.equal(alerts(p)[0].textContent, NO_START);
  assert.ok(demoItem(p, "chacarera").contains(alerts(p)[0]));
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [["[listening] load failed", { step: "start", file: null, elapsedMs: 15000 }]]);
  assert.equal(p.timers.pending(), 0, "no timer left behind");
  assert.ok(retryButton(p), "with Reintentar");
});

test("C4 #457: an audio context that never runs gives up at 15 s with the same reason, and Reintentar plays once it runs", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  p.engine.running = false;
  const demo = () => demoItem(p, "cumbia/peruana").querySelector("[data-demo]");
  p.click(demo());
  await settle();
  await settle();
  p.timers.tick(15000);
  await settle();
  assert.equal(demo().textContent, "▶ Escuchar");
  assert.equal(alerts(p)[0].textContent, NO_START);
  assert.equal(p.timers.pending(), 0, "the wait for the audio stopped");
  p.engine.running = true;
  p.click(retryButton(p));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), "demo:cumbia/peruana");
});

test("C5 #457: a track's ▶ shows ■ Detener only once the audio runs, and a second press stops it", async () => {
  const p = open();
  p.window.FMListening.load(1);
  await settle();
  p.engine.running = false;
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  assert.equal(row(p, 0).querySelector("[data-play]").textContent, "Cargando…");
  p.engine.running = true;
  p.timers.tick(100);
  await settle();
  assert.equal(row(p, 0).querySelector("[data-play]").textContent, "■ Detener");
  assert.equal(p.window.Tone.getDestination().mute, false);
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), null);
  assert.equal(p.timers.pending(), 0);
});

test("C5 #457: a track whose engine script never answers gives up at 15 s on its row, and Reintentar plays it", async () => {
  const p = open();
  const seen = warnings(p);
  const hold = holdScript(p, "/scene/sheet.js");
  p.window.FMListening.load(1);
  await settle();
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  p.timers.tick(15000);
  await settle();
  assert.equal(row(p, 0).querySelector("[data-play]").textContent, "▶ Escuchar");
  assert.equal(alerts(p)[0].textContent, "No se pudo escuchar: no se pudo cargar /scene/sheet.js (se cortó a los 15 segundos)");
  assert.ok(row(p, 0).contains(alerts(p)[0]), "on the track's own row");
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [["[listening] load failed", { step: "script", file: "/scene/sheet.js", elapsedMs: 15000 }]]);
  hold.release();
  p.click(retryButton(p));
  await settle();
  await settle();
  assert.equal(p.window.FMListening.isPlaying(), 7);
  assert.equal(row(p, 0).querySelector("[data-play]").textContent, "■ Detener");
});

test("C5 #457: a track whose audio never starts, or whose sheet never comes, gives up at 15 s and says why", async () => {
  const p = open({ "GET /api/tracks/6/sheet": () => new Promise(() => {}) });
  p.window.FMListening.load(1);
  await settle();
  p.engine.start = () => new Promise(() => {});
  p.click(row(p, 0).querySelector("[data-play]"));
  await settle();
  await settle();
  p.timers.tick(15000);
  await settle();
  assert.equal(row(p, 0).querySelector("[data-play]").textContent, "▶ Escuchar");
  assert.equal(alerts(p)[0].textContent, NO_START);
  assert.ok(row(p, 0).contains(alerts(p)[0]));
  p.engine.start = async () => {};
  p.click(row(p, 1).querySelector("[data-play]"));
  await settle();
  p.timers.tick(15000);
  await settle();
  assert.equal(row(p, 1).querySelector("[data-play]").textContent, "▶ Escuchar");
  assert.equal(alerts(p)[0].textContent, "No se pudo escuchar: la partitura no llegó (se cortó a los 15 segundos)");
  assert.ok(row(p, 1).contains(alerts(p)[0]));
  assert.equal(p.timers.pending(), 0);
});

// ---- Temas nuevos (#493): every track of the library, a filter by status, badges, selection and bulk actions --
const libRow = (id, status, over = {}) => {
  const [genre, vibe] = id.split("-");
  const titles = { cumbia: "Cumbia", rock: "Rock" };
  return { id, genre, vibe, bucket: `${genre}-${vibe}`, title: `${titles[genre]} ${vibe}`, durationSeconds: 165, bpm: 96, key: "A minor", status, rating: null, importedAt: "2026-12-16T12:00:00.000Z", ...over };
};
// 3 pending, 2 approved and 1 discarded, in two buckets.
const LIB_TRACKS = [
  libRow("cumbia-tranqui-01", "pending"),
  libRow("cumbia-tranqui-02", "pending"),
  libRow("cumbia-tranqui-03", "approved"),
  libRow("rock-arriba-01", "pending"),
  libRow("rock-arriba-02", "approved"),
  libRow("rock-arriba-03", "discarded"),
];
const summaryOf = (tracks) => {
  const out = {};
  for (const t of tracks) (out[t.bucket] ||= { approved: 0, pending: 0, discarded: 0 })[t.status]++;
  return out;
};
const listingOf = (tracks) => ({ tracks, summary: summaryOf(tracks), minApproved: 6, error: null });
const libIds = (p) => [...p.document.querySelectorAll("#library-tracks [data-library-track]")].map((n) => n.dataset.libraryTrack);
const filterButton = (p, f) => p.document.querySelector(`[data-library-filter="${f}"]`);

async function openLibrary(routes = {}) {
  const p = open({ "GET /api/library": listingOf(LIB_TRACKS), ...routes });
  p.window.FMListening.load(1);
  await settle();
  return p;
}

test("C1 #493: Temas nuevos opens on Pendientes with only the pending rows, and each filter shows exactly its tracks with its count", async () => {
  const p = await openLibrary();
  assert.equal(filterButton(p, "pending").getAttribute("aria-checked"), "true");
  for (const f of ["approved", "discarded", "all"]) assert.equal(filterButton(p, f).getAttribute("aria-checked"), "false");
  assert.deepEqual(libIds(p), ["cumbia-tranqui-01", "cumbia-tranqui-02", "rock-arriba-01"]);
  assert.equal(filterButton(p, "pending").textContent.trim(), "Pendientes (3)");
  assert.equal(filterButton(p, "approved").textContent.trim(), "Aprobados (2)");
  assert.equal(filterButton(p, "discarded").textContent.trim(), "Descartados (1)");
  assert.equal(filterButton(p, "all").textContent.trim(), "Todos (6)");
  // The summary table stays, every bucket in it.
  assert.match(p.$("library-summary").textContent, /Cumbia tranqui/);
  assert.match(p.$("library-summary").textContent, /Rock arriba/);

  p.click(filterButton(p, "approved"));
  assert.equal(filterButton(p, "approved").getAttribute("aria-checked"), "true");
  assert.equal(filterButton(p, "pending").getAttribute("aria-checked"), "false");
  assert.deepEqual(libIds(p), ["cumbia-tranqui-03", "rock-arriba-02"]);
  p.click(filterButton(p, "discarded"));
  assert.deepEqual(libIds(p), ["rock-arriba-03"]);
  p.click(filterButton(p, "all"));
  assert.deepEqual(libIds(p), LIB_TRACKS.map((t) => t.id));
  // Each bucket's heading counts the rows it shows.
  const heads = [...p.document.querySelectorAll("#library-tracks h3")].map((h) => h.textContent);
  assert.deepEqual(heads, ["Cumbia tranqui (3)", "Rock arriba (3)"]);
  // Filtering asks nothing of the server: the listing is read once.
  assert.equal(p.sent("GET", "/api/library").length, 1);
});

test("C1 #493: a filter with no track says so", async () => {
  const p = await openLibrary({ "GET /api/library": listingOf(LIB_TRACKS.filter((t) => t.status !== "discarded")) });
  p.click(filterButton(p, "discarded"));
  assert.deepEqual(libIds(p), []);
  assert.equal(filterButton(p, "discarded").textContent.trim(), "Descartados (0)");
  assert.match(p.$("library-tracks").textContent, /Ningún tema descartado/);
});

test("C2 #493: every row shows its status as a badge with its text, and the facts line no longer carries it", async () => {
  const p = await openLibrary();
  p.click(filterButton(p, "all"));
  const words = { pending: "Pendiente", approved: "Aprobado", discarded: "Descartado" };
  for (const t of LIB_TRACKS) {
    const item = p.document.querySelector(`[data-library-track="${t.id}"]`);
    const badge = item.querySelector(".badge");
    assert.ok(badge, `${t.id} has a badge`);
    assert.ok(badge.classList.contains(`status-${t.status}`), `${t.id}: status-${t.status}`);
    assert.equal(badge.textContent, words[t.status]);
    const facts = item.querySelector(".muted").textContent;
    assert.ok(facts.startsWith(t.id), facts);
    assert.doesNotMatch(facts, /Pendiente|Aprobado|Descartado/);
  }
});

const batchAnswer = (action) => (url, init, body) => {
  const to = { approve: "approved", discard: "discarded", pending: "pending" }[body.action || action];
  const tracks = LIB_TRACKS.map((t) => (body.ids.includes(t.id) ? { ...t, status: to } : t));
  const changed = LIB_TRACKS.filter((t) => body.ids.includes(t.id) && t.status !== to).length;
  return { changed, unchanged: body.ids.length - changed, ...listingOf(tracks) };
};
const bulk = (p, action) => p.document.querySelector(`[data-library-bulk="${action}"]`);

test("C3 #493: Seleccionar todo, then Aprobar, asks how many it changes and approves every shown row in one request, repainting from the answer", async () => {
  const p = await openLibrary({ "POST /api/library/batch": batchAnswer("approve") });
  const asked = [];
  p.window.confirm = (text) => (asked.push(text), true);
  // No selection: the bulk actions wait.
  for (const a of ["approve", "discard", "pending"]) assert.equal(bulk(p, a).disabled, true, a);
  assert.equal(p.$("library-selected").textContent, "0 seleccionados");
  assert.equal(p.$("library-selected").getAttribute("aria-live"), "polite");

  p.click(p.$("library-select-all"));
  assert.equal(p.$("library-select-all").checked, true);
  assert.equal(p.$("library-selected").textContent, "3 seleccionados");
  for (const box of p.document.querySelectorAll("#library-tracks [data-library-select]")) assert.equal(box.checked, true);
  for (const a of ["approve", "discard", "pending"]) assert.equal(bulk(p, a).disabled, false, a);

  p.click(bulk(p, "approve"));
  await settle();
  assert.deepEqual(asked, ["¿Aprobar 3 temas?"]);
  const sent = p.sent("POST", "/api/library/batch");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { action: "approve", ids: ["cumbia-tranqui-01", "cumbia-tranqui-02", "rock-arriba-01"] });
  // Repainted from the answer, with no second read of the listing: nothing pending is left, the counts and the summary moved.
  assert.equal(p.sent("GET", "/api/library").length, 1);
  assert.deepEqual(libIds(p), []);
  assert.equal(filterButton(p, "pending").textContent.trim(), "Pendientes (0)");
  assert.equal(filterButton(p, "approved").textContent.trim(), "Aprobados (5)");
  const cumbia = [...p.document.querySelectorAll("#library-summary tbody tr")].find((r) => r.textContent.includes("Cumbia tranqui"));
  assert.match(cumbia.textContent, /Aprobados\s*3|3/);
  assert.equal(p.$("library-selected").textContent, "0 seleccionados");
  assert.equal(p.$("library-select-all").checked, false);
});

test("C3 #493: a cancelled confirmation sends nothing, and a refused batch keeps the list and the selection", async () => {
  const p = await openLibrary({ "POST /api/library/batch": { status: 400, body: { error: "ids: no track x" } } });
  p.window.confirm = () => false;
  p.click(p.$("library-select-all"));
  p.click(bulk(p, "discard"));
  await settle();
  assert.equal(p.sent("POST", "/api/library/batch").length, 0);
  p.window.confirm = () => true;
  p.click(bulk(p, "discard"));
  await settle();
  assert.equal(p.sent("POST", "/api/library/batch").length, 1);
  assert.deepEqual(libIds(p), ["cumbia-tranqui-01", "cumbia-tranqui-02", "rock-arriba-01"]);
  assert.equal(p.$("library-selected").textContent, "3 seleccionados");
});

test("C3 #493: one row selected says it in the singular, and changing the filter clears the selection", async () => {
  const p = await openLibrary();
  const asked = [];
  p.window.confirm = (text) => (asked.push(text), false);
  const box = p.document.querySelector('[data-library-track="rock-arriba-01"] [data-library-select]');
  assert.equal(box.getAttribute("aria-label"), "Seleccionar rock-arriba-01");
  p.click(box);
  assert.equal(p.$("library-selected").textContent, "1 seleccionado");
  assert.equal(p.$("library-select-all").indeterminate, true);
  p.click(bulk(p, "pending"));
  assert.deepEqual(asked, ["¿Pasar 1 tema a pendiente?"]);
  p.click(filterButton(p, "all"));
  assert.equal(p.$("library-selected").textContent, "0 seleccionados");
  assert.equal([...p.document.querySelectorAll("[data-library-select]:checked")].length, 0);
});

const groupBox = (p, bucket) => p.document.querySelector(`[data-library-select-group="${bucket}"]`);
const checkedIds = (p) => [...p.document.querySelectorAll("#library-tracks [data-library-select]")].filter((b) => b.checked).map((b) => b.dataset.librarySelect);

test("C4 #493: a group's Seleccionar todo picks only that bucket's shown rows, never another group's nor a hidden one", async () => {
  const p = await openLibrary({ "POST /api/library/batch": batchAnswer("approve") });
  // Pendientes: cumbia-tranqui shows 01 and 02 (its approved 03 is hidden).
  const cumbia = groupBox(p, "cumbia-tranqui");
  assert.equal(cumbia.getAttribute("aria-label"), "Seleccionar todo Cumbia tranqui");
  p.click(cumbia);
  assert.deepEqual(checkedIds(p), ["cumbia-tranqui-01", "cumbia-tranqui-02"]);
  assert.equal(cumbia.checked, true);
  assert.equal(groupBox(p, "rock-arriba").checked, false);
  assert.equal(p.$("library-select-all").indeterminate, true);
  assert.equal(p.$("library-selected").textContent, "2 seleccionados");
  p.click(bulk(p, "approve"));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/library/batch")[0].body.ids, ["cumbia-tranqui-01", "cumbia-tranqui-02"]);
});

test("C4 #493: under Todos a group's Seleccionar todo takes its rows of every status and nothing of the other group; unticking it clears only them", async () => {
  const p = await openLibrary();
  p.click(filterButton(p, "all"));
  p.click(p.document.querySelector('[data-library-track="cumbia-tranqui-01"] [data-library-select]'));
  p.click(groupBox(p, "rock-arriba"));
  assert.deepEqual(checkedIds(p), ["cumbia-tranqui-01", "rock-arriba-01", "rock-arriba-02", "rock-arriba-03"]);
  assert.equal(groupBox(p, "cumbia-tranqui").indeterminate, true);
  p.click(groupBox(p, "rock-arriba"));
  assert.deepEqual(checkedIds(p), ["cumbia-tranqui-01"]);
  assert.equal(groupBox(p, "rock-arriba").checked, false);
});

test("C5 #493: a decided row offers Volver a pendiente and hides the decision it already has; it posts to /api/library/pending and reloads", async () => {
  let listing = listingOf(LIB_TRACKS);
  const p = await openLibrary({
    "GET /api/library": () => listing,
    "POST /api/library/pending": (url, init, body) => {
      listing = listingOf(LIB_TRACKS.map((t) => (t.id === body.id ? { ...t, status: "pending" } : t)));
      return { status: 200, body: { id: body.id, status: "pending", rating: null } };
    },
  });
  const action = (id, a) => p.document.querySelector(`[data-library-track="${id}"] [data-library-action="${a}"]`);
  assert.equal(action("cumbia-tranqui-01", "pending").hidden, true);
  assert.equal(action("cumbia-tranqui-01", "approve").hidden, false);
  assert.equal(action("cumbia-tranqui-01", "discard").hidden, false);
  p.click(filterButton(p, "all"));
  assert.equal(action("cumbia-tranqui-03", "approve").hidden, true);
  assert.equal(action("cumbia-tranqui-03", "discard").hidden, false);
  assert.equal(action("rock-arriba-03", "discard").hidden, true);
  assert.equal(action("rock-arriba-03", "pending").hidden, false);
  const back = action("cumbia-tranqui-03", "pending");
  assert.equal(back.hidden, false);
  assert.equal(back.getAttribute("aria-label"), "Volver a pendiente cumbia-tranqui-03");
  p.click(back);
  await settle();
  assert.deepEqual(p.sent("POST", "/api/library/pending")[0].body, { id: "cumbia-tranqui-03" });
  assert.equal(p.document.querySelector('[data-library-track="cumbia-tranqui-03"] .badge').textContent, "Pendiente");
  assert.equal(filterButton(p, "pending").textContent.trim(), "Pendientes (4)");
});
