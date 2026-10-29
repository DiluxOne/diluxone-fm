// Administración > Sala de escucha (simulator/listening.js) in the real control-center page: the tracks table with
// its metadata, paging, and the player (the scene's music engine, faked here: jsdom plays no audio).
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const catalog = { genreLabels: { cumbia: "Cumbia", lofi: "Lo-fi" }, vibeLabels: { upbeat: "Arriba", night: "De noche" } };
const SHEET = { title: "Cumbia del muelle", genre: "cumbia", vibe: "upbeat", key: "A", mode: "minor" };
const row = (over = {}) => ({
  id: 7, at: Date.parse("2026-10-24T21:00:00-03:00"), number: 3, title: "Cumbia del muelle", genre: "cumbia", vibe: "upbeat", bpm: 94,
  profile: "andres_calamaro", source: "claude", engine: "api", model: "claude-haiku-4-5",
  brief: { genre: "cumbia", vibe: "upbeat", bpm: 94, target_bars: 117, controls: { creativity: 0.55 }, title_hint: "Cumbia <b>del</b> muelle" },
  round: 12, votes: { genre: { cumbia: 4, lofi: 1 }, vibe: { upbeat: 3 } }, costUsd: 0.0042,
  style: { key: "A", mode: "minor", progression: "Am Dm E7 Am", grooves: [0, 2], instruments: { comp: "guitar", lead: "accordion", bass: "electric" } },
  rating: null, ratedAt: null, ...over,
});

function open({ items = [row()], total = items.length, sheet = SHEET } = {}) {
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "listening.js"],
    routes: {
      "GET /api/tracks": (url) => ({ page: Number(new URL(url, "http://x").searchParams.get("page")), pageSize: 25, total, items }),
      "GET /api/tracks/7/sheet": sheet,
      "GET /api/tracks/8/sheet": sheet,
    },
  });
  // The scene's engine, as the scripts the page loads would leave it on window.FM (and Tone on window).
  const played = [];
  const audio = { suspended: 0 };
  const engine = { set: (m) => played.push(["set", m]), start: async () => played.push(["start"]), playSheet: (s, onStart) => (played.push(["play", s.title]), onStart()) };
  p.window.FM = { music: { create: () => engine }, sheet: { validate: (raw, ctx) => (raw.title === "bad" ? null : { ...raw, ctx }) } };
  p.window.Tone = { getContext: () => ({ rawContext: { suspend: () => audio.suspended++ } }) };
  p.window.FMListening.init({ state: { config: { catalog } } });
  return { ...p, played, audio };
}
const cells = (p) => [...p.$("listen-table").querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent));

test("the Sala de escucha lists the tracks with their metadata, newest first as the server sends them (C1)", async () => {
  const p = open({ items: [row(), row({ id: 8, title: "Lo-fi de noche", genre: "lofi", vibe: "night", round: null, votes: { genre: {}, vibe: {} }, source: "procedural", engine: null, model: null, profile: null, costUsd: 0 })] });
  await p.window.FMListening.load(1);
  await settle();
  assert.equal(p.sent("GET", "/api/tracks").length, 1);
  const heads = [...p.$("listen-table").querySelectorAll("thead th")].map((th) => th.textContent);
  assert.deepEqual(heads, ["Fecha y hora", "Tema", "Música", "Origen", "Compuso", "Pedido al compositor", "Costo", "Escuchar", "Calificación"]);
  const [first, second] = cells(p);
  assert.match(first[1], /Cumbia del muelle/);
  assert.match(first[1], /A minor · Am Dm E7 Am/);
  assert.match(first[1], /guitar · accordion · electric · grooves 0, 2/);
  assert.match(first[2], /Cumbia · Arriba/);
  assert.match(first[2], /94 bpm/);
  assert.match(first[2], /perfil: andres_calamaro/);
  assert.match(first[3], /Ronda 12/);
  assert.match(first[3], /votos: Cumbia 4 · Lo-fi 1 · Arriba 3/);
  assert.match(first[4], /Claude/);
  assert.match(first[4], /api · claude-haiku-4-5/);
  assert.match(first[5], /117 compases · creatividad 0.55/);
  // Text from the brain goes in as text, never as HTML.
  assert.match(first[5], /título sugerido: Cumbia <b>del<\/b> muelle/);
  assert.equal(p.$("listen-table").querySelector("tbody b + small b"), null);
  assert.match(first[6], /US\$ 0,0042/);
  assert.match(second[2], /Lo-fi · De noche/);
  assert.match(second[3], /Automático/);
  assert.match(second[4], /Generador/);
  assert.match(p.$("listen-note").textContent, /2 temas, lo más nuevo primero/);
});

test("the table pages through the tracks (C1)", async () => {
  const p = open({ items: Array.from({ length: 25 }, (_, i) => row({ id: 100 + i })), total: 60 });
  await p.window.FMListening.load(1);
  await settle();
  assert.match(p.$("listen-table").querySelector(".pager").textContent, /1–25 de 60.*Página 1 de 3/);
  p.click([...p.$("listen-table").querySelectorAll(".pager button")].find((b) => b.textContent === "Siguiente"));
  await settle();
  assert.match(p.sent("GET", "/api/tracks").at(-1).url, /page=2/);
});

