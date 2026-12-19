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
  const LOAD_MS = 15000; // a demo's or a track's whole load, from the click to the sound (#457)
  const RUNNING_POLL_MS = 100; // how often a play waits for the browser to let the audio run (#457)
  const demoKey = ([genre, style]) => (style ? `${genre}/${style}` : genre);

  let app = null;
  let page = 1;
  let rows = [];
  let playing = null; // the id of the track that sounds, or "demo:<genre>[/<style>]"
  let engine = null;
  let demoTimer = null; // the demo's 30-second stop
  let samplesTimer = null; // while it plays, until every instrument loaded: did any sample fail?
  let demoRatings = {}; // "<genre>[/<style>]" → 1 to 5, for the samples that ship now
  let library = null; // the library's listing (#485): its tracks, the summary per bucket and minApproved
  let audio = null; // the page-only <audio> of a library track while it plays ("lib:<id>")
  let libraryFilter = "pending"; // Temas nuevos' filter (#493): "pending", "approved", "discarded" or "all"
  const selected = new Set(); // the ids ticked in Temas nuevos, only ever rows the filter shows

  const catalog = () => (app && app.state.config && app.state.config.catalog) || {};
  const genreLabel = (g) => (catalog().genreLabels || {})[g] || g;
  const vibeLabel = (v) => (catalog().vibeLabels || {})[v] || v;
  const valueLabel = (field, v) => (field === "genre" ? genreLabel(v) : field === "vibe" ? vibeLabel(v) : BPM_LABELS[v] || v);

  // ---- the player ------------------------------------------------------------------------------------------
  // #457: loading never waits forever. A play's steps (each engine script, the track's sheet, the audio's start)
  // share one budget of LOAD_MS from the click; a step that fails or runs out rejects with its `step` ("script",
  // "sheet", "start") and its `file`, and the row says why with "Reintentar".
  function failure(step, file, message) {
    const err = new Error(message);
    err.step = step;
    err.file = file;
    return err;
  }
  // `promise`, or `late()`'s error once the deadline passes; the timer is cleared either way.
  function within(deadline, promise, late) {
    let timer = null;
    const out = new Promise((_, reject) => (timer = setTimeout(() => reject(late()), Math.max(0, deadline - Date.now()))));
    return Promise.race([promise, out]).finally(() => clearTimeout(timer));
  }
  const loaded = new Set(); // the engine files that ran
  const pending = {}; // file → { node, done } while its <script> loads
  function script(src, deadline) {
    if (loaded.has(src)) return Promise.resolve();
    if (!pending[src]) {
      const node = el("script");
      node.src = src;
      const done = new Promise((resolve, reject) => {
        node.onload = () => (delete pending[src], loaded.add(src), resolve());
        node.onerror = () => (delete pending[src], reject(failure("script", src, `no se pudo cargar ${src}`)));
      });
      pending[src] = { node, done };
      document.head.append(node);
    }
    const { node, done } = pending[src];
    // Run out: the hanging <script> goes, so the next try adds a fresh one.
    return within(deadline, done, () => {
      node.onload = node.onerror = null;
      node.remove();
      if (pending[src] && pending[src].node === node) delete pending[src];
      return failure("script", src, `no se pudo cargar ${src} (se cortó a los ${LOAD_MS / 1000} segundos)`);
    });
  }
  async function loadEngine(deadline) {
    for (const f of ENGINE) await script(`/scene/${f}`, deadline);
    engine = engine || window.FM.music.create({ samples: SAMPLES });
  }
  // The audio's start: "■ Detener" only once the browser lets the audio context run (until then the button says
  // "Cargando…"), and not past the deadline.
  const noStart = () => failure("start", null, "el navegador no dejó arrancar el audio");
  async function startAudio(deadline) {
    await within(deadline, engine.start(), noStart);
    await new Promise((resolve, reject) => {
      const check = () => {
        if (engine.running()) resolve();
        else if (Date.now() >= deadline) reject(noStart());
        else setTimeout(check, Math.min(RUNNING_POLL_MS, deadline - Date.now()));
      };
      check();
    });
  }

  // #389: what was asked for and does not sound says why, on its own row or demo, in a role="alert" line written
  // with textContent, with "Reintentar" when trying again can help. `where` is the track's id or
  // "demo:<genre>[/<style>]"; one error at a time.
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
  function showError(where, text, retry) {
    clearError();
    const box = holder(where);
    if (!box) return;
    const line = el("div", "listen-error");
    const said = el("p", "", text);
    said.setAttribute("role", "alert");
    line.append(said);
    if (retry) {
      const again = ui.button("Reintentar", () => {
        again.disabled = true;
        retry();
      }, { className: "btn sm" });
      line.append(again);
    }
    box.append(line);
  }
  const samplesText = (n) =>
    `${n === 1 ? "No se pudo cargar 1 sonido" : `No se pudieron cargar ${n} sonidos`} de los instrumentos (error del servidor); probá de nuevo en un minuto`;
  const NO_SAMPLES = `Los sonidos de los instrumentos no llegaron en ${LOAD_MS / 1000} segundos: suena con sintetizadores`;
  // The engine loads its samples in the background and plays synths meanwhile: a sample the server refused
  // (a 429, a 5xx) would only sound as a thinner track, so the page asks the engine once a second. No sample at all
  // by the deadline says so too (#457); the synths keep playing.
  function watchSamples(key, deadline, retry) {
    let late = false;
    const check = () => {
      if (playing !== key) return clearInterval(samplesTimer);
      const s = engine.samples();
      if (s.failed > 0) showError(key, samplesText(s.failed));
      else if (s.total > 0 && s.ready >= s.total) clearInterval(samplesTimer);
      else if (!late && s.total > 0 && s.ready === 0 && Date.now() >= deadline) {
        late = true;
        console.warn("[listening] load failed", { step: "samples", file: SAMPLES, elapsedMs: Date.now() - (deadline - LOAD_MS) });
        showError(key, NO_SAMPLES, retry);
      }
    };
    clearInterval(samplesTimer);
    samplesTimer = setInterval(check, SAMPLES_POLL_MS);
    check();
  }

  function stop() {
    playing = null;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio = null;
    }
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

  // One play, a track's or a demo's: `prepare(deadline)` loads what it needs and gives { music, sheet }; then it
  // sounds. A failure puts the button back, says why on its row with "Reintentar" (`again`), and goes to the console
  // with its step and file only.
  async function attempt(key, button, prepare, again) {
    if (playing !== null) stop();
    clearError();
    if (button) {
      button.disabled = true;
      button.textContent = "Cargando…";
    }
    const startedAt = Date.now();
    const deadline = startedAt + LOAD_MS;
    const retry = () => {
      if (playing === key) stop();
      again();
    };
    try {
      const { music, sheet } = await prepare(deadline);
      await startAudio(deadline);
      const Tone = window.Tone;
      Tone.getDestination().mute = false;
      Tone.getTransport().start();
      engine.set(music);
      engine.playSheet(sheet);
      playing = key;
      if (typeof key === "string") demoTimer = setTimeout(() => playing === key && stop(), DEMO_SECONDS * 1000);
      watchSamples(key, deadline, retry);
    } catch (err) {
      console.warn("[listening] load failed", { step: err.step || "play", file: err.file || null, elapsedMs: Date.now() - startedAt });
      ui.toast(`No se pudo escuchar: ${err.message}`, "bad");
      showError(key, `No se pudo escuchar: ${err.message}`, retry);
    }
    paintButtons();
  }

  function play(track) {
    // A library track that played (#485): its recording, never a sheet.
    if (track.libraryId) return playRecording(track.id, document.querySelector(`[data-play="${track.id}"]`), track.libraryId);
    if (playing === track.id) return stop();
    return attempt(track.id, document.querySelector(`[data-play="${track.id}"]`), async (deadline) => {
      const late = () => failure("sheet", null, `la partitura no llegó (se cortó a los ${LOAD_MS / 1000} segundos)`);
      const [raw] = await Promise.all([within(deadline, api.trackSheet(track.id), late), loadEngine(deadline)]);
      // The same check the scene makes before it plays a sheet.
      const sheet = window.FM.sheet.validate(raw, { genre: track.genre, vibe: track.vibe, bpm: track.bpm });
      if (!sheet) throw failure("sheet", null, "la partitura no se puede tocar");
      return { music: { genre: track.genre, vibe: track.vibe, bpm: track.bpm }, sheet };
    }, () => play(track));
  }

  // A demo: its sheet generated here (the procedural generator, a fixed seed so it is the same demo every time) with
  // the style's own instruments (the first of each in its preset), played in the page, stopped after 30 seconds.
  function playDemo(demo) {
    const key = `demo:${demoKey(demo)}`;
    if (playing === key) return stop();
    const [genre, style] = demo;
    return attempt(key, document.querySelector(`[data-demo="${demoKey(demo)}"]`), async (deadline) => {
      await loadEngine(deadline);
      const FM = window.FM;
      const preset = FM.genres.get(genre, style);
      const bpm = preset.vibes.upbeat.bpm;
      const generated = FM.sheet.generate({ genre, ...(style && { style }), vibe: "upbeat", bpm, minutes: DEMO_SECONDS / 60, seed: 1 });
      const sheet = { ...generated, instruments: { comp: preset.instruments.comp[0], lead: preset.instruments.lead[0], bass: preset.instruments.bass[0] } };
      return { music: { genre, vibe: "upbeat", bpm }, sheet };
    }, () => playDemo(demo));
  }

  function paintButtons() {
    for (const b of document.querySelectorAll("[data-library-play]")) {
      const on = playing === `lib:${b.dataset.libraryPlay}`;
      b.disabled = false;
      b.textContent = on ? "■ Detener" : "▶ Escuchar";
      b.setAttribute("aria-pressed", String(on));
    }
    const libTrack = typeof playing === "string" && playing.startsWith("lib:") && library && library.tracks.find((t) => `lib:${t.id}` === playing);
    for (const b of document.querySelectorAll("[data-play], [data-demo]")) {
      const on = b.dataset.demo ? playing === `demo:${b.dataset.demo}` : Number(b.dataset.play) === playing;
      b.disabled = false;
      b.textContent = on ? "■ Detener" : "▶ Escuchar";
      b.setAttribute("aria-pressed", String(on));
    }
    const demo = typeof playing === "string" && DEMOS.find((d) => `demo:${demoKey(d)}` === playing);
    $("listening-now").textContent = demo ? `Sonando: demo de ${demo[2]}` : libTrack ? `Sonando: tema nuevo ${libTrack.name ? `${libTrack.title} · ${libTrack.name}` : libTrack.title} (${libTrack.id})` : playing ? `Sonando: ${(rows.find((r) => r.id === playing) || {}).title || ""}` : "";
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

  // ---- Temas nuevos (#485, #493): every track of the library, by bucket, filtered by status ------------------
  // A recorded track plays in the page only, from the control server behind the admin guard, started by a click:
  // never through the live scene or the stream. Aprobar, Descartar and 1 to 5 change the manifest, audited.
  function playLibrary(track) {
    return playRecording(`lib:${track.id}`, document.querySelector(`[data-library-play="${track.id}"]`), track.id);
  }
  // `key`: what plays ("lib:<id>" in Temas nuevos, the history row's number for a library track that played).
  function playRecording(key, button, libraryId) {
    if (playing === key) return stop();
    if (playing !== null) stop();
    clearError();
    if (button) {
      button.disabled = true;
      button.textContent = "Cargando…";
    }
    const node = new Audio(api.libraryAudio(libraryId));
    audio = node;
    playing = key;
    node.addEventListener("ended", () => playing === key && stop());
    node
      .play()
      .then(() => paintButtons())
      .catch((err) => {
        if (playing !== key) return;
        stop();
        console.warn("[listening] load failed", { step: "audio", file: null, elapsedMs: 0 });
        ui.toast(`No se pudo escuchar: ${(err && err.message) || "el navegador no dejó reproducir"}`, "bad");
      });
  }

  const minutesText = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
  const statusLabel = { approved: "Aprobado", pending: "Pendiente", discarded: "Descartado" };
  const FILTERS = { pending: "Pendientes", approved: "Aprobados", discarded: "Descartados", all: "Todos" };
  const EMPTY_FILTER = { pending: "Ningún tema pendiente.", approved: "Ningún tema aprobado.", discarded: "Ningún tema descartado.", all: "" };
  const shown = (t) => libraryFilter === "all" || t.status === libraryFilter;
  const BULK = {
    approve: { ask: (k) => `¿Aprobar ${k}?`, done: "Aprobados" },
    discard: { ask: (k) => `¿Descartar ${k}?`, done: "Descartados" },
    pending: { ask: (k) => `¿Pasar ${k} a pendiente?`, done: "Pasados a pendiente" },
  };
  const temas = (count) => `${n(count)} ${count === 1 ? "tema" : "temas"}`;

  function libraryItem(t) {
    const item = el("li", "library-track");
    item.dataset.libraryTrack = t.id;
    const pick = el("input");
    pick.type = "checkbox";
    pick.dataset.librarySelect = t.id;
    pick.checked = selected.has(t.id);
    pick.setAttribute("aria-label", `Seleccionar ${t.id}`);
    pick.addEventListener("change", () => {
      if (pick.checked) selected.add(t.id);
      else selected.delete(t.id);
      paintSelection();
    });
    const play = ui.button("▶ Escuchar", () => playLibrary(t), { className: "btn sm" });
    play.dataset.libraryPlay = t.id;
    play.setAttribute("aria-label", `Escuchar ${t.title} (${t.id})`);
    play.setAttribute("aria-pressed", "false");
    // Each decision the row is not already in (#493): Aprobar, Descartar, and Volver a pendiente once decided.
    const approve = ui.button("Aprobar", () => decide(t, "approve"), { className: "btn sm" });
    approve.dataset.libraryAction = "approve";
    approve.setAttribute("aria-label", `Aprobar ${t.id}`);
    approve.hidden = t.status === "approved";
    const discard = ui.button("Descartar", () => decide(t, "discard"), { className: "btn sm" });
    discard.dataset.libraryAction = "discard";
    discard.setAttribute("aria-label", `Descartar ${t.id}`);
    discard.hidden = t.status === "discarded";
    const back = ui.button("Volver a pendiente", () => decide(t, "pending"), { className: "btn sm" });
    back.dataset.libraryAction = "pending";
    back.setAttribute("aria-label", `Volver a pendiente ${t.id}`);
    back.hidden = t.status === "pending";
    const group = el("div", "rating");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `Puntaje de ${t.id}`);
    for (const value of STARS) {
      const star = ui.button(String(value), () => rateLibrary(t, t.rating === value ? null : value), { className: "btn sm" });
      star.dataset.libraryRating = String(value);
      star.setAttribute("aria-pressed", String(t.rating === value));
      star.title = t.rating === value ? "Tocá de nuevo para borrar el puntaje" : `Ponerle ${value} de 5`;
      group.append(star);
    }
    const facts = [t.id, minutesText(t.durationSeconds), t.bpm ? `${t.bpm} bpm` : null, t.key].filter(Boolean).join(" · ");
    const head = el("div", "library-track-head");
    // On air it reads "<template> · <name>" (#501); a track with no name yet reads as its template.
    head.append(pick, el("strong", "", t.name ? `${t.title} · ${t.name}` : t.title), el("span", `badge status-${t.status}`, statusLabel[t.status]));
    item.append(head, el("span", "muted", facts), play, approve, discard, back, group, nameForm(t));
    return item;
  }

  // The track's own name (#501): an edit field and Guardar; the server's reason shows on the row, nothing changes.
  function nameForm(t) {
    const form = el("form", "library-name");
    form.dataset.libraryName = t.id;
    const field = el("input");
    field.type = "text";
    field.maxLength = 40;
    field.value = t.name || "";
    field.placeholder = "Sin nombre";
    field.setAttribute("aria-label", `Nombre de ${t.id}`);
    field.dataset.libraryNameField = t.id;
    const save = ui.button("Guardar nombre", null, { className: "btn sm" });
    save.type = "submit";
    save.dataset.libraryNameSave = t.id;
    const error = el("span", "library-name-error");
    error.setAttribute("role", "alert");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      error.textContent = "";
      save.disabled = true;
      const r = await api.renameLibrary(t.id, field.value);
      save.disabled = false;
      if (r.error) {
        error.textContent = r.error;
        return;
      }
      t.name = r.name;
      ui.toast(`Nombre guardado: ${t.id}`, "ok");
      paintLibrary();
    });
    form.append(field, save, error);
    return form;
  }

  function paintLibrary() {
    const data = library || { tracks: [], summary: {}, minApproved: 0, error: null };
    const pending = data.tracks.filter((t) => t.status === "pending");
    $("library-note").textContent = data.error
      ? `La biblioteca no se pudo leer: ${data.error}`
      : data.tracks.length
        ? `${n(pending.length)} ${pending.length === 1 ? "tema espera" : "temas esperan"} tu decisión. Un género y onda suena con temas grabados desde ${n(data.minApproved)} aprobados.`
        : "Todavía no hay temas grabados: se suman desde el servidor.";
    if (!data.error && !data.tracks.length) $("library-note").append(ui.tech("Se suman con npm run library:import -- <carpeta>, que los deja pendientes."));
    const buckets = Object.keys(data.summary).sort();
    const summary = $("library-summary");
    if (!buckets.length) summary.replaceChildren();
    else
      ui.table(summary, {
        caption: "Temas grabados por género y onda",
        columns: [
          { label: "Género y onda", value: (b) => (data.tracks.find((t) => t.bucket === b) || {}).title || b },
          { label: "Aprobados", value: (b) => n(data.summary[b].approved) },
          { label: "Pendientes", value: (b) => n(data.summary[b].pending) },
          { label: "Descartados", value: (b) => n(data.summary[b].discarded) },
          { label: "Al aire", value: (b) => (data.summary[b].approved >= data.minApproved ? "Sí" : `Faltan ${n(data.minApproved - data.summary[b].approved)}`) },
        ],
        rows: buckets,
        empty: "",
      });
    for (const b of document.querySelectorAll("[data-library-filter]")) {
      const f = b.dataset.libraryFilter;
      const count = f === "all" ? data.tracks.length : data.tracks.filter((t) => t.status === f).length;
      b.textContent = `${FILTERS[f]} (${n(count)})`;
      b.setAttribute("aria-checked", String(f === libraryFilter));
    }
    const visible = data.tracks.filter(shown);
    const visibleIds = new Set(visible.map((t) => t.id));
    for (const id of [...selected]) if (!visibleIds.has(id)) selected.delete(id);
    const box = $("library-tracks");
    box.replaceChildren();
    if (data.tracks.length && !visible.length) box.append(el("p", "muted", EMPTY_FILTER[libraryFilter]));
    for (const bucket of buckets) {
      const tracks = visible.filter((t) => t.bucket === bucket);
      if (!tracks.length) continue;
      const head = el("div", "library-group-head");
      const label = el("label");
      const all = el("input");
      all.type = "checkbox";
      all.dataset.librarySelectGroup = bucket;
      all.setAttribute("aria-label", `Seleccionar todo ${tracks[0].title}`);
      all.addEventListener("change", () => selectAll(all.checked, bucket));
      label.append(all, document.createTextNode(" Seleccionar todo"));
      head.append(el("h3", "", `${tracks[0].title} (${n(tracks.length)})`), label);
      box.append(head);
      const list = el("ul", "library-bucket");
      list.dataset.libraryBucket = bucket;
      for (const t of tracks) list.append(libraryItem(t));
      box.append(list);
    }
    paintSelection();
    paintButtons();
  }

  // The selection's count, the bulk actions (off with nothing ticked) and "Seleccionar todo" (checked when every
  // shown row is, mixed when some are).
  function paintSelection() {
    const boxes = [...document.querySelectorAll("#library-tracks [data-library-select]")];
    for (const b of boxes) b.checked = selected.has(b.dataset.librarySelect);
    const count = selected.size;
    $("library-selected").textContent = `${n(count)} ${count === 1 ? "seleccionado" : "seleccionados"}`;
    for (const b of document.querySelectorAll("[data-library-bulk]")) b.disabled = count === 0;
    const all = $("library-select-all");
    all.checked = boxes.length > 0 && count === boxes.length;
    all.indeterminate = count > 0 && count < boxes.length;
    all.disabled = boxes.length === 0;
    for (const g of document.querySelectorAll("[data-library-select-group]")) {
      const own = boxes.filter((b) => b.closest("[data-library-bucket]").dataset.libraryBucket === g.dataset.librarySelectGroup);
      const on = own.filter((b) => b.checked).length;
      g.checked = own.length > 0 && on === own.length;
      g.indeterminate = on > 0 && on < own.length;
    }
  }

  // Ticks or unticks the shown rows: every one, or only those of `bucket` (a group's own "Seleccionar todo").
  function selectAll(on, bucket) {
    for (const b of document.querySelectorAll("#library-tracks [data-library-select]")) {
      if (bucket && b.closest("[data-library-bucket]").dataset.libraryBucket !== bucket) continue;
      if (on) selected.add(b.dataset.librarySelect);
      else selected.delete(b.dataset.librarySelect);
    }
    paintSelection();
  }

  // One request for the whole selection, after a confirmation that says how many; the list, the counts and the
  // summary repaint from the answer.
  async function bulkAction(action) {
    const ids = [...document.querySelectorAll("#library-tracks [data-library-select]")].map((b) => b.dataset.librarySelect).filter((id) => selected.has(id));
    if (!ids.length || !window.confirm(BULK[action].ask(temas(ids.length)))) return;
    const r = await api.libraryBatch(action, ids);
    if (r.error) return;
    if (typeof playing === "string" && ids.some((id) => playing === `lib:${id}`)) stop();
    library = { tracks: r.tracks, summary: r.summary, minApproved: r.minApproved, error: r.error };
    selected.clear();
    ui.toast(`${BULK[action].done}: ${temas(r.changed)}`, "ok");
    paintLibrary();
  }

  async function loadLibrary() {
    try {
      library = await api.library();
    } catch (err) {
      $("library-note").textContent = `No se pudo leer la biblioteca: ${err.message}`;
      return;
    }
    paintLibrary();
  }

  async function decide(t, action) {
    const r = await api.libraryStatus(t.id, action);
    if (r.error) return;
    if (playing === `lib:${t.id}`) stop();
    ui.toast(`${{ approve: "Aprobado", discard: "Descartado", pending: "Pendiente de nuevo" }[action]}: ${t.id}`, "ok");
    await loadLibrary();
  }

  async function rateLibrary(t, rating) {
    const r = await api.rateLibrary(t.id, rating);
    if (r.error) return;
    t.rating = r.rating;
    paintLibrary();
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
  const composerText = (t) => (t.source === "library" ? `Biblioteca (grabado) · ${t.libraryId || "—"}` : t.source === "claude" ? `Claude · ${t.engine || "—"} · ${t.model || "—"}` : SOURCES.procedural);
  // Its replays from the repertoire (#333): how many and the last one.
  const replaysText = (t) => `${SOURCES.repertoire}: ${n(t.plays)} ${t.plays === 1 ? "vez" : "veces"} · última ${ui.clockTime(t.lastPlayedAt)}`;
  const originText = (t) => [t.block ? `Bloque ${t.block}` : null, t.round ? `pasada ${t.round}` : null].filter(Boolean).join(" · ") || "—";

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
    loadLibrary();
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
    for (const b of document.querySelectorAll("[data-library-filter]")) {
      b.addEventListener("click", () => {
        libraryFilter = b.dataset.libraryFilter;
        selected.clear();
        paintLibrary();
      });
    }
    $("library-select-all").addEventListener("change", (e) => selectAll(e.target.checked));
    for (const b of document.querySelectorAll("[data-library-bulk]")) b.addEventListener("click", () => bulkAction(b.dataset.libraryBulk));
    paintDemos();
  }

  window.FMListening = { init, load, stop, isPlaying: () => playing };
})();
