const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const ITEMS = [
  { id: "ai", kind: "ai", enabled: true, texts: ["Música creada por una IA"], everySec: 300, showSec: 8 },
  { id: "tips", kind: "tips", enabled: true, texts: ["Escribí cumbia", "Escribí olas"], everySec: 90, showSec: 10 },
  { id: "custom-1", kind: "custom", enabled: false, texts: ["Hola"], everySec: 45, showSec: 5 },
];
const DEFAULTS = [{ id: "ai", kind: "ai", enabled: true, texts: ["Aviso de fábrica"], everySec: 600, showSec: 8 }];

async function open(post = (body) => ({ settings: { screenMessages: { items: body.screenMessages.items } } })) {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js"], routes: { "POST /api/settings": (u, i, body) => post(body) } });
  const handlers = {};
  const app = {
    state: { settings: { screenMessages: { items: structuredClone(ITEMS) } }, screenMessageDefaults: { items: DEFAULTS } },
    on: (event, fn) => (handlers[event] = fn),
  };
  p.window.FMScreenMessages.init(app);
  return { ...p, app, handlers };
}
const card = (p, id) => p.document.querySelector(`[data-msg-id="${id}"]`);
const field = (p, id, name) => card(p, id).querySelector(`[data-field="${name}"]`);
const saved = (p) => p.calls.filter((c) => c.url === "/api/settings");

test("each message becomes a card: toggle, text, and the every/stay times in the unit that fits", async () => {
  const p = await open();
  assert.equal(p.$("sm-list").children.length, 3);
  assert.equal(field(p, "ai", "enabled").checked, true);
  assert.equal(field(p, "custom-1", "enabled").checked, false);
  assert.equal(field(p, "ai", "text").value, "Música creada por una IA");
  assert.equal(field(p, "ai", "text").maxLength, require("../scene/strip-messages.js").LIMITS.textMax);
  assert.equal(field(p, "tips", "text").value, "Escribí cumbia\nEscribí olas");
  assert.equal(field(p, "tips", "text").tagName, "TEXTAREA");
  // 300 s is 5 minutes, 8 s stays in seconds
  assert.equal(field(p, "ai", "everySec").value, "5");
  assert.equal(field(p, "ai", "everySec-unit").value, "min");
  assert.equal(field(p, "ai", "showSec").value, "8");
  assert.equal(field(p, "ai", "showSec-unit").value, "s");
  assert.equal(field(p, "custom-1", "everySec").value, "45");
  assert.equal(card(p, "custom-1").querySelector('[data-action="delete"]') !== null, true);
  assert.equal(card(p, "ai").querySelector('[data-action="delete"]'), null, "only your own messages can be deleted");
  assert.match(card(p, "tips").textContent, /Un consejo por vez/);
  assert.equal(p.$("sm-saved").textContent, "");
});

test("editing marks unsaved changes and Guardar sends the draft with the edited values", async () => {
  const p = await open();
  p.type(field(p, "ai", "text"), "Aviso nuevo");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.type(field(p, "tips", "text"), " uno \n\n dos ");
  p.type(field(p, "ai", "everySec"), "2");
  p.type(field(p, "ai", "showSec"), "12.4");
  const toggle = field(p, "custom-1", "enabled");
  toggle.checked = true;
  p.fire(toggle, "change");
  p.click(p.$("sm-save"));
  await settle();
  assert.equal(saved(p).length, 1);
  const items = saved(p)[0].body.screenMessages.items;
  assert.deepEqual(items.map((i) => [i.id, i.enabled, i.texts, i.everySec, i.showSec]), [
    ["ai", true, ["Aviso nuevo"], 120, 12],
    ["tips", true, ["uno", "dos"], 90, 10],
    ["custom-1", true, ["Hola"], 45, 5],
  ]);
  assert.match(p.$("sm-saved").textContent, /^Guardado a las \d\d:\d\d\.$/);
  assert.equal(p.document.querySelector("#toasts .toast").firstChild.textContent, "Mensajes en pantalla guardados");
  assert.equal(p.document.querySelector("#toasts .toast .toast-action").textContent, "Deshacer");
});

