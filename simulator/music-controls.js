// Dev center, Música tab: the creative controls of the composer and the last compositions. Kept in its own
// file so the rest of the dev center can change without touching it. Text from the server goes in with
// textContent.
(function () {
  const $ = (id) => document.getElementById(id);
  const root = $("composer-controls");
  if (!root) return;

  const SLIDERS = [
    ["creativity", "Creatividad", (v) => (v < 0.34 ? "clásica" : v < 0.67 ? "con ideas" : "experimental"), 0.05],
    ["repetition", "Repetición del motivo", (v) => `${Math.round(v * 100)}%`, 0.05],
    ["complexity", "Complejidad", (v) => (v < 0.34 ? "simple" : v < 0.67 ? "media" : "acordes extendidos y síncopas"), 0.05],
    ["surprises", "Sorpresas", (v) => (v < 0.2 ? "casi nunca" : v < 0.6 ? "a veces" : "seguido"), 0.05],
    ["trackMinutes", "Duración del tema", (v) => `${v} min`, 0.5],
  ];

  const el = (tag, props, children) => {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    for (const c of children || []) e.append(c);
    return e;
  };
  const post = (body) =>
    fetch("/api/music", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

  const inputs = {};
  const outputs = {};
  const column = el("div", { className: "section" }, [el("h4", { textContent: "Composición" })]);
  for (const [key, label, describe, step] of SLIDERS) {
    const input = el("input", { type: "range", id: `music-${key}`, step });
    const output = el("output");
    input.addEventListener("input", () => (output.textContent = describe(Number(input.value))));
    input.addEventListener("change", () => post({ [key]: Number(input.value) }));
    inputs[key] = input;
    outputs[key] = [output, describe];
    column.append(el("div", { className: "field" }, [el("label", { htmlFor: input.id, textContent: label }), el("div", { className: "range" }, [input, output])]));
  }

  const who = el("select", { id: "music-composer" }, [el("option", { value: "claude", textContent: "Claude compone" }), el("option", { value: "procedural", textContent: "Generador (sin Claude)" })]);
  const model = el("select", { id: "music-model" }, [el("option", { value: "haiku", textContent: "Haiku" }), el("option", { value: "sonnet", textContent: "Sonnet" })]);
  who.addEventListener("change", () => post({ composer: who.value }));
  model.addEventListener("change", () => post({ model: model.value }));
  const last = el("p", { className: "muted", id: "music-last" });
  const side = el("div", { className: "section" }, [
    el("h4", { textContent: "Quién compone" }),
    el("div", { className: "field" }, [el("label", { htmlFor: who.id, textContent: "Hojas de tema" }), who]),
    el("div", { className: "field" }, [el("label", { htmlFor: model.id, textContent: "Modelo" }), model]),
    el("div", { className: "btn-row" }, [el("button", { type: "button", className: "btn", textContent: "Componer tema nuevo", onclick: () => post({ compose: true }) })]),
    last,
  ]);
  root.append(el("div", { className: "grid-2" }, [column, side]));

  function renderSettings(s) {
    if (!s) return;
    for (const [key] of SLIDERS) {
      if (document.activeElement !== inputs[key]) inputs[key].value = s[key];
      outputs[key][0].textContent = outputs[key][1](s[key]);
    }
    who.value = s.composer;
    model.value = s.model;
  }

  function renderComposition(c) {
    if (!c) return;
    const who = c.source === "claude" ? "Claude" : "el generador";
    const u = c.usage;
    const tokens = u ? ` · ${u.inputTokens + u.cacheCreationTokens + u.cacheReadTokens + u.outputTokens} tokens · US$ ${u.costUsd.toFixed(4)}` : "";
    const why = c.error ? ` (Claude no pudo: ${c.error})` : "";
    last.textContent = `Tema ${c.number}: «${c.title}», ${c.genre} ${c.vibe}, lo compuso ${who}${why} en ${(c.durationMs / 1000).toFixed(1)} s${tokens}.`;
  }

  fetch("/api/config").then((r) => r.json()).then((c) => {
    for (const [key] of SLIDERS) {
      const [min, max] = c.musicRanges[key];
      Object.assign(inputs[key], { min, max });
    }
    renderSettings(c.music);
    renderComposition((c.compositions || []).at(-1));
  });
  const events = new EventSource("/api/events");
  events.addEventListener("state", (e) => renderSettings(JSON.parse(e.data).music));
  events.addEventListener("composition", (e) => renderComposition(JSON.parse(e.data)));
})();
