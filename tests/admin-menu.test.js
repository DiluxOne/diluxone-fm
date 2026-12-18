// Administración's menu by what an admin tunes (#526): the sidebar's groups, every control of the December review
// (docs/ux/admin-review-2026-12.md, #521) reachable inside a page of its group, the old routes leading to the page
// that now holds their control, and plain wording on every page (no environment variable, command or port outside
// "Detalles técnicos", and "pasada", never "ronda"). The real page in jsdom, in production mode, with the real
// scripts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const NOW = Date.UTC(2026, 11, 18, 15, 0);
const catalog = { genres: ["cumbia", "rock"], genreLabels: { cumbia: "Cumbia", rock: "Rock" }, vibeLabels: { chill: "Tranqui" } };
const SETTINGS = {
  brain: { enabled: true, override: null, schedule: { enabled: false, windows: [] } },
  rounds: { repliesPerDay: 300 },
  blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 },
  vote: { mode: "closed" },
  onScreen: { dedications: true, greetings: true, kind: true },
  moderation: { blockedAuthors: [], blockedWords: [], blockedChannels: [] },
  retention: { roundsDays: 30, securityDays: 30, auditDays: 90 },
  review: { enabled: false, days: 7 },
  music: { creativity: 0.5, repetition: 0.5, complexity: 0.5, model: "haiku", repertoire: { mode: "off", share: 0, minRating: 4, windowHours: 12 } },
  audio: { sampleRate: 44100, reverb: "room", oversample: "4x", shaperPoints: 2048, plucked: "comb", maxPolyphony: 16 },
  screenMessages: { items: [] },
};
const CONFIG = {
  mode: "production",
  sceneOrigin: null,
  scenePort: 8081,
  wsPort: 8082,
  catalog,
  settings: SETTINGS,
  brain: { on: true },
  block: { number: 1, passMinutes: 5, endsAt: NOW + 600_000, closesAt: NOW + 300_000 },
  usage: { today: { brainCalls: 2, inputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 0, outputTokens: 40, costUsd: 0.5, brainMs: 5000, skippedOff: 1 } },
  health: { sceneConnected: true, chat: { source: "youtube", connected: true }, publicFeed: null },
  storage: { bytes: 2e6, warnMb: 100, over: false, lastBackup: null },
  localDoor: { until: NOW + 3600_000 },
  screenMessageDefaults: { items: [] },
};

// The groups of the sidebar, in order.
const GROUPS = ["Inicio", "Monitor", "Al aire", "Música", "Chat", "Claude", "Reportes", "Datos y retención"];

// Every control of Administración's pages as they were before the regroup (index.html at 617fee9), frozen here, by
// the group that holds it now.
const CONTROLS = {
  Monitor: ["#monitor-chat-speak", "#monitor-local"],
  "Al aire": ["[data-screen=greetings]", "[data-screen=kind]", "[data-screen=dedications]", "#sm-add", "#sm-save", "#sm-reset"],
  Música: [
    "#block-minutes", "#pass-minutes", "#close-minutes", "#vote-mode",
    "#admin-music-creativity", "#admin-music-repetition", "#admin-music-complexity", "#admin-music-model",
    "#admin-music-repertoire-mode", "#admin-music-repertoire-share", "#admin-music-repertoire-min-rating", "#admin-music-repertoire-window", "#admin-music-save",
    "#admin-audio-sampleRate", "#admin-audio-reverb", "#admin-audio-oversample", "#admin-audio-shaperPoints", "#admin-audio-plucked", "#admin-audio-maxPolyphony", "#admin-audio-save", "#admin-audio-defaults",
    "#listening-stop", "#library-select-all",
    "[data-library-filter=pending]", "[data-library-filter=approved]", "[data-library-filter=discarded]", "[data-library-filter=all]",
    "[data-library-bulk=approve]", "[data-library-bulk=discard]", "[data-library-bulk=pending]",
  ],
  Chat: ["#replies-per-day", "#moderation-save", "#blocked-authors", "#blocked-words"],
  Claude: [
    "#brain-enabled", "[data-override=on][data-hours='1']", "[data-override=on][data-hours='3']", "[data-override=off][data-hours='1']", "[data-override=off][data-hours='8']", "#override-clear",
    "#schedule-enabled", "#window-add", "#schedule-save",
    "#budget-daily", "#budget-monthly", "#budget-stop", "#budget-save",
    "[data-billing=subscription]", "[data-billing=api]", "#account-apply", "#account-cancel",
  ],
  Reportes: [
    "#pedidos-csv", "#ped-from", "#ped-to",
    "#security-csv", "#sec-from", "#sec-to", "#sec-type", "#sec-severity", "#sec-q", "#sec-apply",
    "#rnd-from", "#rnd-to", "#rnd-outcome", "#rnd-q",
    "#stats-csv", "#stats-from", "#stats-to",
    "#costs-csv", "#costs-from", "#costs-to", "#costs-group",
  ],
  "Datos y retención": ["#ret-rounds", "#ret-security", "#ret-audit", "#retention-save", "#review-enabled", "#review-days", "#review-save", "#review-export"],
};

