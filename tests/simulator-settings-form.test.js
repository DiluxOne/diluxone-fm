// Administración's one save model (#527, simulator/settings-form.js): a card's "Guardar" enables only while it has
// changes, saving toasts and disables it again, the defaults show next to what differs and "Valores de fábrica"
// fills them, the save toast's "Deshacer" saves the previous values back, and a number with a unit converts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const NOW = Date.UTC(2026, 11, 18, 15, 0);
// The bot's template replies (#528), every key controller/reply-texts.ts has.
const REPLIES = { whatToAsk: "Pedí música", whatElse: "Y más olas", optionsLine: "Escribí {opciones}.", votedFor: "Va {genero}", winCrowd: "Ganó {cambios} con {votos}", winFew: "Va {cambios}", crowdFrom: 31, held: "{actual} sigue; {pedido} después", tie: "Empate {a} {b}", tieCommands: "Empate {a} {b}: {comando_a} o {comando_b}", realTime: "Es la hora de verdad", sheltered: "Llueve", visitCrowd: "Son muchos", visitOne: "Hola {nombres}", visitMany: "Hola {nombres}" };
const settings = () => ({
  brain: { enabled: true, override: null, schedule: { enabled: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] } },
  rounds: { repliesPerDay: 300 },
  replies: { ...REPLIES },
  blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 },
  vote: { mode: "closed" },
  onScreen: { greetings: true, kind: true, dedications: false },
  moderation: { blockedAuthors: [], blockedWords: [] },
  retention: { roundsDays: 365, securityDays: 30, auditDays: 365 },
  review: { enabled: false, days: 30 },
  screenMessages: { items: [{ id: "ai", kind: "ai", enabled: true, texts: ["Aviso"], everySec: 300, showSec: 8 }] },
});

async function open({ state = {}, post } = {}) {
  const posted = post || ((body) => ({ settings: settings(), echo: body }));
  const p = openSimulator({
    scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js", "admin.js"],
    now: NOW,
    routes: {
      "GET /api/security": { items: [], total: 0, page: 1, pageSize: 25, from: "2026-12-18", to: "2026-12-18", types: {} },
      "POST /api/settings": (u, i, body) => posted(body),
    },
  });
  const handlers = {};
  const app = {
    state: { config: { mode: "production", catalog: { genres: [], genreLabels: {}, vibeLabels: {} } }, settings: settings(), brain: { on: true }, usage: null,
      health: { sceneConnected: true, chat: { source: "youtube", connected: true } }, reports: [], screenMessageDefaults: { items: settings().screenMessages.items }, ...state },
    on: (name, fn) => (handlers[name] = handlers[name] || []).push(fn),
    emit: (name) => (handlers[name] || []).forEach((fn) => fn()),
    sceneUrl: () => null,
    blockLine: () => "",
    brainLine: () => "",
  };
  p.window.FMAdmin.init(app);
  return { ...p, app, handlers };
}
const posts = (p) => p.sent("POST", "/api/settings");
const choose = (p, id, value, event = "change") => p.type(p.$(id), value, event);
const toastText = (p) => p.$("toasts").textContent;

test("C1: a card's Guardar enables on a change, saving posts its section, toasts and disables it again", async () => {
  const p = await open();
  const save = p.$("blocks-save");
  assert.equal(save.disabled, true, "nothing changed: Guardar is off");
  choose(p, "block-minutes", "45");
  assert.equal(save.disabled, false, "a change enables it");
  assert.equal(posts(p).length, 0, "a change alone saves nothing");
  choose(p, "block-minutes", "30");
  assert.equal(save.disabled, true, "back to what is saved: off again");
  choose(p, "block-minutes", "45");
  choose(p, "vote-mode", "open");
  p.click(save);
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { blocks: { blockMinutes: 45, passMinutes: 5, closeMinutes: 5 }, vote: { mode: "open" } });
  assert.match(toastText(p), /guardad/i);
  assert.equal(save.disabled, true, "saved: off again");
});

test("C1: the cards that saved on change wait for their Guardar (replies, what goes on screen)", async () => {
  const p = await open();
  choose(p, "replies-per-day", "120");
  const box = p.document.querySelector('[data-screen="dedications"]');
  box.checked = true;
  p.fire(box, "change");
  assert.equal(posts(p).length, 0);
  assert.equal(p.$("replies-save").disabled, false);
  assert.equal(p.$("screen-save").disabled, false);
  p.click(p.$("replies-save"));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { rounds: { repliesPerDay: 120 }, replies: REPLIES });
  p.click(p.$("screen-save"));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { onScreen: { greetings: true, kind: true, dedications: true } });
  assert.equal(p.$("screen-save").disabled, true);
  assert.match(p.$("screen-saved").textContent, /^Guardado a las \d\d:\d\d\.$/);
});

