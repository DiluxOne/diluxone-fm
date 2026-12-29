const test = require("node:test");
const assert = require("node:assert/strict");
const same = require("node:assert").deepEqual; // what the page parses has the page's own prototypes
const { openSimulator, settle } = require("./helpers/simulator-page");

const SETTINGS = { brain: { schedule: { enabled: false } } };
const CONFIG = { mode: "development", scenePort: 8081, wsPort: 8082, usage: { today: { costUsd: 1 } }, settings: SETTINGS, brain: { on: true }, block: { number: 1, passMinutes: 5 }, next: 0 };

// The two views are other files; the shell is tested against stand-ins that note what it asks of them.
async function open({ config = CONFIG, hash = "", now } = {}) {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "live-events.js"], hash, now, routes: { "GET /api/config": config } });
  const log = [];
  p.window.FMAdmin = { init: (app) => log.push(["admin.init", app]), show: (page) => log.push(["admin.show", page]) };
  p.window.FMLab = { init: (app) => log.push(["lab.init", app]), show: (on) => log.push(["lab.show", on]) };
  p.window.requestAnimationFrame = (fn) => fn();
  p.load("app.js");
  await settle();
  const app = log.find(([name]) => name === "admin.init")?.[1];
  return { ...p, log, app, events: p.sources()[0] };
}
const shown = (p) => p.log.filter(([name]) => name === "admin.show").map(([, page]) => page);
const hello = (over = {}) => ({ settings: SETTINGS, brain: { on: true }, usage: { today: {} }, next: 1234, reports: [{ id: 1 }, { id: 2 }], history: ["h"], activity: ["a"], ...over });

test("development: the shell reads the config, tags the environment and starts both views", async () => {
  const p = await open();
  assert.equal(p.app.state.dev, true);
  assert.equal(p.app.state.config.scenePort, 8081);
  assert.equal(p.document.body.classList.contains("env-dev"), true);
  assert.equal(p.$("env-tag").textContent, "DESARROLLO");
  assert.equal(p.$("view-switch").hidden, false);
  assert.ok(p.$("lab"));
  same(p.log.map(([name]) => name).slice(0, 2), ["admin.init", "lab.init"]);
  same(shown(p), ["inicio"]);
  assert.equal(p.window.location.hash, "#/inicio");
  assert.match(p.document.title, /^Inicio · Dilo Radio \(desarrollo\)$/);
  assert.equal(p.app.state.settings, SETTINGS);
  assert.equal(p.sources()[0].url, "/api/events");
});

test("production: no laboratorio at all, not even by URL", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" }, hash: "#/laboratorio" });
  assert.equal(p.app.state.dev, false);
  assert.equal(p.document.body.classList.contains("env-prod"), true);
  assert.match(p.$("env-tag").textContent, /PRODUCCIÓN/);
  assert.equal(p.$("lab"), null, "its markup is removed from the page");
  assert.equal(p.log.some(([name]) => name.startsWith("lab")), false);
  assert.equal(p.window.location.hash, "#/inicio");
  assert.match(p.document.title, /^Inicio · Dilo Radio \(producción\)$/);
});

test("routing: pages are shown by hash, unknown ones fall back to inicio, the laboratorio swaps the views", async () => {
  const p = await open();
  const go = (hash) => { p.window.location.hash = hash; p.window.dispatchEvent(new p.window.Event("hashchange")); };
  go("#/monitor");
  assert.equal(shown(p).at(-1), "monitor");
  assert.equal(p.document.title, "Monitor · Dilo Radio (desarrollo)");
  go("#/nada");
  assert.equal(p.window.location.hash, "#/inicio");
  assert.equal(shown(p).at(-1), "inicio");
  go("#/laboratorio");
  assert.equal(p.$("admin").hidden, true);
  assert.equal(p.$("lab").hidden, false);
  same(p.log.filter(([n]) => n === "lab.show").at(-1), ["lab.show", true]);
  assert.equal(p.app.isLab(), true);
  const links = [...p.document.querySelectorAll("#view-switch a")];
  same(links.map((a) => [a.dataset.view, a.getAttribute("aria-current")]), [["admin", null], ["lab", "page"]]);
  go("#/costos");
  assert.equal(p.$("admin").hidden, false);
  assert.equal(p.app.isLab(), false);
  assert.equal(p.document.activeElement, p.$("content"), "moving to a page focuses its content");
});