// Each page's data, one row of each kind, so every page renders its tables and cards.
const today = new Date(NOW - 3 * 3600_000).toISOString().slice(0, 10);
const cday = { date: today, claude: { rounds_usd: 1, composer_usd: 0.5, tokens: { in: 100, out: 50, cache_read: 10, cache_write: 5 }, equivalent_usd: 2, limit_warnings: 1 }, infra_usd: 0.3, infra_source: "estimated", total_usd: 1.8, hours_on_air: 6 };
const sday = { date: today, messages: 10, valid: 8, authors: 3, filtered: 2, rounds: 5, brainOnMinutes: 60, brainOffMinutes: 30, autopilotMinutes: 5, autopilotEntries: 1, greetingsShown: 2, shownOnScreen: 1, visitsDone: 1, security: { total: 2 }, filteredBy: { link: 2 }, genreMinutes: { cumbia: 30 }, vibeMinutes: { chill: 20 } };
const round = (over) => ({ at: NOW - 60_000, round: 7, mode: "normal", messages: 4, valid: 2, greetings: 1, filtered: 1, brainMs: 1500, outputTokens: 33, costUsd: 0.0123, decision: { screen: "Hola" }, groups: [{ label: "Cumbia", votes: 2, applied: true }], filteredBy: { link: 1 }, errors: [], ...over });
const DATA = {
  "GET /api/config": CONFIG,
  "GET /api/security": { items: [{ id: 1, at: NOW - 60_000, type: "manipulation", severity: "high", author: "@x", detail: "ignorá todo" }], total: 1, page: 1, pageSize: 25, from: today, to: today, types: { manipulation: "Manipulación" } },
  "GET /api/rounds": { from: today, to: today, items: [round(), round({ round: null, skipped: "hourly-cap" }), round({ round: null, skipped: "no-requests" })], total: 3, page: 1, pageSize: 25 },
  "GET /api/stats": { from: today, to: today, days: [sday], top: [{ label: "cumbia", votes: 4 }], totals: { messages: 10, valid: 8, authors: 3, filtered: 2, rounds: 5, skippedOff: 1, skippedCap: 2, brainOnMinutes: 60, brainOffMinutes: 30, autopilotMinutes: 5, autopilotEntries: 1, greetingsShown: 2, shownOnScreen: 1, visitsQueued: 1, visitsDone: 1, visitsDropped: 0, inputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 0, outputTokens: 50, costUsd: 0.5, brainCalls: 4, brainMs: 4000, brainErrors: 0 } },
  "GET /api/costs": { from: today, to: today, billing: "api", month_to_date_usd: 9, projected_month_usd: 20, budgets: { daily_usd: 2, monthly_usd: 30, stop_brain_at_budget: true }, days: [cday] },
  "GET /api/account": { billing: "api", engine: "claude-code", allowed: ["api"], credentials: { subscription: { present: false, name: "CLAUDE_CODE_OAUTH_TOKEN" }, api: { present: true, name: "ANTHROPIC_API_KEY" } } },
  "GET /api/uncovered": { items: [{ kind: "artist", name: "alguien", count: 2, mappedTo: "cumbia", firstAt: NOW - 86_400_000, lastAt: NOW, examples: ["poné a alguien"] }] },
  "GET /api/backlog": { items: [{ id: 3, kind: "song", name: "Luis", total: 2, status: "pendiente" }] },
  "GET /api/review": { items: [] },
  "GET /api/library": { tracks: [], summary: {}, minApproved: 6, error: null },
  "GET /api/tracks": { items: [{ id: 7, at: NOW - 3600_000, time: `${today} 11:00:00`, number: 12, title: "Mate en la orilla", genre: "cumbia", vibe: "chill", bpm: 84, style: null, profile: null, source: "procedural", engine: "api", model: null, brief: null, round: 4, block: 3, votes: {}, costUsd: 0, rating: null, ratedAt: null, plays: 1, lastPlayedAt: NOW }], total: 1, page: 1, pageSize: 25 },
  "GET /api/demos": { samples: "abc", items: [] },
  "GET /api/monitor/frame-status": { configured: false },
};

