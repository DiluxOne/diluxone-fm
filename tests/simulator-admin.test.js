// The admin pages (admin/admin.js) in the real control-center page: each control sends the right request
// (a stubbed fetch records it) and each page shows what comes back.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

// The page's clock starts at a fixed instant (2026-10-20 15:00 UTC, 12:00 in Argentina), and "today" is that day,
// so the pages' dates and ranges do not depend on when the tests run.
const NOW = Date.UTC(2026, 9, 20, 15, 0);
const today = () => new Date(NOW - 3 * 3600_000).toISOString().slice(0, 10);
const catalog = { genres: ["cumbia", "rock"], genreLabels: { cumbia: "Cumbia", rock: "Rock" }, vibeLabels: { chill: "Tranqui" } };
// The bot's template replies (#528), every key controller/reply-texts.ts has.
const REPLIES = { whatToAsk: "Pedí música", whatElse: "Y más olas", optionsLine: "Escribí {opciones}.", votedFor: "Va {genero}", winCrowd: "Ganó {cambios} con {votos}", winFew: "Va {cambios}", crowdFrom: 31, held: "{actual} sigue; {pedido} después", tie: "Empate {a} {b}", tieCommands: "Empate {a} {b}: {comando_a} o {comando_b}", realTime: "Es la hora de verdad", visitCrowd: "Son muchos", visitOne: "Hola {nombres}", visitMany: "Hola {nombres}" };
const settings = () => ({
  brain: { enabled: true, override: null, schedule: { enabled: true, windows: [{ days: [1, 2], from: "10:00", to: "18:00" }] } },
  rounds: { repliesPerDay: 5 },
  replies: { ...REPLIES },
  blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 },
  onScreen: { dedications: true, greetings: false, kind: true },
  moderation: { blockedAuthors: ["ana"], blockedWords: ["feo"], strikesToBlock: 3, blockDays: 30 },
  retention: { roundsDays: 30, securityDays: 30, auditDays: 90 },
  review: { enabled: true, days: 7 },
  screenMessages: { items: [] },
});
const report = (over = {}) => ({ at: 1000, round: 4, skipped: null, mode: "normal", errors: [], brainMs: 2500, accepted: [{}, {}], dropped: [{}], greetings: [], decision: { screen: "Hola" }, readings: [], ...over });
const option = (p, id, value) => p.$(id).append(Object.assign(p.document.createElement("option"), { value, textContent: value }));

async function open({ routes = {}, state = {}, stored = {} } = {}) {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js", "home-cards.js", "admin.js"], now: NOW, routes: { "GET /api/security": { items: [], total: 0, page: 1, pageSize: 25, from: today(), to: today(), types: {} }, ...routes } });
  for (const [key, value] of Object.entries(stored)) p.window.localStorage.setItem(key, value);
  const handlers = {};
  const app = {
    state: { config: { mode: "development", scenePort: 8081, wsPort: 8082, catalog }, settings: settings(), brain: { on: true, reason: "schedule" },
      usage: { today: { brainCalls: 2, inputTokens: 100, cacheCreationTokens: 10, cacheReadTokens: 5, outputTokens: 40, costUsd: 0.5, brainMs: 5000, skippedOff: 1 } },
      health: { sceneConnected: true, chat: { source: "simulated", connected: true } }, visits: { now: { kind: "greet_group" }, waiting: [1] }, block: { number: 2, passMinutes: 5 },
      storage: { bytes: 2e6, warnMb: 100, over: false, lastBackup: { at: 1e9, bytes: 1e6 } },
      reports: [], running: false, nextAt: NOW + 30_000, lastReport: null, screenMessageDefaults: { items: [] }, sceneState: null, ...state },
    on: (name, fn) => (handlers[name] = fn),
    sceneUrl: (embed) => `http://localhost:8081/${embed ? `?embed=${embed}` : ""}`,
    blockLine: (x) => (x ? `Bloque ${x.number} · una pasada cada ${x.passMinutes} min` : ""),
    brainLine: (b) => (b ? (b.on ? "Claude prendido" : "Claude apagado") : "…"),
  };
  p.window.FMAdmin.init(app);
  const downloads = [];
  p.window.HTMLAnchorElement.prototype.click = function () { downloads.push(this.getAttribute("href")); };
  return { ...p, app, handlers, downloads, show: async (name) => { p.window.FMAdmin.show(name); await settle(); }, text: (id) => p.$(id).textContent };
}
const lastBody = (p, url) => p.sent("POST", url).at(-1).body;
const ok = (extra = {}) => ({ settings: settings(), ...extra });
const rowsOf = (p, id) => [...p.$(id).querySelectorAll("tbody tr")];
const drawer = (p) => p.document.querySelector(".drawer");

test("Claude: the switch, the exceptions and the schedule each save through /api/settings", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  p.click(p.$("brain-enabled"));
  assert.deepEqual(lastBody(p, "/api/settings"), { brain: { enabled: false } });
  for (const [sel, on, hours] of [["on", true, 1], ["off", false, 8]]) {
    p.click(p.document.querySelector(`[data-override="${sel}"][data-hours="${hours}"]`));
    const o = lastBody(p, "/api/settings").brain.override;
    assert.equal(o.on, on);
    assert.equal(o.until, p.window.Date.now() + hours * 3600_000); // on the page's clock
  }
  p.click(p.$("override-clear"));
  assert.deepEqual(lastBody(p, "/api/settings"), { brain: { override: null } });
  p.click(p.$("window-add"));
  assert.equal(p.$("windows").children.length, 2);
  p.click(p.$("schedule-save"));
  await settle();
  assert.equal(lastBody(p, "/api/settings").brain.schedule.windows.length, 2);
  assert.match(p.$("toasts").textContent, /Horario guardado/);
  p.click(p.$("windows").querySelector("li button.ghost")); // Quitar, on the first window
  assert.equal(p.$("windows").children.length, 1);
});