test("narrow screens: the menu button opens the sidebar, Escape closes it, and navigating closes it", async () => {
  const p = await open();
  const escape = () => p.document.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: "Escape" }));
  p.reveal(p.$("sidebar"));
  p.click(p.$("menu-toggle"));
  assert.equal(p.$("sidebar").classList.contains("open"), true);
  assert.equal(p.$("menu-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(p.document.activeElement, p.$("sidebar").querySelector("a"), "opening focuses the first link");
  escape();
  assert.equal(p.$("sidebar").classList.contains("open"), false);
  assert.equal(p.$("menu-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(p.document.activeElement, p.$("menu-toggle"), "Escape brings focus back to Menú");
  p.click(p.$("menu-toggle"));
  p.click(p.$("menu-toggle"));
  assert.equal(p.$("sidebar").classList.contains("open"), false);
  assert.equal(p.document.activeElement, p.$("menu-toggle"), "Menú again brings focus back to it");
  p.$("content").focus();
  escape();
  assert.equal(p.document.activeElement, p.$("content"), "Escape with the menu closed leaves focus alone");
  p.click(p.$("menu-toggle"));
  p.window.location.hash = "#/monitor";
  p.window.dispatchEvent(new p.window.Event("hashchange"));
  assert.equal(p.$("sidebar").classList.contains("open"), false);
  assert.equal(p.document.activeElement, p.$("content"), "navigating focuses the page's content");
  p.document.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: "a" }));
});

test("hello: the first event loads the state and replays history, then every area is told", async () => {
  const p = await open();
  const emitted = [];
  for (const evt of ["history", "activityHistory", "settings", "brain", "usage", "state", "scene", "visits", "block"]) p.app.on(evt, (d) => emitted.push([evt, d]));
  p.events.emit("hello", hello({ visits: { now: null }, crowd: { on: false }, health: { sceneConnected: true }, sceneState: { mode: "normal" }, weatherOverride: "rain", brainDown: true }));
  assert.equal(p.app.state.nextAt, 1234);
  same(p.app.state.lastReport, { id: 2 });
  assert.equal(p.app.state.reports.length, 2);
  assert.equal(p.app.state.brainDown, true);
  assert.equal(p.app.state.weather, "rain");
  assert.equal(p.app.state.sceneState.mode, "normal");
  same(emitted.map(([evt]) => evt), ["history", "activityHistory", "settings", "brain", "usage", "state", "scene", "visits", "block"]);
  same(emitted[0][1], ["h"]);
  same(emitted[1][1], ["a"]);
  p.events.emit("hello", hello({ reports: [] }));
  assert.equal(p.app.state.lastReport, null);
});

test("hello keeps only the latest 30 rounds and live reports append to that window", async () => {
  const p = await open();
  p.events.emit("hello", hello({ reports: Array.from({ length: 40 }, (_, i) => ({ id: i })) }));
  assert.equal(p.app.state.reports.length, 30);
  assert.equal(p.app.state.reports[0].id, 10);
  const seen = [];
  p.app.on("report", (r) => seen.push(r.id));
  p.events.emit("report", { id: 40 });
  assert.equal(p.app.state.reports.length, 30);
  assert.equal(p.app.state.reports.at(-1).id, 40);
  assert.equal(p.app.state.lastReport.id, 40);
  same(seen, [40]);
});

test("live events update the shared state and notify listeners", async () => {
  const p = await open();
  const emitted = [];
  for (const evt of ["chat", "tick", "block", "settings", "brain", "usage", "state", "visits", "scene", "crowd", "activity", "reset"]) p.app.on(evt, (d) => emitted.push(evt));
  const e = p.events;
  e.emit("chat", { text: "hola" });
  e.emit("running");
  assert.equal(p.app.state.running, true);
  e.emit("next", { at: 999, block: { number: 3 } });
  assert.equal(p.app.state.running, false);
  assert.equal(p.app.state.nextAt, 999);
  same(p.app.state.block, { number: 3 });
  e.emit("next", { at: 1000 });
  assert.equal(p.app.state.nextAt, 1000);
  e.emit("settings", { settings: { s: 1 }, brain: { on: false } });
  same([p.app.state.settings, p.app.state.brain], [{ s: 1 }, { on: false }]);
  e.emit("brain", { on: true });
  e.emit("usage", { today: 1 });
  same(p.app.state.usage, { today: 1 });
  e.emit("state", { storage: { mb: 1 } });
  same(p.app.state.storage, { mb: 1 });
  e.emit("visits", { now: null });
  e.emit("scene", { mode: "autopilot" });
  assert.equal(p.app.state.sceneState.mode, "autopilot");
  e.emit("crowd", { running: true });
  same(p.app.state.crowd, { running: true });
  e.emit("activity", { text: "x" });
  same(emitted, ["chat", "tick", "block", "tick", "tick", "settings", "brain", "usage", "state", "visits", "scene", "crowd", "activity"]);
});

