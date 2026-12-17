// The public page's last 7 days (#491): site/public/index.html with stats.js, site.js and tabs.js run in jsdom, as a
// browser runs them, fed a fixed snapshot with 7 days of daily totals over the fake WebSocket. "Hoy" shows today's
// totals and under them five bar charts drawn by the page itself, one bar per day or per genre, each with its value as
// text. e2e/site-stats.spec.ts and e2e/site-layout.spec.ts drive the same in Chromium.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");
const AT = Date.UTC(2026, 11, 7, 15, 30);

function open(url = "https://radio.example/#today") {
  const dom = new JSDOM(fs.readFileSync(path.join(DIR, "index.html"), "utf8"), { url, runScripts: "outside-only", pretendToBeVisual: true });
  const sockets = [];
  dom.window.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    emit(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }
  };
  dom.window.setTimeout = () => 0;
  dom.window.setInterval = () => 0;
  dom.window.Element.prototype.scrollIntoView = () => {};
  const scripts = ["group-log.js", "stats.js", "site.js", "tabs.js"].filter((f) => fs.existsSync(path.join(DIR, f)));
  for (const script of scripts) {
    const filename = path.join(DIR, script);
    vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  }
  const document = dom.window.document;
  const chart = (title) => [...document.querySelectorAll("#history figure")].find((f) => f.querySelector("figcaption").textContent.trim() === title);
  const bars = (title) => [...chart(title).querySelectorAll(".hbar")];
  return { dom, window: dom.window, document, ws: () => sockets[0], chart, bars };
}

const kinds = (link, injection, impersonation, abuse) => ({ link, injection, impersonation, abuse });
// 7 days of daily totals, newest first, as the site keeps them (site/state.mjs). Sums over the week: minutes cumbia
// 300, cumbia/villera 120, jazz 60 (480 in all); votes cumbia 14, rock 6, jazz 2.
const DAYS = [
  { date: "2026-12-07", passes: 40, genres: { cumbia: 4, rock: 2 }, vibes: { night: 3 }, genreMinutes: { cumbia: 60, jazz: 60 }, blocked: kinds(2, 1, 0, 1), tokens: { input: 12000, output: 800 }, costUsd: 0.12 },
  { date: "2026-12-06", passes: 70, genres: { cumbia: 5 }, vibes: {}, genreMinutes: { cumbia: 60 }, blocked: kinds(0, 0, 0, 0), tokens: { input: 20000, output: 1500 }, costUsd: 0.31 },
  { date: "2026-12-05", passes: 12, genres: { rock: 4 }, vibes: {}, genreMinutes: { cumbia: 60 }, blocked: kinds(0, 3, 0, 0), tokens: { input: 0, output: 0 }, costUsd: 0 },
  { date: "2026-12-04", passes: 30, genres: { cumbia: 5, jazz: 2 }, vibes: {}, genreMinutes: { "cumbia/villera": 120 }, blocked: kinds(1, 0, 0, 0), tokens: { input: 5000, output: 400 }, costUsd: 0.05 },
  { date: "2026-12-03", passes: 25, genres: {}, vibes: {}, genreMinutes: { cumbia: 60 }, blocked: kinds(0, 0, 1, 0), tokens: { input: 3000, output: 200 }, costUsd: 0.02 },
  { date: "2026-12-02", passes: 18, genres: {}, vibes: {}, genreMinutes: { cumbia: 60 }, blocked: kinds(0, 0, 0, 0), tokens: { input: 1000, output: 100 }, costUsd: 0.01 },
  { date: "2026-12-01", passes: 50, genres: {}, vibes: {}, genreMinutes: {}, blocked: kinds(0, 0, 0, 2), tokens: { input: 30000, output: 2500 }, costUsd: 0.4 },
];
const SPEND = { todayUsd: 0.12, monthUsd: 0.91, dailyCapUsd: 2, monthlyCapUsd: 30 };
const PASS = { pass: 1, skipped: null, messages: 4, accepted: 3, dropped: 0, greetings: 0, byCode: 3, toClaude: 0, called: false, capped: false, fallback: false, changes: [], decision: null, brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0 };

function snapshot(extra = {}) {
  return { v: 1, type: "snapshot", data: { vote: null, block: null, spend: SPEND, brain: null, weather: null, blocked24h: kinds(0, 0, 0, 0), passes: [], today: DAYS[0], days: DAYS, beach: [], updatedAt: AT, ...extra } };
}