test("changing the unit shows the same duration in the other unit and keeps it for the next draw", async () => {
  const p = await open();
  const unit = field(p, "ai", "everySec-unit");
  p.type(unit, "s", "change");
  assert.equal(field(p, "ai", "everySec").value, "300");
  p.type(field(p, "ai", "everySec"), "301"); // 301 s is not whole minutes; the user's chosen unit stays
  p.click(p.$("sm-add")); // redraws all cards
  assert.equal(field(p, "ai", "everySec-unit").value, "s");
  assert.equal(field(p, "ai", "everySec").value, "301");
  p.type(field(p, "ai", "everySec-unit"), "min", "change");
  assert.equal(field(p, "ai", "everySec").value, "5.016667"); // rounded: no float noise (#527)
});

test("Agregar adds an empty own message, focuses its text and stops at the limit; Borrar removes it", async () => {
  const p = await open();
  p.reveal(p.$("sm-list"));
  p.click(p.$("sm-add"));
  assert.equal(p.$("sm-list").children.length, 4);
  const added = p.$("sm-list").lastChild;
  assert.match(added.dataset.msgId, /^custom-/);
  assert.equal(added.querySelector('[data-field="text"]').value, "");
  assert.equal(p.document.activeElement, added.querySelector('[data-field="text"]'));
  assert.equal(added.querySelector('[data-field="everySec"]').value, "10");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.click(added.querySelector('[data-action="delete"]'));
  assert.equal(p.$("sm-list").children.length, 3);
  for (let i = 0; i < 37; i++) p.$("sm-add").click(); // the native click skips a disabled button
  assert.equal(p.$("sm-list").children.length, 37);
  assert.equal(p.$("sm-add").disabled, true);
});

test("a rejected save keeps the draft and the warning; a live settings event does not overwrite edits", async () => {
  const p = await open(() => ({ status: 400, body: { error: "texto largo" } }));
  p.type(field(p, "ai", "text"), "x".repeat(10));
  p.click(p.$("sm-save"));
  await settle();
  assert.equal(p.document.querySelector("#toasts .toast").textContent, "No se pudo: texto largo");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.app.state.settings.screenMessages.items[0].texts = ["del servidor"];
  p.handlers.settings();
  assert.equal(field(p, "ai", "text").value, "xxxxxxxxxx");
});

test("without edits, a settings event from the server redraws the cards", async () => {
  const p = await open();
  p.app.state.settings.screenMessages.items[0].texts = ["del servidor"];
  p.handlers.settings();
  assert.equal(field(p, "ai", "text").value, "del servidor");
});

test("Valores de fábrica fills the factory messages without asking or saving, and clears the remembered units (#527)", async () => {
  const p = await open();
  p.window.confirm = () => { throw new Error("it never asks"); };
  p.type(field(p, "ai", "everySec-unit"), "s", "change"); // a unit chosen by hand
  p.click(p.$("sm-reset"));
  await settle();
  assert.equal(saved(p).length, 0, "nothing saved until Guardar");
  assert.equal(p.$("sm-list").children.length, 1);
  assert.equal(field(p, "ai", "text").value, "Aviso de fábrica");
  assert.equal(field(p, "ai", "everySec-unit").value, "min", "the factory time in the unit that fits it");
  assert.equal(field(p, "ai", "everySec").value, "10");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.click(p.$("sm-save"));
  await settle();
  assert.deepEqual(saved(p)[0].body, { screenMessages: { items: DEFAULTS } });
});