test("C1: a redraw from the server never overwrites a card with unsaved changes; a failed save keeps them", async () => {
  const p = await open({ post: () => ({ status: 400, body: { error: "no" } }) });
  choose(p, "ret-rounds", "90", "input");
  p.app.state.settings = { ...settings(), retention: { roundsDays: 200, securityDays: 30, auditDays: 365 } };
  p.app.emit("settings");
  assert.equal(p.$("ret-rounds").value, "90", "the draft stays");
  p.click(p.$("retention-save"));
  await settle();
  assert.equal(p.$("retention-save").disabled, false, "not saved: still to save");
  assert.deepEqual([...p.window.FMSettingsForm.unsaved()], ["retention"]);
});

// The defaults as the controller sends them (controller/settings.ts factoryDefaults): here the fixture's own values.
const defaults = () => ({ ...settings(), budget: { dailyUsd: 2, monthlyUsd: 30, stopAtMonthly: true } });
const hint = (p, id) => p.document.querySelector(`[data-factory-for="${id}"]`);

test("C3: the default shows next to each saved setting that differs from it, and only there", async () => {
  const s = settings();
  s.blocks.blockMinutes = 45;
  s.onScreen.dedications = true;
  s.moderation.blockedWords = ["feo"];
  s.retention.roundsDays = 90;
  const p = await open({ state: { settings: s, settingsDefaults: defaults() } });
  assert.equal(hint(p, "block-minutes").hidden, false);
  assert.equal(hint(p, "block-minutes").textContent, "de fábrica: 30 minutos (al aire)", "a select shows its option's label");
  assert.equal(hint(p, "pass-minutes").hidden, true, "the same as the default: no hint");
  assert.equal(hint(p, "vote-mode").hidden, true);
  assert.equal(p.document.querySelector('[data-factory-for="screen-dedications"]').textContent, "de fábrica: apagado");
  assert.equal(hint(p, "blocked-words").textContent, "de fábrica: vacía", "an empty list reads vacía");
  assert.equal(hint(p, "strikes-to-block").hidden, true, "#528's rules are the card's too");
  assert.equal(hint(p, "ret-rounds").textContent, "de fábrica: 365");
  assert.equal(hint(p, "ret-security").hidden, true);
  // Saved back to the default: the hint goes.
  p.app.state.settings = { ...s, blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } };
  p.app.emit("settings");
  assert.equal(hint(p, "block-minutes").hidden, true);
});

test("C3: Valores de fábrica fills every default of its card for review, without saving", async () => {
  const s = settings();
  s.blocks = { blockMinutes: 60, passMinutes: 10, closeMinutes: 3 };
  s.vote = { mode: "open" };
  s.retention = { roundsDays: 90, securityDays: 10, auditDays: 100 };
  s.screenMessages.items[0].everySec = 120;
  const p = await open({ state: { settings: s, settingsDefaults: defaults() } });
  p.click(p.$("blocks-defaults"));
  await settle();
  assert.deepEqual([p.$("block-minutes").value, p.$("pass-minutes").value, p.$("close-minutes").value, p.$("vote-mode").value], ["30", "5", "5", "closed"]);
  assert.equal(p.$("blocks-save").disabled, false, "filled: the card has changes to save");
  p.click(p.$("retention-defaults"));
  assert.deepEqual([p.$("ret-rounds").value, p.$("ret-security").value, p.$("ret-audit").value], ["365", "30", "365"]);
  // Mensajes en pantalla's own: no question, nothing saved, the factory messages on the card.
  let asked = 0;
  p.window.confirm = () => { asked += 1; return true; };
  p.click(p.$("sm-reset"));
  await settle();
  assert.equal(asked, 0);
  assert.equal(p.document.querySelector('[data-msg-id="ai"] [data-field="everySec"]').value, "5");
  assert.equal(p.$("sm-save").disabled, false);
  assert.equal(posts(p).length, 0, "nothing is saved until Guardar");
  assert.deepEqual([...p.window.FMSettingsForm.unsaved()].sort(), ["blocks", "retention", "screen-messages"]);
  p.click(p.$("blocks-save"));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, vote: { mode: "closed" } });
});