const TITLES = ["Minutos al aire por género", "Géneros pedidos por el chat", "Pasadas por día", "Costo de Claude por día (tope diario)", "Ataques bloqueados por día"];
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

test("C2: 'Hoy' keeps today's totals and, under them, 'Últimos 7 días' with the five charts in order", () => {
  const p = open();
  p.ws().emit(snapshot());
  const daily = p.document.getElementById("daily");
  const history = p.document.getElementById("history");
  assert.ok(history, "#history");
  assert.equal(history.closest('[role="tabpanel"]').id, "today");
  assert.ok(daily.compareDocumentPosition(history) & p.window.Node.DOCUMENT_POSITION_FOLLOWING, "under today's totals");
  assert.equal(p.document.querySelectorAll("#daily-body tbody tr").length, 7, "today's table is still there");
  assert.equal(text(p.document.getElementById("history-title")), "Últimos 7 días");
  const figures = [...history.querySelectorAll("figure")];
  assert.deepEqual(figures.map((f) => text(f.querySelector("figcaption"))), TITLES);
  for (const f of figures) {
    for (const bar of f.querySelectorAll(".hbar")) {
      assert.equal(bar.tagName, "BUTTON", "a bar is a button");
      assert.equal(bar.getAttribute("type"), "button");
      assert.equal(bar.getAttribute("aria-expanded"), "false");
    }
  }
});

test("C2: minutes on air: one bar per genre with time, the most first, each with its minutes as text", () => {
  const p = open();
  p.ws().emit(snapshot());
  const bars = p.bars(TITLES[0]);
  assert.deepEqual(bars.map(text), ["cumbia · 300 min", "cumbia villera · 120 min", "jazz · 60 min"]);
  assert.deepEqual(bars.map((b) => b.querySelector(".hbar-fill").style.width), ["100%", "40%", "20%"], "a share of the longest");
});

test("C2: genres asked: one bar per genre voted, the most first, each with its votes as text", () => {
  const p = open();
  p.ws().emit(snapshot());
  const bars = p.bars(TITLES[1]);
  assert.deepEqual(bars.map(text), ["cumbia · 14 votos", "rock · 6 votos", "jazz · 2 votos"]);
  assert.equal(bars[0].querySelector(".hbar-fill").style.width, "100%");
});

test("C2: passes, cost and attacks: one bar per day, newest first, each with its value as text", () => {
  const p = open();
  p.ws().emit(snapshot());
  const days = ["Hoy", "dom 6/12", "sáb 5/12", "vie 4/12", "jue 3/12", "mié 2/12", "mar 1/12"];
  const passes = p.bars(TITLES[2]);
  assert.deepEqual(passes.map(text), DAYS.map((d, i) => `${days[i]} · ${d.passes} pasadas`));
  assert.equal(passes[1].querySelector(".hbar-fill").style.width, "100%", "the busiest day is the longest");
  const cost = p.bars(TITLES[3]);
  assert.equal(cost.length, 7);
  assert.equal(text(cost[0]), "Hoy · US$ 0,12 de US$ 2,00");
  assert.equal(text(cost[2]), "sáb 5/12 · US$ 0 de US$ 2,00");
  assert.equal(cost[0].querySelector(".hbar-fill").style.width, "6%", "measured against the daily cap");
  assert.ok(p.chart(TITLES[3]).querySelector(".hbar-cap"), "the cap is drawn as a marker");
  assert.match(text(p.chart(TITLES[3])), /tope diario actual: US\$ 2,00/);
  const attacks = p.bars(TITLES[4]);
  assert.equal(attacks.length, 7);
  assert.equal(text(attacks[0]), "Hoy · 4 (links 2 · manipulación 1 · agresiones 1)");
  assert.equal(text(attacks[1]), "dom 6/12 · 0");
  const segments = [...attacks[0].querySelectorAll(".hbar-seg")];
  assert.deepEqual(segments.map((s) => s.className.split(" ").find((c) => c.startsWith("seg-"))), ["seg-link", "seg-injection", "seg-abuse"], "one segment per kind present");
  const legend = p.chart(TITLES[4]).querySelector(".legend");
  assert.ok(legend, "a legend");
  assert.deepEqual([...legend.querySelectorAll("li")].map(text), ["Links", "Manipular a la IA", "Imitar a la radio", "Agresiones"]);
});

