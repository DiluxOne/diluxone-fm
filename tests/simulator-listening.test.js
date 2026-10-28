// Administración > Sala de escucha (simulator/listening.js): the tracks that played, newest first, paged, each with
// a player and how it was made.
const test = require("node:test");
const assert = require("node:assert/strict");
const sheets = require("../scene/sheet.js");
const { openSimulator, settle } = require("./helpers/simulator-page");

const SHEET = sheets.generate({ genre: "cumbia", vibe: "upbeat", bpm: 90, minutes: 3, seed: 3 });
const { title: _t, motif: _m, ...STYLE } = sheets.summary(SHEET);

function track(o = {}) {
  return {
    id: 7, at: Date.parse("2026-10-24T21:00:00-03:00"), time: "2026-10-24 21:00:00", number: 7, title: "Cumbia del muelle", genre: "cumbia", vibe: "upbeat", bpm: 92,
    profile: "gilda", source: "claude", engine: "api", model: "claude-sonnet-5-5",
    brief: { genre: "cumbia", vibe: "upbeat", bpm: 92, target_bars: 69, controls: { creativity: 0.5, repetition: 0.6 }, title_hint: "Cumbia del muelle" },
    round: 12, votes: { genre: { cumbia: 4, bossa: 1 }, vibe: { upbeat: 2 } }, costUsd: 0.0123, style: STYLE, rating: null, ratedAt: null,
    ...o,
  };
}
const TIMER = track({ id: 6, number: 6, title: "La marea sin apuro", source: "procedural", engine: null, model: null, round: null, votes: {}, profile: null, costUsd: 0, brief: { genre: "cumbia", vibe: "upbeat", bpm: 92, target_bars: 69 } });

function open({ items = [track(), TIMER], total = items.length, extra = {} } = {}) {
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "listening.js"],
    routes: {
      "GET /api/tracks": (url) => ({ items, total, page: Number(new URL(url, "http://x").searchParams.get("page")), pageSize: 20 }),
      "GET /api/tracks/7/sheet": SHEET,
      "GET /api/tracks/6/sheet": { title: "x" },
      ...extra,
    },
  });
  // The scene's engine, already loaded: a fake that records what it was asked to play.
  const played = [];
  const fakeMusic = { started: 0, music: [], async start() { this.started++; }, set(m) { this.music.push(m); }, playSheet(s) { played.push(s); } };
  const suspended = [];
  p.window.Tone = { getContext: () => ({ rawContext: { suspend: () => suspended.push(1) } }) };
  p.window.FM = { sheet: sheets, music: { create: () => fakeMusic } };
  const app = { state: { config: { catalog: { genreLabels: { cumbia: "Cumbia", bossa: "Bossa nova" }, vibeLabels: { upbeat: "arriba", chill: "tranqui" } } } } };
  p.window.FMListening.init(app);
  return { ...p, played, fakeMusic, suspended };
}
const rows = (p) => [...p.document.querySelectorAll("#listening-table tbody tr")];
const playButton = (row) => row.querySelector("[data-action='play']");

test("C1: the page lists the tracks newest first with every field and a player per row", async () => {
  const p = open();
  await p.window.FMListening.load(1);
  assert.equal(p.sent("GET", "/api/tracks").length, 1);
  assert.match(p.sent("GET", "/api/tracks")[0].url, /page=1&pageSize=20/);
  const [first, second] = rows(p);
  assert.equal(rows(p).length, 2);
  const text = first.textContent;
  for (const part of ["Cumbia del muelle", STYLE.key, STYLE.mode, STYLE.progression, "Cumbia · arriba", "92 bpm", "perfil: gilda", "Claude · API", "claude-sonnet-5-5", "69 compases", "creatividad 0.5", "repetición 0.6", "título sugerido: «Cumbia del muelle»", "ronda 12", "Cumbia 4 · Bossa nova 1", "arriba 2", "costo US$ 0,0123"]) {
    assert.ok(text.includes(part), `${part} in «${text}»`);
  }
  assert.ok(playButton(first));
  assert.match(second.textContent, /Generador procedural/);
  assert.match(second.textContent, /sin ronda \(temporizador\)/);
  const headers = [...p.document.querySelectorAll("#listening-table th")].map((th) => th.textContent);
  assert.deepEqual(headers, ["Tema", "Música", "Compositor", "Pedido al compositor", "Cuándo", "Votos", "Puntaje"]);
  assert.equal(p.$("listening-note").textContent, "Lo más nuevo primero.");
});

test("C1: titles and texts from the server are painted as text, never as markup", async () => {
  const p = open({ items: [track({ title: "<img src=x onerror=alert(1)>", profile: "<b>x</b>" })] });
  await p.window.FMListening.load(1);
  assert.equal(p.document.querySelector("#listening-table img"), null);
  assert.equal(p.document.querySelector("#listening-table b"), null);
  assert.match(rows(p)[0].textContent, /<img src=x/);
});