test("#527: a built-in message saved differently from its factory version shows the factory value next to each field that differs", async () => {
  const p = await open();
  const hint = (id, f) => p.document.querySelector(`[data-factory-for="sm-${id}-${f}"]`);
  assert.equal(hint("ai", "everySec").textContent, "de fábrica: 10 minutos");
  assert.equal(hint("ai", "texts").textContent, "de fábrica: Aviso de fábrica");
  assert.equal(hint("ai", "showSec"), null, "the same as the factory: no hint");
  assert.equal(hint("ai", "enabled"), null);
  assert.equal(hint("custom-1", "everySec"), null, "your own messages have no factory value");
  assert.equal(hint("tips", "everySec"), null, "a message with no factory version in the list has none");
});

test("C2: the form limits a text to what the strip shows in two lines, and says so", async () => {
  const { LIMITS } = require("../scene/strip-messages.js");
  const p = await open();
  const label = (id) => p.document.querySelector(`label[for="sm-${id}-text"]`).textContent;
  assert.equal(field(p, "custom-1", "text").maxLength, LIMITS.textMax);
  assert.equal(label("custom-1"), `Texto (hasta ${LIMITS.textMax} caracteres, hasta dos líneas en pantalla)`);
  assert.equal(label("ai"), `Texto (hasta ${LIMITS.textMax} caracteres, hasta dos líneas en pantalla)`);
  assert.equal(label("tips"), `Textos (uno por línea, hasta ${LIMITS.textMax} caracteres cada uno; los de fábrica entran en una línea)`);
});

test("C3: a slow save's confirmation outlasts the server's settings event, before and after the answer; an edit clears it", async () => {
  let answer;
  const p = await open((body) => new Promise((resolve) => (answer = () => resolve({ settings: { screenMessages: { items: body.screenMessages.items } } }))));
  p.type(field(p, "ai", "text"), "Aviso nuevo");
  p.click(p.$("sm-save"));
  await settle();
  assert.equal(typeof answer, "function", "the save is still waiting on the server");
  // The server's broadcast arrives before the POST answers: the edits stay and so does the warning.
  p.app.state.settings.screenMessages.items[0].texts = ["Aviso nuevo"];
  p.handlers.settings();
  assert.equal(field(p, "ai", "text").value, "Aviso nuevo");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  answer();
  await settle();
  assert.match(p.$("sm-saved").textContent, /^Guardado a las \d\d:\d\d\.$/);
  // The broadcast arrives again after the answer and redraws the cards: the confirmation stays.
  p.handlers.settings();
  await settle();
  assert.equal(field(p, "ai", "text").value, "Aviso nuevo");
  assert.match(p.$("sm-saved").textContent, /^Guardado a las \d\d:\d\d\.$/);
  // An edit afterwards turns it into the warning.
  p.type(field(p, "ai", "text"), "Otro aviso");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
});

// #437: the weather is a fixed line under the live pill again, not a strip message: Mensajes en pantalla lists no "Clima".
test("C5 (#437): Mensajes en pantalla does not list the weather", async () => {
  const defaults = require("../scene/strip-messages.js").defaults();
  const p = await open();
  p.app.state.settings.screenMessages.items = structuredClone(defaults);
  p.handlers.settings();
  assert.equal(p.$("sm-list").children.length, defaults.length);
  assert.equal(card(p, "weather"), null, "no weather card");
  assert.doesNotMatch(p.$("sm-list").textContent, /Clima|Open-Meteo/);
});