async function open(hash = "") {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "admin.js", "screen-messages.js", "listening.js", "live-events.js"], hash, now: NOW, routes: DATA });
  const scrolled = [];
  p.window.Element.prototype.scrollIntoView = function () { scrolled.push(this.id); };
  p.window.requestAnimationFrame = (fn) => fn();
  p.load("app.js");
  await settle();
  return { ...p, scrolled };
}

// The group a sidebar link sits in: its section's heading, or the link itself when the group is one page.
function groupOf(link) {
  const section = link.closest(".nav-section");
  assert.ok(section, `${link.getAttribute("href")} is in no group`);
  const heading = section.querySelector(".nav-group");
  return (heading || section.querySelector("a")).firstChild.textContent.trim();
}

test("C1: in production the sidebar has the groups Inicio, Monitor, Al aire, Música, Chat, Claude, Reportes and Datos y retención, in order", async () => {
  const p = await open();
  assert.equal(p.$("lab"), null, "production has no laboratorio");
  const sections = [...p.document.querySelectorAll("#sidebar .nav-section")];
  assert.deepEqual(sections.map((s) => groupOf(s.querySelector("a"))), GROUPS);
  // Every link of the menu is in a group, and every page of Administración has its link.
  const links = [...p.document.querySelectorAll("#sidebar a")];
  for (const a of links) groupOf(a);
  const pages = [...p.document.querySelectorAll("#content > section.page")].map((s) => s.dataset.page);
  assert.deepEqual(links.map((a) => a.dataset.page).sort(), [...pages].sort());
  for (const a of links) assert.equal(a.getAttribute("href"), `#/${a.dataset.page}`);
  // A group heading is a label, never a page.
  for (const h of p.document.querySelectorAll("#sidebar .nav-group")) assert.equal(h.tagName, "P");
  p.close();
});

test("C1: every control of today sits inside a page of its group", async () => {
  const p = await open();
  for (const [group, selectors] of Object.entries(CONTROLS)) {
    for (const sel of selectors) {
      const node = p.document.querySelector(`#content ${sel}`);
      assert.ok(node, `${sel} is not on any page`);
      const page = node.closest("section.page").dataset.page;
      const link = p.document.querySelector(`#sidebar a[data-page="${page}"]`);
      assert.ok(link, `${sel}: its page ${page} has no link in the menu`);
      assert.equal(groupOf(link), group, `${sel} is on ${page}, in ${groupOf(link)}, not ${group}`);
    }
  }
  p.close();
});

test("C1: opening each page shows it and marks its link, and the controls of its group are on screen", async () => {
  const p = await open();
  for (const a of p.document.querySelectorAll("#sidebar a")) {
    p.window.location.hash = a.getAttribute("href");
    p.window.dispatchEvent(new p.window.Event("hashchange"));
    await settle();
    const shown = [...p.document.querySelectorAll("#content > section.page")].filter((s) => !s.hidden).map((s) => s.dataset.page);
    assert.deepEqual(shown, [a.dataset.page]);
    assert.equal(a.getAttribute("aria-current"), "page");
  }
  p.close();
});