test("C2: a day with no daily total is a bar marked 'sin datos', and no cap shows the cost bars alone", () => {
  const p = open();
  p.ws().emit(snapshot({ days: DAYS.filter((d) => d.date !== "2026-12-04"), spend: null }));
  const passes = p.bars(TITLES[2]);
  assert.equal(passes.length, 7, "still the 7 calendar days");
  assert.equal(text(passes[3]), "vie 4/12 · sin datos");
  assert.ok(passes[3].classList.contains("missing"));
  const cost = p.bars(TITLES[3]);
  assert.equal(text(cost[0]), "Hoy · US$ 0,12");
  assert.equal(p.chart(TITLES[3]).querySelector(".hbar-cap"), null, "no cap marker");
  assert.equal(cost[6].querySelector(".hbar-fill").style.width, "100%", "the costliest day is the longest");
});

test("C2: with no daily totals yet the history says so", () => {
  const p = open();
  p.ws().emit(snapshot({ days: [], today: null }));
  assert.equal(p.document.querySelectorAll("#history .hbar").length, 0);
  assert.match(text(p.document.getElementById("history-body")), /Todavía no hay días para comparar/);
});

// ---- C3: a bar's detail ------------------------------------------------------------------------------------------
const detailOf = (p, title) => p.chart(title).querySelector(".bar-detail");
const openDetails = (p) => [...p.document.querySelectorAll("#history .bar-detail")].filter((d) => !d.hidden);
const key = (p, k) => p.window.document.activeElement.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

test("C3: clicking a genre's bar opens its detail with its minutes, its share of the time on air and its votes", () => {
  const p = open();
  p.ws().emit(snapshot());
  const bar = p.bars(TITLES[0])[0];
  assert.equal(detailOf(p, TITLES[0]).hidden, true, "closed at first");
  bar.click();
  const detail = detailOf(p, TITLES[0]);
  assert.equal(detail.hidden, false);
  assert.equal(bar.getAttribute("aria-expanded"), "true");
  assert.equal(bar.getAttribute("aria-controls"), detail.id);
  assert.equal(detail.getAttribute("role"), "region");
  assert.equal(detail.getAttribute("aria-live"), "polite");
  const t = text(detail);
  assert.match(t, /cumbia/);
  assert.match(t, /Minutos al aire: 300/);
  assert.match(t, /Parte del tiempo al aire: 63 %/, "300 of 480 minutes");
  assert.match(t, /Votos del chat: 14/);
});

test("C3: clicking a day's bar shows that day's passes, cost, tokens and attacks", () => {
  const p = open();
  p.ws().emit(snapshot());
  p.bars(TITLES[2])[0].click();
  const t = text(detailOf(p, TITLES[2]));
  assert.match(t, /^Hoy · lun 7\/12\/2026/);
  assert.match(t, /Pasadas: 40/);
  assert.match(t, /Costo de Claude: US\$ 0,12/);
  assert.match(t, /Tokens: 12\.000 de entrada · 800 de salida/);
  assert.match(t, /Ataques bloqueados: 4 \(links 2 · manipulación 1 · imitación 0 · agresiones 1\)/);
  p.bars(TITLES[4])[3].click();
  assert.match(text(detailOf(p, TITLES[4])), /Pasadas: 30/, "the attacks chart's detail is the same day's numbers");
});

test("C3: a missing day's detail says there is no data", () => {
  const p = open();
  p.ws().emit(snapshot({ days: DAYS.filter((d) => d.date !== "2026-12-04") }));
  p.bars(TITLES[3])[3].click();
  assert.match(text(detailOf(p, TITLES[3])), /Sin datos de ese día/);
});

test("C3: a second click on the same bar closes its detail; a click on another bar moves it", () => {
  const p = open();
  p.ws().emit(snapshot());
  const [a, b] = p.bars(TITLES[2]);
  a.click();
  b.click();
  assert.equal(a.getAttribute("aria-expanded"), "false");
  assert.equal(b.getAttribute("aria-expanded"), "true");
  assert.match(text(detailOf(p, TITLES[2])), /Pasadas: 70/);
  b.click();
  assert.equal(b.getAttribute("aria-expanded"), "false");
  assert.deepEqual(openDetails(p), []);
});

test("C3: only one detail is open on the whole page", () => {
  const p = open();
  p.ws().emit(snapshot());
  p.bars(TITLES[0])[0].click();
  p.bars(TITLES[4])[0].click();
  assert.deepEqual(openDetails(p).map((d) => d.id), [detailOf(p, TITLES[4]).id]);
  assert.equal(p.bars(TITLES[0])[0].getAttribute("aria-expanded"), "false");
  assert.equal(p.document.querySelectorAll('#history .hbar[aria-expanded="true"]').length, 1);
});

