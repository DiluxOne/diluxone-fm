// Administración > Al aire, "Estelita y la playa" (#530): the card shows the saved values, marks unsaved edits, and
// saves them in the settings' units, through Administración's one save model (#527).
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const BEACH = { estelitaEverySec: 150, lifeDensity: 1, peopleMax: 2, friends: true, friendPauseMin: 6 };

function open(post = (body) => ({ settings: { beach: { ...BEACH, ...body.beach } } })) {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "beach-settings.js"], routes: { "POST /api/settings": (u, i, body) => post(body) } });
  const handlers = {};
  const app = { state: { settings: { beach: { ...BEACH } }, settingsDefaults: { beach: { ...BEACH } } }, on: (event, fn) => (handlers[event] = fn) };
  p.window.FMBeachSettings.init(app);
  return { ...p, app, handlers };
}

test("the card shows the saved beach, in minutes and plain words", () => {
  const p = open();
  assert.equal(p.$("beach-estelita").value, "2.5");
  assert.equal(p.$("beach-density").value, "1");
  assert.equal(p.$("beach-density").selectedOptions[0].textContent, "Normal");
  assert.equal(p.$("beach-density").options.length, 9);
  assert.equal(p.$("beach-people").value, "2");
  assert.equal(p.$("beach-friends").checked, true);
  assert.equal(p.$("beach-pause").value, "6");
  assert.equal(p.$("beach-pause").disabled, false);
  assert.equal(p.$("beach-save").disabled, true, "nothing to save before an edit");
  assert.equal(p.$("beach-saved").textContent, "");
});

test("editing marks unsaved changes, Guardar sends the beach in the settings' units, and the saved values come back", async () => {
  const p = open();
  p.type(p.$("beach-estelita"), "5");
  assert.equal(p.$("beach-saved").textContent, "Hay cambios sin guardar.");
  assert.equal(p.$("beach-save").disabled, false);
  p.$("beach-density").value = "0.5";
  p.fire(p.$("beach-density"), "change");
  p.type(p.$("beach-people"), "3");
  p.$("beach-friends").checked = false;
  p.fire(p.$("beach-friends"), "change");
  assert.equal(p.$("beach-pause").disabled, true, "no pause without friends");
  p.click(p.$("beach-save"));
  await settle();
  const sent = p.calls.filter((c) => c.url === "/api/settings");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { beach: { estelitaEverySec: 300, lifeDensity: 0.5, peopleMax: 3, friends: false, friendPauseMin: 6 } });
  assert.match(p.$("beach-saved").textContent, /^Guardado a las /);
  // A settings event from the server redraws the controls once nothing is being edited.
  p.app.state.settings.beach = { ...BEACH, peopleMax: 4 };
  p.handlers.settings();
  assert.equal(p.$("beach-people").value, "4");
});

test("a refused save keeps the edits and their note", async () => {
  const p = open(() => ({ status: 400, body: { error: "beach.peopleMax: an integer from 1 to 4" } }));
  p.type(p.$("beach-people"), "5");
  p.click(p.$("beach-save"));
  await settle();
  assert.equal(p.$("beach-people").value, "5");
  assert.equal(p.$("beach-saved").textContent, "Hay cambios sin guardar.");
  p.handlers.settings();
  assert.equal(p.$("beach-people").value, "5", "an edit in progress is not overwritten");
});

// #527 with #530: a saved value that differs from its default shows the default next to it, and "Valores de fábrica"
// fills the defaults for review without saving.
test("a value saved differently shows its factory value, and Valores de fábrica fills the defaults without saving", async () => {
  const p = open();
  p.app.state.settings.beach = { ...BEACH, estelitaEverySec: 300, peopleMax: 4, friends: false };
  p.handlers.settings();
  assert.equal(p.$("beach-pause").disabled, true, "no pause without friends, also when it comes saved");
  const hint = (key) => p.document.querySelector(`.factory-hint[data-factory-for="${key}"]`);
  assert.equal(hint("beach-estelitaEverySec").textContent, "de fábrica: 2.5 minutos");
  assert.equal(hint("beach-people").textContent, "de fábrica: 2");
  assert.equal(hint("beach-friends").textContent, "de fábrica: prendido");
  assert.equal(hint("beach-density").hidden, true, "an unchanged value shows no hint");
  p.click(p.$("beach-defaults"));
  assert.equal(p.$("beach-estelita").value, "2.5");
  assert.equal(p.$("beach-people").value, "2");
  assert.equal(p.$("beach-friends").checked, true);
  assert.equal(p.$("beach-pause").disabled, false);
  assert.equal(p.$("beach-save").disabled, false);
  await settle();
  assert.equal(p.calls.filter((c) => c.url === "/api/settings").length, 0, "nothing saved until Guardar");
  p.click(p.$("beach-save"));
  await settle();
  assert.deepEqual(p.calls.filter((c) => c.url === "/api/settings")[0].body, { beach: BEACH });
});
