// Administración > Al aire, "Cartel de fiesta" (#692): the card shows the saved banner, saves it through
// Administración's one save model (#527), and its line says what the saved banner does now, like the scene's own rule.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openSimulator, settle } = require("./helpers/simulator-page");
const rules = require("../scene/holiday-banner.js");

const PAGE = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");
const OFF = rules.defaults();
const ON = { enabled: true, texts: ["¡Feliz 2027!", "¡Feliz Año Nuevo!"], color: "celeste", from: "2027-01-01", to: "2027-01-03" };
// A moment in Argentina (UTC−3).
const at = (iso) => Date.parse(`${iso}-03:00`);
const NEW_YEAR = at("2027-01-01T10:00:00");
const LINE = {
  off: "Ahora: apagado, no sale en pantalla.",
  before: "Ahora: todavía no sale. Empieza el vie 1 ene.",
  on: "Ahora: sale en pantalla, hasta el dom 3 ene inclusive.",
  after: "Ahora: ya no sale. Terminó el dom 3 ene.",
};

// The page with the card over `saved`; the server answers what `post` says, and by default saves and pushes the change.
function open({ saved = OFF, now = NEW_YEAR, post } = {}) {
  assert.ok(PAGE.includes('<script src="holiday-settings.js"></script>'), "the page loads the card's script");
  const handlers = {};
  const app = { state: { settings: { holidayBanner: structuredClone(saved) }, settingsDefaults: { holidayBanner: rules.defaults() } }, on: (event, fn) => (handlers[event] = fn) };
  const push = (holidayBanner) => {
    app.state.settings = { holidayBanner };
    handlers.settings();
  };
  const save = (body) => {
    push(body.holidayBanner);
    return { settings: app.state.settings };
  };
  const p = openSimulator({ now, scripts: ["ui.js", "api.js", "settings-form.js", "holiday-settings.js"], routes: { "POST /api/settings": (u, i, body) => (post || save)(body) } });
  p.window.FMHolidaySettings.init(app);
  const posted = () => p.sent("POST", "/api/settings").map((c) => c.body);
  const check = (on) => {
    p.$("holiday-enabled").checked = on;
    p.fire(p.$("holiday-enabled"), "change");
  };
  const held = () => ({ enabled: p.$("holiday-enabled").checked, texts: p.$("holiday-texts").value, color: p.$("holiday-color").value, from: p.$("holiday-from").value, to: p.$("holiday-to").value });
  const toast = () => [...p.document.querySelectorAll("#toasts .toast")].at(-1);
  return { ...p, app, push, posted, check, held, toast, line: () => p.$("holiday-now").textContent };
}

test("the card shows the saved banner, its texts one per line, and the scene's own colors", () => {
  const p = open({ saved: ON });
  assert.deepEqual(p.held(), { enabled: true, texts: "¡Feliz 2027!\n¡Feliz Año Nuevo!", color: "celeste", from: "2027-01-01", to: "2027-01-03" });
  assert.deepEqual([...p.$("holiday-color").options].map((o) => o.value), rules.COLORS);
  assert.equal(p.$("holiday-save").disabled, true, "nothing to save before an edit");
  assert.equal(p.$("holiday-saved").textContent, "");
});

test("Guardar posts the whole banner, each text trimmed and the blank lines left out", async () => {
  const p = open();
  p.check(true);
  p.type(p.$("holiday-texts"), "  ¡Feliz 2027! \n\n   \n¡Feliz Año Nuevo!\n");
  p.type(p.$("holiday-color"), "celeste", "change");
  p.type(p.$("holiday-from"), "2027-01-01");
  p.type(p.$("holiday-to"), "2027-01-03");
  assert.equal(p.$("holiday-saved").textContent, "Hay cambios sin guardar.");
  assert.deepEqual(p.posted(), [], "nothing saved until Guardar");
  p.click(p.$("holiday-save"));
  await settle();
  assert.deepEqual(p.posted(), [{ holidayBanner: ON }]);
  assert.match(p.$("holiday-saved").textContent, /^Guardado a las /);
  assert.equal(p.$("holiday-save").disabled, true);
});

