// The public page (#331): site/public/site.js run in jsdom on site/public/index.html, as a browser runs it, with a
// fake WebSocket the test drives. A pass with no Claude call says it was resolved by code alone at zero cost, and
// every other message of the feed lands in its panel, painted with textContent.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");
const AT = Date.UTC(2026, 11, 6, 15, 30); // 12:30 in Argentina

function open() {
  const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
  const dom = new JSDOM(html, { url: "https://radio.example/", runScripts: "outside-only" });
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    emit(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }
  }
  dom.window.WebSocket = FakeWebSocket;
  const timers = [];
  dom.window.setTimeout = (fn, ms) => (timers.push({ fn, ms }), timers.length);
  dom.window.setInterval = () => 0; // the live numbers' freshness timer (#477), driven by tests/site-stats.test.js
  for (const script of ["group-log.js"]) vm.runInContext(fs.readFileSync(path.join(DIR, script), "utf8"), dom.getInternalVMContext(), { filename: path.join(DIR, script) });
  const filename = path.join(DIR, "site.js");
  vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  const text = (id) => dom.window.document.getElementById(id).textContent;
  return { dom, sockets, timers, text, window: dom.window, document: dom.window.document };
}

const PASS = {
  pass: 12, skipped: null, messages: 6, accepted: 4, dropped: 1, greetings: 1, byCode: 4, toClaude: 0, called: false, capped: false, fallback: false,
  changes: [{ field: "scene.waves", value: "up", label: "más olas", votes: 3 }],
  decision: { waves: 0.7, estelita: "chasing_foam", genre: "cumbia", style: null, vibe: "upbeat", bpm: 100 },
  brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
};
const VOTE = { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }, { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] }] };
const DAILY = { date: "2026-12-06", passes: 40, genres: { cumbia: 9, "cumbia/villera": 2 }, vibes: { night: 3 }, genreMinutes: { bossa: 120 }, blocked: { link: 2, injection: 1, impersonation: 0, abuse: 1 }, tokens: { input: 12000, output: 800 }, costUsd: 0.12 };
const msg = (type, data, at = AT) => ({ v: 1, type, at, data });

test("a pass with no Claude call says it was resolved by code alone, at zero cost (C4)", () => {
  const p = open();
  assert.equal(p.sockets.length, 1, "it listens on the site's socket");
  assert.equal(p.sockets[0].url, "wss://radio.example/live");
  p.sockets[0].onopen();
  p.sockets[0].emit(msg("pass", PASS));
  const panel = p.text("passes");
  assert.match(panel, /Cómo piensa/);
  assert.match(panel, /Resuelto solo por código/);
  assert.match(panel, /US\$ 0(?![,.\d])/);
  assert.match(panel, /contado por código: 4 · leído por Claude: 0/);
  assert.match(panel, /12:30/);
  assert.match(panel, /Olas: más olas \(3\)/);
  assert.match(p.text("live-status"), /En vivo/);
});

test("a pass Claude read shows its latency, tokens and cost; a skipped one says why (C4)", () => {
  const p = open();
  const ws = p.sockets[0];
  ws.emit(msg("pass", { ...PASS, toClaude: 2, byCode: 2, called: true, brainMs: 1834, tokens: { input: 1000, output: 200 }, costUsd: 0.0042, changes: [] }, AT + 1));
  ws.emit(msg("pass", { ...PASS, skipped: "no-requests", messages: 0, accepted: 0, byCode: 0, changes: [], decision: null }, AT + 2));
  const panel = p.text("passes");
  assert.match(panel, /leído por Claude: 2/);
  assert.match(panel, /Claude: 1\.834 ms · 1\.200 tokens · US\$ 0,0042/);
  assert.match(panel, /Sin pedidos en el chat/);
  assert.match(panel, /Sigue igual: olas 70 %, Estelita corriendo la espuma/);
  for (let i = 0; i < 12; i++) ws.emit(msg("pass", PASS, AT + 10 + i));
  assert.equal(p.document.querySelectorAll("#passes-body li").length, 10, "the last 10");
});