// #443 C7: the activity kinds are cards of their own in Mensajes en pantalla: a name and a hint in Spanish, the on/off and
// the times, and a text box only for how to take part (the others have no text to edit).
test("C7 (#443): Mensajes en pantalla lists the activity kinds, each with its toggle and times, text only for how-to", async () => {
  const defaults = require("../scene/strip-messages.js").defaults();
  const p = await open();
  p.app.state.settings.screenMessages.items = structuredClone(defaults);
  p.handlers.settings();
  const names = { playing: /Qué suena/, vote: /Votación/, howto: /Cómo participar/, greetings: /Saludos/, visits: /Visitas/, reply: /Respuesta al chat/ };
  for (const [id, name] of Object.entries(names)) {
    assert.ok(card(p, id), `${id} has a card`);
    assert.match(card(p, id).textContent, name);
    assert.ok(field(p, id, "enabled"), `${id} can be switched off`);
    assert.ok(field(p, id, "everySec") && field(p, id, "showSec"), `${id} has its times`);
    if (id === "howto") assert.equal(field(p, id, "text").tagName, "TEXTAREA");
    else assert.equal(field(p, id, "text"), null, `${id} has no text box`);
  }
  // Switching one off and saving sends it off, with no text where there is none.
  const toggle = field(p, "playing", "enabled");
  toggle.checked = false;
  p.fire(toggle, "change");
  p.click(p.$("sm-save"));
  await settle();
  const items = saved(p)[0].body.screenMessages.items;
  assert.deepEqual(items.find((m) => m.id === "playing"), { ...defaults.find((m) => m.id === "playing"), enabled: false });
  assert.deepEqual(items.find((m) => m.id === "howto").texts, defaults.find((m) => m.id === "howto").texts);
});

test("C7 (#443): the page's limits agree with the scene's, the greeting bubble's 8-second floor included", async () => {
  const p = await open();
  const defaults = require("../scene/strip-messages.js").defaults();
  p.app.state.settings.screenMessages.items = structuredClone(defaults);
  p.handlers.settings();
  assert.equal(field(p, "greetings", "showSec").min, "8");
  assert.equal(field(p, "ai", "showSec").min, "3");
});

// #530 (A13): the Consejos sentence of Al aire comes from the saved tips item.
test("the Consejos sentence follows the saved tips item: minutes, seconds below two minutes, or off", async () => {
  const p = await open();
  const sentence = () => p.$("tips-sentence").textContent;
  assert.match(sentence(), /^Cada unos 90 segundos la franja de abajo muestra un consejo corto/);
  const tips = p.app.state.settings.screenMessages.items.find((m) => m.id === "tips");
  tips.everySec = 200;
  p.handlers.settings();
  assert.match(sentence(), /^Cada unos 3 minutos /);
  tips.enabled = false;
  p.handlers.settings();
  assert.equal(sentence(), "Los consejos están apagados: la franja de abajo no muestra ninguno.");
  assert.equal(p.window.FMScreenMessages.tipsSentence([]), "Los consejos están apagados: la franja de abajo no muestra ninguno.");
});

// #530: each card gets a preview block when the preview script is on the page, and the invite card its own timing.
test("the invitations' card has its texts and its first-time and quiet fields; each card has a preview block", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "strip-preview.js", "screen-messages.js"], routes: {} });
  const items = require("../scene/strip-messages.js").defaults();
  const app = { state: { settings: { screenMessages: { items } }, screenMessageDefaults: { items } }, on: () => {} };
  p.window.FMScreenMessages.init(app);
  const invite = p.document.querySelector('[data-msg-id="invite"]');
  assert.match(invite.textContent, /Invitaciones a saludar/);
  assert.equal(invite.querySelector('[data-field="text"]').tagName, "TEXTAREA");
  assert.equal(invite.querySelector('[data-field="firstSec"]').value, "90");
  assert.equal(invite.querySelector('[data-field="quietSec"]').value, "150");
  assert.equal(p.document.querySelectorAll("#sm-list .sm-preview-wrap").length, items.length);
  // While Al aire is hidden no preview frame loads; opening it draws every card's.
  assert.equal(p.document.querySelectorAll("#sm-list .sm-preview").length, 0);
  p.document.querySelector('section.page[data-page="al-aire"]').hidden = false;
  p.window.FMScreenMessages.load();
  assert.equal(p.document.querySelectorAll("#sm-list .sm-preview").length, items.length);
  // The preview's text for each kind, from the scene's own modules (here in Node).
  const FM = { stripMessages: require("../scene/strip-messages.js"), ticker: require("../scene/ticker.js") };
  const of = (kind, over = {}) => p.window.FMStripPreview.previewOf(FM, { ...items.find((m) => m.kind === kind), ...over }, 0);
  assert.deepEqual({ ...of("invite") }, { place: "bubble", cls: "cta", text: items.find((m) => m.kind === "invite").texts[0] });
  assert.equal(of("ai").place, "strip");
  assert.match(of("playing").text, /^Suena: /);
  assert.match(of("vote").text, /^Votación: \[1\] Cumbia 4 votos/);
  // No line but the vote's carries a countdown (#515): the preview adds none, as the scene's strip has no place for it.
  for (const kind of ["ai", "tips", "nap", "playing", "howto", "visits", "reply"]) assert.equal(of(kind).extra, undefined, kind);
  assert.equal(of("reply").text, "La radio le respondió al chat");
  assert.equal(of("greetings").place, "bubble");
  assert.equal(of("visits").cls, "visit");
  assert.equal(of("nap").cls, "nap");
  assert.equal(of("howto").cls, "howto");
  assert.equal(of("ai", { texts: [""] }), null, "an empty text shows nothing");
});

