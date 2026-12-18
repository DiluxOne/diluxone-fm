// Administración's one save model (#527, simulator/settings-form.js): a card's "Guardar" enables only while it has
// changes, saving toasts and disables it again, the defaults show next to what differs and "Valores de fábrica"
// fills them, the save toast's "Deshacer" saves the previous values back, and a number with a unit converts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const NOW = Date.UTC(2026, 11, 18, 15, 0);
const settings = () => ({
  brain: { enabled: true, override: null, schedule: { enabled: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] } },
  rounds: { repliesPerDay: 300 },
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
  assert.deepEqual(posts(p).at(-1).body, { rounds: { repliesPerDay: 120 } });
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