test("C3: every settings card has its Valores de fábrica, and the client keeps no defaults of its own", async () => {
  const p = await open({ state: { settingsDefaults: defaults() } });
  for (const id of ["schedule-defaults", "blocks-defaults", "admin-music-defaults", "admin-audio-defaults", "budget-defaults", "screen-defaults", "sm-reset", "replies-defaults", "moderation-defaults", "retention-defaults", "review-defaults"]) {
    assert.ok(p.$(id), id);
    assert.equal(p.$(id).textContent, "Valores de fábrica", id);
  }
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "simulator", "admin.js"), "utf8");
  assert.doesNotMatch(source, /AUDIO_DEFAULTS|REPERTOIRE_DEFAULTS/);
});

const undoButton = (p) => [...p.$("toasts").querySelectorAll("button")].find((b) => b.textContent === "Deshacer");

test("C4: the save toast's Deshacer, within 10 s, saves the previous values back through the same route", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { retention: { roundsDays: 90, securityDays: 30, auditDays: 365 } });
  const undo = undoButton(p);
  assert.ok(undo, "the save toast offers Deshacer");
  p.timers.tick(9_000); // still within the 10 s
  assert.ok(undoButton(p), "it stays the 10 s");
  p.click(undo);
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { retention: { roundsDays: 365, securityDays: 30, auditDays: 365 } }, "the values from before the save");
  assert.equal(p.$("ret-rounds").value, "365", "the card shows them again");
  assert.equal(p.$("retention-save").disabled, true, "and they are what is saved");
  assert.equal(undoButton(p), undefined, "pressed once, it is gone");
  assert.match(toastText(p), /Deshecho/);
});

test("C4: Deshacer keeps a newer draft in the card: the saved values go back, the draft stays to save or discard", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  choose(p, "ret-rounds", "120", "input"); // a newer change, not saved yet
  p.click(undoButton(p));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { retention: { roundsDays: 365, securityDays: 30, auditDays: 365 } }, "the values from before the save are saved back");
  assert.equal(p.$("ret-rounds").value, "120", "the draft is not overwritten");
  assert.equal(p.$("retention-save").disabled, false, "and it is still a change to save");
});

// The review of #540: Deshacer posts the card's values from before its save; when what is saved changed since (another
// admin, another page), that would overwrite the newer change, so it saves nothing and says so.
test("C4: Deshacer saves nothing when the setting changed after the save, and says so", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  // The save's echo, then someone else's change.
  p.app.state.settings = { ...settings(), retention: { roundsDays: 90, securityDays: 30, auditDays: 365 } };
  p.app.emit("settings");
  p.app.state.settings = { ...settings(), retention: { roundsDays: 90, securityDays: 10, auditDays: 365 } };
  p.app.emit("settings");
  const before = posts(p).length;
  p.click(undoButton(p));
  await settle();
  assert.equal(posts(p).length, before, "nothing posted");
  assert.match(toastText(p), /No se deshizo: la configuración cambió/);
  assert.equal(undoButton(p), undefined);
});

test("C4: Deshacer after the save's own echo still puts the values from before back", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  p.app.state.settings = { ...settings(), retention: { roundsDays: 90, securityDays: 30, auditDays: 365 } };
  p.app.emit("settings");
  p.click(undoButton(p));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { retention: { roundsDays: 365, securityDays: 30, auditDays: 365 } });
  assert.match(toastText(p), /Deshecho/);
});

// The review of #540: the stack holds at most 4 toasts; a burst of plain ones must not drop a live Deshacer.
test("C4: a burst of toasts keeps the save's Deshacer within its 10 s", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  const undo = undoButton(p);
  for (let i = 0; i < 6; i += 1) p.window.FMUI.toast(`Aviso ${i}`, "");
  assert.equal(p.$("toasts").querySelectorAll(".toast").length, 4, "the stack still holds 4");
  assert.ok(undo.isConnected, "Deshacer stays");
  assert.match(toastText(p), /Aviso 5/);
});

// The review of #540: the staleness check must not depend on the order of the keys the server sends back.
test("C4: Deshacer after an echo with its keys in another order still puts the values from before back", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  p.app.state.settings = { ...settings(), retention: { auditDays: 365, securityDays: 30, roundsDays: 90 } };
  p.app.emit("settings");
  p.click(undoButton(p));
  await settle();
  assert.deepEqual(posts(p).at(-1).body, { retention: { roundsDays: 365, securityDays: 30, auditDays: 365 } });
  assert.match(toastText(p), /Deshecho/);
});