test("reset (development): clears the round and the scene, takes the new state and says so", async () => {
  const p = await open();
  p.events.emit("hello", hello());
  p.events.emit("running");
  let reset = 0;
  p.app.on("reset", () => reset++);
  p.events.emit("reset", { next: 5000, settings: { fresh: true } });
  same([p.app.state.lastReport, p.app.state.running, p.app.state.nextAt, p.app.state.sceneState], [null, false, 5000, null]);
  same(p.app.state.settings, { fresh: true });
  assert.equal(reset, 1);
});

test("production does not subscribe to the development-only streams", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" } });
  assert.equal(p.app.state.crowd, null);
  p.events.emit("crowd", { running: true });
  p.events.emit("reset", { next: 1 });
  p.events.emit("hello", hello());
  assert.equal(p.app.state.crowd, null);
  assert.equal(p.app.state.lastReport.id, 2);
});

test("the one-second tick drives the clocks", async () => {
  const p = await open();
  let ticks = 0;
  p.app.on("tick", () => ticks++);
  p.timers.tick(3000);
  assert.equal(ticks, 3);
});

test("scene URL: local in development, public origin in production (or none)", async () => {
  const dev = await open();
  assert.equal(dev.app.sceneUrl(), `http://localhost:8081/?ws=${encodeURIComponent("ws://localhost:8082")}`);
  const prod = await open({ config: { ...CONFIG, mode: "production", sceneOrigin: "https://fm.example" } });
  assert.equal(prod.app.sceneUrl(), "https://fm.example/");
  // Where the control center frames it, as a label for the scene's watchdog lines.
  assert.equal(dev.app.sceneUrl("monitor"), `http://localhost:8081/?ws=${encodeURIComponent("ws://localhost:8082")}&embed=monitor`);
  assert.equal(prod.app.sceneUrl("preview"), "https://fm.example/?embed=preview");
  const none = await open({ config: { ...CONFIG, mode: "production", sceneOrigin: "" } });
  assert.equal(none.app.sceneUrl(), null);
});

// The home target (infra/README.md): the scene is framed from its tailnet origin and told its tailnet wss:// socket.
test("scene URL: production passes the public WebSocket as ws= when sceneWs is set (C1)", async () => {
  const wss = "wss://home.tail1234.ts.net:8445";
  const prod = await open({ config: { ...CONFIG, mode: "production", sceneOrigin: "https://home.tail1234.ts.net:8444", sceneWs: wss } });
  assert.equal(prod.app.sceneUrl("monitor"), `https://home.tail1234.ts.net:8444/?ws=${encodeURIComponent(wss)}&embed=monitor`);
  assert.equal(prod.app.sceneUrl(), `https://home.tail1234.ts.net:8444/?ws=${encodeURIComponent(wss)}`);
  // No public origin, no scene, whatever the socket says; no socket, the URL stays as on the VM.
  const noOrigin = await open({ config: { ...CONFIG, mode: "production", sceneOrigin: null, sceneWs: wss } });
  assert.equal(noOrigin.app.sceneUrl("monitor"), null);
  const vm = await open({ config: { ...CONFIG, mode: "production", sceneOrigin: "https://fm.example", sceneWs: null } });
  assert.equal(vm.app.sceneUrl("monitor"), "https://fm.example/?embed=monitor");
});

