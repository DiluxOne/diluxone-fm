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
  // Cost guard: with nobody in the chat the generator writes the tracks ("Componer tema nuevo ahora" always asks Claude).
  const onlyWithChat = el("input", { type: "checkbox", id: "music-only-chat" });
  const windowMinutes = el("input", { type: "number", id: "music-chat-window", step: 1, className: "num" });
  const guardText = el("span");
  onlyWithChat.addEventListener("change", () => post({ claudeOnlyWithChat: onlyWithChat.checked }));
  windowMinutes.addEventListener("change", () => post({ chatWindowMinutes: Number(windowMinutes.value) }));
  const guard = el("div", { className: "field" }, [
    el("label", { className: "check" }, [onlyWithChat, guardText]),
    el("label", { htmlFor: windowMinutes.id, textContent: "Minutos sin chat hasta pasar al generador" }),
    windowMinutes,
  ]);
  model.addEventListener("change", () => post({ model: model.value }));

  // One compose button. It stays busy from the click until the scene says the new track started (or dropped it),
  // with a timeout that explains itself when nothing comes back.
  const composeButton = el("button", { type: "button", className: "btn", id: "music-compose" });
  const composeLabel = "Componer tema nuevo ahora";
  composeButton.textContent = composeLabel;
  const status = el("p", { className: "muted", id: "music-status" });
  const playing = el("p", { id: "music-playing" });
  const sheetBox = el("details", { className: "card", id: "music-sheet" }, [el("summary", { textContent: "La hoja del tema que suena" })]);
  const sheetText = el("pre", { className: "muted" });
  sheetBox.append(sheetText);
  const recentBody = el("tbody");
  // It may scroll sideways on a phone: reachable by keyboard, and named.
  const recent = el("div", { className: "table-wrap", tabIndex: 0, role: "region", ariaLabel: "Últimos temas compuestos" }, [
    el("table", { className: "data" }, [
      el("thead", {}, [el("tr", {}, ["Hora", "Tema", "Género", "Compuso", "Tokens", "US$", "Escena"].map((h) => el("th", { textContent: h })))]),
      recentBody,
    ]),
  ]);
  const side = el("div", { className: "section" }, [
    el("h4", { textContent: "Quién compone" }),
    el("div", { className: "field" }, [el("label", { htmlFor: who.id, textContent: "Hojas de tema" }), who]),
    el("div", { className: "field" }, [el("label", { htmlFor: model.id, textContent: "Modelo" }), model]),
    guard,
    el("div", { className: "btn-row" }, [composeButton]),
    status,
    playing,
  ]);
  root.append(
    el("div", { className: "grid-2" }, [column, side]),
    el("div", { className: "section" }, [el("h4", { textContent: "Últimos temas" }), recent, sheetBox]),
  );

  let labels = { genres: {}, vibes: {} };
  let settings = null;
  let compositions = [];
  let busy = null; // { since, music, claude, number?, timer }
  let ticker = null;
  const genreVibe = (m) => `${labels.genres[m.genre] || m.genre} ${labels.vibes[m.vibe] || m.vibe}`;
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
  };
  const toast = (text, kind) => window.FMUI && window.FMUI.toast(text, kind);

  function idleText() {
    const minutes = settings ? settings.trackMinutes : 4;
    return `La IA compone un tema nuevo cada ${minutes} min o cuando cambia el género o la onda; las perillas se aplican al próximo tema.`;
  }

  function settingsText() {
    if (!settings) return "";
    const [, , creativity] = SLIDERS[0];
    const [, , complexity] = SLIDERS[2];
    const [, , surprises] = SLIDERS[3];
    return `creatividad ${creativity(settings.creativity)}, complejidad ${complexity(settings.complexity)}, sorpresas ${surprises(settings.surprises)}`;
  }

  function setBusy(next) {
    clearTimeout(busy && busy.timer);
    clearInterval(ticker);
    busy = next;
    composeButton.disabled = Boolean(busy);
    composeButton.classList.toggle("busy", Boolean(busy));
    if (!busy) {
      composeButton.textContent = composeLabel;
      status.textContent = idleText();
      return;
    }
    // The composer's own timeout plus a couple of bars for the crossfade.
    const limit = ((settings ? settings.composerTimeoutSeconds : 60) + 30) * 1000;
    busy.timer = setTimeout(() => {
      toast("La escena no confirmó el tema nuevo: ¿está abierta y con sonido? (tocá una vez el parlante). Sigue el anterior.", "bad");
      setBusy(null);
    }, limit);
    const paint = () => {
      const s = Math.round((Date.now() - busy.since) / 1000);
      const who = busy.claude ? "Claude" : "el generador";
      composeButton.replaceChildren(el("span", { className: "spinner", ariaHidden: "true" }), ` ${busy.number ? "Entrando en la escena" : `Componiendo con ${who}`}… ${s} s`);
      status.textContent = busy.number
        ? `Tema ${busy.number} listo: entra en el próximo compás.`
        : busy.music
          ? `Componiendo ${genreVibe(busy.music)} con ${who} · ${settingsText()}.`
          : "Pidiendo un tema nuevo…";
    };
    paint();
    ticker = setInterval(paint, 1000);
  }

  composeButton.addEventListener("click", () => {
    setBusy({ since: Date.now() });
    post({ compose: true }).catch(() => {
      toast("No se pudo pedir el tema nuevo", "bad");
      setBusy(null);
    });
  });

  function renderSettings(s) {
    if (!s) return;
    settings = s;
    for (const [key] of SLIDERS) {
      if (document.activeElement !== inputs[key]) inputs[key].value = s[key];
      outputs[key][0].textContent = outputs[key][1](s[key]);
    }
    who.value = s.composer;
    model.value = s.model;
    onlyWithChat.checked = s.claudeOnlyWithChat;
    if (document.activeElement !== windowMinutes) windowMinutes.value = s.chatWindowMinutes;
    guardText.textContent = ` Claude compone solo si alguien escribió en el chat en los últimos ${s.chatWindowMinutes} min`;
    if (!busy) status.textContent = idleText();
  }

  function renderSheet(c) {
    const s = c && c.summary;
    if (!s) return;
    const i = s.instruments || {};
    sheetText.textContent = [
      `«${c.title}» · ${genreVibe(c)} · ${s.key} ${s.mode}`,
      `Instrumentos: acompaña ${i.comp}, melodía ${i.lead}, bajo ${i.bass}`,
      `Forma: ${s.sections}`,
      `Acordes (primera parte): ${s.chords}`,
    ].join("\n");
  }

  // The line of what plays: the latest track the scene confirmed.
  function renderPlaying() {
    const c = [...compositions].reverse().find((x) => x.started);
    playing.textContent = c ? `Sonando ahora: Tema ${c.number} «${c.title}» (${genreVibe(c)}) · empezó ${ago(c.startedAt)}` : "";
  }

  function renderRecent() {
    recentBody.replaceChildren(
      ...compositions
        .slice(-5)
        .reverse()
        .map((c) => {
          const u = c.usage;
          const tokens = u ? String(u.inputTokens + u.cacheCreationTokens + u.cacheReadTokens + u.outputTokens) : "—";
          const scene = c.started === true ? "empezó" : c.started === false ? "descartado" : "—";
          const maker = c.source === "repertoire" ? `repertorio (tema #${c.repertoireOf})` : "generador";
          const whoText = c.source === "claude" ? "Claude" : c.error ? `${maker} (Claude: ${c.error})` : maker;
          return el("tr", {}, [
            el("td", { className: "nowrap", textContent: new Date(c.at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) }),
            el("td", { textContent: `${c.number} «${c.title}»` }),
            el("td", { className: "nowrap", textContent: genreVibe(c) }),
            el("td", { textContent: whoText }),
            el("td", { className: "n", textContent: tokens }),
            el("td", { className: "n", textContent: u ? u.costUsd.toFixed(4) : "—" }),
            el("td", { title: c.note || "", textContent: scene }),
          ]);
        }),
    );
    renderPlaying();
  }

  function onComposing(c) {
    setBusy({ ...(busy || {}), since: busy ? busy.since : c.at, music: c.music, claude: c.claude, number: undefined });
  }

  function onComposition(c) {
    compositions = [...compositions.filter((x) => x.number !== c.number), c].slice(-10);
    renderRecent();
    if (c.error && c.source !== "claude") toast(`Claude no pudo componer (${c.error}): suena ${c.source === "repertoire" ? "un tema del repertorio" : "el generador"}`, "bad");
    if (busy) setBusy({ ...busy, number: c.number });
  }

  function onTrackResult(r) {
    const c = compositions.find((x) => x.number === r.number);
    if (c) Object.assign(c, { started: r.started, startedAt: r.at, note: r.text });
    renderRecent();
    if (!busy || (busy.number !== undefined && busy.number !== r.number)) return;
    // The activity feed already toasts the line ("Empezó el tema 6…" or why it was dropped).
    if (r.started && c) {
      renderSheet(c);
      sheetBox.open = true;
    }
    setBusy(null);
  }

  // The Laboratorio exists only in development; production's page has no music controls to feed.
  fetch("/api/config").then((r) => r.json()).then((c) => {
    if (c.mode !== "development") return;
    for (const [key] of SLIDERS) {
      const [min, max] = c.musicRanges[key];
      Object.assign(inputs[key], { min, max });
    }
    const [wMin, wMax] = c.musicRanges.chatWindowMinutes;
    Object.assign(windowMinutes, { min: wMin, max: wMax });
    labels = { genres: c.catalog.genreLabels, vibes: c.catalog.vibeLabels };
    renderSettings(c.music);
    compositions = c.compositions || [];
    renderRecent();
    renderSheet([...compositions].reverse().find((x) => x.started) || compositions.at(-1));
    if (c.composing) onComposing(c.composing);
    setInterval(renderPlaying, 5000);
    const events = new EventSource("/api/events");
    events.addEventListener("state", (e) => renderSettings(JSON.parse(e.data).music));
    events.addEventListener("composing", (e) => onComposing(JSON.parse(e.data)));
    events.addEventListener("composition", (e) => onComposition(JSON.parse(e.data)));
    events.addEventListener("track_result", (e) => onTrackResult(JSON.parse(e.data)));
  });
})();