test("C1: paging asks for the next page", async () => {
  const p = open({ total: 45 });
  await p.window.FMListening.load(1);
  const next = [...p.document.querySelectorAll("#listening-table .pager button")].find((b) => b.textContent === "Siguiente");
  p.click(next);
  await settle();
  assert.match(p.sent("GET", "/api/tracks").at(-1).url, /page=2/);
});

test("C1: Escuchar plays the validated sheet with the scene's engine at the track's music; Parar stops it", async () => {
  const p = open();
  await p.window.FMListening.load(1);
  p.click(playButton(rows(p)[0]));
  await settle();
  assert.equal(p.played.length, 1, p.$("listening-now").textContent);
  assert.deepEqual(p.played[0], sheets.validate(SHEET, { genre: "cumbia", vibe: "upbeat", creativity: 1 }));
  assert.deepEqual({ ...p.fakeMusic.music.at(-1) }, { genre: "cumbia", vibe: "upbeat", bpm: 92 });
  assert.equal(p.fakeMusic.started, 1);
  assert.match(p.$("listening-now").textContent, /^Sonando: «Cumbia del muelle»/);
  assert.equal(p.$("listening-stop").hidden, false);
  assert.equal(playButton(rows(p)[0]).getAttribute("aria-pressed"), "true");
  assert.equal(playButton(rows(p)[0]).textContent, "■ Parar");
  p.click(p.$("listening-stop"));
  assert.equal(p.suspended.length, 1);
  assert.equal(p.$("listening-now").textContent, "");
  assert.equal(p.$("listening-stop").hidden, true);
  assert.equal(playButton(rows(p)[0]).getAttribute("aria-pressed"), "false");
  // The row's own button toggles too.
  p.click(playButton(rows(p)[0]));
  await settle();
  p.click(playButton(rows(p)[0]));
  assert.equal(p.suspended.length, 2);
});

test("C1: a sheet that does not validate is not played", async () => {
  const p = open();
  await p.window.FMListening.load(1);
  p.click(playButton(rows(p)[1]));
  await settle();
  assert.equal(p.played.length, 0);
  assert.match(p.$("listening-now").textContent, /No se pudo reproducir/);
});

test("C1: without the engine on the page, the player loads the scene's files from the control server", async () => {
  const p = open();
  p.window.FM = {};
  await p.window.FMListening.load(1);
  p.click(playButton(rows(p)[0]));
  await settle();
  const scripts = [...p.document.querySelectorAll("head script")].map((s) => s.getAttribute("src"));
  assert.deepEqual(scripts, ["scene/vendor/Tone.js"], "one at a time, in order");
  scripts.length && p.document.querySelector("head script").onerror();
  await settle();
  assert.match(p.$("listening-now").textContent, /No se pudo reproducir: vendor\/Tone.js/);
});

test("C1: an error loading the list says so", async () => {
  const p = open({ extra: { "GET /api/tracks": { status: 500, body: { error: "boom" } } } });
  await p.window.FMListening.load(1);
  assert.equal(p.$("listening-note").textContent, "No se pudo cargar: boom");
});

test("C2: five rating buttons per row; a click saves the rating and reloads; the pressed one clears it", async () => {
  let items = [track({ rating: 3 }), TIMER];
  const p = open({
    extra: {
      "GET /api/tracks": () => ({ items, total: items.length, page: 1, pageSize: 20 }),
      "POST /api/tracks/rate": (u, i, body) => {
        items = items.map((t) => (t.id === body.id ? { ...t, rating: body.rating } : t));
        return items.find((t) => t.id === body.id);
      },
    },
  });
  await p.window.FMListening.load(1);
  const buttons = () => [...rows(p)[0].querySelectorAll("[data-rating]")];
  assert.deepEqual(buttons().map((b) => b.textContent), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(buttons().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "true", "false", "false"]);
  assert.equal(rows(p)[0].querySelector(".rating").getAttribute("aria-label"), "Puntaje de «Cumbia del muelle»");
  p.click(buttons()[4]);
  await settle();
  assert.deepEqual(p.sent("POST", "/api/tracks/rate").map((c) => c.body), [{ id: 7, rating: 5 }]);
  assert.equal(p.sent("GET", "/api/tracks").length, 2, "reloaded");
  assert.equal(buttons()[4].getAttribute("aria-pressed"), "true");
  assert.equal(p.document.querySelector("#toasts .toast").textContent, "«Cumbia del muelle»: 5 de 5");
  p.click(buttons()[4]);
  await settle();
  assert.deepEqual(p.sent("POST", "/api/tracks/rate").at(-1).body, { id: 7, rating: null });
  assert.ok(buttons().every((b) => b.getAttribute("aria-pressed") === "false"));
});

test("C2: a refused rating does not reload the list", async () => {
  const p = open({ extra: { "POST /api/tracks/rate": { status: 400, body: { error: "rating: an integer from 1 to 5, or null" } } } });
  await p.window.FMListening.load(1);
  p.click(rows(p)[0].querySelector("[data-rating='2']"));
  await settle();
  assert.equal(p.sent("GET", "/api/tracks").length, 1);
  assert.match(p.document.querySelector("#toasts .toast").textContent, /No se pudo/);
});