test("the block and Claude status lines", async () => {
  // A fixed clock: 2026-10-20 15:00 UTC is Tuesday 12:00 in Argentina, so the label does not depend on the hour.
  const { app, window } = await open({ now: Date.UTC(2026, 9, 20, 15, 0) });
  assert.equal(app.blockLine(null), "");
  const now = 1_000_000;
  assert.equal(app.blockLine({ number: 3, endsAt: now + 750_000, closesAt: now + 450_000, closed: false, passMinutes: 5 }, now), "Bloque 3 · la música cambia en 12:30 · la votación cierra en 7:30 · una pasada cada 5 min");
  assert.equal(app.blockLine({ number: 3, endsAt: now + 60_000, closesAt: now - 1, closed: true, passMinutes: 5 }, now), "Bloque 3 · la música cambia en 1:00 · votación cerrada · una pasada cada 5 min");
  assert.equal(app.brainLine(null), "…");
  assert.equal(app.brainLine({ reason: "manual" }), "Claude apagado (a mano)");
  assert.equal(app.brainLine({ on: true }), "Claude prendido");
  assert.equal(app.brainLine({ reason: "override", on: true }), "Claude prendido (excepción)");
  assert.equal(app.brainLine({ reason: "schedule", on: false }), "Claude apagado (horario)");
  assert.equal(app.brainLine({ reason: "schedule", on: true, until: window.Date.now() + 60_000 }), "Claude prendido (horario) hasta las 12:01");
  assert.equal(app.brainLine({ reason: "override", on: false, until: window.Date.now() + 86_400_000 }), "Claude apagado (excepción) hasta el miércoles a las 12:00");
});