test("every other message lands in its panel: vote, block, blocked, spend, brain, weather, daily, state (C4)", () => {
  const p = open();
  const ws = p.sockets[0];
  assert.match(p.text("vote"), /Todavía no llegó la votación/);
  ws.emit(msg("vote", VOTE));
  assert.match(p.text("vote"), /Género/);
  assert.match(p.text("vote"), /Al aire: bossa/);
  assert.match(p.text("vote"), /cumbia villera5 votos/);
  assert.match(p.text("vote"), /Sin votos todavía/);

  ws.emit(msg("block", { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 }));
  assert.match(p.text("block"), /Bloque 4: cumbia villera · de noche · 96 bpm/);
  assert.match(p.text("block"), /Tema 31, compuesto por Claude/);

  ws.emit(msg("blocked", { kinds: { link: 2, injection: 1, impersonation: 0, abuse: 0 } }));
  ws.emit(msg("blocked", { kinds: { link: 1, injection: 0, impersonation: 1, abuse: 3 } }));
  assert.match(p.text("blocked"), /Links3/);
  assert.match(p.text("blocked"), /Intentos de manipular a la IA1/);
  assert.match(p.text("blocked"), /Nombres que imitan a la radio1/);
  assert.match(p.text("blocked"), /Agresiones3/);

  ws.emit(msg("spend", { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 }));
  assert.match(p.text("spend"), /Hoy: US\$ 0,50 de US\$ 2,00/);
  assert.match(p.text("spend"), /Este mes: US\$ 7,25 de US\$ 30,00/);
  assert.equal(p.document.querySelectorAll("#spend progress").length, 2);

  ws.emit(msg("brain", { status: "off", reason: "budget" }));
  assert.match(p.text("spend"), /Claude apagado \(por tope de gasto\)/);
  ws.emit(msg("brain", { status: "on", reason: null }));
  assert.match(p.text("spend"), /Claude encendido/);

  ws.emit(msg("weather", { temperature: 11.5, description: "nublado", precipitation: 0.4, timeOfDay: "dusk" }));
  assert.match(p.text("weather-body"), /11,5 °C · nublado · 0,4 mm · atardecer/);
  assert.match(p.text("weather-body"), /Clima: Open-Meteo\.com/);

  ws.emit(msg("daily", DAILY));
  ws.emit(msg("daily", { ...DAILY, date: "2026-12-05", passes: 70 }));
  const daily = p.text("daily");
  assert.match(daily, /Hoy/);
  assert.match(daily, /2026-12-05/);
  assert.match(daily, /cumbia 9, cumbia villera 2/);
  assert.match(daily, /de noche 3/);
  assert.match(daily, /bossa nova 120/);
  assert.match(daily, /12\.800/);
  assert.match(daily, /US\$ 0,12/);
  assert.equal(p.document.querySelectorAll("#daily tbody tr").length, 2);

  // A state snapshot from the radio replaces the 24 h count and fills what was missing.
  ws.emit(msg("state", { vote: null, passes: [{ at: AT - 60_000, pass: PASS }], block: { number: 5, genre: "jazz", style: null, vibe: "chill", bpm: 80, composedBy: null, track: null }, blocked24h: { link: 9, injection: 0, impersonation: 0, abuse: 0 }, spend: null, brain: { status: "autopilot", reason: "failure" }, weather: null, daily: null }));
  assert.match(p.text("block"), /Bloque 5: jazz · tranqui · 80 bpm/);
  assert.doesNotMatch(p.text("block"), /Tema/);
  assert.match(p.text("blocked"), /Links9/);
  assert.match(p.text("spend"), /piloto automático \(falló y la radio sigue sola\)/);
  assert.match(p.text("passes"), /Resuelto solo por código/);
  assert.match(p.text("vote"), /cumbia villera/, "a state without a vote keeps the last one");
});

