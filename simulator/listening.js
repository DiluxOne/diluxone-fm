// Administración, Sala de escucha: every track that played, newest first, paged, each with how it was made (style,
// genre, vibe, bpm, the artist-style profile as an internal key, engine and model, the composer's brief, the round
// and its vote counts, the cost), a player and a rating from 1 to 5 (the composer leans on the best-rated sheets of
// a genre and vibe and avoids what the worst-rated did). The player is the scene's own music engine, loaded only at the
// first click (the browser starts audio only after one) from the fixed list of scene files the control server
// serves, playing the stored sheet through the same validation as the radio. Text goes in with textContent only.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el, button } = ui;
  // In load order: Tone.js, then what the music engine reads from window.FM.
  const ENGINE = ["/scene/Tone.js", "/scene/genre-data.js", "/scene/genres.js", "/scene/catalog.js", "/scene/sheet.js", "/samples/samples.js", "/scene/instruments.js", "/scene/multisample.js", "/scene/music.js"];
  const CONTROLS = { creativity: "creatividad", repetition: "repetición", complexity: "complejidad", surprises: "sorpresas" };

  let app = null;
  let page = 1;
  let loading = null;
  let engine = null;
  let playing = null; // { id, button, status }

  const catalog = () => (app && app.state.config && app.state.config.catalog) || {};
  const genreLabel = (g) => (catalog().genreLabels || {})[g] || g;
  const vibeLabel = (v) => (catalog().vibeLabels || {})[v] || v;
  const counts = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);

  // The engine's scripts, one after the other, once.
  function loadEngine() {
    if (window.FM && window.FM.music && window.FM.sheet) return Promise.resolve();
    if (!loading) {
      loading = ENGINE.reduce(
        (done, src) =>
          done.then(
            () =>
              new Promise((resolve, reject) => {
                const s = document.createElement("script");
                s.src = src;
                s.onload = resolve;
                s.onerror = () => reject(new Error(`no se pudo cargar ${src}`));
                document.head.append(s);
              }),
          ),
        Promise.resolve(),
      ).catch((err) => {
        loading = null;
        throw err;
      });
    }
    return loading;
  }

  function showState(p, text, on) {
    p.status.textContent = text;
    p.button.textContent = on ? "Detener" : "Escuchar";
    p.button.setAttribute("aria-label", `${on ? "Detener" : "Escuchar"} "${p.title}"`);
  }

  function stop() {
    if (!playing) return;
    const was = playing;
    playing = null;
    if (window.Tone) window.Tone.getContext().rawContext.suspend();
    showState(was, "", false);
  }

  async function play(row, btn, status) {
    if (playing && playing.id === row.id) return stop();
    stop();
    const me = { id: row.id, title: row.title, button: btn, status };
    playing = me;
    showState(me, "Cargando…", true);
    try {
      const raw = await api.trackSheet(row.id);
      await loadEngine();
      const FM = window.FM;
      const controls = (row.brief && row.brief.controls) || {};
      const sheet = FM.sheet.validate(raw, { genre: raw.genre, vibe: raw.vibe, bpm: row.bpm, creativity: controls.creativity });
      if (!sheet) throw new Error("la partitura no se puede tocar");
      if (playing !== me) return;
      engine = engine || FM.music.create();
      engine.set({ genre: sheet.genre, vibe: sheet.vibe, bpm: row.bpm });
      await engine.start();
      if (playing !== me) return;
      engine.playSheet(sheet, () => playing === me && showState(me, "Sonando", true));
    } catch (err) {
      if (playing === me) playing = null;
      showState(me, `No se pudo: ${err.message}`, false);
    }
  }

  function lines(...parts) {
    const box = el("div", "stack");
    for (const p of parts.filter(Boolean)) box.append(typeof p === "string" ? el("div", "", p) : p);
    return box;
  }
  const small = (text) => el("small", "muted", text);

  const track = (r) => {
    const s = r.style || {};
    const ins = s.instruments || {};
    return lines(el("b", "", r.title), small(`${s.key} ${s.mode} · ${s.progression}`), small(`${[ins.comp, ins.lead, ins.bass].filter(Boolean).join(" · ")} · grooves ${(s.grooves || []).join(", ")}`));
  };
  const music = (r) => lines(`${genreLabel(r.genre)} · ${vibeLabel(r.vibe)}`, small(`${r.bpm} bpm`), r.profile && small(`perfil: ${r.profile}`));
  const origin = (r) => {
    if (r.round == null) return lines("Automático", small("sin ronda"));
    const vote = [...counts(r.votes && r.votes.genre).map(([g, n]) => `${genreLabel(g)} ${n}`), ...counts(r.votes && r.votes.vibe).map(([v, n]) => `${vibeLabel(v)} ${n}`)];
    return lines(`Ronda ${r.round}`, small(vote.length ? `votos: ${vote.join(" · ")}` : "sin votos de música"));
  };
  const maker = (r) => (r.source === "claude" ? lines("Claude", small([r.engine, r.model].filter(Boolean).join(" · "))) : lines("Generador", small("procedural")));
  const brief = (r) => {
    const b = r.brief || {};
    const controls = Object.entries(b.controls || {}).map(([k, v]) => `${CONTROLS[k] || k} ${v}`).join(" · ");
    return lines(small(`${b.target_bars || "—"} compases${controls ? ` · ${controls}` : ""}`), b.title_hint && small(`título sugerido: ${b.title_hint}`));
  };
  function player(r) {
    const box = el("div", "stack");
    const status = el("small", "muted");
    status.setAttribute("aria-live", "polite");
    const b = button("Escuchar", () => play(r, b, status), { className: "btn sm" });
    b.dataset.track = r.id;
    b.setAttribute("aria-label", `Escuchar "${r.title}"`);
    box.append(b, status);
    if (playing && playing.id === r.id) {
      playing.button = b;
      playing.status = status;
      showState(playing, "Sonando", true);
    }
    return box;
  }

  // Five buttons, the chosen one pressed; pressing it again clears the rating. Saved (and audited) by the server.
  function rating(r) {
    const group = el("div", "btn-row");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `Calificación de "${r.title}"`);
    const show = () => {
      for (const b of group.querySelectorAll("button")) {
        const on = Number(b.dataset.rating) === r.rating;
        b.setAttribute("aria-pressed", String(on));
        b.title = on ? "Tocá de nuevo para quitarla" : `Calificar con ${b.dataset.rating}`;
      }
    };
    for (let n = 1; n <= 5; n++) {
      const b = button(String(n), async () => {
        const value = r.rating === n ? null : n;
        const saved = await api.rateTrack(r.id, value);
        if (saved.error) return; // the client already said why
        r.rating = saved.rating;
        show();
        ui.toast(value === null ? `Sin calificación: "${r.title}"` : `"${r.title}": ${value} de 5`);
      }, { className: "btn sm" });
      b.dataset.rating = String(n);
      group.append(b);
    }
    show();
    return group;
  }

  async function load(at = page) {
    page = at;
    let data;
    try {
      data = await api.tracks({ page });
    } catch (err) {
      $("listen-note").textContent = `No se pudo cargar: ${err.message}`;
      return;
    }
    $("listen-note").textContent = data.total ? `${ui.n(data.total)} ${data.total === 1 ? "tema" : "temas"}, lo más nuevo primero.` : "";
    ui.table($("listen-table"), {
      caption: "Temas que sonaron",
      columns: [
        { label: "Fecha y hora", value: (r) => ui.dateTime(r.at), nowrap: true },
        { label: "Tema", value: track, width: "220px" },
        { label: "Música", value: music },
        { label: "Origen", value: origin },
        { label: "Compuso", value: maker },
        { label: "Pedido al compositor", value: brief, width: "180px" },
        { label: "Costo", value: (r) => ui.usd(r.costUsd, 4), num: true, nowrap: true },
        { label: "Escuchar", value: player },
        { label: "Calificación", value: rating, nowrap: true },
      ],
      rows: data.items,
      empty: "Todavía no sonó ningún tema.",
      page,
      pageSize: data.pageSize,
      total: data.total,
      onPage: load,
    });
  }

  function init(appRef) {
    app = appRef;
  }

  window.FMListening = { init, load, stop };
})();