test("Claude: the block, pass and close controls save through the settings route with their Guardar (C6, #527)", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  const change = (id, value) => { p.$(id).value = value; p.fire(p.$(id), "change"); };
  change("block-minutes", "45");
  change("pass-minutes", "2");
  change("close-minutes", "10");
  assert.equal(p.sent("POST", "/api/settings").length, 0, "a change alone saves nothing");
  p.click(p.$("blocks-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { blocks: { blockMinutes: 45, passMinutes: 2, closeMinutes: 10 }, vote: { mode: "closed" } });
  // The draft's block decides which passes and closes it allows.
  change("block-minutes", "10");
  assert.equal(p.$("pass-minutes").querySelector('option[value="15"]').disabled, true);
  assert.equal(p.$("close-minutes").querySelector('option[value="10"]').disabled, true);
  // The old round controls are gone.
  for (const id of ["round-seconds", "min-seconds", "rounds-adaptive", "rounds-early", "max-per-hour"]) assert.equal(p.$(id), null, id);
  change("replies-per-day", "9");
  p.click(p.$("replies-save"));
  await settle();
  // The card's one Guardar (#527) saves its whole section: the replies a day and the template replies (#528).
  assert.deepEqual(lastBody(p, "/api/settings"), { rounds: { repliesPerDay: 9 }, replies: REPLIES });
});

// Calidad de audio (#428): the setting shows what is saved, saves the whole quality, puts the defaults back, and shows
// the render load the kiosk measured next to it.
test("Calidad de audio: shows the saved quality and the kiosk's render load, saves the choices and the defaults", async () => {
  const audio = { sampleRate: 24000, reverb: "short", oversample: "2x", shaperPoints: 1024, plucked: "synth", maxPolyphony: 8 };
  const render = { load: 0.82, clockRatio: 0.74, behind: true, at: NOW };
  const factory = { sampleRate: 44100, reverb: "room", oversample: "4x", shaperPoints: 2048, plucked: "comb", maxPolyphony: 16 };
  const p = await open({ routes: { "POST /api/settings": ok() }, state: { settingsDefaults: { audio: factory }, settings: { ...settings(), audio }, health: { sceneConnected: true, chat: { source: "simulated", connected: true }, music: { state: "playing", render } } } });
  assert.equal(p.$("admin-audio-sampleRate").value, "24000");
  assert.equal(p.$("admin-audio-reverb").value, "short");
  assert.equal(p.$("admin-audio-maxPolyphony").value, "8");
  assert.match(p.text("admin-audio-load"), /82 % del tiempo real con esta calidad, cerca del límite/);
  assert.match(p.text("admin-audio-load"), /no llega a tiempo \(su reloj va al 74 %\)/);
  p.$("admin-audio-oversample").value = "none";
  p.click(p.$("admin-audio-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { audio: { ...audio, oversample: "none" } });
  assert.match(p.$("toasts").textContent, /Calidad de audio guardada/);
  // "Valores de fábrica" fills the card; its Guardar saves it.
  const before = p.sent("POST", "/api/settings").length;
  p.click(p.$("admin-audio-defaults"));
  await settle();
  assert.equal(p.sent("POST", "/api/settings").length, before, "filled, not saved");
  p.click(p.$("admin-audio-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { audio: factory });
  // Measuring, and a kiosk that never reported.
  p.app.state.health.music.render = { load: null, clockRatio: 1, behind: false, at: NOW };
  p.handlers.state();
  assert.match(p.text("admin-audio-load"), /midiendo con esta calidad/);
  p.app.state.health.music = null;
  p.handlers.state();
  assert.match(p.text("admin-audio-load"), /todavía no informó/);
});

test("Claude: the settings event redraws the switch, the windows, the rounds and the lists", async () => {
  const p = await open();
  const s = settings();
  s.brain.enabled = false;
  s.brain.override = { on: false, until: 1 };
  s.brain.schedule.windows = [{ days: [0], from: "08:00", to: "24:00" }];
  s.rounds = { repliesPerDay: 3 };
  s.blocks = { blockMinutes: 15, passMinutes: 7, closeMinutes: 3 };
  p.app.state.settings = s;
  p.handlers.settings();
  assert.equal(p.$("brain-enabled").getAttribute("aria-checked"), "false");
  assert.match(p.$("brain-enabled").textContent, /Claude apagado/);
  assert.equal(p.$("override-clear").disabled, false);
  assert.equal(p.$("block-minutes").value, "15");
  assert.equal(p.$("pass-minutes").value, "7"); // a value the list did not have is added
  assert.equal(p.$("close-minutes").value, "3");
  // A pass never less often than a block; the vote closes before the block ends.
  assert.equal([...p.$("pass-minutes").options].find((o) => o.value === "30").disabled, true);
  assert.equal([...p.$("close-minutes").options].find((o) => o.value === "5").disabled, false);
  assert.match(p.text("blocks-note"), /La música cambia cada 15 minutos/);
  assert.equal(p.$("replies-per-day").value, "3");
  assert.equal(p.$("windows").querySelector("input[type=time]").value, "08:00");
  p.handlers.brain();
  assert.match(p.text("brain-now"), /Ahora: Claude prendido/);
  p.handlers.block();
  assert.match(p.text("pace-now"), /una pasada cada 5 min/);
});

test("Claude: editing a window's days and times changes the draft that is saved", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  const row = p.$("windows").children[0];
  const days = row.querySelectorAll(".days button"); // D L M M J V S
  p.click(days[1]); // takes Monday out
  p.click(days[0]); // puts Sunday in
  assert.equal(days[1].getAttribute("aria-pressed"), "false");
  assert.equal(days[0].getAttribute("aria-pressed"), "true");
  const [from, to] = row.querySelectorAll("input");
  p.type(from, "09:00", "change");
  p.type(to, " 24:00 ", "change");
  p.click(p.$("schedule-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings").brain.schedule.windows, [{ days: [0, 2], from: "09:00", to: "24:00" }]);
});

test("Claude › Cuenta: the billing buttons confirm first, then apply; credentials are shown", async () => {
  const account = (billing) => ({ billing, engine: "claude-code", allowed: ["api", "subscription"], credentials: { subscription: { present: true, name: "TOKEN" }, api: { present: false, name: "API_KEY" } } });
  const p = await open({ routes: { "GET /api/account": account("subscription"), "POST /api/account": account("api") } });
  await p.show("claude");
  assert.match(p.text("account-now"), /suscripción/);
  assert.match(p.text("account-engine"), /Claude Code/);
  assert.match(p.document.querySelector('[data-cred="api"]').textContent, /Falta la clave/);
  assert.match(p.document.querySelector('[data-cred="subscription"]').textContent, /Clave cargada/);
  // The variables' names only under "Detalles técnicos" (#526).
  assert.doesNotMatch(p.document.querySelector(".choices").textContent, /TOKEN|API_KEY/);
  assert.match(p.text("account-tech-list"), /Tu suscripción: TOKEN \(cargada\)/);
  assert.match(p.text("account-tech-list"), /API \(pago por uso\): API_KEY \(falta\)/);
  assert.match(p.text("usage-today"), /Pasadas con Claude/);
  p.click(p.document.querySelector('[data-billing="subscription"]')); // already in use: nothing to confirm
  assert.equal(p.$("account-confirm").hidden, true);
  p.click(p.document.querySelector('[data-billing="api"]'));
  assert.equal(p.$("account-confirm").hidden, false);
  assert.match(p.text("account-confirm-text"), /Ojo: falta su clave/);
  p.click(p.$("account-cancel"));
  assert.equal(p.$("account-confirm").hidden, true);
  assert.equal(p.sent("POST", "/api/account").length, 0);
  p.click(p.document.querySelector('[data-billing="api"]'));
  p.click(p.$("account-apply"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/account"), { billing: "api", confirm: true });
  assert.match(p.text("account-now"), /API/);
  assert.match(p.$("toasts").textContent, /Cuenta: API/);
  p.click(p.document.querySelector('[data-billing="subscription"]'));
  assert.match(p.text("account-confirm-text"), /Volver a Tu suscripción/);
});

test("Claude › Cuenta: a failed load shows the error", async () => {
  const p = await open({ routes: { "GET /api/account": { status: 500, body: { error: "boom" } } } });
  await p.show("claude");
  assert.match(p.text("account-note"), /No se pudo cargar: boom/);
});

test("En pantalla and Moderación save what was toggled and typed", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  const box = p.document.querySelector('[data-screen="greetings"]');
  box.checked = true;
  p.fire(box, "change");
  p.click(p.$("screen-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { onScreen: { dedications: true, greetings: true, kind: true } });
  assert.match(p.text("screen-saved"), /Guardado a las/);
  p.$("blocked-words").value = "feo\nmalo";
  p.$("strikes-to-block").value = "2";
  p.$("block-days").value = "7";
  p.click(p.$("moderation-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { moderation: { blockedWords: ["feo", "malo"], strikesToBlock: 2, blockDays: 7 } });
  assert.match(p.$("toasts").textContent, /Moderación guardada/);
});

test("Moderación: each blocked user shows the days left, and \"Renovar 30 días\" confirms, then resets that user's date (C1)", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  const now = p.window.Date.now(); // the page's clock
  const s = settings();
  s.moderation = { blockedAuthors: ["@Ana", "bob"], blockedSince: { "@ana": now - 28 * 86_400_000, bob: now }, blockedWords: [] };
  p.app.state.settings = s;
  p.handlers.settings();
  await p.show("chat");
  const rows = rowsOf(p, "blocked-expiry").map((r) => r.textContent);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /@Ana.*2 días.*Renovar 30 días/);
  assert.match(rows[1], /bob.*30 días/);
  let asked = "";
  p.window.confirm = (q) => ((asked = q), false);
  p.click(p.$("blocked-expiry").querySelector("button"));
  await settle();
  assert.match(asked, /@Ana.*30 días/);
  assert.equal(p.sent("POST", "/api/settings").length, 0); // not confirmed: nothing sent
  p.window.confirm = () => true;
  p.click(p.$("blocked-expiry").querySelector("button"));
  await settle();
  const body = lastBody(p, "/api/settings");
  assert.deepEqual(Object.keys(body.moderation.blockedSince), ["@ana"]);
  assert.ok(Math.abs(body.moderation.blockedSince["@ana"] - now) < 60_000);
  assert.match(p.$("toasts").textContent, /Bloqueo renovado/);
});

test("Moderación: the names blocked the older way are only listed, each with \"Quitar\", and no field adds one (#528)", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() } });
  assert.equal(p.$("blocked-authors"), null); // no field to type a name in
  assert.match(p.document.querySelector("#blocked-names-title").textContent, /forma anterior, solo se quitan/);
  const s = settings();
  s.moderation = { blockedAuthors: ["@Ana", "bob"], blockedSince: {}, blockedWords: [] };
  p.app.state.settings = s;
  p.handlers.settings();
  await p.show("chat");
  const quitar = () => [...p.$("blocked-expiry").querySelectorAll("button")].filter((b) => b.textContent === "Quitar");
  assert.equal(quitar().length, 2);
  let asked = "";
  p.window.confirm = (q) => ((asked = q), false);
  p.click(quitar()[0]);
  await settle();
  assert.match(asked, /@Ana/);
  assert.equal(p.sent("POST", "/api/settings").length, 0); // not confirmed: nothing sent
  p.window.confirm = () => true;
  p.click(quitar()[0]);
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { moderation: { blockedAuthors: ["bob"] } });
  assert.match(p.$("toasts").textContent, /Nombre quitado/);
});

test("Moderación: today's strikes by author, and a read failure", async () => {
  const items = [
    { actor: "luis", type: "harm", at: 5 }, { actor: "luis", type: "abuse", at: 9 }, { actor: "luis", type: "auto_block", at: 10 },
    { actor: "mia", type: "sexual", at: 7 }, { type: "harm", at: 1 },
  ];
  const p = await open({ routes: { "GET /api/security": { items, total: 5, page: 1, pageSize: 500, from: today(), to: today(), types: {} } } });
  await p.show("chat");
  const rows = rowsOf(p, "strikes").map((r) => r.textContent);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /luis.*2.*Bloqueado/);
  assert.match(rows[1], /mia.*1.*Advertido/);
  assert.match(p.sent("GET", "/api/security").at(-1).url, /type=harm%2Cabuse%2Csexual%2Cauto_block/);
  const bad = await open({ routes: { "GET /api/security": { status: 500, body: { error: "db" } } } });
  await bad.show("chat");
  assert.match(bad.text("strikes"), /No se pudo cargar: db/);
});

test("Moderación: strikes group by channel, \"Bloquear canal\" blocks it, and the blocked channels show by handle, never by id", async () => {
  const items = [
    { actor: "nuevo_nombre", channel: "UCtroll", type: "harm", at: 9 }, { actor: "troll", channel: "UCtroll", type: "abuse", at: 5 },
    { actor: "luis", channel: "UCluis", type: "harm", at: 7 }, { actor: "viejo", type: "harm", at: 3 },
  ];
  const p = await open({ routes: { "GET /api/security": { items, total: 4, page: 1, pageSize: 500, from: today(), to: today(), types: {} }, "POST /api/settings": ok() } });
  const now = p.window.Date.now();
  const s = settings();
  s.moderation = { blockedAuthors: [], blockedSince: {}, blockedChannels: ["UCluis"], blockedChannelsSince: { UCluis: now - 10 * 86_400_000 }, blockedWords: [] };
  p.app.state.settings = s;
  p.handlers.settings();
  await p.show("chat");
  const rows = rowsOf(p, "strikes").map((r) => r.textContent);
  assert.equal(rows.length, 3, "one row per channel, whatever name it wrote with");
  assert.match(rows[0], /nuevo_nombre.*2.*Advertido.*Bloquear canal/);
  assert.match(rows.find((r) => r.includes("luis")), /Bloqueado/);
  assert.ok(!rows.find((r) => r.includes("viejo")).includes("Bloquear canal"), "no channel known: nothing to block by");
  const blocked = rowsOf(p, "blocked-channels").map((r) => r.textContent);
  assert.equal(blocked.length, 1);
  assert.match(blocked[0], /luis.*20 días.*Renovar 30 días.*Desbloquear/);
  assert.ok(!p.text("blocked-channels").includes("UCluis"), "the id stays hidden");

  p.window.confirm = () => true;
  p.click([...p.$("strikes").querySelectorAll("button")].find((b) => b.textContent === "Bloquear canal"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { moderation: { blockedChannels: ["UCluis", "UCtroll"] } });
  assert.match(p.$("toasts").textContent, /Canal bloqueado/);
  const [renew, unblock] = p.$("blocked-channels").querySelectorAll("button");
  p.click(renew);
  await settle();
  const body = lastBody(p, "/api/settings");
  assert.deepEqual(Object.keys(body.moderation.blockedChannelsSince), ["UCluis"]);
  assert.ok(Math.abs(body.moderation.blockedChannelsSince.UCluis - now) < 60_000);
  p.click(unblock);
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { moderation: { blockedChannels: [] } });
  assert.match(p.$("toasts").textContent, /Canal desbloqueado/);
});

test("Seguridad: filters go in the query, rows open a drawer, pages and CSV work", async () => {
  const page = (n) => ({ from: "2026-10-01", to: "2026-10-07", total: 60, page: n, pageSize: 25, types: { b: { label: "Bravo" }, a: { label: "Alfa" } },
    items: [{ at: 1_700_000_000_000, severity: "high", label: "Algo", type: "a", actor: "luis", message: "paso algo", details: { x: 1 } }, { at: 1, severity: "weird", type: "z", message: "m", details: null }] });
  const p = await open({ routes: { "GET /api/security": (u) => page(Number(new URL(u, "http://x").searchParams.get("page") || 1)) } });
  await p.show("seguridad");
  assert.deepEqual([...p.$("sec-type").options].slice(1).map((o) => o.textContent), ["Alfa", "Bravo"]);
  assert.match(p.text("security-note"), /lo más nuevo primero/);
  option(p, "sec-severity", "high");
  p.$("sec-severity").value = "high";
  p.$("sec-q").value = " luis ";
  p.fire(p.$("security-filters"), "submit");
  await settle();
  const url = p.sent("GET", "/api/security").at(-1).url;
  assert.match(url, /severity=high/);
  assert.match(url, /q=luis/);
  assert.equal(p.$("security-count").getAttribute("role"), "status");
  assert.equal(p.text("security-count"), "60 resultados", "the server's total, not the rows on the page");
  p.click(rowsOf(p, "security-table")[0]);
  assert.match(drawer(p).textContent, /Evento de seguridad.*paso algo/s);
  assert.match(drawer(p).textContent, /"x": 1/);
  p.click(drawer(p).querySelector("button")); // Cerrar
  p.click(rowsOf(p, "security-table")[1]);
  assert.match(drawer(p).textContent, /weird/);
  p.click([...p.$("security-table").querySelectorAll(".pager button")].find((b) => b.textContent === "Siguiente"));
  await settle();
  assert.match(p.sent("GET", "/api/security").at(-1).url, /page=2/);
  p.click(p.$("security-csv"));
  assert.match(p.downloads.at(-1), /^\/api\/security\.csv\?.*severity=high/);
});

test("Seguridad: a failed read shows the error; the sidebar badge counts today's high alerts", async () => {
  const p = await open({ routes: { "GET /api/security": { status: 500, body: { error: "nope" } } } });
  await p.show("seguridad");
  assert.match(p.text("security-note"), /No se pudo cargar: nope/);
  assert.equal(p.text("security-count"), "");
  const q = await open({ routes: { "GET /api/security": { items: [], total: 3, page: 1, pageSize: 1, types: {} } } });
  await q.show("inicio");
  assert.equal(q.$("nav-security").hidden, false);
  assert.equal(q.text("nav-security"), "3");
  assert.match(q.text("home-cards"), /Alertas de seguridad hoy/);
});

const round = (over = {}) => ({ at: 1_700_000_000_000, round: 7, mode: "autopilot", messages: 4, valid: 2, greetings: 1, filtered: 1, brainMs: 1500, outputTokens: 33, costUsd: 0.0123,
  decision: { screen: "Hola" }, groups: [{ label: "Cumbia", votes: 2, applied: true }, { label: "Rock", votes: 1, applied: false }], filteredBy: { link: 2, harm: 0, other: 1 }, errors: [], ...over });
const roundsPage = (items) => ({ from: "2026-10-01", to: "2026-10-07", items, total: 80, page: 1, pageSize: 25 });

test("Registros: filters, outcome text for every kind of round, paging and the round's drawer", async () => {
  const items = [round(), round({ round: null, skipped: "no-requests" }), round({ skipped: "hourly-cap" }), round({ skipped: "brain-off" }), round({ errors: ["mal formato"], decision: null, outputTokens: null }), round({ decision: null, summary: "Resumen X" })];
  const p = await open({ routes: { "GET /api/rounds": (u) => ({ ...roundsPage(items), page: Number(new URL(u, "http://x").searchParams.get("page") || 1) }) } });
  await p.show("registros");
  const rows = rowsOf(p, "rounds-table").map((r) => r.textContent);
  assert.match(rows[1], /Sin pedidos válidos/);
  assert.match(rows[2], /Tope de pasadas por hora/);
  assert.match(rows[3], /Claude apagado: no se lo llamó/);
  assert.match(rows[4], /Descartada: mal formato/);
  assert.match(rows[5], /Resumen X/);
  assert.match(rows[0], /autopiloto/);
  option(p, "rnd-outcome", "error");
  p.$("rnd-outcome").value = "error";
  p.type(p.$("rnd-q"), "hola");
  p.fire(p.$("rounds-filters"), "submit");
  await settle();
  assert.match(p.sent("GET", "/api/rounds").at(-1).url, /outcome=error.*q=hola/);
  assert.equal(p.$("rounds-count").getAttribute("role"), "status");
  assert.equal(p.text("rounds-count"), "80 resultados", "the server's total, not the rows on the page");
  p.click(rowsOf(p, "rounds-table")[0]);
  const d = drawer(p).textContent;
  assert.match(d, /Pasada 7/);
  assert.match(d, /✔ Cumbia/);
  assert.match(d, /2 votos/);
  assert.match(d, /1 voto(?!s)/);
  assert.match(d, /2 links · 1 other/);
  assert.match(d, /US\$ 0,0123/);
  assert.match(d, /Solo para las pasadas recientes/);
  p.click(drawer(p).querySelector("button"));
  p.click(rowsOf(p, "rounds-table")[1]);
  assert.match(drawer(p).textContent, /Pasada salteada/);
  p.click(drawer(p).querySelector("button"));
  const next = () => [...p.$("rounds-table").querySelectorAll(".pager button")].find((b) => b.textContent === "Siguiente");
  next().focus();
  p.click(next());
  await settle();
  assert.match(p.sent("GET", "/api/rounds").at(-1).url, /page=2/);
  assert.match(p.text("rounds-table"), /26–50 de 80.*Página 2 de 4/);
  assert.equal(p.document.activeElement, next(), "focus stays on Siguiente in the new pager (C2)");
});

test("Registros: a failed read shows the error; a new round refreshes only page one", async () => {
  const p = await open({ routes: { "GET /api/rounds": { status: 500, body: { error: "disk" } } } });
  await p.show("registros");
  assert.match(p.text("rounds-note"), /No se pudo cargar: disk/);
  assert.equal(p.text("rounds-count"), "");
  const one = await open({ routes: { "GET /api/rounds": { ...roundsPage([round()]), total: 1 } } });
  await one.show("registros");
  one.fire(one.$("rounds-filters"), "submit");
  await settle();
  assert.equal(one.text("rounds-count"), "1 resultado");
  const q = await open({ routes: { "GET /api/rounds": roundsPage([]) } });
  await q.show("registros");
  const before = q.sent("GET", "/api/rounds").length;
  q.handlers.report();
  await settle();
  assert.equal(q.sent("GET", "/api/rounds").length, before + 1);
  assert.match(q.text("rounds-table"), /No hay pasadas/);
});

test("Registros: 'Lo entendió mal' on a live round saves the expected reading as a case", async () => {
  const readings = [{ text: "quiero cumbia", author: "luis", reading: ["genre cumbia"], brain: ["music"] }, { text: "hola", author: "mia", reading: [] }];
  const r = round();
  const p = await open({ state: { reports: [{ at: r.at, readings }] }, routes: { "GET /api/rounds": roundsPage([r]), "POST /api/review": { ok: true }, "GET /api/review": { items: [] } } });
  await p.show("registros");
  p.click(rowsOf(p, "rounds-table")[0]);
  assert.match(p.document.querySelector(".readings").textContent, /Entendió: genre cumbia · Claude: music/);
  assert.match(p.document.querySelector(".readings").textContent, /Entendió: nada/);
  p.click(p.document.querySelector(".readings button"));
  const form = drawer(p).querySelector("form");
  const sel = [...form.querySelectorAll("select")];
  sel[0].value = "rock"; // Género
  sel[1].value = "chill"; // Onda
  form.querySelector("input[type=checkbox]").checked = true;
  form.querySelector("input.input").value = " ojo ";
  p.fire(form, "submit");
  await settle();
  assert.deepEqual(lastBody(p, "/api/review"), { text: "quiero cumbia", understood: { reading: ["genre cumbia"], brain: ["music"] }, expected: { music: { genre: "rock", vibe: "chill" }, scene: {}, intents: ["chatter"] }, note: "ojo" });
  assert.match(drawer(p).textContent, /Guardado para las pruebas/);
  assert.match(p.$("toasts").textContent, /Caso guardado/);
});

test("'Lo entendió mal' asks to turn the review on when it is off, and a rejected save keeps the form", async () => {
  const r = round();
  const routes = { "GET /api/rounds": roundsPage([r]), "POST /api/review": { status: 400, body: { error: "full" } } };
  const p = await open({ state: { reports: [{ at: r.at, readings: [{ text: "hola", author: "mia", reading: [] }] }] }, routes });
  p.app.state.settings.review.enabled = false;
  await p.show("registros");
  p.click(rowsOf(p, "rounds-table")[0]);
  p.click(p.document.querySelector(".readings button"));
  assert.match(p.$("toasts").textContent, /Prendé «Guardar los casos que marque» en Datos y retención → Lo entendió mal/);
  p.app.state.settings.review.enabled = true;
  p.click(p.document.querySelector(".readings button"));
  p.fire(drawer(p).querySelector("form"), "submit");
  await settle();
  assert.ok(drawer(p).querySelector("form"), "the form stays so it can be retried");
});

test("Configuración: retention and review save, the export downloads, saved cases list and delete", async () => {
  let list = { items: [{ id: 5, at: 1_700_000_000_000, text: "pone cumbia", expected: { music: { genre: "cumbia", vibe: "chill", bpm: "up" }, scene: { waves: "up" } } }, { id: 6, at: 1, text: "nada", expected: {} }] };
  const p = await open({ routes: { "POST /api/settings": ok({ settings: { ...settings(), review: { enabled: false, days: 7 } } }), "GET /api/review": () => list, "POST /api/review/delete": () => { list = { items: [] }; return { ok: true }; } } });
  await p.show("datos");
  assert.match(p.text("config-general"), /Desarrollo/);
  assert.doesNotMatch(p.text("config-general"), /npm run|Puerto/);
  assert.match(p.text("config-tech"), /npm run dev/);
  assert.match(p.text("config-tech"), /Puerto de la escena8081/);
  assert.match(p.text("config-tech"), /8081/);
  assert.match(p.text("config-storage"), /Última copia/);
  const rows = rowsOf(p, "review-table").map((r) => r.textContent);
  assert.match(rows[0], /género: Cumbia · onda: tranqui · tempo: más rápido · olas: más olas/);
  assert.match(rows[1], /nada/);
  p.$("ret-rounds").value = "10";
  p.$("ret-security").value = "20";
  p.$("ret-audit").value = "30";
  p.click(p.$("retention-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { retention: { roundsDays: 10, securityDays: 20, auditDays: 30 } });
  assert.match(p.$("toasts").textContent, /Retención guardada/);
  p.$("review-enabled").checked = false;
  p.$("review-days").value = "14";
  p.click(p.$("review-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { review: { enabled: false, days: 14 } });
  assert.match(p.$("toasts").textContent, /No se guardan casos/);
  p.click(p.$("review-export"));
  assert.equal(p.downloads.at(-1), "/api/review.jsonl");
  p.click(p.$("review-table").querySelector("button.danger"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/review/delete"), { id: 5 });
  assert.match(p.text("review-table"), /Todavía no hay casos guardados/);
});

test("Configuración: production, no storage info, and live state updates", async () => {
  const p = await open({ state: { storage: null }, routes: { "GET /api/review": { items: [] } } });
  p.app.state.config.mode = "production";
  await p.show("datos");
  assert.match(p.text("config-general"), /Producción/);
  assert.match(p.text("config-storage"), /Estado/);
  p.app.state.settings.blocks.blockMinutes = 90;
  p.handlers.state();
  assert.match(p.text("config-general"), /90 min · una pasada cada 5 min/);
});

test("Pedidos sin cubrir: lists what was asked, moves one to the backlog and sets backlog states", async () => {
  const uncovered = { items: [
    { kind: "artist", name: "Soda", count: 5, mappedTo: "rock", lastAt: 1_700_000_000_000, firstAt: 1, examples: ["poné soda"] },
    { kind: "weird", name: "Luis", count: 1, mappedTo: null, lastAt: 1, firstAt: 1, examples: [] },
  ] };
  let backlog = { items: [{ id: 3, kind: "song", name: "Luis", total: 2, status: "pendiente" }] };
  const promote = () => { backlog = { items: [...backlog.items, { id: 4, kind: "artist", name: "Soda", total: 5, status: "pendiente" }] }; return { ok: true }; };
  const p = await open({ routes: { "GET /api/uncovered": uncovered, "GET /api/backlog": () => backlog, "POST /api/uncovered/promote": promote, "POST /api/backlog/status": { ok: true } } });
  await p.show("pedidos");
  const rows = rowsOf(p, "pedidos-body");
  assert.match(rows[0].textContent, /Artista.*5.*Rock/);
  assert.equal(p.$("pedidos-count").getAttribute("role"), "status");
  assert.equal(p.text("pedidos-count"), "2 resultados");
  assert.match(rows[1].textContent, /weird.*—/);
  p.click(rows[0].querySelector("button.btn"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/uncovered/promote"), { kind: "artist", name: "Soda" });
  assert.match(p.$("toasts").textContent, /«Soda» pasó al backlog/);
  const done = rowsOf(p, "pedidos-body")[0].querySelector("button.btn");
  assert.equal(done.textContent, "En el backlog");
  assert.equal(done.disabled, true);
  p.click(rowsOf(p, "pedidos-body")[0].querySelector(".row-open")); // the drawer, through the row's button
  assert.match(drawer(p).textContent, /poné soda/);
  const sel = p.$("backlog-body").querySelector("select");
  p.click(sel);
  sel.value = "agregado";
  p.fire(sel, "change");
  await settle();
  assert.deepEqual(lastBody(p, "/api/backlog/status"), { id: 3, status: "agregado" });
  assert.match(p.$("toasts").textContent, /«Luis»: agregado/);
  p.$("ped-from").value = "2026-01-01";
  p.fire(p.$("pedidos-filters"), "submit");
  await settle();
  assert.match(p.sent("GET", "/api/uncovered").at(-1).url, /from=2026-01-01/);
  p.click(p.$("pedidos-csv"));
  assert.match(p.downloads.at(-1), /^\/api\/uncovered\.csv\?from=2026-01-01/);
});

test("Pedidos sin cubrir: before the radio has noted anything the page says so", async () => {
  const p = await open({ routes: { "GET /api/backlog": { items: [] } } });
  p.window.FMAPI.uncovered = async () => null;
  await p.show("pedidos");
  assert.match(p.text("pedidos-body"), /Todavía no hay datos/);
  assert.equal(p.text("pedidos-count"), "");
});

const day = (date, over = {}) => ({ date, messages: 10, valid: 8, authors: 3, filtered: 2, rounds: 5, brainOnMinutes: 60, brainOffMinutes: 30, autopilotMinutes: 5, autopilotEntries: 1, greetingsShown: 2, shownOnScreen: 1, visitsDone: 1, security: { total: 2 }, filteredBy: { link: 2 }, genreMinutes: { cumbia: 30, jazz: 5 }, vibeMinutes: { chill: 20 }, ...over });
const stats = () => ({ from: "2026-10-01", to: "2026-10-03", days: [day("2026-10-01"), day("2026-10-03", { security: undefined })], top: [{ label: "cumbia", votes: 4 }, { label: "rock", votes: 1 }],
  totals: { messages: 20, valid: 16, authors: 6, filtered: 4, rounds: 10, skippedOff: 1, skippedCap: 2, brainOnMinutes: 120, brainOffMinutes: 60, autopilotMinutes: 10, autopilotEntries: 1, greetingsShown: 4, shownOnScreen: 2, visitsQueued: 3, visitsDone: 2, visitsDropped: 1, inputTokens: 1000, cacheCreationTokens: 10, cacheReadTokens: 90, outputTokens: 500, costUsd: 1.2, brainCalls: 4, brainMs: 8000, brainErrors: 1 } });

test("Resumen: cards, chart, tops and the table from /api/stats; presets reload; CSV downloads the range", async () => {
  const p = await open({ routes: { "GET /api/stats": stats() } });
  await p.show("resumen");
  assert.ok(p.sent("GET", "/api/stats").length >= 1);
  const cards = p.text("stats-cards");
  assert.match(cards, /Audiencia/);
  assert.match(cards, /4 \(4 links\)/);
  assert.match(cards, /1 vez/);
  assert.match(p.text("stats-top"), /4 votos/);
  assert.match(p.text("stats-top"), /1 voto(?!s)/);
  assert.match(p.text("stats-genres"), /Cumbia/);
  assert.match(p.text("stats-genres"), /jazz/);
  assert.match(p.text("stats-vibes"), /Tranqui/);
  assert.equal(p.$("stats-chart").children.length, 3);
  assert.equal(rowsOf(p, "stats-table").length, 2);
  const before = p.sent("GET", "/api/stats").length;
  p.click(p.$("stats-presets").querySelector("button"));
  await settle();
  assert.equal(p.sent("GET", "/api/stats").length, before + 1);
  await p.show("resumen"); // a second visit reloads with the current range
  assert.equal(p.sent("GET", "/api/stats").length, before + 2);
  p.click(p.$("stats-csv"));
  assert.match(p.downloads.at(-1), /^\/api\/stats\.csv\?from=/);
});

test("Resumen: empty data and a failed read", async () => {
  const empty = { from: "2026-10-01", to: "2026-10-01", days: [], top: undefined, totals: { ...stats().totals, filtered: 0, brainCalls: 0, autopilotEntries: 2 } };
  const p = await open({ routes: { "GET /api/stats": empty } });
  await p.show("resumen");
  assert.match(p.text("stats-top"), /Todavía nada/);
  assert.match(p.text("stats-cards"), /2 veces/);
  const bad = await open({ routes: { "GET /api/stats": { status: 500, body: { error: "x" } } } });
  await bad.show("resumen");
  assert.match(bad.text("stats-note"), /No se pudo cargar: x/);
});

const cday = (date, over = {}) => ({ date, claude: { rounds_usd: 1, composer_usd: 0.5, tokens: { in: 100, out: 50, cache_read: 10, cache_write: 5 }, equivalent_usd: 2, limit_warnings: 1 }, infra_usd: 0.3, infra_source: "entered", total_usd: 1.8, hours_on_air: 6, ...over });
const costs = (over = {}) => ({ from: `${today().slice(0, 7)}-01`, to: today(), billing: "subscription", month_to_date_usd: 9, projected_month_usd: 20, budgets: { daily_usd: 2, monthly_usd: 40, stop_brain_at_budget: true },
  days: [cday(today()), cday(`${today().slice(0, 7)}-01`, { infra_source: "estimated" })], ...over });

test("Costos: cards, the table by day and by month; Claude: the budget meters and form (#526)", async () => {
  const p = await open({ routes: { "GET /api/costs": costs(), "POST /api/costs/budgets": { ok: true } } });
  await p.show("costos");
  assert.match(p.text("costs-cards"), /Total del período/);
  assert.match(p.text("costs-cards"), /Equivale por API/);
  assert.match(p.text("costs-cards"), /2 avisos de límite del plan/);
  assert.match(p.text("costs-note"), /estima/);
  assert.equal(p.text("costs-table-title"), "Día por día");
  assert.match(p.text("costs-table"), /\(est\.\)/);
  p.$("costs-group").value = "month";
  p.fire(p.$("costs-group"), "change");
  await settle();
  assert.equal(p.text("costs-table-title"), "Mes por mes");
  assert.equal(rowsOf(p, "costs-table").length, 1);
  p.click(p.$("costs-csv"));
  assert.match(p.downloads.at(-1), /^\/api\/costs\.csv\?from=/);
  await p.show("costos");
  // Costos shows the budget read-only (#531): the same bars, no input, and a link to Claude's page where it is edited.
  const view = p.$("costs-budget-card");
  assert.match(view.textContent, /Claude hoy/);
  assert.match(view.textContent, /Claude este mes/);
  assert.match(view.textContent, /US\$ 1,50 de US\$ 2,00/);
  assert.equal(view.querySelectorAll("input, select, textarea, button").length, 0, "no control to change it");
  const link = view.querySelector("a");
  assert.equal(link.getAttribute("href"), "#/claude");
  assert.match(link.textContent, /Cambiar el presupuesto en Claude/);
  // The budget is Claude's now: its meters and form load with that page.
  await p.show("claude");
  assert.match(p.text("costs-budgets"), /Claude hoy/);
  assert.equal(p.$("budget-daily").value, "2");
  assert.equal(p.$("budget-stop").checked, true);
  const reads = p.sent("GET", "/api/costs").length;
  p.$("budget-daily").value = "";
  p.$("budget-monthly").value = "55";
  p.$("budget-stop").checked = false;
  p.click(p.$("budget-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/costs/budgets"), { daily_usd: null, monthly_usd: 55, stop_brain_at_budget: false });
  assert.match(p.$("toasts").textContent, /Presupuesto guardado/);
  assert.equal(p.sent("GET", "/api/costs").length, reads + 1, "saving reads the budgets again");
});

test("Costos: API billing, budget thresholds, no hours, and a failed read", async () => {
  const apiBilling = costs({ billing: "api", budgets: undefined, days: [cday(today(), { hours_on_air: 0 })] });
  const p = await open({ routes: { "GET /api/costs": apiBilling } });
  await p.show("costos");
  assert.match(p.text("costs-cards"), /Avisos de límite/);
  assert.match(p.text("costs-cards"), /Sin horas al aire/);
  await p.show("claude");
  assert.match(p.text("costs-budgets"), /sin presupuesto/);
  const warn = await open({ routes: { "GET /api/costs": costs({ budgets: { daily_usd: 1.8, monthly_usd: 1.8 } }) } });
  await warn.show("claude");
  assert.match(warn.text("costs-budgets"), /Pasó el 80%/);
  const full = await open({ routes: { "GET /api/costs": costs({ budgets: { daily_usd: 1, monthly_usd: 1 } }) } });
  await full.show("claude");
  assert.match(full.text("costs-budgets"), /Llegó al presupuesto/);
  const bad = await open({ routes: { "GET /api/costs": { status: 500, body: { error: "c" } } } });
  await bad.show("costos");
  assert.match(bad.text("costs-note"), /No se pudo cargar: c/);
  await bad.show("claude");
  assert.match(bad.text("costs-budgets"), /No se pudo cargar: c/);
});

test("Costos: under 1 hour on air the cost per hour is a dash with a note, never a US$ figure (C3)", async () => {
  const card = (p) => [...p.$("costs-cards").children].find((c) => /Costo por hora al aire/.test(c.textContent)).textContent;
  const note = "Menos de 1 hora al aire en el período: todavía no hay un promedio";
  // The report says so (null), and an older report without the field falls back to the same rule.
  for (const report of [costs({ days: [cday(today(), { hours_on_air: 0.5 })], hours_on_air: 0.5, min_hours_for_rate: 1, cost_per_hour_usd: null }), costs({ days: [cday(today(), { hours_on_air: 0.5 })] })]) {
    const p = await open({ routes: { "GET /api/costs": report } });
    await p.show("costos");
    const text = card(p);
    assert.match(text, /—/);
    assert.match(text, new RegExp(note));
    assert.doesNotMatch(text, /US\$/);
  }
  // From 1 hour, the report's figure and the hours.
  const p = await open({ routes: { "GET /api/costs": costs({ hours_on_air: 12, min_hours_for_rate: 1, cost_per_hour_usd: 0.25 }) } });
  await p.show("costos");
  assert.match(card(p), /US\$ 0,25/);
  assert.match(card(p), /12 horas al aire en el período/);
});

test("Inicio: the health cards, the preview toggle and the live updates", async () => {
  const p = await open({ state: { lastReport: report(), sceneState: { mode: "autopilot" }, storage: { bytes: 1e6, warnMb: 1, over: true, lastBackup: null }, visits: { now: { name: "Luis", kind: "x" }, waiting: [] } }, routes: { "GET /api/monitor/frame-status": { state: "live", ageMs: 2_000, at: NOW - 2_000 } } });
  await p.show("inicio");
  const cards = p.text("home-cards");
  for (const t of ["Transmisión", "Escena conectada", "chat emulado", "Autopiloto", "Activo", "Consumo hoy", "Luis en la playa", "Nadie en la fila", "Próxima pasada", "Última: pasada 4", "Pasó el aviso", "sin copia todavía"]) assert.ok(cards.includes(t), t);
  assert.match(p.text("home-updated"), /Actualizado/);
  assert.match(p.text("home-preview"), /Una miniatura/);
  // The preview is the on-air frame (#392), never a copy of the scene.
  p.click(p.$("home-preview").querySelector("button"));
  await settle();
  assert.equal(p.$("home-preview").querySelector("iframe"), null);
  assert.equal(p.$("home-preview").querySelector("img").getAttribute("src"), `/api/monitor/frame?t=${NOW - 2_000}`);
  assert.match(p.text("home-preview"), /En vivo · hace 2 s/);
  p.click(p.$("home-preview").querySelector("button"));
  assert.equal(p.$("home-preview").querySelector("img"), null);
  const polls = p.sent("GET", "/api/monitor/frame-status").length;
  p.timers.tick(10_000);
  await settle();
  assert.equal(p.sent("GET", "/api/monitor/frame-status").length, polls, "no polling with the preview hidden");
  p.click(p.$("home-preview").querySelector("button"));
  await p.show("claude"); // leaving Inicio hides the live preview
  assert.equal(p.$("home-preview").querySelector("img"), null);
  await p.show("inicio");
  p.app.state.running = true;
  p.handlers.tick();
  assert.match(p.text("home-cards"), /Decidiendo…/);
  p.app.state.running = false;
  p.handlers.tick();
  assert.doesNotMatch(p.text("home-cards"), /Decidiendo…/);
  p.app.state.health = null;
  for (const e of ["usage", "state", "settings", "brain", "block"]) p.handlers[e]();
  assert.match(p.text("home-cards"), /Sin escena/);
});

// The chat card's silence warning is a settings card (#527): Guardar only with changes, Deshacer, the factory value.
const youtube = (silentWarnHours) => ({ marginUnits: 1000, messagesUnits: 3000, activeSeconds: 20, quietSeconds: 90, emptySeconds: 300, silentWarnHours });
const silenceState = (hours) => ({ settings: { ...settings(), youtube: youtube(hours) }, settingsDefaults: { youtube: youtube(2) } });

test("#531 C3: Inicio's silence warning saves on the one save model, with its factory value and Deshacer", async () => {
  const p = await open({ state: silenceState(3), routes: { "POST /api/settings": ok() } });
  await p.show("inicio");
  const input = p.$("home-silent-hours");
  assert.equal(input.value, "3");
  assert.equal(p.$("home-silent-save").disabled, true, "nothing to save yet");
  const hint = p.$("home-cards").querySelector("[data-factory-for=home-silent-hours]");
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, "de fábrica: 2");
  // Out of range: said here, nothing sent, the draft stays.
  p.type(input, "30");
  p.click(p.$("home-silent-save"));
  await settle();
  assert.match(p.text("toasts"), /Poné entre 0,5 y 24 horas/);
  assert.equal(p.sent("POST", "/api/settings").length, 0);
  p.type(input, "1.5");
  assert.deepEqual([...p.window.FMSettingsForm.unsaved()], ["silence"], "leaving the page asks first");
  p.click(p.$("home-silent-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { youtube: { silentWarnHours: 1.5 } });
  const undo = [...p.$("toasts").querySelectorAll("button")].find((b) => b.textContent === "Deshacer");
  assert.ok(undo, "the toast offers Deshacer");
  p.click(undo);
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { youtube: { silentWarnHours: 3 } });
  // "Valores de fábrica" fills the default to review, without saving.
  const posts = p.sent("POST", "/api/settings").length;
  p.click(p.$("home-silent-defaults"));
  assert.equal(input.value, "2");
  assert.equal(p.$("home-silent-save").disabled, false);
  assert.equal(p.sent("POST", "/api/settings").length, posts);
});

test("#531 C3: Inicio goes on updating its cards while the silence warning is being written, focus and draft kept", async () => {
  const p = await open({ state: silenceState(2) });
  await p.show("inicio");
  const input = p.reveal(p.$("home-silent-hours"));
  input.focus();
  p.type(input, "4");
  p.app.state.running = true;
  p.app.state.health = { sceneConnected: false, chat: { source: "youtube", connected: false } };
  p.handlers.state();
  p.handlers.settings();
  assert.match(p.text("home-cards"), /Sin escena/);
  assert.match(p.text("home-cards"), /Decidiendo…/);
  assert.match(p.text("home-cards"), /Desconectado/, "the chat's own card too");
  assert.equal(p.document.activeElement, input);
  assert.equal(p.$("home-silent-hours"), input);
  assert.equal(input.value, "4");
  const titles = [...p.$("home-cards").querySelectorAll("h2")].map((h) => h.textContent);
  assert.deepEqual(titles.slice(0, 3), ["Transmisión", "Música", "Chat de YouTube"], "in their order");
  assert.equal(new Set(titles).size, titles.length, "no card twice");
});

test("C3: Inicio shows the composer model and the average cost per track today, or — with no track", async () => {
  const music = { creativity: 0.7, repetition: 0.4, complexity: 0.6, model: "sonnet" };
  const today = { brainCalls: 2, inputTokens: 100, cacheCreationTokens: 10, cacheReadTokens: 5, outputTokens: 40, costUsd: 0.5, brainMs: 5000, skippedOff: 1 };
  const card = (q) => [...q.$("home-cards").children].find((c) => c.textContent.includes("Música hoy"));
  const p = await open({ state: { settings: { ...settings(), music }, usage: { today, composerToday: { tracks: 3, costUsd: 0.03 } } } });
  await p.show("inicio");
  assert.ok(card(p), "no music card");
  assert.match(card(p).textContent, /Sonnet/);
  assert.match(card(p).textContent, /US\$ 0,01 por tema/);
  assert.match(card(p).textContent, /3 temas compuestos hoy/);
  for (const composerToday of [{ tracks: 0, costUsd: 0 }, undefined]) {
    const q = await open({ state: { settings: { ...settings(), music: { ...music, model: "haiku" } }, usage: { today, composerToday } } });
    await q.show("inicio");
    assert.match(card(q).textContent, /Haiku/);
    assert.match(card(q).textContent, /—/);
    assert.doesNotMatch(card(q).textContent, /US\$/);
  }
});

test("Claude: the Música card saves the creative controls and the composer model through /api/settings", async () => {
  const music = { creativity: 0.55, repetition: 0.5, complexity: 0.5, model: "haiku" };
  const settingsDefaults = { music: { ...music, repertoire: { mode: "off", share: 0, minRating: 4, windowHours: 6 } } };
  const p = await open({ state: { settings: { ...settings(), music }, settingsDefaults }, routes: { "POST /api/settings": ok() } });
  await p.show("claude");
  assert.equal(p.$("admin-music-creativity").value, "0.55");
  assert.equal(p.$("admin-music-model").value, "haiku");
  p.$("admin-music-creativity").value = "0.8";
  p.$("admin-music-repetition").value = "0.3";
  p.$("admin-music-complexity").value = "0.9";
  p.$("admin-music-model").value = "sonnet";
  p.click(p.$("admin-music-save"));
  await settle();
  // An older section without the repertoire shows its defaults, the share off unless the mode is "share".
  assert.equal(p.$("admin-music-repertoire-mode").value, "off");
  assert.equal(p.$("admin-music-repertoire-share").disabled, true);
  assert.deepEqual(lastBody(p, "/api/settings"), { music: { creativity: 0.8, repetition: 0.3, complexity: 0.9, surprises: 0.35, trackMinutes: 5, composerTimeoutSeconds: 60, maxCompositionsPerHour: 20, chatWindowMinutes: 15, claudeOnlyWithChat: true, model: "sonnet", repertoire: { mode: "off", share: 0, minRating: 4, windowHours: 6 } } });
});

test("Claude › Música: the repertoire's mode, share, rating and window are shown and saved (#333)", async () => {
  const music = { creativity: 0.55, repetition: 0.5, complexity: 0.5, model: "haiku", repertoire: { mode: "unavailable", share: 10, minRating: 5, windowHours: 12 } };
  const p = await open({ state: { settings: { ...settings(), music } }, routes: { "POST /api/settings": ok() } });
  await p.show("claude");
  assert.equal(p.$("admin-music-repertoire-mode").value, "unavailable");
  assert.equal(p.$("admin-music-repertoire-min-rating").value, "5");
  assert.equal(p.$("admin-music-repertoire-window").value, "12");
  assert.equal(p.$("admin-music-repertoire-share").disabled, true);
  p.$("admin-music-repertoire-mode").value = "share";
  p.$("admin-music-repertoire-mode").dispatchEvent(new p.window.Event("change"));
  assert.equal(p.$("admin-music-repertoire-share").disabled, false);
  p.$("admin-music-repertoire-share").value = "30";
  p.click(p.$("admin-music-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings").music.repertoire, { mode: "share", share: 30, minRating: 5, windowHours: 12 });
});

// The music on air (#347): from health.music, the kiosk's state and the last recovery, each with its time.
test("C3: Inicio says whether the music is playing or silent since when, and the last recovery with its time", async () => {
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Música"));
  const health = (music) => ({ sceneConnected: true, chat: { source: "youtube", connected: true }, music });
  const playing = await open({ state: { health: health({ state: "playing", since: NOW - 600_000, lastRecovery: null }) } });
  await playing.show("inicio");
  assert.ok(card(playing), "no music card");
  assert.match(card(playing).textContent, /Sonando/);
  assert.match(card(playing).textContent, /Sin recuperaciones/);
  assert.ok(card(playing).querySelector(".badge.ok"));
  const silentSince = NOW - 120_000;
  const recoveredAt = NOW - 60_000;
  const silent = await open({ state: { health: health({ state: "silent", since: silentSince, lastRecovery: { stage: "restart", at: recoveredAt } }) } });
  await silent.show("inicio");
  assert.ok(card(silent).textContent.includes(`En silencio desde ${hhmm(silentSince)}`), card(silent).textContent);
  assert.ok(card(silent).textContent.includes(`Última recuperación: ${hhmm(recoveredAt)} · reinicio del motor`), card(silent).textContent);
  assert.ok(card(silent).querySelector(".badge.danger"));
  for (const [stage, label] of [["reload", "recarga de la página"], ["browser", "reinicio del navegador"], ["replay", "tema nuevo"]]) {
    const p = await open({ state: { health: health({ state: "playing", since: NOW, lastRecovery: { stage, at: recoveredAt } }) } });
    await p.show("inicio");
    assert.ok(card(p).textContent.includes(`Última recuperación: ${hhmm(recoveredAt)} · ${label}`), card(p).textContent);
  }
  for (const music of [{ state: "unknown", since: null, lastRecovery: null }, undefined]) {
    const p = await open({ state: { health: health(music) } });
    await p.show("inicio");
    assert.match(card(p).textContent, /Sin datos/);
  }
  // A new state from the controller redraws it.
  silent.app.state.health = health({ state: "playing", since: NOW, lastRecovery: { stage: "restart", at: recoveredAt } });
  silent.handlers.state();
  assert.match(card(silent).textContent, /Sonando/);
});

// The public site's feed (#331): Inicio shows its counters only, off, sending or retrying.
test("#331: Inicio shows the public feed's counters: off, sending or retrying", async () => {
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Sitio público"));
  const health = (publicFeed) => ({ sceneConnected: true, chat: { source: "youtube", connected: true }, publicFeed });
  const counters = (over = {}) => ({ sent: 1200, failed: 3, batches: 400, queued: 0, errors: 0, retryMs: 0, dropped: { invalid: 0, overflow: 2, stale: 1, refused: 0 }, ...over });
  const none = await open({ state: { health: { sceneConnected: true, chat: { source: "youtube", connected: true } } } });
  await none.show("inicio");
  assert.equal(card(none), undefined, "an older controller: no card");
  const off = await open({ state: { health: health(null) } });
  await off.show("inicio");
  assert.match(card(off).textContent, /Apagado/);
  const on = await open({ state: { health: health(counters()) } });
  await on.show("inicio");
  assert.match(card(on).textContent, /Enviando/);
  assert.match(card(on).textContent, /1\.200 mensajes enviados · 3 envíos fallidos/);
  assert.match(card(on).textContent, /3 viejos o de más/);
  assert.ok(card(on).querySelector(".badge.ok"));
  const invalid = await open({ state: { health: health(counters({ dropped: { invalid: 2, overflow: 0, stale: 0, refused: 0 } })) } });
  await invalid.show("inicio");
  assert.ok(card(invalid).querySelector(".badge.warn"));
  const retrying = await open({ state: { health: health(counters({ retryMs: 32_000 })) } });
  await retrying.show("inicio");
  assert.match(card(retrying).textContent, /Reintentando/);
  assert.match(card(retrying).textContent, /Próximo intento en 32 s/);
});

// The kiosk's late notes (#370): Inicio's music card shows the count while it is above 0.
test("#370 C4: Inicio's music card shows the late notes per minute while there are any", async () => {
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Música"));
  const health = (music) => ({ sceneConnected: true, chat: { source: "youtube", connected: true }, music });
  const base = { state: "playing", since: NOW - 600_000, lastRecovery: null, onAir: null, onAirSilentSince: null, lastRestart: null };
  const late = await open({ state: { health: health({ ...base, lateNotes: { perMinute: 4, at: NOW } }) } });
  await late.show("inicio");
  assert.ok(card(late).textContent.includes("Notas tarde: 4/min"), card(late).textContent);
  for (const lateNotes of [{ perMinute: 0, at: NOW }, null, undefined]) {
    const p = await open({ state: { health: health({ ...base, lateNotes }) } });
    await p.show("inicio");
    assert.ok(!card(p).textContent.includes("Notas tarde"), card(p).textContent);
  }
});

// What goes on air (#359): the level the controller read from the sink's monitor, and the last browser restart with
// its source, next to the page's own report.
test("#359 C3: Inicio shows the on-air level, the last restart and a silent air while the page plays", async () => {
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Música"));
  const health = (music) => ({ sceneConnected: true, chat: { source: "youtube", connected: true }, music });
  const base = { state: "playing", since: NOW - 600_000, lastRecovery: null, onAir: null, onAirSilentSince: null, lastRestart: null };
  const readAt = NOW - 20_000;
  const loud = await open({ state: { health: health({ ...base, onAir: { db: -15.2, at: readAt } }) } });
  await loud.show("inicio");
  assert.ok(card(loud).textContent.includes(`Al aire: −15 dB (${hhmm(readAt)})`), card(loud).textContent);
  assert.match(card(loud).textContent, /Sin reinicios/);
  assert.ok(card(loud).querySelector(".badge.ok"));
  for (const onAir of [null, { db: null, at: readAt }]) {
    const p = await open({ state: { health: health({ ...base, onAir }) } });
    await p.show("inicio");
    assert.match(card(p).textContent, /Al aire: sin medición/);
    assert.ok(card(p).querySelector(".badge.ok"), "no measurement is never a silence");
  }
  const restartAt = NOW - 300_000;
  for (const [source, label] of [["on_air", "no salía sonido al aire"], ["page", "la escena dejó de sonar"]]) {
    const p = await open({ state: { health: health({ ...base, onAir: { db: -15, at: readAt }, lastRestart: { at: restartAt, source } }) } });
    await p.show("inicio");
    assert.ok(card(p).textContent.includes(`Último reinicio: ${hhmm(restartAt)} · ${label}`), card(p).textContent);
  }
  // The on-air ladder's step (#414): which restart ran.
  for (const [step, label] of [["browser", "reinicio del navegador"], ["audio", "reinicio del audio, el navegador y el stream"], ["stack", "reinicio de toda la radio"]]) {
    const p = await open({ state: { health: health({ ...base, onAir: { db: -91, at: readAt }, lastRestart: { at: restartAt, source: "on_air", step } }) } });
    await p.show("inicio");
    assert.ok(card(p).textContent.includes(`Último reinicio: ${hhmm(restartAt)} · no salía sonido al aire · ${label}.`), card(p).textContent);
  }
  // The page says it plays, but the air is silent: danger, since when.
  const silentAt = NOW - 45_000;
  const mute = await open({ state: { health: health({ ...base, onAir: { db: -91, at: readAt }, onAirSilentSince: silentAt }) } });
  await mute.show("inicio");
  assert.ok(card(mute).textContent.includes(`Sin sonido al aire desde ${hhmm(silentAt)}`), card(mute).textContent);
  assert.ok(card(mute).querySelector(".badge.danger"));
  assert.ok(card(mute).textContent.includes("Al aire: −91 dB"), card(mute).textContent);
  // The waves alone are not a silence on air.
  const waves = await open({ state: { health: health({ ...base, onAir: { db: -40, at: readAt } }) } });
  await waves.show("inicio");
  assert.ok(card(waves).querySelector(".badge.ok"));
});

test("C4: Inicio shows the emergency door open until its time, and nothing when it is closed or past", async () => {
  const until = NOW + 3600_000;
  const p = await open({ state: { localDoor: { until } } });
  await p.show("inicio");
  const card = [...p.$("home-cards").children].find((c) => c.textContent.includes("Puerta local de emergencia"));
  assert.ok(card, "no door card");
  const time = new Date(until).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  assert.match(card.textContent, /Abierta hasta/);
  assert.ok(card.textContent.includes(`Abierta hasta ${time}`), card.textContent);
  assert.ok(card.querySelector(".badge.danger"), "the door is not shown as danger");
  for (const localDoor of [null, { until: NOW - 1000 }]) {
    const q = await open({ state: { localDoor } });
    await q.show("inicio");
    assert.doesNotMatch(q.text("home-cards"), /Puerta local de emergencia/);
  }
});

// YouTube's quota (#357): the day's count against the limit, Google's reset in Argentina time, a warning above 80 %.
test("C4: Inicio shows YouTube's quota, with a warning and the reset time above 80 %", async () => {
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Cuota de YouTube"));
  const resetAt = Date.UTC(2026, 9, 21, 7, 0); // midnight in Los Angeles: 04:00 in Argentina
  const youtube = (used, extra = {}) => ({ state: "live", transport: "stream", quota: { day: "2026-10-20", used, perDay: 10_000, resetAt, exhaustedUntil: null }, ...extra });

  const high = await open({ state: { youtube: youtube(8_500) } });
  await high.show("inicio");
  assert.ok(card(high), "no quota card");
  const text = card(high).textContent;
  assert.ok(text.includes(`${(8_500).toLocaleString("es-AR")} / ${(10_000).toLocaleString("es-AR")} unidades (85 %)`), text);
  assert.ok(text.includes(`se renueva a las ${hhmm(resetAt)}`), text);
  assert.ok(card(high).querySelector(".badge.warn"), "no warning above 80 %");

  const low = await open({ state: { youtube: youtube(4_000) } });
  await low.show("inicio");
  assert.ok(card(low).querySelector(".badge.ok"), "under 80 % it is fine");
  assert.ok(!card(low).querySelector(".badge.warn"));

  const out = await open({ state: { youtube: youtube(10_000, { state: "quota-exhausted", quota: { day: "2026-10-20", used: 10_000, perDay: 10_000, resetAt, exhaustedUntil: resetAt + 60_000 } }) } });
  await out.show("inicio");
  assert.ok(card(out).querySelector(".badge.danger"), "an exhausted quota is danger");
  assert.ok(card(out).textContent.includes(`sin cuota hasta ${hhmm(resetAt + 60_000)}; la radio sigue sonando`), card(out).textContent);

  const none = await open({ state: { youtube: null } });
  await none.show("inicio");
  assert.equal(card(none), undefined, "no card without the YouTube chat");
});

// #531 C4: the badge says who wrote a bot line, so its text drops the radio's prefix (the current one and the old
// one, both from the config); a line that is not the bot's is shown untouched, prefix and all.
test("#531 C4: Monitor drops the radio's prefix from the bot's lines only", async () => {
  const prefixes = ["🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): "];
  const p = await open({ state: { config: { mode: "development", scenePort: 8081, wsPort: 8082, catalog, botPrefixes: prefixes } } });
  await p.show("monitor");
  const text = (li) => li.querySelector(".line").lastChild.textContent;
  p.handlers.chat({ id: 1, author: "DiloFM (IA)", text: "🤖 DiloFM (IA): hola, chicos", bot: true });
  p.handlers.chat({ id: 2, author: "Radio", text: "🤖 DiluxOne FM (IA): una vieja", bot: true });
  p.handlers.chat({ id: 3, author: "@pepe", text: "🤖 DiloFM (IA): no soy la radio" });
  p.handlers.chat({ id: 4, author: "DiloFM (IA)", text: "sin prefijo", bot: true });
  const lines = [...p.$("monitor-chat").children];
  assert.deepEqual(lines.map(text), ["hola, chicos", "una vieja", "🤖 DiloFM (IA): no soy la radio", "sin prefijo"]);
  assert.deepEqual(lines.map((li) => li.classList.contains("bot")), [true, true, false, true]);
  assert.equal(lines[0].querySelector(".who-name").textContent, "DiloFM (IA)", "the badge still names the bot");
});

// How the chat is read (#513): the stream, or list polling every N s, and why, in words and counts only.
test("C3 (#513): Inicio says how the chat is read, by list every N s because of the quota", async () => {
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Lectura del chat"));
  const resetAt = Date.UTC(2026, 11, 19, 8, 0); // midnight in Los Angeles: 05:00 in Argentina
  const youtube = (reading) => ({ state: "live", transport: reading.transport, reading, quota: { day: "2026-12-18", used: 3_294, perDay: 10_000, resetAt, exhaustedUntil: null }, chatWarning: null, broadcastRecovery: null });

  const quota = await open({ state: { youtube: youtube({ transport: "list", everyMs: 14_400, reason: "quota" }) } });
  await quota.show("inicio");
  assert.ok(card(quota), "no reading card");
  assert.ok(card(quota).textContent.includes(`Por lista cada 14 s por la cuota: el stream vuelve cuando entre (se renueva a las ${hhmm(resetAt)}).`), card(quota).textContent);
  assert.ok(card(quota).querySelector(".badge.warn"), "list polling for the quota is a warning");

  const stream = await open({ state: { youtube: youtube({ transport: "stream", everyMs: null, reason: null }) } });
  await stream.show("inicio");
  assert.ok(card(stream).textContent.includes("Por stream, casi en tiempo real."), card(stream).textContent);
  assert.ok(card(stream).querySelector(".badge.ok"));

  const failing = await open({ state: { youtube: youtube({ transport: "list", everyMs: 60_000, reason: "stream-failing" }) } });
  await failing.show("inicio");
  assert.match(card(failing).textContent, /Por lista cada 60 s: el stream de YouTube falla/);
  assert.ok(card(failing).querySelector(".badge.warn"));

  const configured = await open({ state: { youtube: youtube({ transport: "list", everyMs: 5_000, reason: "configured" }) } });
  await configured.show("inicio");
  assert.match(card(configured).textContent, /Por lista cada 5 s, como está configurado en el servidor\./);
  // A non-technical admin reads plain words: the variable only inside the collapsed "Detalles técnicos".
  const visible = (c) => [...c.childNodes].filter((node) => !(node.matches && node.matches("details.tech"))).map((node) => node.textContent).join(" ");
  for (const p of [quota, failing, configured]) assert.doesNotMatch(visible(card(p)), /FM_[A-Z_]+/, visible(card(p)));
  assert.match(card(configured).querySelector("details.tech").textContent, /FM_YOUTUBE_TRANSPORT=list/);

  // Before the first list call there is no interval yet; a value that is not a number is never painted.
  const first = await open({ state: { youtube: youtube({ transport: "list", everyMs: null, reason: "quota" }) } });
  await first.show("inicio");
  assert.match(card(first).textContent, /Por lista por la cuota/);
  const odd = await open({ state: { youtube: youtube({ transport: "list", everyMs: "<b>x</b>", reason: "quota" }) } });
  await odd.show("inicio");
  assert.doesNotMatch(card(odd).textContent, /<b>|NaN/);

  const none = await open({ state: { youtube: null } });
  await none.show("inicio");
  assert.equal(card(none), undefined, "no card without the YouTube chat");
});

// The day's shares (#513): Inicio shows what each one spent, and Chat edits the margin, the messages' share and the paces.
test("C5 (#513): Inicio shows the spend per share, and Chat saves the quota split and the paces through /api/settings", async () => {
  const card = (p, title) => [...p.$("home-cards").children].find((c) => c.textContent.includes(title));
  const resetAt = Date.UTC(2026, 11, 19, 8, 0);
  const shares = { margin: 1_000, messages: { limit: 3_000, used: 40 }, reading: { limit: 6_000, used: 1_250 } };
  const youtube = { state: "live", transport: "list", reading: { transport: "list", everyMs: 90_000, reason: "cheaper", pace: "quiet" }, quota: { day: "2026-12-18", used: 1_290, perDay: 10_000, resetAt, exhaustedUntil: null, shares }, chatWarning: null, broadcastRecovery: null };
  const yt = { marginUnits: 1_000, messagesUnits: 3_000, activeSeconds: 20, quietSeconds: 90, emptySeconds: 300 };
  const p = await open({ routes: { "POST /api/settings": ok() }, state: { youtube, settings: { ...settings(), rounds: { repliesPerDay: 300 }, youtube: yt }, settingsDefaults: { youtube: { ...yt, marginUnits: 2_000 } } } });
  await p.show("inicio");
  const quota = card(p, "Cuota de YouTube").textContent;
  assert.ok(quota.includes("Lectura 1.250 / 6.000 · respuestas 40 / 3.000 · margen 1.000 sin tocar."), quota);
  const reading = card(p, "Lectura del chat");
  assert.ok(reading.textContent.includes("Por lista cada 90 s: con este ritmo del chat cuesta menos que el stream. El chat está tranquilo."), reading.textContent);
  assert.ok(reading.querySelector(".badge.ok"), "the cheaper list is fine");

  await p.show("chat");
  assert.equal(p.$("yt-margin").value, "1000");
  assert.equal(p.$("yt-messages").value, "3000");
  assert.equal(p.$("yt-quiet").value, "90");
  assert.match(p.text("yt-note"), /Lectura: 6\.000 unidades por día/);
  // The one save model (#527): nothing changed, nothing to save; the factory margin shows next to its field.
  assert.equal(p.$("yt-save").disabled, true);
  assert.match(p.text("youtube-quota-card"), /de fábrica: 2000/);
  // The messages' share caps the replies too (20 units each): 3,000 units is 150 a day, under the 300 set.
  assert.match(p.text("yt-note"), /alcanza para 150 respuestas por día/);
  assert.match(p.text("replies-note"), /Hoy rigen 150 por día: la parte de las respuestas de la cuota \(3\.000 unidades\) alcanza para 150/);
  p.$("replies-per-day").value = "100";
  p.fire(p.$("replies-per-day"), "input");
  assert.doesNotMatch(p.text("replies-note"), /Hoy rigen/);
  p.$("replies-per-day").value = "300";
  p.fire(p.$("replies-per-day"), "input");
  p.$("yt-margin").value = "1500";
  p.$("yt-messages").value = "2500";
  p.fire(p.$("yt-messages"), "input");
  assert.match(p.text("yt-note"), /Lectura: 6\.000 unidades por día/);
  p.$("yt-messages").value = "9000";
  p.fire(p.$("yt-messages"), "input");
  assert.match(p.text("yt-note"), /suman más de 10\.000/);
  p.$("yt-messages").value = "2000";
  p.fire(p.$("yt-messages"), "input");
  assert.match(p.text("yt-note"), /Lectura: 6\.500 unidades por día/);
  assert.match(p.text("replies-note"), /Hoy rigen 100 por día/);
  p.$("yt-active").value = "30";
  p.fire(p.$("yt-active"), "input");
  assert.equal(p.$("yt-save").disabled, false, "changed: Guardar is on");
  p.click(p.$("yt-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { youtube: { marginUnits: 1_500, messagesUnits: 2_000, activeSeconds: 30, quietSeconds: 90, emptySeconds: 300 } });
  // "Valores de fábrica" fills the controller's defaults, and the split's note follows, without saving.
  const posts = p.sent("POST", "/api/settings").length;
  p.click(p.$("yt-defaults"));
  assert.equal(p.$("yt-margin").value, "2000");
  assert.match(p.text("yt-note"), /Lectura: 5\.000 unidades por día/);
  assert.equal(p.sent("POST", "/api/settings").length, posts, "filling never saves");
  assert.equal(p.$("yt-save").disabled, false);
});

test("Monitor: chat lines append once, history replaces, reset clears, the scene frame only runs on this page", async () => {
  const p = await open({ state: { lastReport: report({ errors: ["x"] }) } });
  await p.show("monitor");
  // The local copy of the scene loads only once its section is opened (#392).
  assert.equal(p.$("monitor-scene").getAttribute("src"), null);
  p.$("monitor-local").open = true;
  p.fire(p.$("monitor-local"), "toggle");
  assert.equal(p.$("monitor-scene").getAttribute("src"), "http://localhost:8081/?embed=monitor");
  assert.equal(p.$("monitor-no-scene").hidden, true);
  assert.equal(p.text("monitor-chat-source"), "emulado (laboratorio)");
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  p.handlers.chat({ id: 2, author: "DiloFM (IA)", text: "chau", bot: true });
  assert.equal(p.$("monitor-chat").children.length, 2);
  assert.ok(p.$("monitor-chat").lastChild.classList.contains("bot"));
  assert.match(p.text("monitor-round"), /Pasada4/);
  assert.match(p.text("monitor-round"), /3 \/ 2 \/ 1/);
  p.handlers.report();
  p.handlers.tick();
  assert.match(p.text("monitor-status"), /próxima pasada en/);
  p.handlers.history([{ id: 5, author: "@ana", text: "a" }, { id: 6, author: "@bo", text: "b" }]);
  assert.equal(p.$("monitor-chat").children.length, 2);
  for (let i = 10; i < 420; i++) p.handlers.chat({ id: i, author: "@x", text: "m" });
  assert.equal(p.$("monitor-chat").children.length, 400);
  p.handlers.reset();
  assert.equal(p.$("monitor-chat").children.length, 0);
  await p.show("claude");
  assert.equal(p.$("monitor-scene").getAttribute("src"), null);
  p.app.state.lastReport = null;
  await p.show("monitor");
  assert.match(p.text("monitor-round"), /Todavía no hubo pasadas/);
  p.app.state.running = true;
  p.handlers.tick();
  assert.match(p.text("monitor-status"), /decidiendo/);
});

test("Monitor: with the read-aloud toggle off the chat list is not a live region (C2)", async () => {
  const p = await open();
  await p.show("monitor");
  const speak = p.$("monitor-chat-speak");
  assert.equal(speak.textContent, "Leer mensajes en voz alta");
  assert.equal(speak.getAttribute("aria-pressed"), "false");
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  p.handlers.history([{ id: 5, author: "@ana", text: "a" }]);
  p.handlers.chat({ id: 6, author: "@bo", text: "b" });
  assert.equal(p.$("monitor-chat").children.length, 2);
  assert.equal(p.$("monitor-chat").hasAttribute("aria-live"), false);
});

test("Monitor: the read-aloud toggle turned on makes the chat list polite and shows pressed; off again, it is not (C3)", async () => {
  const p = await open();
  await p.show("monitor");
  const speak = p.$("monitor-chat-speak");
  p.click(speak);
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  assert.equal(p.$("monitor-chat").getAttribute("aria-live"), "polite");
  assert.equal(speak.getAttribute("aria-pressed"), "true");
  p.handlers.history([{ id: 5, author: "@ana", text: "a" }]);
  p.handlers.reset();
  p.handlers.chat({ id: 6, author: "@bo", text: "b" });
  assert.equal(p.$("monitor-chat").getAttribute("aria-live"), "polite");
  p.click(speak);
  assert.equal(speak.getAttribute("aria-pressed"), "false");
  assert.equal(p.$("monitor-chat").hasAttribute("aria-live"), false);
});

test("Monitor: the read-aloud choice is remembered in this browser, off on the first visit", async () => {
  const first = await open();
  assert.equal(first.window.localStorage.getItem("fm.monitorChatSpeak"), null);
  first.click(first.$("monitor-chat-speak"));
  assert.equal(first.window.localStorage.getItem("fm.monitorChatSpeak"), "true");
  const back = await open({ stored: { "fm.monitorChatSpeak": "true" } });
  assert.equal(back.$("monitor-chat-speak").getAttribute("aria-pressed"), "true");
  assert.equal(back.$("monitor-chat").getAttribute("aria-live"), "polite");
  back.click(back.$("monitor-chat-speak"));
  assert.equal(back.window.localStorage.getItem("fm.monitorChatSpeak"), "false");
  const off = await open({ stored: { "fm.monitorChatSpeak": "false" } });
  assert.equal(off.$("monitor-chat").hasAttribute("aria-live"), false);
});

test("Monitor: the read-aloud toggle still works with storage blocked", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js", "home-cards.js", "admin.js"], now: NOW });
  Object.defineProperty(p.window, "localStorage", { get() { throw new Error("blocked"); } });
  const app = { state: { config: { mode: "production", catalog }, settings: settings(), health: { chat: { source: "youtube" } }, reports: [] }, on: () => {}, sceneUrl: () => null, blockLine: () => "", brainLine: () => "" };
  p.window.FMAdmin.init(app);
  assert.equal(p.$("monitor-chat-speak").getAttribute("aria-pressed"), "false");
  p.click(p.$("monitor-chat-speak"));
  assert.equal(p.$("monitor-chat").getAttribute("aria-live"), "polite");
});

test("Monitor: without a scene to show the page says so; unknown pages are harmless", async () => {
  const p = await open();
  p.app.sceneUrl = () => null;
  await p.show("monitor");
  assert.equal(p.$("monitor-no-scene").hidden, false);
  await p.show("mensajes");
  await p.show("nada");
});

// ---- Sala de escucha (C5) --------------------------------------------------------------------------------------

test("C5: Sala de escucha is an Administración page, there in production, with nothing of the Laboratorio", async () => {
  const tracks = { items: [{ id: 1, at: NOW, time: "", number: 1, title: "Mate en la orilla", genre: "cumbia", vibe: "chill", bpm: 90, style: null, profile: null, source: "procedural", engine: null, model: null, brief: {}, round: null, block: 1, votes: {}, costUsd: 0, rating: null, ratedAt: null }], total: 1, page: 1, pageSize: 25 };
  const config = { mode: "production", scenePort: 8081, wsPort: 8082, catalog, usage: { today: {}, days: [], top: [] }, settings: settings(), brain: { on: true, reason: "schedule" }, block: { number: 1, passMinutes: 5 }, health: { sceneConnected: false, chat: { source: "youtube", connected: true } }, storage: null, screenMessageDefaults: { items: [] }, visits: null };
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js", "listening.js", "home-cards.js", "admin.js", "live-events.js"],
    hash: "#/escucha",
    now: NOW,
    routes: { "GET /api/config": config, "GET /api/tracks": tracks, "GET /api/security": { items: [], total: 0, page: 1, pageSize: 25, from: today(), to: today(), types: {} } },
  });
  p.window.requestAnimationFrame = (fn) => fn();
  p.load("app.js");
  await settle();
  // In the Administración menu, and its page shown in production.
  const link = p.document.querySelector('#admin #sidebar a[href="#/escucha"]');
  assert.ok(link);
  assert.equal(link.textContent, "Sala de escucha");
  assert.equal(link.getAttribute("aria-current"), "page");
  const page = p.document.querySelector('#content > .page[data-page="escucha"]');
  assert.equal(page.hidden, false);
  assert.ok(p.document.body.classList.contains("env-prod"));
  assert.match(p.document.title, /^Sala de escucha · Dilo Radio \(producción\)$/);
  assert.ok(p.sent("GET", "/api/tracks").length >= 1);
  assert.match(page.textContent, /Mate en la orilla/);
  // Nothing of the Laboratorio: the view is gone, the page has no emulation control and calls no dev route.
  assert.equal(p.$("lab"), null);
  assert.equal(p.$("view-switch").hidden, true);
  assert.equal(page.querySelector("[data-dev], [data-lab], [data-view='lab'], [role='tab']"), null);
  assert.doesNotMatch(page.textContent, /Laboratorio|emulad|simulad/i);
  assert.equal(p.calls.filter((c) => c.url.startsWith("/api/dev")).length, 0);
  // Leaving the page stops the player.
  let stopped = 0;
  p.window.FMListening.isPlaying = () => 1;
  p.window.FMListening.stop = () => stopped++;
  p.window.location.hash = "#/registros"; // jsdom fires hashchange
  await settle();
  assert.equal(stopped, 1);
  assert.equal(page.hidden, true);
});

// The silent chat (#395): a long silence with viewers re-resolved the chat id; Inicio says so, counts only.
test("C3: Inicio warns when YouTube's chat has been silent with viewers", async () => {
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Chat de YouTube sin mensajes"));
  const resetAt = Date.UTC(2026, 9, 21, 7, 0);
  const youtube = (chatWarning) => ({ state: "live", transport: "stream", quota: { day: "2026-10-20", used: 100, perDay: 10_000, resetAt, exhaustedUntil: null }, chatWarning });

  const replaced = await open({ state: { youtube: youtube({ at: NOW, silentMinutes: 125, viewers: 7, replaced: true }) } });
  await replaced.show("inicio");
  assert.ok(card(replaced), "no silent-chat card");
  const text = card(replaced).textContent;
  assert.ok(text.includes("125 min"), text);
  assert.ok(text.includes("7 espectadores"), text);
  assert.match(text, /cambió/);
  assert.ok(card(replaced).querySelector(".badge.warn"), "the card is a warning");

  const same = await open({ state: { youtube: youtube({ at: NOW, silentMinutes: 130, viewers: 1, replaced: false }) } });
  await same.show("inicio");
  assert.ok(card(same).textContent.includes("1 espectador "), card(same).textContent);
  assert.match(card(same).textContent, /era el mismo/);

  // Painted as text: a value with markup stays text.
  const odd = await open({ state: { youtube: youtube({ at: NOW, silentMinutes: "<b>x</b>", viewers: 2, replaced: false }) } });
  await odd.show("inicio");
  assert.equal(card(odd).querySelector("b"), null);

  const quiet = await open({ state: { youtube: youtube(null) } });
  await quiet.show("inicio");
  assert.equal(card(quiet), undefined, "no card without a warning");
});

// The broadcast recovery (#412): Inicio says YouTube's broadcast was recreated, or why not; ids only.
test("C1: Inicio shows a recreated YouTube broadcast, and C3 a refused one", async () => {
  const card = (p) => [...p.$("home-cards").children].find((c) => c.textContent.includes("Transmisión de YouTube"));
  const resetAt = Date.UTC(2026, 9, 21, 7, 0);
  const youtube = (broadcastRecovery) => ({ state: "waiting-broadcast", transport: "list", quota: { day: "2026-10-20", used: 300, perDay: 10_000, resetAt, exhaustedUntil: null }, chatWarning: null, broadcastRecovery });

  const created = await open({ state: { youtube: youtube({ at: NOW, outcome: "created", previousId: "old-id", newId: "new-id", restarted: true }) } });
  await created.show("inicio");
  assert.ok(card(created), "no broadcast card");
  assert.match(card(created).textContent, /Recreada/);
  assert.match(card(created).textContent, /old-id/);
  assert.match(card(created).textContent, /new-id/);
  assert.match(card(created).textContent, /se reconectó el stream/);
  assert.ok(card(created).querySelector(".badge.warn"));

  const auto = await open({ state: { youtube: youtube({ at: NOW, outcome: "created", previousId: "old-id", newId: "new-id", restarted: false }) } });
  await auto.show("inicio");
  assert.match(card(auto).textContent, /Arrancó sola/);

  const refused = await open({ state: { youtube: youtube({ at: NOW, outcome: "refused", previousId: "old-id", newId: null, restarted: false }) } });
  await refused.show("inicio");
  assert.match(card(refused).textContent, /No recreada/);
  assert.match(card(refused).textContent, /última hora/);
  assert.ok(card(refused).querySelector(".badge.danger"));

  const failed = await open({ state: { youtube: youtube({ at: NOW, outcome: "failed", previousId: "old-id", newId: null, restarted: false }) } });
  await failed.show("inicio");
  assert.match(card(failed).textContent, /Falló/);

  // Painted as text.
  const odd = await open({ state: { youtube: youtube({ at: NOW, outcome: "created", previousId: "<b>x</b>", newId: "y", restarted: false }) } });
  await odd.show("inicio");
  assert.equal(card(odd).querySelector("b"), null);

  const none = await open({ state: { youtube: youtube(null) } });
  await none.show("inicio");
  assert.equal(card(none), undefined, "no card without a recovery");
});

// #392: Monitor shows the on-air frame fm-stream writes, never its own copy of the scene, with its state from
// GET /api/monitor/frame-status polled every 2 s while Monitor is on screen.
test("C2: Monitor shows the on-air frame with its state, and \"Sin señal\" without the live pill when the output stopped", async () => {
  let status = { state: "live", ageMs: 3_000, at: NOW - 3_000 };
  const p = await open({ routes: { "GET /api/monitor/frame-status": () => (typeof status === "function" ? status() : status) } });
  await p.show("monitor");
  const img = p.$("monitor-frame");
  const pill = p.$("monitor-frame-pill");
  for (const id of ["monitor-onair", "monitor-frame", "monitor-frame-pill", "monitor-no-signal", "monitor-local"]) assert.ok(p.$(id), `#${id}`);
  assert.equal(img.getAttribute("src"), `/api/monitor/frame?t=${NOW - 3_000}`);
  assert.equal(img.hidden, false);
  assert.equal(pill.hidden, false);
  assert.equal(pill.textContent, "En vivo · hace 3 s");
  assert.equal(p.$("monitor-no-signal").hidden, true);
  // The local copy of the scene is no longer the main view: it loads only inside its own labelled section, once opened.
  assert.match(p.$("monitor-local").querySelector("summary").textContent, /Vista local, no es lo que sale al aire/);
  assert.equal(p.$("monitor-scene").getAttribute("src"), null);
  assert.ok(p.$("monitor-local").contains(p.$("monitor-scene")));
  assert.ok(!p.$("monitor-split").contains(p.$("monitor-scene")));

  // Stale: still shown, never as live.
  status = { state: "stale", ageMs: 15_000, at: NOW - 15_000 };
  p.timers.tick(2_000);
  await settle();
  assert.equal(pill.textContent, "Imagen atrasada · hace 15 s");
  assert.ok(!/En vivo/.test(p.text("monitor-onair")));

  // No new frame for 30 s: "Sin señal" over a greyed frame, and no live pill.
  status = { state: "no-signal", ageMs: 31_000, at: NOW - 31_000 };
  p.timers.tick(2_000);
  await settle();
  assert.equal(p.$("monitor-no-signal").hidden, false);
  assert.equal(p.text("monitor-no-signal"), "Sin señal");
  assert.equal(pill.hidden, true);
  assert.ok(!/En vivo/.test(p.text("monitor-onair")));
  assert.ok(p.$("monitor-onair").classList.contains("no-signal"), "the old frame is greyed");
  // The frame file is gone: the same.
  status = { state: "no-signal", ageMs: null, at: null };
  p.timers.tick(2_000);
  await settle();
  assert.equal(p.$("monitor-no-signal").hidden, false);
  assert.equal(pill.hidden, true);
  // The status route cannot be reached: never shown as live either.
  status = { status: 500, body: { error: "down" } };
  p.timers.tick(2_000);
  await settle();
  assert.equal(p.$("monitor-no-signal").hidden, false);
  assert.equal(pill.hidden, true);

  // Back on air: a new frame is loaded only when it changed.
  status = { state: "live", ageMs: 1_000, at: NOW + 7_000 };
  p.timers.tick(2_000);
  await settle();
  assert.equal(p.$("monitor-no-signal").hidden, true);
  assert.equal(p.$("monitor-onair").classList.contains("no-signal"), false);
  assert.equal(img.getAttribute("src"), `/api/monitor/frame?t=${NOW + 7_000}`);
  assert.equal(pill.textContent, "En vivo · hace 1 s");

  // A status request that never answers: after 10 s the frame is no signal, not the last "En vivo".
  status = () => new Promise(() => {});
  p.timers.tick(12_000);
  await settle();
  assert.equal(p.$("monitor-no-signal").hidden, false);
  assert.equal(pill.hidden, true);

  // Polling runs only while Monitor is on screen.
  await p.show("claude");
  const polls = p.sent("GET", "/api/monitor/frame-status").length;
  p.timers.tick(10_000);
  await settle();
  assert.equal(p.sent("GET", "/api/monitor/frame-status").length, polls);
});

test("C2: without an on-air frame (development) Monitor says where it exists, and the local scene loads only when opened", async () => {
  const p = await open({ routes: { "GET /api/monitor/frame-status": { state: "unconfigured", ageMs: null, at: null } } });
  await p.show("monitor");
  for (const id of ["monitor-unconfigured", "monitor-frame", "monitor-local"]) assert.ok(p.$(id), `#${id}`);
  assert.equal(p.$("monitor-unconfigured").hidden, false);
  assert.match(p.text("monitor-unconfigured"), /solo donde corre la transmisión, en la VM o en casa/);
  assert.equal(p.$("monitor-frame").hidden, true);
  assert.equal(p.$("monitor-frame-pill").hidden, true);
  assert.equal(p.$("monitor-no-signal").hidden, true);
  const local = p.$("monitor-local");
  assert.equal(local.open, false);
  local.open = true;
  p.fire(local, "toggle");
  assert.equal(p.$("monitor-scene").getAttribute("src"), "http://localhost:8081/?embed=monitor");
  await p.show("claude");
  assert.equal(p.$("monitor-scene").getAttribute("src"), null, "the local scene stops when Monitor is left");
});

test("Respuestas del bot: Valores de fábrica waits for the defaults, then fills the texts for review; Guardar saves them with the replies a day (#527, #528)", async () => {
  const p = await open({ routes: { "POST /api/settings": ok() }, state: { settingsDefaults: null } });
  assert.equal(p.$("replies-defaults").disabled, true, "before the defaults load there is nothing to fill");
  p.click(p.$("replies-defaults"));
  await settle();
  assert.equal(p.sent("POST", "/api/settings").length, 0, "no empty patch saved");
  const factory = { ...REPLIES, whatToAsk: "Podés pedir música", crowdFrom: 40 };
  p.app.state.settingsDefaults = { ...settings(), rounds: { repliesPerDay: 300 }, replies: factory };
  p.handlers.settings();
  p.click(p.$("replies-defaults"));
  assert.equal(p.$("reply-whatToAsk").value, "Podés pedir música");
  assert.equal(p.$("reply-crowdFrom").value, "40");
  assert.equal(p.sent("POST", "/api/settings").length, 0, "filled, not saved");
  p.click(p.$("replies-save"));
  await settle();
  assert.deepEqual(lastBody(p, "/api/settings"), { rounds: { repliesPerDay: 300 }, replies: factory });
  assert.match(p.$("toasts").textContent, /Respuestas guardadas/);
});

test("Respuestas del bot: a refused text shows its reason next to its field, and the draft stays to fix (#528)", async () => {
  const p = await open({ routes: { "POST /api/settings": { status: 400, body: { error: "replies.whatElse: contains a link; replies.held: missing {pedido}" } } } });
  p.$("reply-whatElse").value = "  Mirá radio.example.com  ";
  p.fire(p.$("reply-whatElse"), "input");
  p.click(p.$("replies-save"));
  await settle();
  assert.equal(lastBody(p, "/api/settings").replies.whatElse, "Mirá radio.example.com", "texts go trimmed");
  assert.equal(p.text("reply-whatElse-error"), "contains a link");
  assert.equal(p.text("reply-held-error"), "missing {pedido}");
  assert.equal(p.$("replies-save").disabled, false, "not saved: still to save");
});

// Piloto automático (#529): "Agregar franja" adds a row that saves as it is: the first gap of the table when it has
// one, else the second half of the last slot, which ends where the new one starts. Never a row from a time to itself.
test("Piloto automático: Agregar franja fills the table's gap, else splits the last slot, and the card saves as is", async () => {
  const autopilot = {
    slots: [{ from: "06:00", to: "12:00", genres: ["cumbia"], vibe: "chill" }, { from: "12:00", to: "06:00", genres: ["rock"], vibe: "chill" }],
    waves: { dawn: 0.35, day: 0.55, dusk: 0.45, night: 0.3 },
  };
  const p = await open({ routes: { "POST /api/settings": ok() }, state: { settings: { ...settings(), autopilot }, config: { mode: "development", scenePort: 8081, wsPort: 8082, catalog: { ...catalog, vibes: ["chill", "upbeat", "night"] } } } });
  const rows = () => [...p.$("admin-autopilot-slots").querySelectorAll("li")].map((li) => [...li.querySelectorAll("input")].map((i) => i.value));
  assert.deepEqual(rows(), [["06:00", "12:00"], ["12:00", "06:00"]]);
  // No gap: the last slot (12:00 to 06:00, past midnight) splits at its middle, 21:00.
  p.click(p.$("admin-autopilot-add"));
  assert.deepEqual(rows(), [["06:00", "12:00"], ["12:00", "21:00"], ["21:00", "06:00"]]);
  assert.equal(p.$("admin-autopilot-save").disabled, false, "a new row is a change to save");
  // A gap (the 12:00 row now ends at 18:00): the new row covers 18:00 to 21:00.
  const to = p.$("admin-autopilot-slots").querySelectorAll("li")[1].querySelectorAll("input")[1];
  to.value = "18:00";
  p.fire(to, "change");
  p.click(p.$("admin-autopilot-add"));
  assert.deepEqual(rows().at(-1), ["18:00", "21:00"]);
  p.click(p.$("admin-autopilot-save"));
  await settle();
  const sent = lastBody(p, "/api/settings").autopilot.slots;
  assert.deepEqual(sent.map((s) => [s.from, s.to]), [["06:00", "12:00"], ["12:00", "18:00"], ["21:00", "06:00"], ["18:00", "21:00"]]);
  assert.ok(sent.every((s) => s.from !== s.to));
});