// #515 C7: "Panel de votación": each moment's switch and seconds, and the band's order, saved with the items.
test("#515 C7: Panel de votación edits a moment's seconds and switch and the band's order, and Guardar sends them with the items", async () => {
  const votePanel = require("../scene/vote-panel.js");
  const stripMessages = require("../scene/strip-messages.js");
  const p = await open((body) => ({ settings: { screenMessages: body.screenMessages } }));
  p.app.state.settings.screenMessages = { items: structuredClone(ITEMS), panel: votePanel.defaults(), order: stripMessages.ORDER.slice() };
  p.handlers.settings();
  const moment = (key) => p.document.querySelector(`#sm-panel [data-moment="${key}"]`);
  for (const key of votePanel.MOMENTS) {
    const sec = moment(key).querySelector('[data-field="moment-sec"]');
    // The same ranges as the scene's.
    assert.deepEqual([Number(sec.min), Number(sec.max)], votePanel.secRange(key), key);
  }
  p.type(moment("moved").querySelector('[data-field="moment-sec"]'), "45");
  const off = moment("open").querySelector('[data-field="moment-enabled"]');
  off.checked = false;
  p.fire(off, "change");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  // "Subir" on how to take part puts it before the vote.
  p.click(p.document.querySelector('#sm-order [data-kind="howto"] [data-action="order-up"]'));
  assert.deepEqual([...p.document.querySelectorAll("#sm-order li")].map((li) => li.dataset.kind), ["playing", "howto", "vote"]);
  assert.equal(p.document.querySelector('#sm-order [data-kind="playing"] [data-action="order-up"]').disabled, true);
  p.click(p.$("sm-save"));
  await settle();
  const body = saved(p)[0].body.screenMessages;
  assert.deepEqual(body.panel.moved, { enabled: true, sec: 45 });
  assert.deepEqual(body.panel.open, { enabled: false, sec: 15 });
  assert.deepEqual(body.order, ["playing", "howto", "vote"]);
  assert.equal(body.items.length, ITEMS.length);
});

test("#515 C7: without moments from the server (before #515) the group stays hidden and Guardar sends the items only", async () => {
  const p = await open();
  assert.equal(p.$("sm-panel").hidden, true);
  p.type(field(p, "ai", "text"), "Aviso nuevo"); // Guardar saves only a change (#527)
  p.click(p.$("sm-save"));
  await settle();
  assert.deepEqual(Object.keys(saved(p)[0].body.screenMessages), ["items"]);
  // "Valores de fábrica" brings no moments the server does not have.
  p.click(p.$("sm-reset"));
  assert.equal(p.$("sm-panel").hidden, true);
});