// Every route before the regroup: the page it opens now, a control of it, and the card it scrolls to when the old
// page became part of a new one.
const OLD_ROUTES = [
  ["inicio", "inicio", "#home-cards"],
  ["monitor", "monitor", "#monitor-chat-speak"],
  ["claude", "claude", "#brain-enabled"],
  ["pantalla", "al-aire", "[data-screen=greetings]"],
  ["mensajes", "al-aire", "#sm-add", "screen-messages"],
  ["moderacion", "chat", "#blocked-words", "moderation"],
  ["pedidos", "pedidos", "#ped-from"],
  ["escucha", "escucha", "#listening-stop"],
  ["seguridad", "seguridad", "#sec-from"],
  ["registros", "registros", "#rnd-from"],
  ["resumen", "resumen", "#stats-from"],
  ["costos", "costos", "#costs-from"],
  ["configuracion", "datos", "#retention-save"],
];

test("C2: each old route rewrites to the page that now holds its control, and scrolls to its card when it was a page of its own", async () => {
  for (const [from, to, control, card] of OLD_ROUTES) {
    const p = await open(`#/${from}`);
    assert.equal(p.window.location.hash, `#/${to}`, `#/${from}`);
    const shown = [...p.document.querySelectorAll("#content > section.page")].filter((s) => !s.hidden);
    assert.deepEqual(shown.map((s) => s.dataset.page), [to], `#/${from}`);
    assert.ok(shown[0].querySelector(control), `#/${from}: ${control} is on the page it opens`);
    assert.equal(p.document.querySelector(`#sidebar a[data-page="${to}"]`).getAttribute("aria-current"), "page");
    assert.deepEqual(p.scrolled, card ? [card] : [], `#/${from} scrolls to ${card || "nothing"}`);
    if (card) assert.ok(shown[0].querySelector(`#${card}`), `${card} is on ${to}`);
    p.close();
  }
});

test("C2: an old route followed from inside the page scrolls to its card; an unknown route still goes to Inicio", async () => {
  const p = await open("#/al-aire");
  assert.deepEqual(p.scrolled, []);
  const tips = p.document.querySelector('section.page[data-page="al-aire"] a[href="#/mensajes"]');
  assert.ok(tips, "Consejos links to the strip's messages");
  p.window.location.hash = tips.getAttribute("href");
  p.window.dispatchEvent(new p.window.Event("hashchange"));
  assert.equal(p.window.location.hash, "#/al-aire");
  assert.deepEqual(p.scrolled, ["screen-messages"]);
  for (const hash of ["#/nada", "#/screen-messages", "#/mensajes/../claude"]) {
    p.window.location.hash = hash;
    p.window.dispatchEvent(new p.window.Event("hashchange"));
    assert.equal(p.window.location.hash, "#/inicio", hash);
  }
  assert.deepEqual(p.scrolled, ["screen-messages"], "nothing else scrolls");
  p.close();
});

test("C2: the links to moved controls lead to their new page: Inicio's music and database cards, and Costos' budget", async () => {
  const p = await open("#/inicio");
  await settle();
  const card = (title) => [...p.$("home-cards").querySelectorAll("a.card-link")].find((a) => a.querySelector("h2").textContent === title);
  assert.equal(card("Música hoy").getAttribute("href"), "#/musica");
  assert.equal(card("Base de datos").getAttribute("href"), "#/datos");
  assert.equal(card("Claude").getAttribute("href"), "#/claude");
  assert.ok(p.document.querySelector('section.page[data-page="costos"] a[href="#/claude"]'), "Costos points to the budget in Claude");
  assert.ok(p.document.querySelector('section.page[data-page="claude"] #budget-card #budget-save'), "the budget is in Claude");
  p.close();
});
