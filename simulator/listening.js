// Administración, Sala de escucha: every track that played, newest first, paged. Each row plays its sheet here,
// in the control page, with the scene's own music engine (scene/music.js and the files it needs, served by the
// control server from a fixed list), and shows how it was made: style, genre, vibe and bpm, the artist-style
// profile (an internal key, never on air), the composer's engine and model, the brief, the date and the round, the
// vote as counts and the cost; and five buttons to rate it (the composer leans on the best and avoids the worst).
// Text from the server goes in with textContent, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el } = ui;
  const PAGE_SIZE = 20;
  // The scene's music engine, in the order scene/index.html loads it.
  const ENGINE = ["vendor/Tone.js", "genre-data.js", "genres.js", "catalog.js", "sheet.js", "samples/samples.js", "instruments.js", "multisample.js", "music.js"];
  const ENGINES = { "claude-code": "Claude Code", api: "API" };
  const CONTROLS = { creativity: "creatividad", repetition: "repetición", complexity: "complejidad", surprises: "sorpresas" };

  let app = null;
  let page = 1;
  let loading = null; // the engine's scripts, once
  let music = null; // FM.music, created on the first play (a click: the browser lets audio start)
  let playing = null; // the id of the track that sounds

  const genreLabel = (g) => (app && app.state.config && app.state.config.catalog.genreLabels[g]) || g;
  const vibeLabel = (v) => (app && app.state.config && app.state.config.catalog.vibeLabels[v]) || v;

  // ---- the player -------------------------------------------------------------------------------------------
  function script(src) {
    return new Promise((resolve, reject) => {
      const s = el("script");
      s.src = `scene/${src}`;
      s.onload = resolve;
      s.onerror = () => reject(new Error(src));
      document.head.append(s);
    });
  }
  function loadEngine() {
    if (window.FM && window.FM.music && window.FM.sheet) return Promise.resolve();
    loading = loading || ENGINE.reduce((p, src) => p.then(() => script(src)), Promise.resolve());
    loading.catch(() => (loading = null));
    return loading;
  }

  function nowLine(text) {
    $("listening-now").textContent = text;
    $("listening-stop").hidden = playing === null;
  }

  async function play(track) {
    nowLine(`Cargando «${track.title}»…`);
    try {
      const [raw] = await Promise.all([api.trackSheet(track.id), loadEngine()]);
      // The same check the scene does: the engine always plays a validated sheet.
      const sheet = window.FM.sheet.validate(raw, { genre: track.genre, vibe: track.vibe, creativity: 1 });
      if (!sheet) throw new Error("la partitura no es válida");
      music = music || window.FM.music.create();
      await music.start();
      music.set({ genre: track.genre, vibe: track.vibe, bpm: track.bpm });
      music.playSheet(sheet);
      playing = track.id;
      nowLine(`Sonando: «${track.title}» · ${genreLabel(track.genre)} ${vibeLabel(track.vibe)} · ${track.bpm} bpm`);
    } catch (err) {
      playing = null;
      nowLine(`No se pudo reproducir: ${err.message}`);
    }
    markPlaying();
  }

  function stop() {
    const Tone = window.Tone;
    if (Tone && music) Tone.getContext().rawContext.suspend();
    playing = null;
    nowLine("");
    markPlaying();
  }

  function markPlaying() {
    for (const b of document.querySelectorAll("#listening-table [data-action='play']")) {
      const on = Number(b.dataset.trackId) === playing;
      b.textContent = on ? "■ Parar" : "▶ Escuchar";
      b.setAttribute("aria-pressed", String(on));
    }
  }

  // ---- the rows -------------------------------------------------------------------------------------------
  function lines(...parts) {
    const box = el("div", "cell-lines");
    for (const p of parts.filter(Boolean)) box.append(p instanceof Node ? p : el("div", p.muted ? "muted" : "", p.text || p));
    return box;
  }

  function trackCell(t) {
    const box = el("div", "track-cell");
    const b = ui.button("▶ Escuchar", () => (playing === t.id ? stop() : play(t)), { className: "btn sm" });
    b.dataset.action = "play";
    b.dataset.trackId = String(t.id);
    b.setAttribute("aria-label", `Escuchar «${t.title}»`);
    const s = t.style || {};
    const ins = s.instruments ? Object.values(s.instruments).join(", ") : "";
    box.append(b, lines(el("strong", "", t.title), { text: `${s.key || ""} ${s.mode || ""} · ${s.progression || ""}`, muted: true }, ins && { text: ins, muted: true }));
    return box;
  }

  // The artist-style profile is an internal key, shown only here (never on air).
  function musicCell(t) {
    return lines(`${genreLabel(t.genre)} · ${vibeLabel(t.vibe)}`, { text: `${t.bpm} bpm`, muted: true }, { text: `perfil: ${t.profile || "ninguno"}`, muted: true });
  }

  function composerCell(t) {
    const cost = { text: `costo ${ui.usd(t.costUsd, 4)}`, muted: true };
    if (t.source !== "claude") return lines("Generador procedural", { text: "sin Claude", muted: true }, cost);
    return lines(`Claude · ${ENGINES[t.engine] || t.engine || "—"}`, t.model && { text: t.model, muted: true }, cost);
  }

  function briefCell(t) {
    const b = t.brief || {};
    const controls = Object.entries(b.controls || {}).map(([k, v]) => `${CONTROLS[k] || k} ${v}`).join(" · ");
    return lines(b.target_bars ? `${b.target_bars} compases` : "", controls && { text: controls, muted: true }, b.title_hint && { text: `título sugerido: «${b.title_hint}»`, muted: true });
  }

  function whenCell(t) {
    return lines(ui.dateTime(t.at), { text: t.round ? `ronda ${t.round}` : "sin ronda (temporizador)", muted: true });
  }

  function votesCell(t) {
    const v = t.votes || {};
    const part = (field, label) => Object.entries(v[field] || {}).map(([k, n]) => `${label(k)} ${n}`).join(" · ");
    const genre = part("genre", genreLabel);
    const vibe = part("vibe", vibeLabel);
    return genre || vibe ? lines(genre, vibe && { text: vibe, muted: true }) : "—";
  }

  // Five buttons, the chosen one pressed; pressing it again clears the rating.
  function ratingCell(t) {
    const box = el("div", "rating");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", `Puntaje de «${t.title}»`);
    for (let n = 1; n <= 5; n++) {
      const b = ui.button(String(n), () => rate(t, t.rating === n ? null : n), { className: "btn sm", title: t.rating === n ? "Sacar el puntaje" : `Puntuar ${n} de 5` });
      b.dataset.rating = String(n);
      b.setAttribute("aria-pressed", String(t.rating === n));
      box.append(b);
    }
    return box;
  }

  async function rate(t, rating) {
    const saved = await api.rateTrack(t.id, rating);
    if (saved.error) return;
    ui.toast(rating === null ? `Sin puntaje: «${t.title}»` : `«${t.title}»: ${rating} de 5`);
    await load(page);
  }

  async function load(next = page) {
    page = next;
    let data;
    try {
      data = await api.tracks({ page, pageSize: PAGE_SIZE });
    } catch (err) {
      $("listening-note").textContent = `No se pudo cargar: ${err.message}`;
      return;
    }
    $("listening-note").textContent = data.total ? "Lo más nuevo primero." : "";
    ui.table($("listening-table"), {
      caption: "Temas que sonaron",
      columns: [
        { label: "Tema", value: trackCell },
        { label: "Música", value: musicCell },
        { label: "Compositor", value: composerCell },
        { label: "Pedido al compositor", value: briefCell },
        { label: "Cuándo", value: whenCell },
        { label: "Votos", value: votesCell },
        { label: "Puntaje", value: ratingCell },
      ],
      rows: data.items,
      empty: "Todavía no sonó ningún tema.",
      page,
      pageSize: data.pageSize,
      total: data.total,
      onPage: load,
    });
    markPlaying();
  }

  function init(appRef) {
    app = appRef;
    $("listening-stop").addEventListener("click", stop);
  }

  window.FMListening = { init, load, ENGINE };
})();