test("#515 with #527: a panel or order change enables Guardar, and Valores de fábrica fills the panel's moments and order without saving", async () => {
  const votePanel = require("../scene/vote-panel.js");
  const stripMessages = require("../scene/strip-messages.js");
  const p = await open((body) => ({ settings: { screenMessages: body.screenMessages } }));
  p.app.state.screenMessageDefaults = { items: DEFAULTS, panel: votePanel.defaults(), order: stripMessages.ORDER.slice() };
  const panel = { ...votePanel.defaults(), moved: { enabled: false, sec: 45 } };
  p.app.state.settings.screenMessages = { items: structuredClone(ITEMS), panel, order: ["howto", "vote", "playing"] };
  p.handlers.settings();
  assert.equal(p.$("sm-save").disabled, true);
  p.click(p.document.querySelector('#sm-order [data-kind="vote"] [data-action="order-down"]'));
  assert.equal(p.$("sm-save").disabled, false, "the order's buttons count as a change");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.click(p.document.querySelector('#sm-order [data-kind="vote"] [data-action="order-up"]'));
  assert.equal(p.$("sm-save").disabled, true, "back to what is saved");
  p.click(p.$("sm-reset"));
  assert.equal(saved(p).length, 0, "nothing saved until Guardar");
  const moved = p.document.querySelector('#sm-panel [data-moment="moved"]');
  assert.equal(moved.querySelector('[data-field="moment-sec"]').value, String(votePanel.defaults().moved.sec));
  assert.equal(moved.querySelector('[data-field="moment-enabled"]').checked, true);
  assert.deepEqual([...p.document.querySelectorAll("#sm-order li")].map((li) => li.dataset.kind), stripMessages.ORDER);
  p.click(p.$("sm-save"));
  await settle();
  const body = saved(p)[0].body.screenMessages;
  assert.deepEqual(body.panel, votePanel.defaults());
  assert.deepEqual(body.order, stripMessages.ORDER);
  assert.deepEqual(body.items, DEFAULTS);
});

// #530 C3: editing a kind's text redraws its card's preview with the edited text before saving, and the page sends
// nothing for it: no settings request, no request at all, and no socket to the live scene.
test("C3 (#530): the preview shows an edited text before saving, with no settings request and nothing sent to the scene", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "strip-preview.js", "screen-messages.js"], routes: {} });
  const sockets = [];
  p.window.WebSocket = class {
    constructor(url) {
      sockets.push(url);
    }
  };
  // The scene modules the preview loads in the browser, here from Node; each redraw is recorded with what it shows.
  const FM = { stripMessages: require("../scene/strip-messages.js"), ticker: require("../scene/ticker.js") };
  const real = p.window.FMStripPreview;
  const drawn = [];
  p.window.FMStripPreview = { ...real, update: (wrap, item) => drawn.push({ wrap, shown: real.previewOf(FM, JSON.parse(JSON.stringify(item)), 0) }) };
  const items = FM.stripMessages.defaults();
  const app = { state: { settings: { screenMessages: { items } }, screenMessageDefaults: { items } }, on: () => {} };
  p.document.querySelector('section.page[data-page="al-aire"]').hidden = false;
  p.window.FMScreenMessages.init(app);
  p.window.FMScreenMessages.load();
  const before = p.calls.length;
  drawn.length = 0;

  p.type(field(p, "ai", "text"), "Música hecha en vivo por la radio");
  const aiWrap = card(p, "ai").querySelector(".sm-preview-wrap");
  const last = drawn.filter((d) => d.wrap === aiWrap).at(-1);
  assert.ok(last, "the edited card's preview was redrawn");
  assert.deepEqual({ ...last.shown }, { place: "strip", cls: "tip", text: "Música hecha en vivo por la radio" });

  p.type(field(p, "invite", "text"), "¡Saludá a Estelita!");
  const invite = drawn.filter((d) => d.wrap === card(p, "invite").querySelector(".sm-preview-wrap")).at(-1);
  assert.deepEqual({ ...invite.shown }, { place: "bubble", cls: "cta", text: "¡Saludá a Estelita!" });

  await settle();
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.", "nothing was saved");
  assert.deepEqual(p.calls.slice(before), [], "no request: no settings call");
  assert.deepEqual(sockets, [], "no socket to the scene");
});