test("C4: Deshacer is gone after 10 s, and only the card's last save can be undone", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.click(p.$("retention-save"));
  await settle();
  p.timers.tick(10_500);
  assert.equal(undoButton(p), undefined, "after 10 s there is nothing to undo");
  // Each save's echo from the server, as the live stream brings it.
  const echo = (roundsDays) => {
    p.app.state.settings = { ...settings(), retention: { roundsDays, securityDays: 30, auditDays: 365 } };
    p.app.emit("settings");
  };
  echo(90);
  choose(p, "ret-rounds", "80", "input");
  p.click(p.$("retention-save"));
  await settle();
  echo(80);
  const first = undoButton(p);
  choose(p, "ret-rounds", "70", "input");
  p.click(p.$("retention-save"));
  await settle();
  echo(70);
  assert.equal([...p.$("toasts").querySelectorAll("button")].filter((b) => b.textContent === "Deshacer").length, 1, "one Deshacer: the last save's");
  assert.equal(first.isConnected, false);
  p.click(undoButton(p));
  await settle();
  assert.equal(posts(p).at(-1).body.retention.roundsDays, 80, "back to the save before the last");
});

test("C4: a toast's action: its own button that closes the toast, and a custom duration", async () => {
  const p = await open();
  let pressed = 0;
  p.window.FMUI.toast("Hecho", "", { action: { label: "Otra vez", onClick: () => (pressed += 1) }, ms: 5_000 });
  const button = [...p.$("toasts").querySelectorAll("button")].find((b) => b.textContent === "Otra vez");
  assert.equal(button.className, "toast-action");
  p.timers.tick(4_000);
  assert.ok(button.isConnected);
  p.click(button);
  assert.equal(pressed, 1);
  assert.equal(button.isConnected, false, "pressing it closes the toast");
  p.window.FMUI.toast("Ya no", "", { ms: 1_000 });
  p.timers.tick(1_500);
  assert.doesNotMatch(toastText(p), /Ya no/);
});

test("C5: convertUnit turns a number between seconds and minutes", async () => {
  const p = await open();
  const { convertUnit } = p.window.FMSettingsForm;
  assert.equal(convertUnit(5, "min", "s"), 300);
  assert.equal(convertUnit(300, "s", "min"), 5);
  assert.equal(convertUnit(90, "s", "min"), 1.5);
  assert.equal(convertUnit(7, "s", "s"), 7, "the same unit keeps the number");
  assert.equal(convertUnit(301, "s", "min"), 5.016667, "rounded, so it never shows a float's noise");
  assert.equal(Math.round(convertUnit(convertUnit(301, "s", "min"), "min", "s")), 301, "and back, to the whole second");
});

test("C5: 5 in Cada cuánto aparece with minutes reads 300 when the unit changes to seconds", async () => {
  const p = await open();
  const every = p.document.querySelector('[data-msg-id="ai"] [data-field="everySec"]');
  const unit = p.document.querySelector('[data-msg-id="ai"] [data-field="everySec-unit"]');
  choose(p, "sm-ai-everySec", "5", "input");
  assert.equal(unit.value, "min");
  p.type(unit, "s", "change");
  assert.equal(every.value, "300");
  p.type(unit, "min", "change");
  assert.equal(every.value, "5");
  // A number typed and not yet saved converts too: 2 minutes are 120 seconds.
  choose(p, "sm-ai-everySec", "2", "input");
  p.type(unit, "s", "change");
  assert.equal(every.value, "120");
  p.click(p.$("sm-save"));
  await settle();
  assert.equal(posts(p).at(-1).body.screenMessages.items[0].everySec, 120);
});

test("C2: leaving after confirming throws the drafts away: each card shows what is saved now", async () => {
  const p = await open();
  choose(p, "ret-rounds", "90", "input");
  p.app.state.settings = { ...settings(), retention: { roundsDays: 200, securityDays: 30, auditDays: 365 } }; // a live change it held off
  p.app.emit("settings");
  assert.equal(p.$("ret-rounds").value, "90");
  p.window.FMSettingsForm.discard();
  assert.equal(p.$("ret-rounds").value, "200");
  assert.equal(p.$("retention-save").disabled, true);
  assert.deepEqual([...p.window.FMSettingsForm.unsaved()], []);
});