test("C3: Enter on a focused bar opens its detail (a button's own click), and Escape closes it and gives the bar its focus back", () => {
  const p = open();
  p.ws().emit(snapshot());
  const bar = p.bars(TITLES[1])[1];
  bar.focus();
  assert.equal(p.document.activeElement, bar);
  // A browser turns Enter (or Space) on a focused button into a click; jsdom does not, so the test does.
  key(p, "Enter");
  bar.click();
  assert.equal(bar.getAttribute("aria-expanded"), "true");
  assert.match(text(detailOf(p, TITLES[1])), /rock/);
  assert.match(text(detailOf(p, TITLES[1])), /Votos del chat: 6/);
  detailOf(p, TITLES[1]).setAttribute("tabindex", "-1");
  detailOf(p, TITLES[1]).focus();
  key(p, "Escape");
  assert.equal(detailOf(p, TITLES[1]).hidden, true);
  assert.equal(bar.getAttribute("aria-expanded"), "false");
  assert.equal(p.document.activeElement, bar, "focus back on the bar");
});

test("C3: a feed message keeps the open detail, and a new day's total rebuilds the charts with it still open", () => {
  const p = open();
  p.ws().emit(snapshot());
  const bar = p.bars(TITLES[0])[1];
  bar.click();
  bar.focus();
  p.ws().emit({ v: 1, type: "spend", at: AT + 1000, data: SPEND });
  p.ws().emit({ v: 1, type: "vote", at: AT + 2000, data: { fields: [] } });
  assert.equal(p.bars(TITLES[0])[1], bar, "the same button: nothing was rebuilt");
  assert.equal(bar.getAttribute("aria-expanded"), "true");
  assert.equal(p.document.activeElement, bar, "the focus stays");
  p.ws().emit({ v: 1, type: "daily", at: AT + 3000, data: { ...DAYS[0], genreMinutes: { cumbia: 60, jazz: 60, "cumbia/villera": 10 } } });
  const again = p.bars(TITLES[0]).find((b) => b.dataset.key === "cumbia/villera");
  assert.equal(again.getAttribute("aria-expanded"), "true", "reopened after the rebuild");
  assert.equal(p.document.activeElement, again, "the focus follows the bar to its new button");
  assert.match(text(detailOf(p, TITLES[0])), /Minutos al aire: 130/);
});

// ---- C4: La IA's two derived numbers --------------------------------------------------------------------------------
test("C4: La IA shows the share of passes resolved without Claude and Claude's average answer time", () => {
  const p = open("https://radio.example/#ai");
  const passes = [
    ...[3000, 4000, 2600].map((brainMs, i) => ({ at: AT - i * 300000, pass: { ...PASS, pass: 20 - i, called: true, toClaude: 1, brainMs, tokens: { input: 900, output: 80 }, costUsd: 0.01 } })),
    ...Array.from({ length: 7 }, (_, i) => ({ at: AT - (i + 3) * 300000, pass: { ...PASS, pass: 17 - i } })),
  ];
  p.ws().emit(snapshot({ passes }));
  const box = p.document.querySelector("#passes .ai-numbers");
  assert.ok(box, "the numbers at the top of Cómo piensa");
  assert.equal(box.tagName, "DL");
  assert.equal(box.parentElement.firstElementChild.id, "passes-title");
  const t = text(box);
  assert.match(t, /Resueltas por código sin llamar a Claude\s*70 % \(7 de 10 pasadas\)/);
  assert.match(t, /Tiempo medio de respuesta de Claude\s*3,2 s \(3 llamadas\)/);
  // A new pass repaints them; with no call the time is a dash.
  p.ws().emit(snapshot({ passes: passes.slice(3) }));
  assert.match(text(box), /100 % \(7 de 7 pasadas\)/);
  assert.match(text(box), /Tiempo medio de respuesta de Claude\s*— \(0 llamadas\)/);
  p.ws().emit({ v: 1, type: "pass", at: AT + 300000, data: { ...PASS, pass: 21, called: true, toClaude: 2, brainMs: 1500 } });
  assert.match(text(box), /88 % \(7 de 8 pasadas\)/);
  assert.match(text(box), /1,5 s \(1 llamada\)/);
});

test("C4: with no passes yet both numbers are a dash", () => {
  const p = open("https://radio.example/#ai");
  p.ws().emit(snapshot());
  const t = text(p.document.querySelector("#passes .ai-numbers"));
  assert.match(t, /Resueltas por código sin llamar a Claude\s*—/);
  assert.match(t, /Tiempo medio de respuesta de Claude\s*—/);
});