test("Escuchar plays the stored sheet through validation with the scene's engine; Detener stops it (C1)", async () => {
  const p = open();
  await p.window.FMListening.load(1);
  await settle();
  const button = () => p.$("listen-table").querySelector("button[data-track='7']");
  assert.equal(button().getAttribute("aria-label"), 'Escuchar "Cumbia del muelle"');
  p.click(button());
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.played)), [["set", { genre: "cumbia", vibe: "upbeat", bpm: 94 }], ["start"], ["play", "Cumbia del muelle"]]);
  assert.equal(button().textContent, "Detener");
  assert.equal(button().getAttribute("aria-label"), 'Detener "Cumbia del muelle"');
  assert.match(p.$("listen-table").textContent, /Sonando/);
  // A reload of the table keeps it shown as playing.
  await p.window.FMListening.load(1);
  await settle();
  assert.equal(button().textContent, "Detener");
  p.click(button());
  assert.equal(p.audio.suspended, 1);
  assert.equal(button().textContent, "Escuchar");
  assert.doesNotMatch(p.$("listen-table").textContent, /Sonando/);
});

test("a sheet that does not validate is never played, and the row says so", async () => {
  const p = open({ sheet: { ...SHEET, title: "bad" } });
  await p.window.FMListening.load(1);
  await settle();
  p.click(p.$("listen-table").querySelector("button[data-track='7']"));
  await settle();
  assert.equal(p.played.some((x) => x[0] === "play"), false);
  assert.match(p.$("listen-table").textContent, /No se pudo: la partitura no se puede tocar/);
});

test("a failed list load says so", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "listening.js"], routes: { "GET /api/tracks": { status: 500, body: { error: "boom" } } } });
  p.window.FMListening.init({ state: { config: { catalog } } });
  await p.window.FMListening.load(1);
  assert.match(p.$("listen-note").textContent, /No se pudo cargar: boom/);
});

test("without the engine on the page, the first click loads the scene's scripts in order", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "listening.js"], routes: { "GET /api/tracks": { page: 1, pageSize: 25, total: 1, items: [row()] }, "GET /api/tracks/7/sheet": SHEET } });
  p.window.FMListening.init({ state: { config: { catalog } } });
  await p.window.FMListening.load(1);
  p.click(p.$("listen-table").querySelector("button[data-track='7']"));
  await settle();
  const scripts = () => [...p.document.head.querySelectorAll("script")].map((s) => s.getAttribute("src"));
  assert.deepEqual(scripts(), ["/scene/Tone.js"], "one at a time");
  // jsdom loads none of them: each one's load event lets the next one in.
  const order = ["/scene/Tone.js", "/scene/genre-data.js", "/scene/genres.js", "/scene/catalog.js", "/scene/sheet.js", "/samples/samples.js", "/scene/instruments.js", "/scene/multisample.js", "/scene/music.js"];
  for (let i = 0; i < order.length; i++) {
    assert.equal(scripts()[i], order[i]);
    if (i === order.length - 1) {
      p.window.FM = { music: { create: () => ({ set() {}, start: async () => {}, playSheet: (s, onStart) => onStart() }) }, sheet: { validate: (raw) => raw } };
    }
    p.document.head.querySelectorAll("script")[i].dispatchEvent(new p.window.Event("load"));
    await settle();
  }
  assert.match(p.$("listen-table").textContent, /Sonando/);
  // A script that fails to load: the row says so, and the next click tries again.
  const q = openSimulator({ scripts: ["ui.js", "api.js", "listening.js"], routes: { "GET /api/tracks": { page: 1, pageSize: 25, total: 1, items: [row()] }, "GET /api/tracks/7/sheet": SHEET } });
  q.window.FMListening.init({ state: { config: { catalog } } });
  await q.window.FMListening.load(1);
  q.click(q.$("listen-table").querySelector("button[data-track='7']"));
  await settle();
  q.document.head.querySelector("script").dispatchEvent(new q.window.Event("error"));
  await settle();
  assert.match(q.$("listen-table").textContent, /No se pudo: no se pudo cargar \/scene\/Tone.js/);
  q.click(q.$("listen-table").querySelector("button[data-track='7']"));
  await settle();
  assert.equal(q.document.head.querySelectorAll("script").length, 2);
});

test("the five rating buttons save the rating, show it pressed, and pressing it again clears it (C2)", async () => {
  const p = open({ items: [row({ rating: 2 })] });
  const saved = [];
  p.window.fetch = ((original) => async (url, init = {}) => {
    if (url === "/api/tracks/rate") {
      const body = JSON.parse(init.body);
      saved.push(body);
      if (body.rating === 4) return { ok: false, status: 400, json: async () => ({ error: "rating: an integer from 1 to 5, or null" }) };
      return { ok: true, status: 200, json: async () => row({ rating: body.rating }) };
    }
    return original(url, init);
  })(p.window.fetch);
  await p.window.FMListening.load(1);
  await settle();
  const group = p.$("listen-table").querySelector('[role="group"]');
  assert.equal(group.getAttribute("aria-label"), 'Calificación de "Cumbia del muelle"');
  const buttons = () => [...group.querySelectorAll("button")];
  assert.deepEqual(buttons().map((b) => b.textContent), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(buttons().map((b) => b.getAttribute("aria-pressed")), ["false", "true", "false", "false", "false"]);
  p.click(buttons()[4]);
  await settle();
  assert.deepEqual(saved.at(-1), { id: 7, rating: 5 });
  assert.deepEqual(buttons().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "false", "false", "true"]);
  assert.match(p.$("toasts").textContent, /"Cumbia del muelle": 5 de 5/);
  p.click(buttons()[4]);
  await settle();
  assert.deepEqual(saved.at(-1), { id: 7, rating: null });
  assert.deepEqual(buttons().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "false", "false", "false"]);
  assert.match(p.$("toasts").textContent, /Sin calificación/);
  // Refused by the server: nothing changes on the page, and the toast says why.
  p.click(buttons()[3]);
  await settle();
  assert.deepEqual(buttons().map((b) => b.getAttribute("aria-pressed")), ["false", "false", "false", "false", "false"]);
  assert.match(p.$("toasts").textContent, /No se pudo: rating/);
});
