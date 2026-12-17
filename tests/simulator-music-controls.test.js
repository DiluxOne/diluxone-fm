const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const MUSIC = { creativity: 0.5, repetition: 0.4, complexity: 0.8, surprises: 0.1, trackMinutes: 4, composer: "claude", model: "sonnet", claudeOnlyWithChat: true, chatWindowMinutes: 15, composerTimeoutSeconds: 60 };
const CONFIG = {
  mode: "development",
  music: MUSIC,
  musicRanges: { creativity: [0, 1], repetition: [0, 1], complexity: [0, 1], surprises: [0, 1], trackMinutes: [1, 10], chatWindowMinutes: [1, 60] },
  catalog: { genreLabels: { cumbia: "Cumbia" }, vibeLabels: { calm: "tranquila" } },
  compositions: [],
};
const track = (n, over = {}) => ({ number: n, title: `Tema ${n}`, genre: "cumbia", vibe: "calm", at: Date.UTC(2026, 9, 20, 15, 0, n), source: "claude", usage: { inputTokens: 10, cacheCreationTokens: 20, cacheReadTokens: 30, outputTokens: 40, costUsd: 0.0123 }, ...over });

async function open(config = CONFIG, post = () => ({ ok: true })) {
  const p = openSimulator({ scripts: ["ui.js", "live-events.js", "music-controls.js"], routes: { "GET /api/config": config, "POST /api/music": (u, i, b) => post(b) } });
  await settle();
  return { ...p, events: p.sources()[0] };
}
const toastText = (p) => [...p.document.querySelectorAll("#toasts .toast")].map((t) => t.textContent);

test("production page draws no music controls and opens no stream", async () => {
  const p = await open({ ...CONFIG, mode: "production" });
  assert.equal(p.sources().length, 0);
  assert.equal(p.$("music-creativity").min, "");
});

test("development page: ranges, values and their plain-words description come from the config", async () => {
  const p = await open();
  assert.equal(p.$("music-trackMinutes").min, "1");
  assert.equal(p.$("music-trackMinutes").max, "10");
  assert.equal(p.$("music-chat-window").max, "60");
  assert.equal(p.$("music-creativity").value, "0.5");
  const out = (key) => p.$(`music-${key}`).parentElement.querySelector("output").textContent;
  assert.equal(out("creativity"), "con ideas");
  assert.equal(out("repetition"), "40%");
  assert.equal(out("complexity"), "acordes extendidos y síncopas");
  assert.equal(out("surprises"), "casi nunca");
  assert.equal(out("trackMinutes"), "4 min");
  assert.equal(p.$("music-composer").value, "claude");
  assert.equal(p.$("music-model").value, "sonnet");
  assert.equal(p.$("music-only-chat").checked, true);
  assert.equal(p.$("music-chat-window").value, "15");
  assert.match(p.$("music-status").textContent, /cada 4 min/);
  assert.match(p.$("music-only-chat").parentElement.textContent, /últimos 15 min/);
});

test("each control posts its own setting (the slider's label follows while dragging)", async () => {
  const p = await open();
  const bodies = () => p.sent("POST", "/api/music").map((c) => c.body);
  p.type(p.$("music-creativity"), "0.1");
  assert.equal(p.$("music-creativity").parentElement.querySelector("output").textContent, "clásica");
  assert.equal(bodies().length, 0, "dragging does not post");
  p.fire(p.$("music-creativity"), "change");
  p.type(p.$("music-repetition"), "0.7", "change");
  p.type(p.$("music-complexity"), "0.2", "change");
  p.type(p.$("music-surprises"), "0.9", "change");
  p.type(p.$("music-trackMinutes"), "2.5", "change");
  p.type(p.$("music-composer"), "procedural", "change");
  p.type(p.$("music-model"), "haiku", "change");
  p.$("music-only-chat").checked = false;
  p.fire(p.$("music-only-chat"), "change");
  p.type(p.$("music-chat-window"), "30", "change");
  assert.deepEqual(bodies(), [
    { creativity: 0.1 }, { repetition: 0.7 }, { complexity: 0.2 }, { surprises: 0.9 }, { trackMinutes: 2.5 },
    { composer: "procedural" }, { model: "haiku" }, { claudeOnlyWithChat: false }, { chatWindowMinutes: 30 },
  ]);
});

test("live settings refresh the controls, except the one being touched", async () => {
  const p = await open();
  p.reveal(p.$("music-chat-window")).focus();
  p.events.emit("state", { music: { ...MUSIC, creativity: 0.9, chatWindowMinutes: 5, composer: "procedural", claudeOnlyWithChat: false } });
  assert.equal(p.$("music-creativity").value, "0.9");
  assert.equal(p.$("music-creativity").parentElement.querySelector("output").textContent, "experimental");
  assert.equal(p.$("music-composer").value, "procedural");
  assert.equal(p.$("music-only-chat").checked, false);
  assert.equal(p.$("music-chat-window").value, "15", "focused: left alone");
  assert.match(p.$("music-only-chat").parentElement.textContent, /últimos 5 min/);
  p.events.emit("state", {}); // a state without music changes nothing
  assert.equal(p.$("music-creativity").value, "0.9");
});