test("a refusal shows the server's sentence and keeps the draft", async () => {
  const error = "Cartel de fiesta: para prenderlo falta el último día";
  const p = open({ post: () => ({ status: 400, body: { error } }) });
  p.check(true);
  p.type(p.$("holiday-texts"), "¡Feliz 2027!");
  p.type(p.$("holiday-from"), "2027-01-01");
  p.click(p.$("holiday-save"));
  await settle();
  assert.match(p.toast().textContent, new RegExp(error));
  const draft = { enabled: true, texts: "¡Feliz 2027!", color: "dorado", from: "2027-01-01", to: "" };
  assert.deepEqual(p.held(), draft);
  assert.equal(p.$("holiday-saved").textContent, "Hay cambios sin guardar.");
  p.push(OFF);
  assert.deepEqual(p.held(), draft, "a push from the server never overwrites the draft");
  assert.equal(p.line(), LINE.off);
});

test("Deshacer posts the banner from before the save and the card shows it again", async () => {
  const p = open({ saved: ON });
  p.type(p.$("holiday-texts"), "¡Feliz Día de Reyes!");
  p.type(p.$("holiday-color"), "rosa", "change");
  p.click(p.$("holiday-save"));
  await settle();
  p.click([...p.toast().querySelectorAll("button")].find((b) => b.textContent === "Deshacer"));
  await settle();
  assert.deepEqual(p.posted(), [{ holidayBanner: { ...ON, texts: ["¡Feliz Día de Reyes!"], color: "rosa" } }, { holidayBanner: ON }]);
  assert.deepEqual(p.held(), { enabled: true, texts: ON.texts.join("\n"), color: "celeste", from: ON.from, to: ON.to });
});

test("what differs shows its factory value, and Valores de fábrica fills the card without saving", async () => {
  const p = open({ saved: ON });
  const hint = (id) => p.document.querySelector(`.factory-hint[data-factory-for="${id}"]`);
  assert.equal(hint("holiday-enabled").textContent, "de fábrica: apagado");
  assert.equal(hint("holiday-texts").textContent, "de fábrica: vacía");
  assert.equal(hint("holiday-color").textContent, "de fábrica: Dorado");
  assert.equal(hint("holiday-from").textContent, "de fábrica: sin fecha");
  assert.equal(hint("holiday-to").textContent, "de fábrica: sin fecha");
  p.click(p.$("holiday-defaults"));
  await settle();
  assert.deepEqual(p.held(), { enabled: false, texts: "", color: "dorado", from: "", to: "" });
  assert.equal(p.$("holiday-save").disabled, false);
  assert.deepEqual(p.posted(), [], "nothing saved until Guardar");
  assert.equal(p.line(), LINE.on, "the line stays on what is saved");
});

test("the line says what the saved banner does now, as the scene's own rule decides, both limits included", () => {
  const moments = [
    ["2026-12-31T23:59:59", "before"],
    ["2027-01-01T00:00:00", "on"],
    ["2027-01-02T12:00:00", "on"],
    ["2027-01-03T23:59:59", "on"],
    ["2027-01-04T00:00:00", "after"],
  ];
  for (const [iso, state] of moments) {
    const p = open({ saved: ON, now: at(iso) });
    assert.equal(p.line(), LINE[state], iso);
    assert.equal(p.line() === LINE.on, rules.shown(ON, at(iso)), `as on the scene at ${iso}`);
    p.close();
  }
  const off = open({ saved: { ...ON, enabled: false } });
  assert.equal(off.line(), LINE.off);
});

test("the line changes by itself within a minute of Argentina's midnight, and with each settings push", () => {
  const p = open({ saved: ON, now: at("2026-12-31T23:59:30") });
  assert.equal(p.line(), LINE.before);
  p.timers.tick(60_000);
  assert.equal(p.line(), LINE.on);
  p.timers.tick(3 * 24 * 3600_000);
  assert.equal(p.line(), LINE.after);
  p.push(OFF);
  assert.equal(p.line(), LINE.off);
  assert.deepEqual(p.calls, [], "the line asks the server for nothing");
});

test("the line follows what is saved, never a draft", () => {
  const p = open({ saved: ON });
  p.check(false);
  p.type(p.$("holiday-to"), "2027-01-10");
  p.timers.tick(60_000);
  assert.equal(p.line(), LINE.on);
  assert.equal(p.$("holiday-saved").textContent, "Hay cambios sin guardar.");
});
