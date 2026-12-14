// Administración, Sala de escucha: every track that played, newest first and paginated, with how it was made
// (style, genre, vibe, bpm, the artist-style profile as an internal key, the composer's engine and model, the
// brief, the block or round, the vote as counts, the cost), a player and a 1 to 5 rating. The player is the
// scene's own music engine, loaded from the control server's fixed list of scene files (/scene/…) on the first
// click (the browser starts audio only after one); it never touches the stream. The ratings shape what the
// composer is given next. Above the tracks, the demos (#372): 30 seconds of each cumbia style, cuarteto, chacarera
// and zamba, a sheet generated in the page with the same engine, to hear the Latin instruments before they go on
// air; nothing is asked of the server to play them. One sound at a time: a demo or a track. Text from the server
// goes in with textContent, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el, n, usd } = ui;
  // The scene's music engine, in load order (controller/control-server.ts SCENE_FILES).
  const ENGINE = ["vendor/Tone.js", "genre-data.js", "genres.js", "catalog.js", "sheet.js", "samples/samples.js", "instruments.js", "multisample.js", "music.js"];
  const SAMPLES = "/scene/samples/";
  const STARS = [1, 2, 3, 4, 5];
  const SOURCES = { claude: "Claude", procedural: "Generador (sin Claude)", repertoire: "Repertorio" };
  const CONTROLS = { creativity: "creatividad", repetition: "repetición", complexity: "complejidad", surprises: "sorpresas" };
  const VOTE_FIELDS = { genre: "Género", vibe: "Onda", bpm: "Velocidad" };
  const BPM_LABELS = { up: "más rápido", down: "más lento" };
  // The demos: [genre, style, label]. A bare "cumbia" is clásica, shown as the genre's own name.
  const DEMOS = [
    ["cumbia", "clasica", "Cumbia"],
    ["cumbia", "villera", "Cumbia villera"],
    ["cumbia", "pop", "Cumbia pop"],
    ["cumbia", "santafesina", "Cumbia santafesina"],
    ["cumbia", "peruana", "Cumbia peruana"],
    ["cumbia", "colombiana", "Cumbia colombiana"],
    ["cuarteto", null, "Cuarteto"],
    ["chacarera", null, "Chacarera"],
    ["zamba", null, "Zamba"],
  ];
  const DEMO_SECONDS = 30;
  const SAMPLES_POLL_MS = 1000; // how often a playing track checks its samples (#389)
  const RUNNING_POLL_MS = 100; // how often a play waits for the browser to let the audio run (#457)
  const demoKey = ([genre, style]) => (style ? `${genre}/${style}` : genre);

  let app = null;
  let page = 1;
  let rows = [];
  let playing = null; // the id of the track that sounds, or "demo:<genre>[/<style>]"
  let engine = null;
  let loading = null;
  let demoTimer = null; // the demo's 30-second stop
  let samplesTimer = null; // while it plays, until every instrument loaded: did any sample fail?
  let demoRatings = {}; // "<genre>[/<style>]" → 1 to 5, for the samples that ship now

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
  // #457: "■ Detener" only once the browser lets the audio context run; until then the button says "Cargando…".
  function audioRuns() {
    return new Promise((resolve) => {
      const check = () => (engine.running() ? resolve() : setTimeout(check, RUNNING_POLL_MS));
      check();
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

  // #389: what was asked for and does not sound says why, on its own row or demo, in a role="alert" line written
  // with textContent. `where` is the track's id or "demo:<genre>[/<style>]"; one error at a time.
  function holder(where) {
    if (typeof where === "string") {
      const b = document.querySelector(`[data-demo="${where.slice("demo:".length)}"]`);
      return b && b.closest("li");
    }
    const b = document.querySelector(`[data-play="${where}"]`);
    return b && b.parentElement;
  }
  function clearError() {
    for (const e of document.querySelectorAll(".listen-error")) e.remove();
  }
  function showError(where, text) {
    clearError();
    const box = holder(where);
    if (!box) return;
    const line = el("p", "listen-error", text);
    line.setAttribute("role", "alert");
    box.append(line);
  }
  const samplesText = (n) =>
    `${n === 1 ? "No se pudo cargar 1 sonido" : `No se pudieron cargar ${n} sonidos`} de los instrumentos (error del servidor); probá de nuevo en un minuto`;
  // The engine loads its samples in the background and plays synths meanwhile: a sample the server refused
  // (a 429, a 5xx) would only sound as a thinner track, so the page asks the engine once a second.
  function watchSamples(key) {
    const check = () => {
      if (playing !== key) return clearInterval(samplesTimer);
      const s = engine.samples();
      if (s.failed > 0) showError(key, samplesText(s.failed));
      else if (s.total > 0 && s.ready >= s.total) clearInterval(samplesTimer);
    };
    clearInterval(samplesTimer);
    samplesTimer = setInterval(check, SAMPLES_POLL_MS);
    check();
  }

  function stop() {
    playing = null;
    clearTimeout(demoTimer);
    demoTimer = null;
    clearInterval(samplesTimer);
    samplesTimer = null;
    clearError();
    if (window.Tone) {
      window.Tone.getTransport().stop();
      window.Tone.getDestination().mute = true;
    }
    paintButtons();
  }

  async function play(track) {
    if (playing === track.id) return stop();
    if (playing !== null) stop();
    clearError();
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
      await audioRuns();
      const Tone = window.Tone;
      Tone.getDestination().mute = false;
      Tone.getTransport().start();
      engine.set({ genre: track.genre, vibe: track.vibe, bpm: track.bpm });
      engine.playSheet(sheet);
      playing = track.id;
      watchSamples(track.id);
    } catch (err) {
      ui.toast(`No se pudo escuchar: ${err.message}`, "bad");
      showError(track.id, `No se pudo escuchar: ${err.message}`);
    }
    paintButtons();
  }

  // A demo: its sheet generated here (the procedural generator, a fixed seed so it is the same demo every time) with
  // the style's own instruments (the first of each in its preset), played in the page, stopped after 30 seconds.
  async function playDemo(demo) {
    const key = `demo:${demoKey(demo)}`;
    if (playing === key) return stop();
    if (playing !== null) stop();
    clearError();
    const [genre, style] = demo;
    const button = document.querySelector(`[data-demo="${demoKey(demo)}"]`);
    if (button) {
      button.disabled = true;
      button.textContent = "Cargando…";
    }
    try {
      await loadEngine();
      const FM = window.FM;
      const preset = FM.genres.get(genre, style);
      const bpm = preset.vibes.upbeat.bpm;
      const generated = FM.sheet.generate({ genre, ...(style && { style }), vibe: "upbeat", bpm, minutes: DEMO_SECONDS / 60, seed: 1 });
      const sheet = { ...generated, instruments: { comp: preset.instruments.comp[0], lead: preset.instruments.lead[0], bass: preset.instruments.bass[0] } };
      await engine.start();
      await audioRuns();
      const Tone = window.Tone;
      Tone.getDestination().mute = false;
      Tone.getTransport().start();
      engine.set({ genre, vibe: "upbeat", bpm });
      engine.playSheet(sheet);
      playing = key;
      demoTimer = setTimeout(() => playing === key && stop(), DEMO_SECONDS * 1000);
      watchSamples(key);
    } catch (err) {
      ui.toast(`No se pudo escuchar: ${err.message}`, "bad");
      showError(key, `No se pudo escuchar: ${err.message}`);
    }
    paintButtons();
  }

  function paintButtons() {
    for (const b of document.querySelectorAll("[data-play], [data-demo]")) {
      const on = b.dataset.demo ? playing === `demo:${b.dataset.demo}` : Number(b.dataset.play) === playing;
      b.disabled = false;
      b.textContent = on ? "■ Detener" : "▶ Escuchar";
      b.setAttribute("aria-pressed", String(on));
    }
    const demo = typeof playing === "string" && DEMOS.find((d) => `demo:${demoKey(d)}` === playing);
    $("listening-now").textContent = demo ? `Sonando: demo de ${demo[2]}` : playing ? `Sonando: ${(rows.find((r) => r.id === playing) || {}).title || ""}` : "";
  }

  // Each demo with its player and its 1 to 5 (its own, never the composer's: a demo is not a track that played).
  function paintDemos() {
    const list = $("listening-demos");
    list.replaceChildren();
    for (const demo of DEMOS) {
      const item = el("li", "demo");
      const b = ui.button("▶ Escuchar", () => playDemo(demo), { className: "btn sm" });
      b.dataset.demo = demoKey(demo);
      b.setAttribute("aria-label", `Escuchar la demo de ${demo[2]}`);
      b.setAttribute("aria-pressed", "false");
      const group = el("div", "rating");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", `Puntaje de la demo de ${demo[2]}`);
      const current = demoRatings[demoKey(demo)] || null;
      for (const value of STARS) {
        const star = ui.button(String(value), () => rateDemo(demo, current === value ? null : value), { className: "btn sm" });
        star.dataset.rating = String(value);
        star.setAttribute("aria-pressed", String(current === value));
        star.title = current === value ? "Tocá de nuevo para borrar el puntaje" : `Ponerle ${value} de 5`;
        group.append(star);
      }
      item.append(el("strong", "", demo[2]), b, group);
      list.append(item);
    }
    paintButtons();
  }

  async function loadDemoRatings() {
    try {
      const data = await api.demos();
      demoRatings = Object.fromEntries(data.items.map((r) => [r.style ? `${r.genre}/${r.style}` : r.genre, r.rating]));
    } catch {
      return; // the demos still play; their stars wait for the next read
    }
    paintDemos();
  }

  async function rateDemo([genre, style], rating) {
    const r = await api.rateDemo(genre, style, rating);
    if (r.error) return;
    await loadDemoRatings();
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
  // Its replays from the repertoire (#333): how many and the last one.
  const replaysText = (t) => `${SOURCES.repertoire}: ${n(t.plays)} ${t.plays === 1 ? "vez" : "veces"} · última ${ui.clockTime(t.lastPlayedAt)}`;
  const originText = (t) => [t.block ? `Bloque ${t.block}` : null, t.round ? `ronda ${t.round}` : null].filter(Boolean).join(" · ") || "—";

  function titleCell(t) {
    const box = el("div");
    box.append(el("strong", "", t.title), el("div", "", `${genreLabel(t.genre)} · ${vibeLabel(t.vibe)} · ${t.bpm} bpm`), el("div", "muted", styleText(t)));
    return box;
  }
  function whenCell(t) {
    const box = el("div");
    box.append(el("div", "when", ui.dateTime(t.at)), el("div", "muted", originText(t)));
    if (t.plays > 0) box.append(el("div", "muted", replaysText(t)));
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
    loadDemoRatings();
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
    paintDemos();
  }

  window.FMListening = { init, load, stop, isPlaying: () => playing };
})();
