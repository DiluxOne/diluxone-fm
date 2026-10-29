// Administración, Sala de escucha: every track that played, newest first and paginated, with how it was made
// (style, genre, vibe, bpm, the artist-style profile as an internal key, the composer's engine and model, the
// brief, the block or round, the vote as counts, the cost), a player and a 1 to 5 rating. The player is the
// scene's own music engine, loaded from the control server's fixed list of scene files (/scene/…) on the first
// click (the browser starts audio only after one); it never touches the stream. The ratings shape what the
// composer is given next. Text from the server goes in with textContent, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el, n, usd } = ui;
  // The scene's music engine, in load order (controller/control-server.ts SCENE_FILES).
  const ENGINE = ["vendor/Tone.js", "genre-data.js", "genres.js", "catalog.js", "sheet.js", "samples/samples.js", "instruments.js", "multisample.js", "music.js"];
  const SAMPLES = "/scene/samples/";
  const STARS = [1, 2, 3, 4, 5];
  const SOURCES = { claude: "Claude", procedural: "Generador (sin Claude)" };
  const CONTROLS = { creativity: "creatividad", repetition: "repetición", complexity: "complejidad", surprises: "sorpresas" };
  const VOTE_FIELDS = { genre: "Género", vibe: "Onda", bpm: "Velocidad" };
  const BPM_LABELS = { up: "más rápido", down: "más lento" };

  let app = null;
  let page = 1;
  let rows = [];
  let playing = null; // the id of the track that sounds
  let engine = null;
  let loading = null;

  const catalog = () => (app && app.state.config && app.state.config.catalog) || {};
  const genreLabel = (g) => (catalog().genreLabels || {})[g] || g;
  const vibeLabel = (v) => (catalog().vibeLabels || {})[v] || v;
  const valueLabel = (field, v) => (field === "genre" ? genreLabel(v) : field === "vibe" ? vibeLabel(v) : BPM_LABELS[v] || v);

  // ---- the player ------------------------------------------------------------------------------------------
  function script(src) {
    return new Promise((resolve, reject) => {
      const s = el("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`no se pudo cargar ${src}`));
      document.head.append(s);
    });
  }
  function loadEngine() {
    loading =
      loading ||
      ENGINE.reduce((p, f) => p.then(() => script(`/scene/${f}`)), Promise.resolve()).then(() => {
        engine = window.FM.music.create({ samples: SAMPLES });
      });
    loading.catch(() => (loading = null));
    return loading;
  }

  function stop() {
    playing = null;
    if (window.Tone) {
      window.Tone.getTransport().stop();
      window.Tone.getDestination().mute = true;
    }
    paintButtons();
  }

  async function play(track) {
    if (playing === track.id) return stop();
    const button = document.querySelector(`[data-play="${track.id}"]`);
    if (button) {
      button.disabled = true;
      button.textContent = "Cargando…";
    }
    try {
      const [raw] = await Promise.all([api.trackSheet(track.id), loadEngine()]);
      // The same check the scene makes before it plays a sheet.
      const sheet = window.FM.sheet.validate(raw, { genre: track.genre, vibe: track.vibe, bpm: track.bpm });
      if (!sheet) throw new Error("la partitura no se puede tocar");
      await engine.start();
      const Tone = window.Tone;
      Tone.getDestination().mute = false;
      Tone.getTransport().start();
      engine.set({ genre: track.genre, vibe: track.vibe, bpm: track.bpm });
      engine.playSheet(sheet);
      playing = track.id;
    } catch (err) {
      ui.toast(`No se pudo escuchar: ${err.message}`, "bad");
    }
    paintButtons();
  }

  function paintButtons() {
    for (const b of document.querySelectorAll("[data-play]")) {
      const on = Number(b.dataset.play) === playing;
      b.disabled = false;
      b.textContent = on ? "■ Detener" : "▶ Escuchar";
      b.setAttribute("aria-pressed", String(on));
    }
    $("listening-now").textContent = playing ? `Sonando: ${(rows.find((r) => r.id === playing) || {}).title || ""}` : "";
  }

  // ---- what each track shows ---------------------------------------------------------------------------------
  function styleText(t) {
    const s = t.style;
    if (!s) return "";
    const instruments = s.instruments ? Object.values(s.instruments).join(", ") : "";
    return [`${s.key} ${s.mode}`, s.progression, instruments].filter(Boolean).join(" · ");
  }
  function briefText(b) {
    if (!b) return "—";
    const parts = [];
    if (b.target_bars) parts.push(`${n(b.target_bars)} compases`);
    for (const [k, label] of Object.entries(CONTROLS)) if (b.controls && typeof b.controls[k] === "number") parts.push(`${label} ${b.controls[k]}`);
    if (b.title_hint) parts.push(`título sugerido "${b.title_hint}"`);
    return parts.join(" · ") || "—";
  }
  function votesText(v) {
    const parts = Object.entries(VOTE_FIELDS)
      .filter(([f]) => v && v[f] && Object.keys(v[f]).length)
      .map(([f, label]) => `${label}: ${Object.entries(v[f]).sort((a, b) => b[1] - a[1]).map(([value, count]) => `${valueLabel(f, value)} ${n(count)}`).join(", ")}`);
    return parts.join(" · ") || "Sin votación";
  }
  const composerText = (t) => (t.source === "claude" ? `Claude · ${t.engine || "—"} · ${t.model || "—"}` : SOURCES.procedural);
  const originText = (t) => [t.block ? `Bloque ${t.block}` : null, t.round ? `ronda ${t.round}` : null].filter(Boolean).join(" · ") || "—";

  function titleCell(t) {
    const box = el("div");
    box.append(el("strong", "", t.title), el("div", "", `${genreLabel(t.genre)} · ${vibeLabel(t.vibe)} · ${t.bpm} bpm`), el("div", "muted", styleText(t)));
    return box;
  }
  function whenCell(t) {
    const box = el("div");
    box.append(el("div", "when", ui.dateTime(t.at)), el("div", "muted", originText(t)));
    return box;
  }
  function stack(lines) {
    const box = el("div");
    for (const [label, value] of lines) {
      const line = el("div");
      line.append(el("span", "muted", `${label}: `), document.createTextNode(value));
      box.append(line);
    }
    return box;
  }
  function listenCell(t) {
    const box = el("div", "listen");
    const b = ui.button("▶ Escuchar", () => play(t), { className: "btn sm" });
    b.dataset.play = String(t.id);
    b.setAttribute("aria-label", `Escuchar "${t.title}"`);
    box.append(b, rateGroup(t));
    return box;
  }
  function rateGroup(t) {
    const group = el("div", "rating");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `Puntaje de "${t.title}"`);
    for (const value of STARS) {
      const b = ui.button(String(value), () => rate(t, value), { className: "btn sm" });
      b.dataset.rating = String(value);
      b.setAttribute("aria-pressed", String(t.rating === value));
      b.title = t.rating === value ? "Tocá de nuevo para borrar el puntaje" : `Ponerle ${value} de 5`;
      group.append(b);
    }
    return group;
  }

  async function rate(t, value) {
    const rating = t.rating === value ? null : value;
    const r = await api.rateTrack(t.id, rating);
    if (r.error) return;
    t.rating = r.rating;
    load(page);
  }

  async function load(p = 1) {
    page = p;
    let data;
    try {
      data = await api.tracks({ page });
    } catch (err) {
      $("listening-note").textContent = `No se pudo leer: ${err.message}`;
      return;
    }
    rows = data.items;
    $("listening-note").textContent = data.total ? `${n(data.total)} ${data.total === 1 ? "tema" : "temas"}, lo más nuevo primero.` : "";
    ui.table($("listening-table"), {
      caption: "Temas que sonaron",
      columns: [
        { label: "Cuándo", value: whenCell },
        { label: "Tema y estilo", value: titleCell, width: "200px" },
        { label: "Cómo se hizo", value: (t) => stack([["Compositor", composerText(t)], ["Perfil", t.profile || "—"], ["Pedido", briefText(t.brief)]]), width: "220px" },
        { label: "Votos y costo", value: (t) => stack([["Votos", votesText(t.votes)], ["Costo", usd(t.costUsd, 4)]]), width: "150px" },
        { label: "Escuchar y puntaje", value: listenCell },
      ],
      rows,
      empty: "Todavía no sonó ningún tema: cada tema que suena queda acá.",
      page,
      pageSize: data.pageSize,
      total: data.total,
      onPage: load,
    });
    paintButtons();
  }

  function init(appRef) {
    app = appRef;
    $("listening-stop").addEventListener("click", stop);
  }

  window.FMListening = { init, load, stop, isPlaying: () => playing };
})();
