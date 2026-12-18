// Administración, Mensajes en pantalla: the messages that rotate in the scene's bottom strip (the AI disclosure,
// the help tips, the nap note and custom ones) and, since #443, the radio's activity: what plays, the vote, how to take
// part, the greeting bubbles, the visits and the reply line. Each has an on/off, how often it comes and how long it
// stays (seconds or minutes), and a text where it has one (what plays and the vote are built from live data; the
// greetings, visits and reply have no line to edit). Saved with the rest of the settings (audited) and pushed live to the scene.
// Since #530 the invitations to greet are one more kind, and each card previews its line as the scene draws it
// (simulator/strip-preview.js), following every edit before saving, in this page only.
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
    invite: "Invitaciones a saludar",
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
    invite: "Una burbuja abajo a la derecha que invita a saludar cuando hace rato que nadie saluda; una por línea, rotando. \"Primera vez\" es cuánto después de arrancar sale la primera, y \"Silencio antes\" cuánto tiempo sin burbujas de saludos espera.",
    visits: "La línea que avisa cuando Estelita saluda al chat.",
    reply: "\"La radio le respondió al chat\" cuando el bot contesta después de una pasada. Nunca muestra el texto de la respuesta.",
  };
  // The kinds with no text to edit, the ones with several texts, and the shortest stay of each kind (seconds), the same
  // as scene/strip-messages.js (tests/simulator-screen-messages.test.js checks they agree).
  const NO_TEXT = ["playing", "vote", "greetings", "visits", "reply"];
  const MANY_TEXTS = ["tips", "howto", "invite"];
  const SHOW_MIN = { greetings: 8 };
  // The same limits as scene/strip-messages.js (tests/simulator-screen-messages.test.js checks they agree).
  const LIMITS = { textMax: 90, textsMax: 60, itemsMax: 37, everySec: [10, 86_400], showSec: [3, 120], firstSec: [10, 3600], quietSec: [0, 3600] };
  const NEW_CUSTOM = { kind: "custom", enabled: true, texts: [""], everySec: 600, showSec: 8 };

  let app = null;
  let draft = [];
  let dirty = false;
  let rendered = null; // the saved list the cards were last built from
  let savedAt = null; // when the last save answered; its confirmation stays until the next edit (#410)
  const units = new Map(); // `${id}:${field}` → "s" | "min"
  const previews = new Map(); // id → the card's preview block (simulator/strip-preview.js, #530)

  // The card's preview follows the draft, before saving and in this page only; only while Al aire shows, so the
  // scene modules it draws with load when an admin opens it, never with the other pages.
  function preview(item) {
    const block = previews.get(item.id);
    const page = block && block.closest("section.page");
    if (block && window.FMStripPreview && !(page && page.hidden)) window.FMStripPreview.update(block, item);
  }

  const unitOf = (id, field, sec) => units.get(`${id}:${field}`) || (sec % 60 === 0 ? "min" : "s");
  const toSeconds = (value, unit) => Math.round(Number(value) * (unit === "min" ? 60 : 1));
  const shown = (sec, unit) => (unit === "min" ? sec / 60 : sec);

  function timeField(item, field, label) {
    const unit = unitOf(item.id, field, item[field]);
    const input = el("input");
    // The shortest value the server takes, in the unit shown (a greeting bubble stays at least 8 seconds).
    const floor = field === "showSec" ? SHOW_MIN[item.kind] || LIMITS.showSec[0] : LIMITS[field][0];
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
      preview(item);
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
      preview(item);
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
    if (window.FMStripPreview) {
      const block = window.FMStripPreview.create();
      previews.set(item.id, block);
      c.append(block);
    }

    const row = el("div", "form-row");
    row.append(timeField(item, "everySec", "Cada cuánto aparece"), timeField(item, "showSec", "Cuánto se queda"));
    // The invitations' own timing (#530): the first one after the scene starts, and the quiet it waits for.
    if (item.kind === "invite") row.append(timeField(item, "firstSec", "Primera vez"), timeField(item, "quietSec", "Silencio antes"));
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
      preview(item);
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

  function render() {
    const list = $("sm-list");
    previews.clear();
    list.replaceChildren(...draft.map(card));
    for (const item of draft) preview(item);
    $("sm-add").disabled = draft.length >= LIMITS.itemsMax;
    note();
  }

  // The "Consejos" sentence of Al aire (#530, A13), from the saved tips item: how often one shows, or that they are off.
  function tipsSentence(items) {
    const tips = (items || []).find((m) => m.kind === "tips");
    if (!tips || !tips.enabled) return "Los consejos están apagados: la franja de abajo no muestra ninguno.";
    const every = tips.everySec >= 120 ? `${Math.round(tips.everySec / 60)} minutos` : `${tips.everySec} segundos`;
    return `Cada unos ${every} la franja de abajo muestra un consejo corto ("Pedí en el chat: «que Estelita duerma»"), nunca dos iguales seguidos, y se esconde si taparía a Estelita.`;
  }

  function load() {
    const sentence = $("tips-sentence");
    if (sentence && app.state.settings.screenMessages) sentence.textContent = tipsSentence(app.state.settings.screenMessages.items);
    // Unchanged on the server, or being edited: the cards stay as they are (their previews draw now if the page just
    // opened), so no preview frame is rebuilt while it loads.
    const saved = JSON.stringify(app.state.settings.screenMessages.items);
    if (dirty || (saved === rendered && $("sm-list").children.length)) {
      for (const item of draft) preview(item);
      return;
    }
    rendered = saved;
    draft = JSON.parse(saved);
    render();
  }

  async function save(items) {
    const res = await api.settings({ screenMessages: { items } });
    if (res && res.settings) {
      dirty = false;
      savedAt = Date.now();
      rendered = JSON.stringify(res.settings.screenMessages.items);
      draft = JSON.parse(rendered);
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
      save(app.state.screenMessageDefaults.items);
    });
    app.on("settings", load);
    load();
  }

  window.FMScreenMessages = { init, load, tipsSentence };
})();