test("Componer: the button is busy and counts up, says what is coming, and frees up when the scene starts the track", async () => {
  const p = await open();
  const button = p.$("music-compose");
  assert.equal(button.textContent, "Componer tema nuevo ahora");
  p.click(button);
  assert.deepEqual(p.sent("POST", "/api/music").map((c) => c.body), [{ compose: true }]);
  assert.equal(button.disabled, true);
  assert.match(button.textContent, /Componiendo con el generador… 0 s/);
  assert.equal(p.$("music-status").textContent, "Pidiendo un tema nuevo…");
  p.timers.tick(3000);
  assert.match(button.textContent, /… 3 s/);

  p.events.emit("composing", { at: Date.now(), claude: true, music: { genre: "cumbia", vibe: "calm" } });
  assert.match(button.textContent, /Componiendo con Claude/);
  assert.equal(p.$("music-status").textContent, "Componiendo Cumbia tranquila con Claude · creatividad con ideas, complejidad acordes extendidos y síncopas, sorpresas casi nunca.");

  p.events.emit("composition", track(7, { instrument: null, summary: { key: "Am", mode: "menor", sections: "A B A", chords: "Am F", instruments: { comp: "guitarra", lead: "flauta", bass: "bajo" } } }));
  assert.match(button.textContent, /Entrando en la escena/);
  assert.equal(p.$("music-status").textContent, "Tema 7 listo: entra en el próximo compás.");
  const row = [...p.$("music-compose").closest(".grid-2").parentElement.querySelectorAll("tbody td")].map((td) => td.textContent);
  assert.deepEqual([row[1], row[2], row[3], row[4], row[5], row[6]], ["7 «Tema 7»", "Cumbia tranquila", "Claude", "100", "0.0123", "—"]);

  p.events.emit("track_result", { number: 7, started: true, at: p.window.Date.now(), text: "Empezó el tema 7" });
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, "Componer tema nuevo ahora");
  assert.match(p.$("music-status").textContent, /cada 4 min/);
  assert.match(p.$("music-playing").textContent, /Sonando ahora: Tema 7 «Tema 7» \(Cumbia tranquila\) · empezó hace 0 s/);
  assert.equal(p.$("music-sheet").open, true);
  assert.equal(p.$("music-sheet").querySelector("pre").textContent, "«Tema 7» · Cumbia tranquila · Am menor\nInstrumentos: acompaña guitarra, melodía flauta, bajo bajo\nForma: A B A\nAcordes (primera parte): Am F");
  assert.equal(p.$("music-compose").closest(".grid-2").parentElement.querySelectorAll("tbody td")[6].textContent, "empezó");
  p.timers.tick(5000); // the "now playing" refresh (every 5 s from load) re-reads the age: it started at 3 s, it is 5 s now
  assert.match(p.$("music-playing").textContent, /hace 2 s/);
});

test("a request that fails, or a scene that never answers, toasts the reason and frees the button", async () => {
  let fail = true;
  const p = await open(CONFIG, () => { if (fail) throw new Error("down"); return { ok: true }; });
  p.click(p.$("music-compose"));
  await settle();
  assert.equal(p.$("music-compose").disabled, false);
  assert.deepEqual(toastText(p), ["No se pudo pedir el tema nuevo"]);

  fail = false;
  p.click(p.$("music-compose"));
  await settle();
  assert.equal(p.$("music-compose").disabled, true);
  p.timers.tick(89_000);
  assert.equal(p.$("music-compose").disabled, true);
  p.timers.tick(2000); // 60 s composer timeout + 30 s
  assert.equal(p.$("music-compose").disabled, false);
  assert.match(toastText(p).at(-1), /La escena no confirmó el tema nuevo/);
});

test("the last tracks table: newest first, five at most, tokens and cost, how each ended and the generator fallback reason", async () => {
  const p = await open({ ...CONFIG, compositions: [1, 2, 3, 4, 5, 6].map((n) => track(n)) });
  const rows = () => [...p.$("music-compose").closest(".grid-2").parentElement.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent));
  assert.deepEqual(rows().map((r) => r[1]), ["6 «Tema 6»", "5 «Tema 5»", "4 «Tema 4»", "3 «Tema 3»", "2 «Tema 2»"]);
  p.events.emit("composition", track(7, { source: "procedural", error: "timeout", usage: null }));
  assert.match(toastText(p)[0], /Claude no pudo componer \(timeout\): suena el generador/);
  assert.equal(rows()[0][3], "generador (Claude: timeout)");
  assert.equal(rows()[0][4], "—");
  p.events.emit("composition", track(8, { source: "procedural" }));
  assert.equal(rows()[0][3], "generador");
  p.events.emit("composition", track(8, { source: "claude" })); // the same number replaces it
  assert.equal(rows().filter((r) => r[1].startsWith("8")).length, 1);
  p.events.emit("track_result", { number: 8, started: false, at: Date.now(), text: "se descartó" });
  assert.equal(rows()[0][6], "descartado");
  assert.equal(p.$("music-compose").closest(".grid-2").parentElement.querySelector("tbody tr td:last-child").title, "se descartó");
  assert.equal(p.$("music-playing").textContent, "");
});

test("a track result for another number does not free a busy button, and a track still composing at load keeps it busy", async () => {
  const p = await open({ ...CONFIG, composing: { at: Date.now(), claude: false, music: { genre: "cumbia", vibe: "calm" } }, compositions: [track(1, { started: true, startedAt: Date.now() })] });
  assert.equal(p.$("music-compose").disabled, true);
  assert.match(p.$("music-status").textContent, /Componiendo Cumbia tranquila con el generador/);
  assert.equal(p.$("music-sheet").querySelector("pre").textContent, "", "no summary: the sheet stays empty");
  p.events.emit("composition", track(2));
  p.events.emit("track_result", { number: 1, started: true, at: Date.now(), text: "" });
  assert.equal(p.$("music-compose").disabled, true, "track 2 is the one coming");
  p.events.emit("track_result", { number: 2, started: false, at: Date.now(), text: "" });
  assert.equal(p.$("music-compose").disabled, false);
  p.events.emit("track_result", { number: 99, started: true, at: Date.now(), text: "" }); // unknown track: nothing to update
});