test("a page that connects gets the snapshot; a dropped socket reconnects (C4)", () => {
  const p = open();
  p.sockets[0].emit({ v: 1, type: "snapshot", data: { vote: VOTE, passes: [{ at: AT, pass: PASS }], block: null, blocked24h: { link: 1, injection: 0, impersonation: 0, abuse: 0 }, spend: null, brain: null, weather: null, today: DAILY, days: [DAILY], updatedAt: AT } });
  assert.match(p.text("vote"), /cumbia villera/);
  assert.match(p.text("passes"), /Resuelto solo por código · US\$ 0/);
  assert.match(p.text("daily"), /Hoy/);
  assert.match(p.text("blocked"), /Links1/);
  p.sockets[0].onmessage({ data: "not json" });
  p.sockets[0].emit({ v: 1, type: "unknown", data: {} });
  p.sockets[0].onclose();
  assert.match(p.text("live-status"), /Reconectando/);
  assert.equal(p.timers.at(-1).ms, 1000);
  p.timers.at(-1).fn();
  assert.equal(p.sockets.length, 2);
  p.sockets[1].onclose();
  assert.equal(p.timers.at(-1).ms, 2000, "a little longer each time");
});

test("strings are painted as text, never as markup; the script never uses innerHTML (C4)", () => {
  const p = open();
  p.window.FMSite.apply(msg("vote", { fields: [{ field: "music.genre", onAir: { value: "x", label: "<img src=x onerror=alert(1)>" }, values: [{ value: "y", label: "<b>hola</b>", count: 1 }] }] }));
  assert.equal(p.document.querySelectorAll("#vote img, #vote b").length, 0);
  assert.match(p.text("vote"), /<img src=x/);
  const source = fs.readFileSync(path.join(DIR, "site.js"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.equal(p.window.FMSite.usd(0), "US$ 0");
  assert.equal(p.window.FMSite.usd(1.5), "US$ 1,50");
});

test("the page has the AI disclosure, the YouTube slot, every panel and the how-it-works text (C4)", () => {
  const p = open();
  const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
  assert.match(html, /<!--youtube-->/);
  assert.match(p.document.body.textContent, /radio con IA/);
  for (const title of ["Votación", "Cómo piensa", "Bloque y tema", "Ataques bloqueados (24 h)", "Gasto vs. topes", "Cómo funciona", "Totales del día"]) {
    assert.ok([...p.document.querySelectorAll("h2")].some((h) => h.textContent === title), title);
  }
  assert.match(p.text("how"), /no se llama a nadie y no cuesta nada/);
  assert.doesNotMatch(html, /<script>|\son[a-z]+=/i, "no inline script or handler");
});

test("the beach log paints each line with its time in Argentina, newest first, as text (#332)", () => {
  const p = open();
  assert.match(p.text("beach"), /Todavía no pasó nada en la playa/);
  const [ws] = p.sockets;
  ws.emit(msg("snapshot", { beach: [{ at: AT, kind: "fisherman", text: "Llega un pescador al muelle" }] }));
  ws.emit(msg("beach", { kind: "bark", text: "Estelita ladró" }, AT + 60_000));
  const items = [...p.document.querySelectorAll("#beach-body li")].map((li) => li.textContent);
  assert.deepEqual(items, ["12:31 Estelita ladró", "12:30 Llega un pescador al muelle"]);
});

test("C3: repeated beach events show as one grouped line, as the control center groups them (#332)", () => {
  const p = open();
  const [ws] = p.sockets;
  ws.emit(msg("beach", { kind: "fisherman", text: "Llega un pescador al muelle" }, AT));
  for (let i = 0; i < 20; i++) ws.emit(msg("beach", { kind: "person", text: i % 2 ? "Pasa alguien caminando →" : "← Pasa alguien corriendo" }, AT + 60_000 + i * 500));
  const items = [...p.document.querySelectorAll("#beach-body li")].map((li) => li.textContent);
  assert.deepEqual(items, ["12:31 Pasaron varias personas ×20", "12:30 Llega un pescador al muelle"]);
});

test("C3: each cell of the daily table carries its column's name in data-label, for the stacked rows on a phone (#477)", () => {
  const p = open();
  p.sockets[0].emit(msg("daily", DAILY));
  const cells = [...p.document.querySelectorAll("#daily tbody td")];
  assert.deepEqual(cells.map((td) => td.dataset.label), ["Día", "Pasadas", "Pedidos por género", "Pedidos por onda", "Minutos por género", "Ataques", "Tokens", "Costo"]);
});