// #578: the control center is Dilo Radio's in both modes: the page's title, the brand ("Dilo" with the badge, which
// shows "RADIO" through text-transform like the scene's) and the lab's scene frame; no old name is left.
test("C5 (#578): the control center's title, brand and lab frame say Dilo Radio", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "..", "simulator", "index.html"), "utf8");
  assert.match(html, /<title>Dilo Radio · centro de control<\/title>/);
  assert.match(html, /<div class="brand"><span class="brand-name">Dilo<\/span> <span class="fm">Radio<\/span><small>Centro de control<\/small><\/div>/);
  assert.match(html, /<iframe id="lab-scene" title="Escena de Dilo Radio \(laboratorio\)"/);
  assert.doesNotMatch(html, /DiloFM|DiluxOne FM|>FM</);
  const css = fs.readFileSync(path.join(__dirname, "..", "simulator", "styles.css"), "utf8");
  assert.match(css, /\.brand \.fm \{[^}]*text-transform: uppercase;/, "the badge shows RADIO");
  const app = fs.readFileSync(path.join(__dirname, "..", "simulator", "app.js"), "utf8");
  assert.match(app, /· Dilo Radio \(\$\{state\.dev \? "desarrollo" : "producción"\}\)`/);
});

// #527 C2: leaving with unsaved changes asks first (window.confirm on a route change, the browser's own dialog on
// closing or reloading the tab); "Cancelar" keeps the page and its hash, confirming throws the drafts away.
test("C2: a route change with unsaved changes asks; cancel keeps the page and hash, confirming leaves and discards", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" } });
  const discarded = [];
  let dirty = ["blocks"];
  p.window.FMSettingsForm = { unsaved: () => dirty, discard: () => { discarded.push(true); dirty = []; } };
  const asked = [];
  let answer = false;
  p.window.confirm = (text) => { asked.push(text); return answer; };
  // A menu link or a typed hash: the browser pushes an entry and tells the page.
  const go = async (hash) => { p.window.location.hash = hash; await settle(); await settle(); };
  await go("#/monitor");
  assert.equal(asked.length, 1, "it asks");
  assert.match(asked[0], /cambios sin guardar/);
  assert.equal(shown(p).at(-1), "inicio", "cancel keeps the page");
  assert.equal(p.window.location.hash, "#/inicio", "and puts its hash back");
  assert.equal(discarded.length, 0);
  // An old route (REDIRECTS) asks the same.
  await go("#/moderacion");
  assert.equal(asked.length, 2);
  assert.equal(p.window.location.hash, "#/inicio");
  answer = true;
  await go("#/monitor");
  assert.equal(asked.length, 3);
  assert.equal(shown(p).at(-1), "monitor", "confirmed: it leaves");
  assert.equal(discarded.length, 1, "and the drafts go");
  // Nothing unsaved: no question.
  await go("#/claude");
  assert.equal(asked.length, 3);
  assert.equal(shown(p).at(-1), "claude");
});

test("C2: Cancelar after a menu link leaves no extra history entry, and after Back it steps forward again", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" } });
  let dirty = [];
  p.window.FMSettingsForm = { unsaved: () => dirty, discard: () => { dirty = []; } };
  p.window.confirm = () => false;
  const { history, location } = p.window;
  const link = async (hash) => { location.hash = hash; await settle(); await settle(); };
  await link("#/monitor");
  assert.equal(shown(p).at(-1), "monitor");
  const length = history.length;
  dirty = ["blocks"];
  await link("#/claude"); // a menu link pushes an entry; Cancelar takes it back
  assert.equal(shown(p).at(-1), "monitor", "cancel keeps the page");
  assert.equal(location.hash, "#/monitor");
  const step = async (move) => { move(); await settle(); await settle(); };
  dirty = [];
  await step(() => history.back()); // the link's entry was taken back, so Back leaves the page, not a copy of it
  assert.equal(location.hash, "#/inicio", "Back goes to the page before, with no duplicate entry in between");
  assert.equal(history.length, length + 1, "and the entries are what they were before the link");
  await step(() => history.forward());
  assert.equal(shown(p).at(-1), "monitor");
  dirty = ["blocks"];
  await step(() => history.back()); // Back with unsaved changes asks too; Cancelar steps forward again
  assert.equal(shown(p).at(-1), "monitor", "cancel keeps the page");
  assert.equal(location.hash, "#/monitor");
  dirty = [];
  await step(() => history.back());
  assert.equal(location.hash, "#/inicio", "the entry before is still the page before");
  assert.equal(shown(p).at(-1), "inicio");
});

// The review of #540: after Back, a new link replaces the entries ahead, so history.length stays the same (as it does
// once the history is full); Cancelar still takes the link's entry back, and a confirmed link stamps the next entry.
test("C2: after Back and a new link, Cancelar takes the link's entry back and confirming stamps the entry after", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" } });
  let dirty = [];
  p.window.FMSettingsForm = { unsaved: () => dirty, discard: () => { dirty = []; } };
  let answer = false;
  p.window.confirm = () => answer;
  const { history, location } = p.window;
  const step = async (move) => { move(); await settle(); await settle(); };
  // inicio → monitor → claude, then Back to monitor: the next link replaces claude's entry, at the same length.
  const backOnMonitor = async () => {
    await step(() => (location.hash = "#/monitor"));
    await step(() => (location.hash = "#/claude"));
    await step(() => history.back());
    assert.equal(shown(p).at(-1), "monitor");
    return history.length;
  };
  let length = await backOnMonitor();
  dirty = ["blocks"];
  await step(() => (location.hash = "#/chat"));
  assert.equal(history.length, length, "the browser's step left history.length as it was");
  assert.equal(shown(p).at(-1), "monitor", "cancel keeps the page");
  assert.equal(location.hash, "#/monitor", "and its hash");
  dirty = [];
  await step(() => history.back());
  assert.equal(location.hash, "#/inicio", "the link's entry was taken back: Back leaves the page, not a copy of it");

  // Confirmed, the link's entry is the one after the page's, never stamped as the page before.
  length = await backOnMonitor();
  const at = history.state.fmAt;
  dirty = ["blocks"];
  answer = true;
  await step(() => (location.hash = "#/chat"));
  assert.equal(history.length, length);
  assert.equal(shown(p).at(-1), "chat");
  assert.equal(history.state.fmAt, at + 1, "the next entry's stamp");
  dirty = ["blocks"];
  answer = false;
  await step(() => history.back()); // Back asks; Cancelar steps forward to chat again, one entry
  assert.equal(shown(p).at(-1), "chat");
  assert.equal(location.hash, "#/chat");
});

test("C2: closing or reloading the tab with unsaved changes asks through the browser's own dialog", async () => {
  const p = await open({ config: { ...CONFIG, mode: "production" } });
  let dirty = [];
  p.window.FMSettingsForm = { unsaved: () => dirty, discard: () => {} };
  const leave = () => { const e = new p.window.Event("beforeunload", { cancelable: true }); p.window.dispatchEvent(e); return e.defaultPrevented; };
  assert.equal(leave(), false, "nothing unsaved: it just goes");
  dirty = ["retention"];
  assert.equal(leave(), true, "unsaved: the browser asks");
});
