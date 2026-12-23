// Administración, Mensajes en pantalla: the messages that rotate in the scene's bottom strip (the AI disclosure,
// the help tips, the nap note and custom ones) and, since #443, the radio's activity: what plays, the vote, how to take
// part, the greeting bubbles, the visits and the reply line. Each has an on/off, how often it comes and how long it
// stays (seconds or minutes), and a text where it has one (what plays and the vote are built from live data; the
// greetings, visits and reply have no line to edit). Since #515 also the vote panel's moments (when it shows: as a vote
// opens, after a vote, before the close, with the result; each on or off with its seconds) and the band's order of the
// activity kinds, and since #564 the band's text size (Normal, Grande, Muy grande). Saved with the rest of the settings
// (audited) and pushed live to the scene.
// Text from the server goes in with textContent / .value, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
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
  // The vote panel's moments (#515), the same as scene/vote-panel.js (tests/simulator-screen-messages.test.js checks).
  const MOMENTS = {
    open: { label: "Cuando abre la votación", hint: "Sale al abrir cada votación, para que se vea qué se puede elegir." },
    moved: { label: "Después de un voto", hint: "Sale cada vez que alguien vota y cambia la cuenta." },
    beforeClose: { label: "Antes de que cierre", hint: "Sale en el último tramo antes de cerrar la votación." },
    result: { label: "Con el resultado", hint: "Sale cuando se decide qué música sigue, con la cuenta final." },
  };
  const SEC_RANGE = { open: [5, 300], moved: [5, 300], beforeClose: [10, 300], result: [5, 300] };
  // The band's sizes (#564), the same values as scene/strip-messages.js SIZES (tests/simulator-screen-messages.test.js).
  const SIZES = [
    ["normal", "Normal"],
    ["large", "Grande"],
    ["xlarge", "Muy grande"],
  ];

  let app = null;
  let draft = [];
  let panelDraft = null; // the vote panel's moments, or null when the server has none (before #515)
  let orderDraft = null; // the band's order of activity kinds
  let sizeDraft = null; // the band's text size, or null when the server has none (before #564)
  let dirty = false;
  let savedAt = null; // when the last save answered; its confirmation stays until the next edit (#410)
  const units = new Map(); // `${id}:${field}` → "s" | "min"

  const unitOf = (id, field, sec) => units.get(`${id}:${field}`) || (sec % 60 === 0 ? "min" : "s");
  const toSeconds = (value, unit) => Math.round(Number(value) * (unit === "min" ? 60 : 1));
  const shown = (sec, unit) => (unit === "min" ? sec / 60 : sec);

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
      dirty = true;
      note();
    };
    input.addEventListener("input", sync);
    select.addEventListener("change", () => {
      // Same duration, shown in the other unit.
      units.set(`${item.id}:${field}`, select.value);
      input.value = String(shown(item[field], select.value));
      input.min = minIn(select.value);
    });
    const wrap = el("div", "field");
    const id = `sm-${item.id}-${field}`;
    input.id = id;
    wrap.append(Object.assign(el("label"), { htmlFor: id, textContent: label }), el("div", "form-row"));
    wrap.lastChild.append(input, select);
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
      dirty = true;
      note();
    });
    check.append(box, el("span", "", NAMES[item.kind] || "Mensaje propio"));
    head.append(el("h2", "", NAMES[item.kind] || "Mensaje propio"));
    head.firstChild.hidden = true; // the toggle's label is the visible title
    head.append(check);
    if (item.kind === "custom") {
      const del = el("button", "btn sm", "Borrar");
      del.type = "button";
      del.dataset.action = "delete";
      del.addEventListener("click", () => {
        draft = draft.filter((m) => m.id !== item.id);
        dirty = true;
        render();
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
      dirty = true;
      note();
    });
    const field = el("div", "field");
    field.append(Object.assign(el("label"), { htmlFor: text.id, textContent: multi ? `Textos (uno por línea, hasta ${LIMITS.textMax} caracteres cada uno; los de fábrica entran en una línea)` : `Texto (hasta ${LIMITS.textMax} caracteres, hasta dos líneas en pantalla)` }), text);
    c.append(field, row);
    return c;
  }

  // The status line: unsaved edits, else the last save's confirmation (which a redraw from the server's settings
  // event keeps), else nothing.
  function note() {
    $("sm-saved").textContent = dirty ? "Hay cambios sin guardar." : savedAt === null ? "" : `Guardado a las ${ui.clockTime(savedAt)}.`;
  }

  // "Panel de votación" (#515): per moment a switch and its seconds, and the band's order with up/down buttons.
  function panelCard() {
    const box = $("sm-panel");
    if (!box) return;
    box.hidden = !panelDraft;
    if (!panelDraft) return box.replaceChildren();
    const nodes = [el("h2", "", "Panel de votación"), el("p", "muted", "El panel con las opciones sale solo en estos momentos; el resto del tiempo la votación es una línea más de la franja.")];
    for (const [key, info] of Object.entries(MOMENTS)) {
      const m = panelDraft[key];
      const row = el("div", "form-row");
      row.dataset.moment = key;
      const check = el("label", "check");
      const box2 = el("input");
      box2.type = "checkbox";
      box2.checked = m.enabled;
      box2.dataset.field = "moment-enabled";
      box2.addEventListener("change", () => {
        m.enabled = box2.checked;
        dirty = true;
        note();
      });
      check.append(box2, el("span", "", info.label));
      const [s0, s1] = SEC_RANGE[key];
      const sec = el("input");
      Object.assign(sec, { type: "number", min: String(s0), max: String(s1), step: "1", value: String(m.sec), id: `sm-panel-${key}-sec` });
      sec.dataset.field = "moment-sec";
      sec.addEventListener("input", () => {
        m.sec = Math.round(Number(sec.value));
        dirty = true;
        note();
      });
      const field = el("div", "field");
      field.append(Object.assign(el("label"), { htmlFor: sec.id, textContent: `Segundos (de ${s0} a ${s1})` }), sec);
      row.append(check, field, el("p", "muted", info.hint));
      nodes.push(row);
    }
    nodes.push(el("h3", "", "Orden de la franja"), el("p", "muted", "Qué muestra primero la franja cuando no hay otra cosa, y cuál va antes si tocan juntas."));
    const list = el("ol");
    list.id = "sm-order";
    orderDraft.forEach((kind, i) => {
      const li = el("li", "form-row");
      li.dataset.kind = kind;
      li.append(el("span", "", NAMES[kind] || kind));
      for (const [action, text, to] of [["order-up", "Subir", i - 1], ["order-down", "Bajar", i + 1]]) {
        const b = el("button", "btn sm", text);
        b.type = "button";
        b.dataset.action = action;
        b.disabled = to < 0 || to >= orderDraft.length;
        b.setAttribute("aria-label", `${text} ${NAMES[kind] || kind}`);
        b.addEventListener("click", () => {
          [orderDraft[i], orderDraft[to]] = [orderDraft[to], orderDraft[i]];
          dirty = true;
          render();
        });
        li.append(b);
      }
      list.append(li);
    });
    nodes.push(list);
    box.replaceChildren(...nodes);
  }

  // "Tamaño de la franja" (#564): how big the band's text is on air.
  function sizeCard() {
    // The card is made here, right before the vote panel's, so the page's HTML stays as it is.
    let box = $("sm-size");
    if (!box) {
      const panel = $("sm-panel");
      if (!panel) return;
      box = el("div", "card");
      box.id = "sm-size";
      panel.parentNode.insertBefore(box, panel);
    }
    box.hidden = !sizeDraft;
    if (!sizeDraft) return box.replaceChildren();
    const select = el("select");
    Object.assign(select, { id: "sm-size-select" });
    select.dataset.field = "size";
    for (const [value, label] of SIZES) select.append(Object.assign(el("option", "", label), { value }));
    select.value = sizeDraft;
    select.addEventListener("change", () => {
      sizeDraft = select.value;
      dirty = true;
      note();
    });
    const field = el("div", "field");
    field.append(Object.assign(el("label"), { htmlFor: select.id, textContent: "Tamaño del texto" }), select);
    box.replaceChildren(el("h2", "", "Tamaño de la franja"), el("p", "muted", "Qué tan grande se ve el texto de la franja de abajo. Grande se lee bien en el reproductor de YouTube con el chat abierto y en el celular. El panel de votación no cambia."), field);
  }

  function render() {
    const list = $("sm-list");
    list.replaceChildren(...draft.map(card));
    sizeCard();
    panelCard();
    $("sm-add").disabled = draft.length >= LIMITS.itemsMax;
    note();
  }

  function load() {
    if (dirty) return;
    const sm = app.state.settings.screenMessages;
    draft = JSON.parse(JSON.stringify(sm.items));
    panelDraft = sm.panel ? JSON.parse(JSON.stringify(sm.panel)) : null;
    orderDraft = sm.order ? sm.order.slice() : null;
    sizeDraft = sm.size || null;
    render();
  }

  async function save(items, panel = panelDraft, order = orderDraft, size = sizeDraft) {
    const res = await api.settings({ screenMessages: { items, ...(panel && { panel }), ...(order && { order }), ...(size && { size }) } });
    if (res && res.settings) {
      dirty = false;
      savedAt = Date.now();
      const sm = res.settings.screenMessages;
      draft = JSON.parse(JSON.stringify(sm.items));
      if (sm.panel) panelDraft = JSON.parse(JSON.stringify(sm.panel));
      if (sm.order) orderDraft = sm.order.slice();
      if (sm.size) sizeDraft = sm.size;
      render();
      ui.toast("Mensajes en pantalla guardados");
    }
  }

  function init(appRef) {
    app = appRef;
    $("sm-save").addEventListener("click", () => save(draft));
    $("sm-add").addEventListener("click", () => {
      draft.push({ ...NEW_CUSTOM, texts: [""], id: `custom-${Date.now().toString(36)}` });
      dirty = true;
      render();
      const last = $("sm-list").lastChild.querySelector('[data-field="text"]');
      if (last) last.focus();
    });
    $("sm-reset").addEventListener("click", () => {
      if (!window.confirm("Se vuelven a los mensajes, textos y tiempos de fábrica, y se borran los propios. ¿Seguimos?")) return;
      units.clear();
      const d = app.state.screenMessageDefaults;
      save(d.items, d.panel || panelDraft, d.order || orderDraft, d.size || sizeDraft);
    });
    app.on("settings", load);
    load();
  }

  window.FMScreenMessages = { init, load };
})();
