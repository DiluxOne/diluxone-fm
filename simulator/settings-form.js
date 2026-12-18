// Administración's one save model (#527): every settings card registers here with its fields, how it reads and fills
// them, what is saved and how it saves. Its "Guardar" is enabled only while the card differs from what is saved;
// saving posts the card's own section through its route (guard, CSRF, validation and audit as always) and shows a
// toast. A redraw from the server never overwrites a card with unsaved changes, and leaving the page asks first
// (simulator/app.js reads `unsaved()`). Text goes in with textContent, never innerHTML.
(function () {
  const ui = window.FMUI;
  const cards = new Map(); // id → the card's registration and its state
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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
    return f.node.value;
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
    status(c);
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
    if (ok) {
      c.baseline = clone(values);
      c.savedAt = Date.now();
    }
    update(c);
    if (ok) ui.toast(typeof c.done === "function" ? c.done(values) : c.done);
  }

  // spec: { id, root (a node or a list of them), save (its "Guardar"), status?, fields: [{ key, node, type? }],
  // read?/fill? (what the fields do not hold), saved() → the saved values or null, post(values) → truthy when saved,
  // done (the toast's text, or a function of the values), onFill?(values) }.
  function register(spec) {
    const c = { fields: [], ...spec, baseline: null, dirty: false, busy: false, savedAt: null };
    cards.set(c.id, c);
    const roots = Array.isArray(c.root) ? c.root : [c.root];
    for (const root of roots) {
      root.addEventListener("input", () => update(c));
      root.addEventListener("change", () => update(c));
    }
    c.save.addEventListener("click", () => save(c));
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
  // Saved another way (a button that saves at once): the card shows it as what is saved.
  function accept(id, values) {
    const c = cards.get(id);
    if (!c) return;
    c.baseline = clone(values);
    c.savedAt = Date.now();
    fill(c, values);
    update(c);
  }
  const unsaved = () => [...cards.values()].filter((c) => c.dirty).map((c) => c.id);
  // Leaving after confirming: the drafts go, every card shows what is saved again.
  function discard() {
    for (const c of cards.values()) {
      if (!c.dirty) continue;
      fill(c, c.baseline);
      update(c);
    }
  }
  const isDirty = (id) => Boolean(cards.get(id) && cards.get(id).dirty);

  window.FMSettingsForm = { register, refresh, changed, accept, unsaved, discard, isDirty };
})();
