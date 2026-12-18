// Administración, Mensajes en pantalla: the messages that rotate in the scene's bottom strip (the AI disclosure,
// the help tips, the nap note and custom ones) and, since #443, the radio's activity: what plays, the vote, how to take
// part, the greeting bubbles, the visits and the reply line. Each has an on/off, how often it comes and how long it
// stays (seconds or minutes), and a text where it has one (what plays and the vote are built from live data; the
// greetings, visits and reply have no line to edit). Saved with the rest of the settings (audited) and pushed live to the scene.
// Text from the server goes in with textContent / .value, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const form = window.FMSettingsForm;
  const CARD = "screen-messages"; // its one card in the save model (#527)
  const { $, el } = ui;
  const NAMES = {
    ai: "Aviso de inteligencia artificial",
    tips: "Consejos de ayuda",
    nap: "Nota de siesta",
    playing: "Qué suena",
    vote: "Votación en curso",
    howto: "Cómo participar",
    greetings: "Saludos del chat",
    visits: "Visitas de Estelita",
    reply: "Respuesta al chat",
  };
  const HINTS = {
    ai: "Dice que la música la crea una IA en tiempo real. Conviene dejarlo prendido.",
    tips: "Un consejo por vez, rotando; uno por línea.",
    nap: "Sale solo cuando Claude está apagado y la radio sigue sola.",
    playing: "\"Suena: cumbia tranqui\", armado con la música que está sonando.",
    vote: "Lo que pide el chat para el próximo bloque, con los votos y cuánto falta para que cierre. Solo sale si hay votos.",
    howto: "Ejemplos de qué escribir en el chat, rotando; uno por línea.",
    greetings: "Los saludos del chat en burbujas abajo a la derecha, y \"12 personas saludaron a Estelita\" cuando son muchos. \"Cuánto se queda\" es lo que dura cada burbuja (8 segundos como mínimo).",
    visits: "La línea que avisa cuando Estelita saluda al chat.",
    reply: "\"La radio le respondió al chat\" cuando el bot contesta después de una pasada. Nunca muestra el texto de la respuesta.",
  };
  // The kinds with no text to edit, the ones with several texts, and the shortest stay of each kind (seconds), the same
  // as scene/strip-messages.js (tests/simulator-screen-messages.test.js checks they agree).
  const NO_TEXT = ["playing", "vote", "greetings", "visits", "reply"];
  const MANY_TEXTS = ["tips", "howto"];
  const SHOW_MIN = { greetings: 8 };
  // The same limits as scene/strip-messages.js (tests/simulator-screen-messages.test.js checks they agree).
  const LIMITS = { textMax: 90, textsMax: 60, itemsMax: 36, everySec: [10, 86_400], showSec: [3, 120] };
  const NEW_CUSTOM = { kind: "custom", enabled: true, texts: [""], everySec: 600, showSec: 8 };

  let app = null;
  let draft = [];
  const units = new Map(); // `${id}:${field}` → "s" | "min"

  const unitOf = (id, field, sec) => units.get(`${id}:${field}`) || (sec % 60 === 0 ? "min" : "s");
  const toSeconds = (value, unit) => Math.round(form.convertUnit(value, unit, "s"));
  const shown = (sec, unit) => form.convertUnit(sec, "s", unit);

  // #527: a built-in message saved differently from its factory version shows the factory value next to each field
  // that differs ("de fábrica: 5 minutos"); custom messages have none. Painted with textContent.
  const byId = (items) => new Map((items || []).map((m) => [m.id, m]));
  const savedItem = (id) => app.state.settings && byId(app.state.settings.screenMessages.items).get(id);
  const factoryItem = (id) => app.state.screenMessageDefaults && byId(app.state.screenMessageDefaults.items).get(id);
  const duration = (sec) => (sec % 60 === 0 ? `${sec / 60} ${sec === 60 ? "minuto" : "minutos"}` : `${sec} ${sec === 1 ? "segundo" : "segundos"}`);
  const FACTORY_TEXT = {
    enabled: (v) => (v ? "prendido" : "apagado"),
    everySec: duration,
    showSec: duration,
    texts: (v) => (v.length ? v.join(" / ") : "sin texto"),
  };
  function factoryHint(item, field) {
    const saved = savedItem(item.id);
    const factory = factoryItem(item.id);
    if (item.kind === "custom" || !saved || !factory || JSON.stringify(saved[field]) === JSON.stringify(factory[field])) return null;
    const hint = el("span", "factory-hint", `de fábrica: ${FACTORY_TEXT[field](factory[field])}`);
    hint.dataset.factoryFor = `sm-${item.id}-${field}`;
    return hint;
  }

  function timeField(item, field, label) {
    const unit = unitOf(item.id, field, item[field]);
    const input = el("input");
    // The shortest value the server takes, in the unit shown (a greeting bubble stays at least 8 seconds).
    const floor = field === "showSec" ? SHOW_MIN[item.kind] || LIMITS.showSec[0] : LIMITS.everySec[0];
    const minIn = (u) => String(u === "min" ? floor / 60 : floor);
    Object.assign(input, { type: "number", min: minIn(unit), step: "any", value: String(shown(item[field], unit)) });
    input.dataset.field = field;
    const select = el("select");
    for (const [v, t] of [["s", "segundos"], ["min", "minutos"]]) select.append(Object.assign(el("option"), { value: v, textContent: t }));
    select.value = unit;
    select.dataset.field = `${field}-unit`;
    select.setAttribute("aria-label", `${label} (unidad)`);
    const sync = () => {
      units.set(`${item.id}:${field}`, select.value);
      item[field] = toSeconds(input.value, select.value);
    };
    input.addEventListener("input", sync);
    let current = unit;
    select.addEventListener("change", () => {
      // The same duration, shown in the other unit: the number on screen converts (5 min → 300 s), saved or not.
      if (input.value !== "") input.value = String(form.convertUnit(input.value, current, select.value));
      current = select.value;
      input.min = minIn(select.value);
      sync();
    });
    const wrap = el("div", "field");
    const id = `sm-${item.id}-${field}`;
    input.id = id;
    wrap.append(Object.assign(el("label"), { htmlFor: id, textContent: label }), el("div", "form-row"));
    wrap.lastChild.append(input, select);
    const hint = factoryHint(item, field);
    if (hint) wrap.append(hint);
    return wrap;
  }

  function card(item) {
    const c = el("div", "card");
    c.dataset.msgId = item.id;
    const head = el("div", "card-head");
    const check = el("label", "check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = item.enabled;
    box.dataset.field = "enabled";
    box.addEventListener("change", () => {
      item.enabled = box.checked;
    });
    check.append(box, el("span", "", NAMES[item.kind] || "Mensaje propio"));
    head.append(el("h2", "", NAMES[item.kind] || "Mensaje propio"));
    head.firstChild.hidden = true; // the toggle's label is the visible title
    head.append(check);
    const enabledHint = factoryHint(item, "enabled");
    if (enabledHint) head.append(enabledHint);
    if (item.kind === "custom") {
      const del = el("button", "btn sm", "Borrar");
      del.type = "button";
      del.dataset.action = "delete";
      del.addEventListener("click", () => {
        draft = draft.filter((m) => m.id !== item.id);
        render();
        form.changed(CARD);
      });
      head.append(del);
    }
    c.append(head);
    if (HINTS[item.kind]) c.append(el("p", "muted", HINTS[item.kind]));

    const row = el("div", "form-row");
    row.append(timeField(item, "everySec", "Cada cuánto aparece"), timeField(item, "showSec", "Cuánto se queda"));
    if (NO_TEXT.includes(item.kind)) {
      c.append(row);
      return c;
    }
    const multi = MANY_TEXTS.includes(item.kind);
    const text = el(multi ? "textarea" : "input");
    if (multi) text.rows = 8;
    else text.maxLength = LIMITS.textMax;
    text.value = multi ? item.texts.join("\n") : item.texts[0] || "";
    text.dataset.field = "text";
    text.id = `sm-${item.id}-text`;
    text.addEventListener("input", () => {
      item.texts = multi ? text.value.split("\n").map((t) => t.trim()).filter(Boolean) : [text.value];
    });
    const field = el("div", "field");
    field.append(Object.assign(el("label"), { htmlFor: text.id, textContent: multi ? `Textos (uno por línea, hasta ${LIMITS.textMax} caracteres cada uno; los de fábrica entran en una línea)` : `Texto (hasta ${LIMITS.textMax} caracteres, hasta dos líneas en pantalla)` }), text);
    const textHint = factoryHint(item, "texts");
    if (textHint) field.append(textHint);
    c.append(field, row);
    return c;
  }

  function render() {
    const list = $("sm-list");
    list.replaceChildren(...draft.map(card));
    $("sm-add").disabled = draft.length >= LIMITS.itemsMax;
  }

  // The server's settings came: the card shows them unless it has changes of its own (the status line, "Hay cambios
  // sin guardar." or the last save's time, is the save model's).
  const load = () => form.refresh(CARD);

  async function post(items) {
    const res = await api.settings({ screenMessages: { items } });
    return Boolean(res && res.settings);
  }

  function init(appRef) {
    app = appRef;
    // Before the save model's own listener: the factory times come in the unit that fits them.
    $("sm-reset").addEventListener("click", () => units.clear());
    form.register({
      id: CARD, root: $("screen-messages"), save: $("sm-save"), status: $("sm-saved"),
      read: () => ({ items: draft }),
      fill: (v) => {
        draft = v.items;
        render();
      },
      saved: () => (app.state.settings ? { items: app.state.settings.screenMessages.items } : null),
      // "Valores de fábrica": the factory messages, texts and times, own messages gone; nothing saved until Guardar.
      defaults: () => (app.state.screenMessageDefaults ? { items: app.state.screenMessageDefaults.items } : null),
      factory: $("sm-reset"),
      post: (v) => post(v.items),
      done: "Mensajes en pantalla guardados",
    });
    $("sm-add").addEventListener("click", () => {
      draft.push({ ...NEW_CUSTOM, texts: [""], id: `custom-${Date.now().toString(36)}` });
      render();
      form.changed(CARD);
      const last = $("sm-list").lastChild.querySelector('[data-field="text"]');
      if (last) last.focus();
    });
    app.on("settings", load);
  }

  window.FMScreenMessages = { init, load };
})();
