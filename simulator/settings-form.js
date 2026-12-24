// Administración's one save model (#527): every settings card registers here with its fields, how it reads and fills
// them, what is saved and how it saves. Its "Guardar" is enabled only while the card differs from what is saved;
// saving posts the card's own section through its route (guard, CSRF, validation and audit as always) and shows a
// toast. A redraw from the server never overwrites a card with unsaved changes, and leaving the page asks first
// (simulator/app.js reads `unsaved()`). Each saved setting that differs from its factory value shows it next to it
// ("de fábrica: 30"), and the card's "Valores de fábrica" fills them for review, without saving; the defaults come
// from the controller's state (controller/settings.ts factoryDefaults), their one source. Text goes in with
// textContent, never innerHTML.
(function () {
  const ui = window.FMUI;
  const cards = new Map(); // id → the card's registration and its state
  // Equal values, whatever the order of an object's keys (the server may send them back in another order).
  const canonical = (v) =>
    Array.isArray(v) ? v.map(canonical)
      : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]))
        : v;
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  const UNDO_MS = 10_000; // how long the save toast offers "Deshacer"
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  // A field's kind: given, else what its node is (a checkbox is on/off, a number or a slider is a number).
  function kindOf(f) {
    if (f.type) return f.type;
    if (f.node.type === "checkbox") return "bool";
    if (f.node.type === "number" || f.node.type === "range") return "number";
    return "text";
  }
  function readField(f) {
    const kind = kindOf(f);
    if (kind === "bool") return f.node.checked;
    if (kind === "list") return f.node.value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (kind === "number") return f.node.value === "" ? null : Number(f.node.value);
    return f.trim ? f.node.value.trim() : f.node.value;
  }
  function fillField(f, value) {
    const kind = kindOf(f);
    if (kind === "bool") f.node.checked = Boolean(value);
    else if (kind === "list") f.node.value = (value || []).join("\n");
    else {
      const text = value === null || value === undefined ? "" : String(value);
      // A select keeps a saved value it does not list yet (a figure set elsewhere), as an option of its own.
      if (f.node.tagName === "SELECT" && ![...f.node.options].some((o) => o.value === text)) f.node.append(Object.assign(document.createElement("option"), { value: text, textContent: text }));
      f.node.value = text;
    }
  }

  // How a factory value reads next to its field: a select's option label, on/off, an empty list as "vacía".
  function factoryText(f, value) {
    if (f.label) return f.label(value);
    const kind = kindOf(f);
    if (kind === "bool") return value ? "prendido" : "apagado";
    if (kind === "list") return value && value.length ? value.join(", ") : "vacía";
    if (f.node.tagName === "SELECT") {
      const option = [...f.node.options].find((o) => o.value === String(value));
      if (option) return option.textContent;
    }
    return value === null || value === undefined || value === "" ? "vacío" : String(value);
  }
  // The hint's place: right after the field (after its whole label for a checkbox), made once.
  function hintFor(c, f) {
    if (f.hint) return f.hint;
    f.hint = document.createElement("span");
    f.hint.className = "factory-hint";
    f.hint.hidden = true;
    f.hint.dataset.factoryFor = (f.node && f.node.id) || `${c.id}-${f.key}`;
    (f.anchor || f.node.closest("label.check") || f.node).after(f.hint);
    return f.hint;
  }
  function hints(c) {
    const defaults = c.defaults ? c.defaults() : null;
    for (const f of c.fields.concat(c.hints || [])) {
      const node = hintFor(c, f);
      const differs = Boolean(defaults && c.baseline && f.key in defaults && !same(c.baseline[f.key], defaults[f.key]));
      node.hidden = !differs;
      node.textContent = differs ? `de fábrica: ${factoryText(f, defaults[f.key])}` : "";
    }
  }

  const read = (c) => ({ ...Object.fromEntries(c.fields.map((f) => [f.key, readField(f)])), ...(c.read ? c.read() : {}) });
  function fill(c, values) {
    for (const f of c.fields) if (f.key in values) fillField(f, values[f.key]);
    if (c.fill) c.fill(clone(values));
    if (c.onFill) c.onFill(values);
  }

  // The status line under a card: unsaved changes, else the last save's time, else nothing.
  function status(c) {
    if (!c.status) return;
    c.status.textContent = c.dirty ? "Hay cambios sin guardar." : c.savedAt === null ? "" : `Guardado a las ${ui.clockTime(c.savedAt)}.`;
  }
  function update(c) {
    c.dirty = c.baseline !== null && !same(read(c), c.baseline);
    c.save.disabled = !c.dirty || c.busy;
    if (c.factory) c.factory.disabled = !(c.defaults && c.defaults()) || c.baseline === null;
    status(c);
    hints(c);
  }
  // "Valores de fábrica": the card holds its defaults, to review and save (or leave) like any change.
  function factory(c) {
    const defaults = c.defaults && c.defaults();
    if (!defaults || c.baseline === null) return;
    fill(c, { ...c.baseline, ...defaults });
    update(c);
  }

  async function save(c) {
    update(c); // what the fields hold now, even when a value was set without an event
    if (!c.dirty || c.busy) return;
    const values = clone(read(c));
    c.busy = true;
    update(c);
    let ok = false;
    try {
      ok = Boolean(await c.post(clone(values)));
    } finally {
      c.busy = false;
    }
    const before = c.baseline;
    if (ok) {
      c.baseline = clone(values);
      c.savedAt = Date.now();
    }
    update(c);
    if (ok) offerUndo(c, before, values, typeof c.done === "function" ? c.done(values) : c.done);
  }
  // The save toast carries "Deshacer" for 10 s, for the card's last save only: pressed, it posts the values from before
  // the save through the same route, so the guard, validation and audit treat it as any other change.
  function offerUndo(c, before, after, text) {
    if (c.undo) c.undo.remove(); // an older save of this card can no longer be undone
    const toast = ui.toast(text, "", { ms: UNDO_MS, action: { label: "Deshacer", onClick: () => undo(c, toast, before, after) } });
    c.undo = toast;
  }
  // A newer draft in the card is the admin's own and stays: the saved values go back, the fields keep the draft.
  // What is saved changed since this save (another admin, another page): Deshacer would overwrite it, so it saves
  // nothing and says so.
  async function undo(c, toast, before, after) {
    if (c.undo !== toast || c.busy) return;
    c.undo = null;
    const saved = c.saved();
    // (Still the values from before: the save's own echo has not come yet, and posting them changes nothing else.)
    if (saved && !same(saved, after) && !same(saved, before)) {
      ui.toast("No se deshizo: la configuración cambió después de guardar. Revisá los valores de la tarjeta.", "bad");
      return;
    }
    update(c);
    const draft = c.dirty;
    c.busy = true;
    update(c);
    let ok = false;
    try {
      ok = Boolean(await c.post(clone(before)));
    } finally {
      c.busy = false;
    }
    if (ok) {
      c.baseline = clone(before);
      c.savedAt = Date.now();
      if (!draft) fill(c, before);
    }
    update(c);
    if (ok) ui.toast(draft ? "Deshecho: se guardaron los valores de antes; tus cambios nuevos siguen sin guardar" : "Deshecho: volvieron los valores de antes");
  }

  // spec: { id, root (a node or a list of them), save (its "Guardar"), factory? (its "Valores de fábrica"), status?,
  // fields: [{ key, node, type?, trim? (a text read without its outer spaces, as the server keeps it), label?(value)
  // for its hint, anchor? where the hint goes }], read?/fill? (what the fields do not hold), hints? ([{ key, anchor, label }] for those), saved() → the saved values or null,
  // defaults?() → the factory values or null, post(values) → truthy when saved, done (the toast's text, or a
  // function of the values), onFill?(values) }.
  function register(spec) {
    const c = { fields: [], ...spec, baseline: null, dirty: false, busy: false, savedAt: null, undo: null };
    cards.set(c.id, c);
    const roots = Array.isArray(c.root) ? c.root : [c.root];
    for (const root of roots) {
      root.addEventListener("input", () => update(c));
      root.addEventListener("change", () => update(c));
    }
    c.save.addEventListener("click", () => save(c));
    if (c.factory) c.factory.addEventListener("click", () => factory(c));
    refresh(c.id);
    return c;
  }

  // What is saved came (the server's state, or the card's own load): a card without changes shows it.
  function refresh(id) {
    const c = cards.get(id);
    if (!c) return;
    const saved = c.saved();
    if (saved && !c.dirty && !c.busy) {
      c.baseline = clone(saved);
      fill(c, saved);
    }
    update(c);
  }
  // A card changed in a way its fields do not tell (a button that edits a list): its "Guardar" follows.
  function changed(id) {
    const c = cards.get(id);
    if (c) update(c);
  }
  const unsaved = () => [...cards.values()].filter((c) => c.dirty).map((c) => c.id);
  // Leaving after confirming: the drafts go, every card shows what is saved now (a live change it held off included).
  function discard() {
    for (const c of cards.values()) {
      if (!c.dirty) continue;
      c.dirty = false;
      if (c.saved()) refresh(c.id);
      else {
        fill(c, c.baseline);
        update(c);
      }
    }
  }
  // A number with a unit select keeps its duration when the unit changes: 5 minutes read 300 seconds. Rounded to a
  // millionth, so a float's noise never shows (301 s are 5.016667 min, and back 301 s).
  const UNIT_SECONDS = { s: 1, min: 60 };
  const convertUnit = (value, from, to) => Math.round(((Number(value) * UNIT_SECONDS[from]) / UNIT_SECONDS[to]) * 1e6) / 1e6;

  window.FMSettingsForm = { register, refresh, changed, unsaved, discard, convertUnit };
})();