// #527 with #530: the invitations' own times show their factory value too when saved differently.
test("#530: the invitations' first-time and quiet fields show their factory value when saved differently", async () => {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "settings-form.js", "screen-messages.js"], routes: {} });
  const defaults = require("../scene/strip-messages.js").defaults();
  const items = defaults.map((m) => (m.kind === "invite" ? { ...m, firstSec: 600, quietSec: 0 } : m));
  const app = { state: { settings: { screenMessages: { items } }, screenMessageDefaults: { items: defaults } }, on: () => {} };
  p.window.FMScreenMessages.init(app);
  const hint = (f) => p.document.querySelector(`[data-factory-for="sm-invite-${f}"]`);
  assert.equal(hint("firstSec").textContent, "de fábrica: 90 segundos");
  assert.equal(hint("quietSec").textContent, "de fábrica: 150 segundos");
  assert.equal(hint("everySec"), null);
});

// The cards stay as they are when a settings event brings what they already show, and come back from an edit when
// the save model drops it.
test("#530: an unchanged settings event keeps the cards; leaving an edit redraws them from what is saved", async () => {
  const p = await open();
  const before = card(p, "ai");
  p.handlers.settings();
  assert.equal(card(p, "ai"), before, "the same cards, no preview rebuilt");
  p.type(field(p, "ai", "text"), "Aviso nuevo");
  p.window.FMSettingsForm.discard();
  assert.equal(field(p, "ai", "text").value, "Música creada por una IA");
});

// #564 C4: "Tamaño de la franja": the band's size in plain words (Normal, Grande, Muy grande), the same values as the
// scene's, saved with the items; hidden when the server has none (before #564).
test("#564 C4: Tamaño de la franja picks the band's size and Guardar sends it with the items", async () => {
  const stripMessages = require("../scene/strip-messages.js");
  const p = await open((body) => ({ settings: { screenMessages: body.screenMessages } }));
  assert.equal(p.$("sm-size").hidden, true, "no size from the server: hidden");
  p.app.state.settings.screenMessages = { items: structuredClone(ITEMS), size: "large" };
  p.handlers.settings();
  assert.equal(p.$("sm-size").hidden, false);
  const select = p.document.querySelector('#sm-size [data-field="size"]');
  assert.deepEqual([...select.options].map((o) => o.value), stripMessages.SIZES);
  assert.deepEqual([...select.options].map((o) => o.textContent), ["Normal", "Grande", "Muy grande"]);
  assert.equal(select.value, "large");
  assert.match(p.$("sm-size").textContent, /Tamaño de la franja/);
  select.value = "xlarge";
  p.fire(select, "change");
  assert.equal(p.$("sm-saved").textContent, "Hay cambios sin guardar.");
  p.click(p.$("sm-save"));
  await settle();
  assert.equal(saved(p)[0].body.screenMessages.size, "xlarge");
  assert.equal(p.document.querySelector('#sm-size [data-field="size"]').value, "xlarge", "the saved size stays shown");
});

// #564 C4: the "Tamaño de la franja" card sits in the page's HTML with Mensajes en pantalla's other cards, right
// before the vote panel's, hidden until the server sends a size; the script fills it, never builds it.
test("#564 C4: the band's size card is in the page with the other cards, before the vote panel's", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "simulator", "index.html"), "utf8");
  const section = html.slice(html.indexOf('id="screen-messages"'));
  assert.match(section, /<div id="sm-list"><\/div>\s*<div id="sm-size" class="card" hidden><\/div>\s*<div id="sm-panel" class="card"><\/div>/);
});
