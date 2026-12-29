// Administración: the pages production and development share, grouped by what an admin tunes (#526): Inicio,
// Monitor, Al aire, Música (and Sala de escucha), Chat, Claude, the reports (Resumen, Costos, Registros, Seguridad,
// Pedidos sin cubrir) and Datos y retención. It reads the live state from the app and the history from FMAPI;
// nothing here emulates anything.
(function () {
  const ui = window.FMUI;
  // The quota split and reading's paces: Chat's YouTube card (#513), apart from Al aire's (#597).
  const QUOTA_SPLIT_KEYS = ["marginUnits", "messagesUnits", "activeSeconds", "quietSeconds", "emptySeconds"];
  const quotaSplit = (yt) => Object.fromEntries(QUOTA_SPLIT_KEYS.filter((k) => k in (yt || {})).map((k) => [k, yt[k]]));
  const api = window.FMAPI;
  const form = window.FMSettingsForm;
  const { $, el, n, usd } = ui;

  const DAYS = ["D", "L", "M", "M", "J", "V", "S"];
  const MODES = { autopilot: "autopiloto", off: "Claude apagado", normal: "normal" };
  const REASONS = { link: "links", manipulation: "manipulación", repeat: "repetidos", empty: "vacíos", blocked: "bloqueados", harm: "contra Estelita", abuse: "insultos o amenazas", sexual: "sexuales", screen: "saludos con artistas", overflow: "por exceso de mensajes" };
  const SEVERITY = { info: ["Información", "badge info"], warn: ["Aviso", "badge warn"], high: ["Alta", "badge danger"] };
  const CHAT_MAX = 400;
  const GROUP_VISITS = { greet_group: "Visita en grupo", crowd_greet: "Saludo a la tribuna" };
  const STRIKES = "harm,abuse,sexual,auto_block"; // each one is a strike; `moderation.strikesToBlock` in a day block the author
  const errorText = (err) => `No se pudo cargar: ${err.message}`;

  let app = null;
  let current = null; // the page on screen

  // ---- Inicio --------------------------------------------------------------------------------------------
  let securityToday = null; // { total }, or null when it could not be read
  // `tech`: the card's "Detalles técnicos" (#526). A card with them is not a link as a whole (a link holds nothing
  // interactive): its link goes under them.
  function healthCard(title, value, detail, tone, href, tech) {
    const card = el("div", "card");
    const head = el("div", "card-head");
    const badge = el("span", `badge ${tone || ""}`);
    badge.append(el("span", "dot"), document.createTextNode(value));
    head.append(el("h2", "", title), badge);
    card.append(head);
    if (detail) card.append(el("p", "muted", detail));
    if (tech) {
      card.append(ui.tech(tech));
      if (href) {
        const more = el("a", "", "Ver más");
        more.href = href;
        card.append(more);
      }
      return card;
    }
    if (!href) return card;
    const a = el("a", "card-link");
    a.href = href;
    a.append(card);
    return a;
  }
  const MODEL_NAMES = { haiku: "Haiku", sonnet: "Sonnet" };
  // The music on air (the kiosk's watchdog, controller/music-health.ts): playing, or silent since when, and the
  // last recovery with its time.
  // The restart steps (controller/music-health.ts, #414): the browser, then PulseAudio with it, then the whole radio.
  const RESTART_STEPS = { browser: "reinicio del navegador", audio: "reinicio del audio, el navegador y el stream", stack: "reinicio de toda la radio" };
  const RECOVERY_LABELS = { replay: "tema nuevo", restart: "reinicio del motor", reload: "recarga de la página", ...RESTART_STEPS };
  // What goes on air (#359): the level read from the stream's sink, and the last browser restart with its source.
  const ON_AIR_SILENT_DB = -70; // controller/music-health.ts: below it the air is fully silent, no waves either
  const RESTART_SOURCES = { page: "la escena dejó de sonar", on_air: "no salía sonido al aire" };
  const dbText = (db) => `${Math.round(db) < 0 ? "−" : ""}${Math.abs(Math.round(db))} dB`;
  function musicCard(m) {
    const recovery = m && m.lastRecovery ? `Última recuperación: ${ui.clockTime(m.lastRecovery.at)} · ${RECOVERY_LABELS[m.lastRecovery.stage] || m.lastRecovery.stage}.` : "Sin recuperaciones.";
    const air = m && m.onAir && typeof m.onAir.db === "number" ? m.onAir : null;
    const airLine = air ? `Al aire: ${dbText(air.db)} (${ui.clockTime(air.at)}).` : "Al aire: sin medición.";
    const restart = m && m.lastRestart ? `Último reinicio: ${ui.clockTime(m.lastRestart.at)} · ${RESTART_SOURCES[m.lastRestart.source] || m.lastRestart.source}${m.lastRestart.step ? ` · ${RESTART_STEPS[m.lastRestart.step] || m.lastRestart.step}` : ""}.` : "Sin reinicios.";
    // The kiosk's late notes (#370): only while there are any.
    const lateLine = m && m.lateNotes && m.lateNotes.perMinute > 0 ? ` Notas tarde: ${m.lateNotes.perMinute}/min.` : "";
    const last = `${airLine} ${restart} ${recovery}${lateLine}`;
    if (!m || m.state === "unknown") return healthCard("Música", "Sin datos", `La escena del stream todavía no informó su música. ${last}`, "warn", "#/monitor");
    if (m.state === "silent") return healthCard("Música", `En silencio desde ${ui.clockTime(m.since)}`, last, "danger", "#/seguridad");
    if (air && air.db < ON_AIR_SILENT_DB) return healthCard("Música", `Sin sonido al aire desde ${ui.clockTime(m.onAirSilentSince || air.at)}`, `La escena dice que suena, pero no sale sonido al stream. ${last}`, "danger", "#/seguridad");
    return healthCard("Música", "Sonando", last, "ok", "#/monitor");
  }
  // YouTube's quota (controller/youtube.ts, #357): the day's count against Google's limit, the reset (midnight in Los
  // Angeles) in Argentina time, a warning above 80 % and danger while YouTube refuses for quota.
  function quotaCard(yt) {
    const q = yt.quota;
    const pct = q.perDay > 0 ? Math.round((q.used / q.perDay) * 100) : 0;
    const used = `${n(q.used)} / ${n(q.perDay)} unidades (${pct} %)`;
    // The day's spend by share (#513): reading, the replies and the margin nobody spends.
    const sh = q.shares;
    const split = sh && sh.reading && sh.messages ? ` Lectura ${n(sh.reading.used)} / ${n(sh.reading.limit)} · respuestas ${n(sh.messages.used)} / ${n(sh.messages.limit)} · margen ${n(sh.margin)} sin tocar.` : "";
    if (yt.state === "quota-exhausted" && yt.lastError === "readingShareSpent") return healthCard("Cuota de YouTube", "Lectura sin cuota", `${used} · la lectura del chat gastó su parte hasta las ${ui.clockTime(q.resetAt)}; las respuestas siguen con la suya.${split}`, "warn", "#/monitor");
    if (yt.state === "quota-exhausted") return healthCard("Cuota de YouTube", "Sin cuota", `${used} · sin cuota hasta ${ui.clockTime(q.exhaustedUntil || q.resetAt)}; la radio sigue sonando.${split}`, "danger", "#/monitor");
    const over = q.used > q.perDay * 0.8;
    return healthCard("Cuota de YouTube", over ? "Casi sin cuota" : "Bien", `${used} · se renueva a las ${ui.clockTime(q.resetAt)}.${split}`, over ? "warn" : "ok", "#/monitor");
  }
  // How the chat is read (controller/youtube.ts status().reading, #513): the stream, near real time, or list polling
  // every N s and why. Counts and fixed words only; a warning while list polling is not by configuration.
  const READING_WHY = { quota: "por la cuota", "stream-failing": "el stream de YouTube falla y se vuelve a probar solo", configured: "como está configurado en el servidor", cheaper: "con este ritmo del chat cuesta menos que el stream" };
  // How the chat is (#513), which sets how often the list looks.
  const PACE_WORDS = { active: " El chat está votando.", quiet: " El chat está tranquilo.", empty: " No hay nadie mirando." };
  function readingCard(yt) {
    const r = yt.reading;
    const pace = PACE_WORDS[r.pace] || "";
    if (r.transport === "stream") return healthCard("Lectura del chat", "Por stream", `Por stream, casi en tiempo real.${pace}`, "ok", "#/monitor");
    const every = typeof r.everyMs === "number" && Number.isFinite(r.everyMs) && r.everyMs > 0 ? ` cada ${n(Math.round(r.everyMs / 1000))} s` : "";
    let detail = `Por lista${every}.`;
    if (r.reason === "quota") detail = `Por lista${every} por la cuota: el stream vuelve cuando entre (se renueva a las ${ui.clockTime(yt.quota.resetAt)}).`;
    else if (r.reason === "stream-failing") detail = `Por lista${every}: ${READING_WHY["stream-failing"]}.`;
    else if (r.reason === "configured") detail = `Por lista${every}, ${READING_WHY.configured}.`;
    else if (r.reason === "cheaper") detail = `Por lista${every}: ${READING_WHY.cheaper}.`;
    detail += pace;
    // The variable is for whoever runs the server: only inside the collapsed "Detalles técnicos".
    const tech = r.reason === "configured" ? "FM_YOUTUBE_TRANSPORT=list" : null;
    const fine = r.reason === "configured" || r.reason === "cheaper";
    return healthCard("Lectura del chat", "Por lista", detail, fine ? "ok" : "warn", "#/monitor", tech);
  }
  // The public site's feed (#331): counts only. Off without its settings; retrying while the site does not answer.
  function feedCard(f) {
    if (!f) return healthCard("Sitio público", "Apagado", "Falta su configuración en el servidor: la radio no manda nada al sitio.", "", null, "Sin FM_SITE_INGEST_URL o FM_PUBLIC_FEED_TOKEN.");
    const d = f.dropped;
    const detail = `${n(f.sent)} mensajes enviados · ${n(f.failed)} envíos fallidos · descartados: ${n(d.invalid)} fuera de la lista permitida, ${n(d.overflow + d.stale)} viejos o de más, ${n(d.refused)} rechazados por el sitio.`;
    if (f.retryMs > 0) return healthCard("Sitio público", "Reintentando", `${detail} Próximo intento en ${Math.round(f.retryMs / 1000)} s; la radio sigue igual.`, "warn");
    return healthCard("Sitio público", "Enviando", detail, d.invalid || f.errors ? "warn" : "ok");
  }
  // A long silence with viewers (controller/youtube.ts, #395): the chat id was re-resolved; counts only.
  function silentChatCard(w) {
    const viewers = Number(w.viewers) || 0;
    const id = w.replaced ? "El id del chat cambió y ya se lee el nuevo." : "El id del chat era el mismo: revisá el chat en YouTube.";
    return healthCard("Chat de YouTube sin mensajes", `${w.silentMinutes} min sin mensajes`, `${n(viewers)} ${viewers === 1 ? "espectador" : "espectadores"} mirando desde ${ui.clockTime(w.at)}. ${id}`, "warn", "#/monitor");
  }
  // The broadcast recovery (controller/youtube.ts, #412): YouTube ended the broadcast with the stream still pushing.
  // Ids only, never a stream key, title or description.
  function broadcastRecoveryCard(r) {
    const at = ui.clockTime(r.at);
    if (r.outcome === "created") {
      const how = r.restarted ? " El auto-inicio no arrancó solo: se reconectó el stream (y el navegador)." : " Arrancó sola con el auto-inicio.";
      return healthCard("Transmisión de YouTube", "Recreada", `YouTube terminó ${r.previousId}; a las ${at} se creó ${r.newId} con el mismo título, descripción y privacidad.${how}`, "warn", "#/seguridad");
    }
    if (r.outcome === "refused") return healthCard("Transmisión de YouTube", "No recreada", `YouTube terminó ${r.previousId} (${at}) y ya se había creado una en la última hora: se vuelve a probar pasada la hora. Si no vuelve, creala a mano en YouTube Studio.`, "danger", "#/seguridad");
    return healthCard("Transmisión de YouTube", "Falló", `A las ${at} se intentó reemplazar ${r.previousId}${r.newId ? ` con ${r.newId}` : ""} y no se completó: revisala en YouTube Studio.`, "danger", "#/seguridad");
  }
  // The deploy (infra/deploy.sh, 5 minutes after each run ends, #584): the commit on air and its title, when it went out, the last
  // run's result and the pin. Only from a valid status file; every text through healthCard's textContent.
  const DEPLOY_RESULTS = {
    deployed: ["Desplegado", "ok"],
    unchanged: ["Sin cambios", "ok"],
    rolled_back: ["Revertido", "danger"],
    held: ["Retenido", "warn"],
  };
  function deployCard(d) {
    const [label, tone] = DEPLOY_RESULTS[d.result] || ["—", ""];
    const parts = [`Al aire: ${d.commit}${d.title ? ` · ${d.title}` : ""}.`];
    parts.push(d.deployedAt ? `Desplegado ${ui.dateTime(Date.parse(d.deployedAt))}.` : "Puesto a mano, sin despliegue automático todavía.");
    if (d.refused) parts.push(`${d.refused} no pasó la prueba al aire: se volvió a ${d.commit} y no se reintenta hasta que main cambie.`);
    if (d.result === "held") parts.push(d.hold ? `Fijado en ${d.hold}: no se despliega main hasta soltarlo.` : "Fijado a mano: no se despliega main hasta soltarlo.");
    parts.push(`Revisado ${ui.dateTime(Date.parse(d.checkedAt))}.`);
    return healthCard("Despliegue", label, parts.join(" "), tone, d.result === "rolled_back" ? "#/seguridad" : null, "infra/deploy.sh revisa main 5 minutos después de cada revisión (fm-deploy.timer). Fijar, soltar y volver atrás a mano: infra/README.md, \"Deploys\".");
  }
  // "Qué música suena" (#569, controller musicSource): what plays now and, when it composes against "Temas ya
  // creados", why. Every text from these fixed labels or the title on air, through textContent.
  const SOURCE_NAMES = { library: "Temas ya creados", live: "Compuesta en tiempo real" };
  const PLAYING_NAMES = { library: "Tema ya creado", composed: "Compuesta en tiempo real" };
  const SOURCE_REASONS = { no_approved: "No hay temas aprobados", files_missing: "Faltan los archivos de los temas", library_error: "La biblioteca no se pudo leer" };
  const sourceReason = (m) => (m && m.reason ? `Se compone en tiempo real: ${SOURCE_REASONS[m.reason] || m.reason}.` : "");
  function renderMusicSource() {
    const m = app.state.health && app.state.health.musicSource;
    $("music-source-now").textContent = m ? `Ahora suena: ${PLAYING_NAMES[m.playing] || m.playing} · ${m.title}` : "Ahora suena: sin datos todavía.";
    const reason = $("music-source-reason");
    reason.textContent = sourceReason(m);
    reason.hidden = !reason.textContent;
  }
  function renderHome() {
    const s = app.state;
    if (!s.settings) return;
    const box = $("home-cards");
    box.classList.add("health");
    const cards = [];
    // The emergency door (FM_ALLOW_LOCAL_UNTIL): first, while it is open.
    const door = s.localDoor;
    if (door && door.until > Date.now()) cards.push(healthCard("Puerta local de emergencia", `Abierta hasta ${ui.dateTime(door.until)}`, "Cualquier proceso de la VM entra sin Cloudflare Access hasta esa hora. Cerrala cuando termines.", "danger", "#/seguridad", "Se cierra sacando FM_ALLOW_LOCAL_UNTIL del servidor."));
    const h = s.health || { sceneConnected: false, chat: { source: "none", connected: false } };
    cards.push(healthCard("Transmisión", h.sceneConnected ? "Escena conectada" : "Sin escena", h.sceneConnected ? "La escena recibe las decisiones de Claude." : "Ningún navegador con la escena está conectado al controlador.", h.sceneConnected ? "ok" : "danger", "#/monitor"));
    cards.push(musicCard(h.music));
    // Composing against "Temas ya creados" (#569): the reason, as a line of its own.
    if (h.musicSource && h.musicSource.reason) cards.push(healthCard("Qué música suena", "Compuesta en tiempo real", sourceReason(h.musicSource), "warn", "#/musica"));
    // The library's sync (#596): storage the radio cannot reach; it keeps playing what is on its disk. Counts only.
    const sync = h.librarySync;
    if (sync && sync.storage === "unreachable") cards.push(healthCard("Biblioteca", "Sin acceso al almacenamiento", `Suenan los temas que ya están en la máquina (${sync.verified}); faltan ${sync.missing} por traer.`, "warn", "#/musica"));
    const chatSource = { youtube: "YouTube", simulated: "chat emulado", none: "sin chat" }[h.chat.source] || h.chat.source;
    cards.push(healthCard("Chat de YouTube", h.chat.connected ? "Conectado" : "Desconectado", `Fuente: ${chatSource}.`, h.chat.connected ? "ok" : "warn", "#/monitor"));
    if (s.youtube && s.youtube.quota) cards.push(quotaCard(s.youtube));
    if (s.youtube && s.youtube.reading && s.youtube.quota) cards.push(readingCard(s.youtube));
    if (s.youtube && s.youtube.chatWarning) cards.push(silentChatCard(s.youtube.chatWarning));
    if (s.youtube && s.youtube.broadcastRecovery) cards.push(broadcastRecoveryCard(s.youtube.broadcastRecovery));
    const b = s.brain;
    const schedule = s.settings.brain.schedule.enabled ? "Con horario." : "Sin horario: prendido todo el día.";
    cards.push(healthCard("Claude", b && b.on ? "Prendido" : "Apagado", `${app.brainLine(b)}. ${schedule}`, b && b.on ? "ok" : "warn", "#/claude"));
    const mode = (s.sceneState && s.sceneState.mode) || (s.lastReport && s.lastReport.mode) || "normal";
    cards.push(healthCard("Autopiloto", mode === "autopilot" ? "Activo" : "No", mode === "autopilot" ? "Claude no respondió: Estelita de siesta y la música según la hora." : "Las pasadas llegan bien.", mode === "autopilot" ? "warn" : "ok"));
    const sec = securityToday;
    cards.push(healthCard("Alertas de seguridad hoy", sec ? n(sec.total) : "—", "Gravedad alta, desde la medianoche.", sec && sec.total ? "danger" : sec ? "ok" : "", "#/seguridad"));
    const t = s.usage && s.usage.today;
    if (t) {
      const read = t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens;
      cards.push(healthCard("Consumo hoy", `${n(t.brainCalls)} pasadas`, `${n(read)} tokens leídos · ${n(t.outputTokens)} escritos · equivale a ${usd(t.costUsd)}.`, "info", "#/costos"));
    }
    // The composer model and what a track cost today on average (today's composer calls).
    const music = s.settings.music;
    if (music) {
      const c = s.usage && s.usage.composerToday;
      const tracks = (c && c.tracks) || 0;
      const detail = tracks ? `${usd(c.costUsd / tracks)} por tema en promedio · ${n(tracks)} ${tracks === 1 ? "tema compuesto" : "temas compuestos"} hoy.` : "— por tema: Claude no compuso temas hoy.";
      cards.push(healthCard("Música hoy", MODEL_NAMES[music.model] || music.model, detail, "info", "#/musica"));
    }
    const v = s.visits;
    if (v) cards.push(healthCard("Visitas", v.now ? GROUP_VISITS[v.now.kind] || `${v.now.name} en la playa` : "Nadie", v.waiting.length ? `${v.waiting.length} esperando en la fila.` : "Nadie en la fila.", v.now ? "info" : ""));
    cards.push(healthCard("Próxima pasada", s.running ? "Decidiendo…" : ui.countdown(s.nextAt - Date.now()), [app.blockLine(s.block), s.lastReport && s.lastReport.round ? `Última: pasada ${s.lastReport.round}.` : "Todavía no hubo pasadas."].filter(Boolean).join(" · "), "", "#/registros"));
    if ("publicFeed" in h) cards.push(feedCard(h.publicFeed));
    if (s.deploy) cards.push(deployCard(s.deploy));
    const db = s.storage;
    if (db) cards.push(healthCard("Base de datos", db.over ? "Pasó el aviso" : "Bien", `${ui.megabytes(db.bytes)} de ${n(db.warnMb)} MB de aviso · ${db.lastBackup ? `copia ${ui.dateTime(db.lastBackup.at)}` : "sin copia todavía"}.`, db.over ? "warn" : "ok", "#/datos"));

    box.replaceChildren(...cards);
    $("home-updated").textContent = `Actualizado ${ui.clockTime(Date.now(), true)}`;
  }
  // ---- the on-air frame (#392) ---------------------------------------------------------------------------
  // Monitor and Inicio's preview show what goes on air: the JPEG fm-stream's ffmpeg writes of what it encodes, served
  // by the control center. Its state comes from /api/monitor/frame-status, polled every 2 s only while one of them is
  // on screen; the image reloads only when the frame changed. A frame that stopped is "Sin señal", never live.
  const FRAME_POLL_MS = 2_000;
  const FRAME_ANSWER_MS = 10_000; // no answer from the control center for this long: no signal, whatever came last
  const NO_SIGNAL = { state: "no-signal", ageMs: null, at: null };
  let frameStatus = null;
  let framePoll = null;
  let frameAnsweredAt = 0;
  let previewView = null;
  const monitorView = () => ({ box: $("monitor-onair"), img: $("monitor-frame"), pill: $("monitor-frame-pill"), note: $("monitor-no-signal"), unconfigured: $("monitor-unconfigured") });
  function renderOnAir(v, s) {
    const shown = s.state === "live" || s.state === "stale";
    const unconfigured = s.state === "unconfigured";
    if (shown && s.at && v.img.dataset.at !== String(s.at)) {
      v.img.dataset.at = String(s.at);
      v.img.setAttribute("src", `/api/monitor/frame?t=${encodeURIComponent(s.at)}`);
    }
    if (unconfigured && v.img.hasAttribute("src")) {
      v.img.removeAttribute("src");
      delete v.img.dataset.at;
    }
    v.img.hidden = unconfigured || !v.img.hasAttribute("src");
    v.unconfigured.hidden = !unconfigured;
    v.box.classList.toggle("no-signal", s.state === "no-signal");
    v.note.hidden = s.state !== "no-signal";
    v.pill.hidden = !shown;
    v.pill.className = `onair-pill ${shown ? s.state : ""}`.trim();
    const ago = `hace ${Math.max(0, Math.round((s.ageMs || 0) / 1000))} s`;
    v.pill.textContent = s.state === "live" ? `En vivo · ${ago}` : s.state === "stale" ? `Imagen atrasada · ${ago}` : "";
  }
  function renderFrames() {
    if (!frameStatus) return;
    renderOnAir(monitorView(), frameStatus);
    if (previewView) renderOnAir(previewView, frameStatus);
  }
  async function pollFrame() {
    let s = null;
    try {
      const res = await fetch("/api/monitor/frame-status", { headers: { accept: "application/json" }, cache: "no-store" });
      s = res.ok ? await res.json() : null;
    } catch {
      s = null;
    }
    if (!framePoll) return; // the page was left while it was asked
    frameAnsweredAt = Date.now();
    // The control center cannot say how the frame is: shown as no signal, never as live.
    frameStatus = s && ["live", "stale", "no-signal", "unconfigured"].includes(s.state) ? s : NO_SIGNAL;
    renderFrames();
  }
  function syncFramePoll() {
    const wanted = current === "monitor" || (current === "inicio" && previewOn);
    if (wanted && !framePoll) {
      frameAnsweredAt = Date.now();
      framePoll = setInterval(() => {
        // A status request that hangs never leaves an old "En vivo" on screen.
        if (Date.now() - frameAnsweredAt > FRAME_ANSWER_MS) {
          frameStatus = NO_SIGNAL;
          renderFrames();
        }
        pollFrame();
      }, FRAME_POLL_MS);
      pollFrame();
    } else if (!wanted && framePoll) {
      clearInterval(framePoll);
      framePoll = null;
      // What it showed is old by the time it comes back: nothing is shown as live until the next answer.
      frameStatus = null;
      monitorView().pill.hidden = true;
    }
  }

  // The optional preview of what goes on air: off until asked.
  let previewOn = false;
  function renderPreview() {
    const box = $("home-preview");
    const head = el("div", "card-head");
    head.append(el("h2", "", "Vista previa"));
    head.append(ui.button(previewOn ? "Ocultar" : "Mostrar", () => {
      previewOn = !previewOn;
      renderPreview();
      syncFramePoll();
    }, { className: "btn sm" }));
    if (!previewOn) {
      previewView = null;
      box.replaceChildren(head, el("p", "muted", "Una miniatura de lo que sale al aire. Tocá Mostrar, o abrí el Monitor."));
      return;
    }
    const a = el("a", "preview");
    a.href = "#/monitor";
    a.title = "Abrir el Monitor";
    const img = el("img");
    img.alt = "Lo que sale al aire";
    img.hidden = true;
    const pill = el("span", "onair-pill");
    pill.hidden = true;
    const note = el("p", "no-signal-note", "Sin señal");
    note.hidden = true;
    const unconfigured = el("p", "no-scene", "La imagen de lo que sale al aire existe solo en la VM o en casa.");
    unconfigured.hidden = true;
    a.append(img, pill, note, unconfigured, el("span", "", "Abrir Monitor"));
    previewView = { box: a, img, pill, note, unconfigured };
    box.replaceChildren(head, a);
    renderFrames();
  }
  async function loadSecurityToday() {
    const t = ui.today();
    const page = await api.security({ from: t, to: t, severity: "high", pageSize: 1 }).catch(() => null);
    securityToday = page ? { total: page.total } : null;
    const badge = $("nav-security");
    badge.hidden = !(securityToday && securityToday.total);
    if (!badge.hidden) badge.textContent = n(securityToday.total);
  }

  // ---- Monitor -------------------------------------------------------------------------------------------
  const seen = new Set();
  function chatLine(m) {
    const li = el("li", m.bot ? "bot" : "");
    const name = m.author; // `bot` comes from the radio's channel plus the prefix, never the name; the owner's own lines show as theirs
    const avatar = el("span", "avatar", name.replace("@", "").slice(0, 1).toUpperCase());
    avatar.style.background = m.bot ? "#2f8a7e" : ui.color(name);
    const line = el("span", "line");
    line.append(el("span", "who-name", name), document.createTextNode(m.text));
    li.append(avatar, line);
    return li;
  }
  // Appends to a chat list and follows the bottom only if the reader was already there.
  function appendChat(list, m) {
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.append(chatLine(m));
    while (list.children.length > CHAT_MAX) list.firstElementChild.remove();
    if (atBottom) list.scrollTop = list.scrollHeight;
  }
  function addChat(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    appendChat($("monitor-chat"), m);
  }
  // Monitor's chat is read aloud only when asked: with a crowd a live region never stops talking. The choice is
  // remembered in this browser; the first visit is off.
  const CHAT_SPEAK_KEY = "fm.monitorChatSpeak";
  function setChatSpeak(on, save = true) {
    $("monitor-chat-speak").setAttribute("aria-pressed", String(on));
    if (on) $("monitor-chat").setAttribute("aria-live", "polite");
    else $("monitor-chat").removeAttribute("aria-live");
    if (!save) return;
    try {
      localStorage.setItem(CHAT_SPEAK_KEY, String(on));
    } catch {
      // Storage blocked: the choice just won't be remembered.
    }
  }
  function savedChatSpeak() {
    try {
      return localStorage.getItem(CHAT_SPEAK_KEY) === "true";
    } catch {
      return false;
    }
  }
  function renderMonitorInfo() {
    const s = app.state;
    $("monitor-status").textContent = s.running ? "· Claude está decidiendo…" : `· próxima pasada en ${ui.countdown(s.nextAt - Date.now())}`;
    const r = s.lastReport;
    const box = $("monitor-round");
    if (!r) {
      box.replaceChildren(el("p", "muted", "Todavía no hubo pasadas."));
      return;
    }
    const rec = toRecordLike(r);
    const kv = el("dl", "kv");
    for (const [k, v] of [
      ["Pasada", rec.round || "salteada"],
      ["Hora", ui.clockTime(rec.at, true)],
      ["Mensajes / válidos / filtrados", `${n(rec.messages)} / ${n(rec.valid)} / ${n(rec.filtered)}`],
      ["Claude tardó", ui.seconds(rec.brainMs)],
      ["Resultado", outcome(rec)],
    ]) kv.append(el("dt", "", k), el("dd", "", String(v)));
    box.replaceChildren(kv);
  }
  const toRecordLike = (r) => ({
    at: r.at, round: r.round, skipped: r.skipped, mode: r.mode, errors: r.errors || [], brainMs: r.brainMs,
    messages: r.accepted.length + r.dropped.length + r.greetings.length, valid: r.accepted.length, filtered: r.dropped.length,
    screen: r.decision ? r.decision.screen : null,
  });

  // ---- Claude --------------------------------------------------------------------------------------------
  let draftWindows = [];
  function windowRow(w, i) {
    const li = el("li");
    const days = el("div", "days");
    DAYS.forEach((label, d) => {
      const b = ui.button(label, () => {
        const set = new Set(w.days);
        if (set.has(d)) set.delete(d);
        else set.add(d);
        w.days = [...set].sort();
        b.setAttribute("aria-pressed", String(set.has(d)));
        form.changed("schedule");
      }, { className: "btn sm", title: ui.DAY_NAMES[d] });
      b.setAttribute("aria-pressed", String(w.days.includes(d)));
      b.setAttribute("aria-label", ui.DAY_NAMES[d]);
      days.append(b);
    });
    const from = el("input", "input");
    from.type = "time";
    from.value = w.from;
    from.setAttribute("aria-label", "Desde");
    from.addEventListener("change", () => (w.from = from.value));
    const to = el("input", "input");
    to.value = w.to;
    to.setAttribute("aria-label", "Hasta (HH:MM o 24:00)");
    to.addEventListener("change", () => (w.to = to.value.trim()));
    const remove = ui.button("Quitar", () => {
      draftWindows.splice(i, 1);
      renderWindows();
      form.changed("schedule");
    }, { className: "btn sm ghost" });
    li.append(days, el("span", "muted", "de"), from, el("span", "muted", "a"), to, remove);
    return li;
  }
  function renderWindows() {
    const list = $("windows");
    list.replaceChildren(...draftWindows.map(windowRow));
    if (!draftWindows.length) list.append(el("li", "muted", "Sin franjas: con el horario activado, Claude no se prendería nunca."));
  }
  // The settings cards (#527): each one shows what is saved unless it has changes of its own (simulator/settings-form.js).
  const SETTINGS_CARDS = ["source", "schedule", "blocks", "announcements", "replies", "youtube", "screen", "moderation", "music", "audio", "autopilot", "mix", "tuning", "estelita"];
  function renderSettings() {
    const { settings: s, brain } = app.state;
    const sw = $("brain-enabled");
    sw.setAttribute("aria-checked", String(s.brain.enabled));
    sw.querySelector(".label").textContent = s.brain.enabled ? "Claude prendido" : "Claude apagado";
    $("brain-now").textContent = `Ahora: ${app.brainLine(brain)}`;
    $("override-clear").disabled = !s.brain.override;
    renderBlocks(s.blocks);
    renderVote(s.vote, s.library);
    renderBlocked(s.moderation);
    renderBlockNotes();
    for (const id of SETTINGS_CARDS) form.refresh(id);
    showYouTubeSplit();
  }
  // Volumen (#529, settings.json's `mix`): the music and effects volumes in dB, sent to the scene live.
  const mixFields = () => [...document.querySelectorAll("[data-mix]")];
  const mixDbText = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} dB`;
  const showMix = (f) => ($(`${f.id}-value`).textContent = mixDbText(Number(f.value)));
  // Claude › Ajustes finos (#529, settings.json's `tuning`): the rare-case knobs, read on each pass.
  const tuningFields = () => [...document.querySelectorAll("[data-tuning]")];
  // Piloto automático (#529, settings.json's `autopilot`, scene/autopilot.js): what the scene plays on its own, the
  // genres and vibe per hour range and the waves per time of day. Only the catalog's genres, never a style.
  const AUTOPILOT_SLOTS_MAX = 12;
  const WAVE_PERIODS = ["dawn", "day", "dusk", "night"];
  let draftSlots = [];
  const copyTable = (t) => JSON.parse(JSON.stringify(t));
  const showWaves = (period) => ($(`admin-autopilot-waves-${period}-value`).textContent = `${Math.round(Number($(`admin-autopilot-waves-${period}`).value) * 100)}%`);
  function catalogSelect(label, options, value, onChange) {
    const select = el("select", "select");
    select.setAttribute("aria-label", label);
    for (const [v, text] of options) {
      const o = el("option", "", text);
      o.value = v;
      select.append(o);
    }
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  }
  function slotRow(slot, i) {
    const cat = (app.state.config && app.state.config.catalog) || { genres: [], genreLabels: {}, vibes: [], vibeLabels: {} };
    const li = el("li");
    li.dataset.slot = String(i);
    const time = (label, key) => {
      const input = el("input", "input");
      input.value = slot[key];
      input.setAttribute("aria-label", label);
      input.setAttribute("inputmode", "numeric");
      input.maxLength = 5;
      // On every keystroke, so the card's "Guardar" follows the draft (#527) before the field loses focus.
      for (const type of ["input", "change"]) input.addEventListener(type, () => (slot[key] = input.value.trim()));
      return input;
    };
    const genre = (n) =>
      catalogSelect(`Género ${n + 1}`, [...(n ? [["", "—"]] : []), ...cat.genres.map((g) => [g, cat.genreLabels[g] || g])], slot.genres[n] || "", (v) => {
        const list = [0, 1, 2].map((k) => (k === n ? v : slot.genres[k] || "")).filter(Boolean);
        slot.genres = list;
      });
    const vibe = catalogSelect("Onda", cat.vibes.map((v) => [v, cat.vibeLabels[v] || v]), slot.vibe, (v) => (slot.vibe = v));
    const remove = ui.button("Quitar", () => {
      draftSlots.splice(i, 1);
      renderSlots();
    }, { className: "btn sm ghost" });
    remove.disabled = draftSlots.length <= 1;
    li.append(el("span", "muted", "de"), time("Desde (HH:MM)", "from"), el("span", "muted", "a"), time("Hasta (HH:MM o 24:00)", "to"), genre(0), genre(1), genre(2), vibe, remove);
    return li;
  }
  function renderSlots() {
    $("admin-autopilot-slots").replaceChildren(...draftSlots.map(slotRow));
    $("admin-autopilot-add").disabled = draftSlots.length >= AUTOPILOT_SLOTS_MAX;
    form.changed("autopilot"); // adding or removing a row is a change its fields do not tell
  }
  // "Agregar franja": a row that saves as it is. The table's first gap when it has one (rows whose times do not read
  // yet left out), else the second half of the last slot, which then ends where the new row starts.
  const DAY_MINUTES = 1440;
  const minuteOf = (t) => (t === "24:00" ? DAY_MINUTES : /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
  const timeOf = (m) => `${String(Math.floor((m % DAY_MINUTES) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  function newSlot(slots) {
    const timed = slots.map((x) => [minuteOf(x.from), minuteOf(x.to), x]).filter(([a, b]) => a !== null && b !== null && a % DAY_MINUTES !== b % DAY_MINUTES);
    if (!timed.length) return { from: "00:00", to: "24:00" };
    const cover = new Array(DAY_MINUTES).fill(false);
    for (const [a, b] of timed) for (let k = 0, n = b > a ? b - a : b + DAY_MINUTES - a; k < n; k++) cover[(a + k) % DAY_MINUTES] = true;
    const start = cover.findIndex((c, i) => !c && cover[(i + DAY_MINUTES - 1) % DAY_MINUTES]);
    if (start >= 0) {
      let end = start;
      while (!cover[end % DAY_MINUTES] && end < start + DAY_MINUTES) end++;
      return { from: timeOf(start), to: timeOf(end) };
    }
    const [a, b, last] = timed[timed.length - 1];
    const length = b > a ? b - a : b + DAY_MINUTES - a;
    if (length < 2) return { from: last.to, to: last.to }; // a one-minute slot cannot split: saving says why
    const mid = timeOf(a + Math.floor(length / 2));
    const to = last.to;
    last.to = mid;
    return { from: mid, to };
  }
  function setupAutopilot() {
    for (const period of WAVE_PERIODS) $(`admin-autopilot-waves-${period}`).addEventListener("input", () => showWaves(period));
    for (const f of mixFields()) f.addEventListener("input", () => showMix(f));
    $("admin-autopilot-add").addEventListener("click", () => {
      draftSlots.push({ ...newSlot(draftSlots), genres: [((app.state.config && app.state.config.catalog && app.state.config.catalog.genres) || ["lofi"])[0]], vibe: "chill" });
      renderSlots();
    });
  }
  // Chat › Respuestas del bot (#528, settings.json's `replies`): the template replies and the crowd cut-off, saved
  // with the replies a day by the card's one "Guardar" (#527). A refusal ("replies.held: missing {pedido}") shows
  // next to its field.
  const replyFields = () => [...document.querySelectorAll("[data-reply-text]")].map((node) => ({ key: node.dataset.replyText, node, trim: true }));
  function showReplyErrors(error) {
    for (const p of document.querySelectorAll("#replies-card .field-error")) p.textContent = "";
    for (const part of String(error || "").split("; ")) {
      const m = /^replies\.(\w+): (.*)$/.exec(part);
      const box = m && $(`reply-${m[1]}-error`);
      if (box) box.textContent = box.textContent ? `${box.textContent}; ${m[2]}` : m[2];
    }
  }
  // The card's values, flat: the replies a day, each text and the crowd cut-off.
  function repliesValues(s) {
    const replies = s.replies || {};
    return { repliesPerDay: s.rounds.repliesPerDay, ...Object.fromEntries(replyFields().map((f) => [f.key, replies[f.key] ?? ""])), crowdFrom: replies.crowdFrom ?? null };
  }
  async function saveReplies(v) {
    const replies = { ...Object.fromEntries(replyFields().map((f) => [f.key, v[f.key]])), crowdFrom: v.crowdFrom };
    const res = await api.settings({ rounds: { repliesPerDay: v.repliesPerDay }, replies });
    showReplyErrors(res && res.error);
    return Boolean(res && res.settings);
  }
  // Calidad de audio (#428, settings.json's `audio`): what the music costs the stream browser's audio thread, and the
  // render load the kiosk measured with it (controller/music-health.ts `render`), next to it.
  const audioFields = () => [...document.querySelectorAll("[data-audio]")].map((node) => ({ key: node.dataset.audio, node, type: node.dataset.number !== undefined ? "number" : undefined }));
  const share = (x) => `${Math.round(x * 100)} %`;
  // The line next to the setting: the load the kiosk measured, and its clock when it falls behind.
  function audioLoadText(m) {
    const r = m && m.render;
    if (!r) return "Carga del audio: la escena del stream todavía no informó.";
    const load = typeof r.load === "number" ? `Carga del audio: ${share(r.load)} del tiempo real con esta calidad${r.load >= 0.7 ? ", cerca del límite: si se corta el sonido, bajá la calidad" : ""}.` : "Carga del audio: midiendo con esta calidad…";
    const lag = r.behind ? ` El audio no llega a tiempo (su reloj va al ${share(r.clockRatio ?? 0)}).` : "";
    return `${load}${lag} Último informe a las ${ui.clockTime(r.at)}.`;
  }
  function renderAudioLoad() {
    $("admin-audio-load").textContent = audioLoadText(app.state.health && app.state.health.music);
  }
  // Claude › Música: the creative controls, the composer model and the repertoire (settings.json's `music`).
  const MUSIC_SLIDERS = ["creativity", "repetition", "complexity", "surprises"];
  // The composer's numbers (#529): track length, its wait, the hourly cap and the chat window.
  const MUSIC_NUMBERS = ["trackMinutes", "composerTimeoutSeconds", "maxCompositionsPerHour", "chatWindowMinutes"];
  // Their factory values (controller/music-settings.ts MUSIC_DEFAULTS), shown when an older section lacks them.
  const MUSIC_KNOB_DEFAULTS = { surprises: 0.35, trackMinutes: 5, composerTimeoutSeconds: 60, maxCompositionsPerHour: 20, claudeOnlyWithChat: true, chatWindowMinutes: 15 };
  const showChatWindow = () => ($("admin-music-chatWindowMinutes").disabled = !$("admin-music-claudeOnlyWithChat").checked);
  const showMusicValue = (key) => ($(`admin-music-${key}-value`).textContent = `${Math.round(Number($(`admin-music-${key}`).value) * 100)}%`);
  // The repertoire (#333): replays of well-rated stored tracks; the share only matters in "share" mode.
  const REPERTOIRE_FIELDS = [["admin-music-repertoire-share", "share"], ["admin-music-repertoire-min-rating", "minRating"], ["admin-music-repertoire-window", "windowHours"]];
  const showRepertoireShare = () => ($("admin-music-repertoire-share").disabled = $("admin-music-repertoire-mode").value !== "share");
  // The card's values, flat: the creative controls, the composer's numbers and its chat switch (#529), the model and
  // the repertoire's (`repertoireMode` for its mode).
  function musicValues(music) {
    // An older section without the repertoire: its factory values (the controller's defaults, their one source).
    const rep = music.repertoire || (app.state.settingsDefaults && app.state.settingsDefaults.music.repertoire) || {};
    return { ...Object.fromEntries([...MUSIC_SLIDERS, ...MUSIC_NUMBERS].map((key) => [key, music[key] ?? MUSIC_KNOB_DEFAULTS[key]])), claudeOnlyWithChat: music.claudeOnlyWithChat ?? MUSIC_KNOB_DEFAULTS.claudeOnlyWithChat, model: music.model, repertoireMode: rep.mode, ...Object.fromEntries(REPERTOIRE_FIELDS.map(([, key]) => [key, rep[key]])) };
  }
  const musicPatch = (v) => ({ ...Object.fromEntries([...MUSIC_SLIDERS, ...MUSIC_NUMBERS].map((key) => [key, v[key]])), claudeOnlyWithChat: v.claudeOnlyWithChat, model: v.model, repertoire: { mode: v.repertoireMode, ...Object.fromEntries(REPERTOIRE_FIELDS.map(([, key]) => [key, v[key]])) } });
  const musicFields = () => [
    ...MUSIC_SLIDERS.map((key) => ({ key, node: $(`admin-music-${key}`), label: (v) => `${Math.round(v * 100)}%` })),
    ...MUSIC_NUMBERS.map((key) => ({ key, node: $(`admin-music-${key}`) })),
    { key: "claudeOnlyWithChat", node: $("admin-music-claudeOnlyWithChat") },
    { key: "model", node: $("admin-music-model") },
    { key: "repertoireMode", node: $("admin-music-repertoire-mode") },
    ...REPERTOIRE_FIELDS.map(([id, key]) => ({ key, node: $(id) })),
  ];
  // Each block lasts moderation.blockDays (#528; 30 at most, as handles are kept 30 days at most): the days left, and a
  // renewal the admin confirms. A block happens on its own at moderation.strikesToBlock strikes in a day.
  const BLOCK_DAYS = 30;
  const blockDays = () => app.state.settings?.moderation?.blockDays ?? BLOCK_DAYS;
  const strikesToBlock = () => app.state.settings?.moderation?.strikesToBlock ?? 3;
  const ORDINALS = ["primera", "segunda", "tercera", "cuarta", "quinta", "sexta", "séptima", "octava", "novena", "décima"];
  const atStrike = () => (strikesToBlock() === 1 ? "a la primera advertencia del día" : `a la ${ORDINALS[strikesToBlock() - 1] ?? `${strikesToBlock()}ª`} advertencia del día`);
  const channelNames = new Map(); // channel id → the handle seen with it (in memory only, for the blocked channels table)
  const daysLeft = (at) => Math.max(0, Math.ceil(blockDays() - (Date.now() - (at ?? Date.now())) / 86_400_000));
  const daysText = (d) => `${n(d)} ${d === 1 ? "día" : "días"}`;
  const renewLabel = () => `Renovar ${daysText(blockDays())}`;
  // The Moderación card's values (#528's rules included); the names blocked the older way are only listed and removed.
  const moderationValues = (m) => ({ blockedWords: m.blockedWords, strikesToBlock: m.strikesToBlock ?? 3, blockDays: m.blockDays ?? BLOCK_DAYS });
  // The notes follow the saved rules; the fields themselves are the Moderación card's (#527).
  function renderBlockNotes() {
    $("blocked-authors-note").textContent = `Cada bloqueo dura ${daysText(blockDays())} y después se borra solo, salvo que lo renueves.`;
    $("blocked-channels-note").textContent = `Un canal bloqueado sigue afuera aunque cambie de nombre. Se bloquea solo ${atStrike()}, o desde la tabla de advertencias. También dura ${daysText(blockDays())}.`;
  }
  const tableButton = (label, onClick, cls = "btn") => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };
  function renderBlocked(m) {
    const since = m.blockedSince || {};
    const left = (name) => daysLeft(since[name.toLowerCase()]);
    ui.table($("blocked-expiry"), {
      caption: "Usuarios bloqueados y días que les quedan",
      columns: [
        { label: "Usuario", value: (name) => name, nowrap: true },
        { label: "Quedan", value: (name) => daysText(left(name)), num: true, nowrap: true },
        { label: "", value: (name) => {
          const actions = el("span");
          actions.append(tableButton(renewLabel(), () => renewBlock(name)), tableButton("Quitar", () => removeName(name), "btn ghost"));
          return actions;
        } },
      ],
      rows: m.blockedAuthors,
      empty: "Nadie bloqueado.",
    });
    // Blocked by channel: the viewer, whatever name they write with. The id stays hidden; the handle is the one the
    // security events of the last 30 days saw with it.
    const channelSince = m.blockedChannelsSince || {};
    ui.table($("blocked-channels"), {
      caption: "Canales bloqueados y días que les quedan",
      columns: [
        { label: "Usuario", value: (id) => channelNames.get(id) || "Sin nombre registrado", nowrap: true },
        { label: "Quedan", value: (id) => daysText(daysLeft(channelSince[id])), num: true, nowrap: true },
        { label: "", value: (id) => {
          const actions = el("span");
          actions.append(tableButton(renewLabel(), () => renewChannel(id)), tableButton("Desbloquear", () => unblockChannel(id), "btn ghost"));
          return actions;
        } },
      ],
      rows: m.blockedChannels || [],
      empty: "Ningún canal bloqueado.",
    });
  }
  const channelName = (id) => channelNames.get(id) || "este canal";
  async function renewBlock(name) {
    if (!window.confirm(`¿Bloquear a ${name} ${daysText(blockDays())} más, desde hoy?`)) return;
    const res = await api.settings({ moderation: { blockedSince: { [name.toLowerCase()]: Date.now() } } });
    if (res && res.settings) ui.toast("Bloqueo renovado");
  }
  // The older block by name (#528): listed only, and removed one by one; nothing adds a name any more.
  async function removeName(name) {
    if (!window.confirm(`¿Quitar a ${name} de los usuarios bloqueados por nombre?`)) return;
    const list = app.state.settings.moderation.blockedAuthors || [];
    const res = await api.settings({ moderation: { blockedAuthors: list.filter((a) => a !== name) } });
    if (res && res.settings) ui.toast("Nombre quitado");
  }
  async function renewChannel(id) {
    if (!window.confirm(`¿Bloquear el canal de ${channelName(id)} ${daysText(blockDays())} más, desde hoy?`)) return;
    const res = await api.settings({ moderation: { blockedChannelsSince: { [id]: Date.now() } } });
    if (res && res.settings) ui.toast("Bloqueo renovado");
  }
  async function unblockChannel(id) {
    if (!window.confirm(`¿Desbloquear el canal de ${channelName(id)}?`)) return;
    const list = app.state.settings.moderation.blockedChannels || [];
    const res = await api.settings({ moderation: { blockedChannels: list.filter((c) => c !== id) } });
    if (res && res.settings) ui.toast("Canal desbloqueado");
  }
  async function blockChannel(id, actor) {
    if (!window.confirm(`¿Bloquear el canal de ${actor} ${daysText(blockDays())}? Sigue bloqueado aunque cambie de nombre.`)) return;
    const list = app.state.settings.moderation.blockedChannels || [];
    if (list.includes(id)) return;
    const res = await api.settings({ moderation: { blockedChannels: [...list, id] } });
    if (res && res.settings) {
      ui.toast("Canal bloqueado");
      loadStrikes();
    }
  }
  // Bloques y pasadas: how long a block of music lasts, how often Claude speaks and when the vote closes. A pass
  // never comes less often than a block, and the vote closes before the block ends.
  // The pass and the close the block on the card allows (its draft, not only what is saved).
  function syncBlockOptions() {
    const block = Number($("block-minutes").value);
    for (const o of $("pass-minutes").options) o.disabled = Number(o.value) > block;
    for (const o of $("close-minutes").options) o.disabled = Number(o.value) >= block;
  }
  function renderBlocks(b) {
    $("blocks-note").textContent = `La música cambia cada ${n(b.blockMinutes)} minutos con lo que más votó el chat; la votación cierra ${n(b.closeMinutes)} minutos antes para componer el primer tema. Las olas cambian en cada pasada, Estelita hace lo que le piden apenas se lee el mensaje, y Claude lee solo lo que no se entendió. Un bloque nuevo usa estos valores desde el próximo; la pasada, desde la próxima.`;
    renderPace();
  }
  // Votación de la música (#486): closed, three numbered options among the genres the library plays (open while fewer
  // than 3 have enough approved tracks); open, any genre. It applies from the next vote that opens.
  // With "Temas ya creados" (#569) the vote offers or counts only the genres the library can play.
  function renderVote(v, library) {
    if (!v) return;
    const fromLibrary = !library || library.source !== "live";
    $("vote-note").textContent =
      v.mode === "closed"
        ? fromLibrary
          ? "Cada bloque ofrece hasta 3 géneros numerados que la biblioteca puede tocar y el chat vota con el número o el nombre; con uno solo no hay nada que elegir y la votación no sale en pantalla. Rige desde la próxima votación."
          : "Cada bloque ofrece 3 géneros numerados de la biblioteca y el chat vota con el número o el nombre; con menos de 3 géneros con temas aprobados, la votación es abierta. Rige desde la próxima votación."
        : fromLibrary
          ? "El chat pide cualquier género que la biblioteca pueda tocar; otro no cuenta. Rige desde la próxima votación."
          : "El chat pide cualquier género del catálogo. Rige desde la próxima votación.";
  }
  // Cuota de YouTube (#513, settings.json's `youtube`): the margin nobody spends, the replies' share and reading's paces;
  // reading gets the rest of the 10,000 units a day. Saved by the card's one "Guardar" (#527), applied live, audited.
  const YT_FIELDS = [["yt-margin", "marginUnits"], ["yt-messages", "messagesUnits"], ["yt-active", "activeSeconds"], ["yt-quiet", "quietSeconds"], ["yt-empty", "emptySeconds"]];
  const YT_SPLIT_MAX = 10000;
  function youTubeDraft() {
    return Object.fromEntries(YT_FIELDS.map(([id, key]) => [key, Number($(id).value)]));
  }
  function showYouTubeSplit() {
    if ($("yt-messages").value === "") return void (($("yt-note").textContent = ""), showRepliesCap()); // no quota settings yet
    const d = youTubeDraft();
    const reading = YT_SPLIT_MAX - d.marginUnits - d.messagesUnits;
    $("yt-note").textContent =
      reading < 0
        ? `El margen y las respuestas suman más de ${n(YT_SPLIT_MAX)} unidades: bajá alguno de los dos.`
        : `Lectura: ${n(reading)} unidades por día, el resto de las ${n(YT_SPLIT_MAX)}. La parte de las respuestas alcanza para ${n(repliesFitting(d.messagesUnits))} respuestas por día (${REPLY_UNITS} unidades cada una). El margen no lo gasta nadie; la lectura nunca usa la parte de las respuestas ni el margen, y al revés.`;
    showRepliesCap();
  }
  // The replies a day are the lower of "Respuestas del bot por día" and what the messages' share pays for (#513):
  // `QuotaBudget.canReply` skips a reply once that share has under 20 units left.
  const REPLY_UNITS = 20;
  function repliesFitting(messagesUnits) {
    return Math.max(0, Math.floor((Number(messagesUnits) || 0) / REPLY_UNITS));
  }
  function showRepliesCap() {
    if ($("yt-messages").value === "") return void ($("replies-note").textContent = ""); // no quota settings yet
    const cap = Number($("replies-per-day").value) || 0;
    const fit = repliesFitting($("yt-messages").value);
    $("replies-note").textContent =
      fit < cap
        ? `Hoy rigen ${n(fit)} por día: la parte de las respuestas de la cuota (${n(Number($("yt-messages").value) || 0)} unidades) alcanza para ${n(fit)}. Para más, subila en Cuota de YouTube.`
        : "";
  }
  // Avisos en el chat (#518): the bot's vote announcements, each kind on or off with its text, and the reminder's
  // minutes, one card of the one save model (#527).
  const ANN_FIELDS = [
    ["ann-opening-enabled", "opening", "enabled"], ["ann-opening-text", "opening", "text"],
    ["ann-reminder-enabled", "reminder", "enabled"], ["ann-reminder-every", "reminder", "everyMinutes"], ["ann-reminder-last", "reminder", "lastCallMinutes"], ["ann-reminder-text", "reminder", "text"],
    ["ann-result-enabled", "result", "enabled"], ["ann-result-text", "result", "text"], ["ann-result-tie", "result", "tieText"],
  ];
  // The card's values, flat by field ("reminder.everyMinutes"), and back to the settings' sections.
  const annFlat = (a) => Object.fromEntries(ANN_FIELDS.map(([, kind, key]) => [`${kind}.${key}`, a[kind][key]]));
  function annSections(v) {
    const out = { opening: {}, reminder: {}, result: {} };
    for (const [, kind, key] of ANN_FIELDS) out[kind][key] = v[`${kind}.${key}`];
    return out;
  }
  function renderPace() {
    $("pace-now").textContent = app.state.block ? `Ahora: ${app.blockLine(app.state.block)}` : "";
    // When a block or vote setting reaches the air (#529): the time left in the live block.
    const label = ui.applyLabel(app.state.block, Date.now());
    for (const p of document.querySelectorAll("[data-apply-at]")) if (p.textContent !== label) p.textContent = label;
  }
  function renderUsageToday() {
    const t = app.state.usage && app.state.usage.today;
    if (!t) return;
    const kv = $("usage-today");
    kv.replaceChildren();
    for (const [k, v] of [
      ["Pasadas con Claude", n(t.brainCalls)],
      ["Tokens leídos", n(t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens)],
      ["Tokens escritos", n(t.outputTokens)],
      ["Equivale a (API)", usd(t.costUsd)],
      ["Demora media", t.brainCalls ? ui.seconds(t.brainMs / t.brainCalls) : "—"],
      ["Pasadas con Claude apagado", n(t.skippedOff)],
    ]) kv.append(el("dt", "", k), el("dd", "", v));
  }
  function setupClaude() {
    $("brain-enabled").addEventListener("click", () => {
      const on = !app.state.settings.brain.enabled;
      api.settings({ brain: { enabled: on } });
      ui.toast(on ? "Claude prendido" : "Claude apagado: no se gasta nada hasta que lo prendas");
    });
    for (const b of document.querySelectorAll("[data-override]")) {
      b.addEventListener("click", () => {
        const on = b.dataset.override === "on";
        const until = Date.now() + Number(b.dataset.hours) * 3600_000;
        api.settings({ brain: { override: { on, until } } });
        ui.toast(`${on ? "Claude prendido" : "Claude apagado"} ${ui.untilLabel(until)}`);
      });
    }
    $("override-clear").addEventListener("click", () => {
      api.settings({ brain: { override: null } });
      ui.toast("Sin excepción: manda el horario");
    });
    $("window-add").addEventListener("click", () => {
      draftWindows.push({ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" });
      renderWindows();
      form.changed("schedule");
    });
    $("block-minutes").addEventListener("change", syncBlockOptions);
    $("replies-per-day").addEventListener("input", showRepliesCap);
    for (const [id] of YT_FIELDS) $(id).addEventListener("input", showYouTubeSplit);
    for (const key of MUSIC_SLIDERS) $(`admin-music-${key}`).addEventListener("input", () => showMusicValue(key));
    $("admin-music-repertoire-mode").addEventListener("change", showRepertoireShare);
    $("admin-music-claudeOnlyWithChat").addEventListener("change", showChatWindow);
    setupAutopilot();
    setupAccount();
  }
  // Saves a settings patch: true when the server took it (an error is already a toast from FMAPI).
  const saveSettings = async (patch) => {
    const res = await api.settings(patch);
    return Boolean(res && res.settings);
  };
  const settingsOf = (pick) => () => (app.state.settings ? pick(app.state.settings) : null);
  // The card's factory values, from the controller's defaults (controller/settings.ts factoryDefaults).
  const defaultsOf = (section, pick) => () => {
    const d = app.state.settingsDefaults;
    return d && d[section] ? pick(d) : null;
  };
  // How lively Estelita is on her own, in the admin's words.
  const LIVELINESS_NAMES = { calm: "tranquila", normal: "normal", lively: "animada" };
  // A window as it reads in the hint: "todos los días de 18:00 a 24:00".
  const windowText = (w) => `${w.days.length === 7 ? "todos los días" : w.days.map((d) => ui.DAY_NAMES[d]).join(", ")} de ${w.from} a ${w.to}`;
  // Every settings card of Administración joins the one save model (#527). The immediate actions stay immediate:
  // Claude's switch and its exceptions, the billing account and the blocked channels' table.
  function setupForms() {
    form.register({
      id: "schedule", root: $("schedule-card"), save: $("schedule-save"),
      fields: [{ key: "enabled", node: $("schedule-enabled") }],
      read: () => ({ windows: draftWindows }),
      fill: (v) => {
        draftWindows = v.windows || [];
        renderWindows();
      },
      saved: settingsOf((s) => ({ enabled: s.brain.schedule.enabled, windows: s.brain.schedule.windows })),
      defaults: defaultsOf("brain", (d) => ({ enabled: d.brain.schedule.enabled, windows: d.brain.schedule.windows })),
      factory: $("schedule-defaults"),
      hints: [{ key: "windows", anchor: $("windows"), label: (list) => (list.length ? list.map(windowText).join(" · ") : "sin franjas") }],
      post: (v) => saveSettings({ brain: { schedule: { enabled: v.enabled, windows: v.windows } } }),
      done: "Horario guardado",
    });
    // Estelita sola (#556): how lively she is on her own, applied live on save.
    form.register({
      id: "estelita", root: $("estelita-liveliness-card"), save: $("estelita-liveliness-save"), status: $("estelita-liveliness-saved"),
      factory: $("estelita-liveliness-defaults"),
      fields: [{ key: "liveliness", node: $("estelita-liveliness"), label: (v) => LIVELINESS_NAMES[v] || v }],
      saved: settingsOf((s) => (s.estelita ? { liveliness: s.estelita.liveliness } : null)),
      defaults: defaultsOf("estelita", (d) => ({ liveliness: d.estelita.liveliness })),
      post: (v) => saveSettings({ estelita: { liveliness: v.liveliness } }),
      done: (v) => `Estelita sola: ${LIVELINESS_NAMES[v.liveliness] || v.liveliness}`,
    });
    form.register({
      id: "source", root: $("music-source-card"), save: $("music-source-save"),
      fields: [{ key: "source", node: $("music-source"), label: (v) => SOURCE_NAMES[v] || v }],
      saved: settingsOf((s) => ({ source: (s.library && s.library.source) || "library" })),
      defaults: defaultsOf("library", (d) => ({ source: d.library.source })),
      factory: $("music-source-defaults"),
      post: (v) => saveSettings({ library: { source: v.source } }),
      done: (v) => `Qué música suena: ${SOURCE_NAMES[v.source] || v.source}. El tema al aire cambia en unos segundos.`,
    });
    form.register({
      id: "blocks", root: $("blocks-card"), save: $("blocks-save"),
      fields: [["blockMinutes", "block-minutes"], ["passMinutes", "pass-minutes"], ["closeMinutes", "close-minutes"]].map(([key, id]) => ({ key, node: $(id), type: "number" })).concat({ key: "mode", node: $("vote-mode") }),
      saved: settingsOf((s) => ({ ...s.blocks, mode: (s.vote || { mode: "closed" }).mode })),
      defaults: defaultsOf("blocks", (d) => ({ ...d.blocks, mode: (d.vote || { mode: "closed" }).mode })),
      factory: $("blocks-defaults"),
      post: (v) => saveSettings({ blocks: { blockMinutes: v.blockMinutes, passMinutes: v.passMinutes, closeMinutes: v.closeMinutes }, vote: { mode: v.mode } }),
      onFill: syncBlockOptions,
      done: (v) => `Bloques guardados: rigen desde el próximo bloque. Votación ${v.mode === "closed" ? "cerrada" : "abierta"} desde la próxima.`,
    });
    form.register({
      id: "announcements", root: $("announcements-card"), save: $("ann-save"),
      fields: ANN_FIELDS.map(([id, kind, key]) => ({ key: `${kind}.${key}`, node: $(id), ...($(id).type === "number" ? { type: "number" } : {}) })),
      saved: settingsOf((s) => (s.announcements ? annFlat(s.announcements) : null)),
      defaults: defaultsOf("announcements", (d) => annFlat(d.announcements)),
      factory: $("ann-defaults"),
      post: (v) => saveSettings({ announcements: annSections(v) }),
      done: "Avisos guardados: rigen desde el próximo",
    });
    form.register({
      id: "replies", root: $("replies-card"), save: $("replies-save"),
      fields: [{ key: "repliesPerDay", node: $("replies-per-day") }, ...replyFields(), { key: "crowdFrom", node: $("reply-crowdFrom") }],
      saved: settingsOf(repliesValues),
      defaults: defaultsOf("rounds", repliesValues),
      factory: $("replies-defaults"),
      post: saveReplies,
      // What is filled (saved, or the factory texts) has no refusal of its own.
      onFill: () => {
        showReplyErrors(null);
        showRepliesCap();
      },
      done: "Respuestas guardadas: se usan desde la próxima pasada",
    });
    form.register({
      id: "youtube", root: $("youtube-quota-card"), save: $("yt-save"),
      fields: YT_FIELDS.map(([id, key]) => ({ key, node: $(id) })),
      // Only this card's keys: Al aire's YouTube card holds the rest of the section (#597).
      saved: settingsOf((s) => (s.youtube ? quotaSplit(s.youtube) : null)),
      defaults: defaultsOf("youtube", (d) => quotaSplit(d.youtube)),
      factory: $("yt-defaults"),
      post: (v) => saveSettings({ youtube: v }),
      onFill: showYouTubeSplit,
      done: "Cuota de YouTube guardada: rige desde ya",
    });
    form.register({
      id: "screen", root: $("screen-categories"), save: $("screen-save"), status: $("screen-saved"),
      fields: [...document.querySelectorAll("[data-screen]")].map((node) => ({ key: node.dataset.screen, node })),
      saved: settingsOf((s) => ({ ...s.onScreen })),
      defaults: defaultsOf("onScreen", (d) => ({ ...d.onScreen })),
      factory: $("screen-defaults"),
      post: (v) => saveSettings({ onScreen: v }),
      done: "Qué sale en pantalla: guardado",
    });
    form.register({
      id: "moderation", root: [$("moderation"), $("moderation-lists"), $("block-rules")], save: $("moderation-save"), status: $("moderation-saved"),
      fields: [{ key: "blockedWords", node: $("blocked-words"), type: "list" }, { key: "strikesToBlock", node: $("strikes-to-block") }, { key: "blockDays", node: $("block-days") }],
      saved: settingsOf((s) => moderationValues(s.moderation)),
      defaults: defaultsOf("moderation", (d) => moderationValues(d.moderation)),
      factory: $("moderation-defaults"),
      post: (v) => saveSettings({ moderation: v }),
      done: "Moderación guardada",
    });
    form.register({
      id: "music", root: $("admin-music-card"), save: $("admin-music-save"),
      fields: musicFields(),
      saved: settingsOf((s) => (s.music ? musicValues(s.music) : null)),
      defaults: defaultsOf("music", (d) => musicValues(d.music)),
      factory: $("admin-music-defaults"),
      post: (v) => saveSettings({ music: musicPatch(v) }),
      onFill: () => {
        for (const key of MUSIC_SLIDERS) showMusicValue(key);
        showRepertoireShare();
        showChatWindow();
      },
      done: "Música guardada: se aplica desde el próximo tema",
    });
    form.register({
      id: "audio", root: $("admin-audio-card"), save: $("admin-audio-save"),
      fields: audioFields(),
      saved: settingsOf((s) => s.audio || null),
      defaults: defaultsOf("audio", (d) => ({ ...d.audio })),
      factory: $("admin-audio-defaults"),
      post: (v) => saveSettings({ audio: v }),
      done: "Calidad de audio guardada: la escena rehace su audio con ella",
    });
    // Piloto automático (#529): the slots are a list its rows edit, the waves are fields.
    form.register({
      id: "autopilot", root: $("admin-autopilot-card"), save: $("admin-autopilot-save"),
      fields: WAVE_PERIODS.map((period) => ({ key: period, node: $(`admin-autopilot-waves-${period}`), label: (v) => `${Math.round(v * 100)}%` })),
      read: () => ({ slots: copyTable(draftSlots) }),
      fill: (v) => {
        draftSlots = copyTable(v.slots || []);
        $("admin-autopilot-slots").replaceChildren(...draftSlots.map(slotRow));
        $("admin-autopilot-add").disabled = draftSlots.length >= AUTOPILOT_SLOTS_MAX;
      },
      saved: settingsOf((s) => (s.autopilot ? { slots: s.autopilot.slots, ...s.autopilot.waves } : null)),
      defaults: defaultsOf("autopilot", (d) => ({ slots: d.autopilot.slots, ...d.autopilot.waves })),
      factory: $("admin-autopilot-defaults"),
      hints: [{ key: "slots", anchor: $("admin-autopilot-slots"), label: (list) => list.map((x) => `${x.from}–${x.to}`).join(" · ") }],
      post: (v) => saveSettings({ autopilot: { slots: v.slots, waves: Object.fromEntries(WAVE_PERIODS.map((period) => [period, v[period]])) } }),
      onFill: () => {
        for (const period of WAVE_PERIODS) showWaves(period);
      },
      done: "Piloto automático guardado: se aplica al instante",
    });
    form.register({
      id: "mix", root: $("admin-mix-card"), save: $("admin-mix-save"),
      fields: mixFields().map((node) => ({ key: node.dataset.mix, node, label: mixDbText })),
      saved: settingsOf((s) => (s.mix ? { ...s.mix } : null)),
      defaults: defaultsOf("mix", (d) => ({ ...d.mix })),
      factory: $("admin-mix-defaults"),
      post: (v) => saveSettings({ mix: v }),
      onFill: () => {
        for (const f of mixFields()) showMix(f);
      },
      done: "Volumen guardado: se aplica al instante",
    });
    form.register({
      id: "tuning", root: $("admin-tuning-card"), save: $("admin-tuning-save"),
      fields: tuningFields().map((node) => ({ key: node.dataset.tuning, node })),
      saved: settingsOf((s) => (s.tuning ? { ...s.tuning } : null)),
      defaults: defaultsOf("tuning", (d) => ({ ...d.tuning })),
      factory: $("admin-tuning-defaults"),
      post: (v) => saveSettings({ tuning: v }),
      done: "Ajustes finos guardados: se aplican desde la próxima pasada",
    });
    form.register({
      id: "budget", root: $("budget-card"), save: $("budget-save"),
      fields: [{ key: "daily", node: $("budget-daily") }, { key: "monthly", node: $("budget-monthly") }, { key: "stop", node: $("budget-stop") }],
      saved: () => budgetSaved,
      defaults: defaultsOf("budget", (d) => ({ daily: d.budget.dailyUsd, monthly: d.budget.monthlyUsd, stop: d.budget.stopAtMonthly })),
      factory: $("budget-defaults"),
      post: async (v) => {
        const res = await api.setBudgets({ daily_usd: v.daily, monthly_usd: v.monthly, stop_brain_at_budget: v.stop });
        if (res.error) return false;
        loadBudgets();
        return true;
      },
      done: "Presupuesto guardado",
    });
    form.register({
      id: "retention", root: $("retention-card"), save: $("retention-save"),
      fields: [["roundsDays", "ret-rounds"], ["securityDays", "ret-security"], ["auditDays", "ret-audit"]].map(([key, id]) => ({ key, node: $(id) })),
      saved: settingsOf((s) => ({ ...s.retention })),
      defaults: defaultsOf("retention", (d) => ({ ...d.retention })),
      factory: $("retention-defaults"),
      post: (v) => saveSettings({ retention: v }),
      done: "Retención guardada: se aplica en la limpieza diaria",
    });
    form.register({
      id: "review", root: $("review-card"), save: $("review-save"),
      fields: [{ key: "enabled", node: $("review-enabled") }, { key: "days", node: $("review-days") }],
      saved: settingsOf((s) => ({ ...s.review })),
      defaults: defaultsOf("review", (d) => ({ ...d.review })),
      factory: $("review-defaults"),
      post: (v) => saveSettings({ review: v }),
      done: (v) => (v.enabled ? "Los casos que marques se guardan" : "No se guardan casos"),
    });
  }

  // ---- Claude › Cuenta ----------------------------------------------------------------------------------
  const BILLING = { subscription: "Tu suscripción", api: "API (pago por uso)" };
  const ENGINES = {
    "claude-code": ["Claude Code", "La radio llama a Claude con Claude Code. Se paga con tu suscripción (solo en desarrollo) o con la clave de la API."],
    api: ["API directa", "La radio llama a la API de Anthropic sin pasar por Claude Code: menos tokens por pasada. Siempre se paga con la clave de la API."],
  };
  let accountState = null;
  let pendingBilling = null;
  function renderAccount() {
    const a = accountState;
    if (!a) return;
    // Only what the server allows: production (and the api engine) pay by API, as Anthropic's terms ask for
    // public services.
    const allowed = a.allowed || ["api"];
    for (const b of document.querySelectorAll("[data-billing]")) b.hidden = !allowed.includes(b.dataset.billing) && b.dataset.billing !== a.billing;
    $("account-why").hidden = allowed.includes("subscription");
    const [engine, explain] = ENGINES[a.engine] || [a.engine, ""];
    $("account-engine").replaceChildren(el("b", "", `Motor: ${engine}. `), document.createTextNode(explain));
    $("account-now").textContent = `En uso: ${BILLING[a.billing]}`;
    $("account-now").className = "badge ok";
    for (const b of document.querySelectorAll("[data-billing]")) b.setAttribute("aria-checked", String(b.dataset.billing === a.billing));
    for (const span of document.querySelectorAll("[data-cred]")) {
      const c = a.credentials[span.dataset.cred];
      span.className = `cred ${c.present ? "ok" : "missing"}`;
      span.textContent = c.present ? "✔ Clave cargada" : "✖ Falta la clave";
    }
    // The variables' names only under "Detalles técnicos", never their values.
    $("account-tech-list").replaceChildren(...Object.entries(a.credentials).map(([k, c]) => el("li", "", `${BILLING[k] || k}: ${c.name} (${c.present ? "cargada" : "falta"})`)));
  }
  function setupAccount() {
    for (const b of document.querySelectorAll("[data-billing]")) {
      b.addEventListener("click", () => {
        if (!accountState || b.dataset.billing === accountState.billing) {
          $("account-confirm").hidden = true;
          return;
        }
        pendingBilling = b.dataset.billing;
        const cred = accountState.credentials[pendingBilling];
        const warn = cred.present === false ? " Ojo: falta su clave en el servidor, así Claude no va a poder responder." : "";
        $("account-confirm-text").textContent =
          pendingBilling === "api"
            ? `¿Pasar a ${BILLING.api}? Desde la próxima pasada cada llamada a Claude se cobra por token.${warn}`
            : `¿Volver a ${BILLING.subscription}? Desde la próxima pasada Claude usa los límites de tu plan.${warn}`;
        $("account-confirm").hidden = false;
        $("account-apply").focus();
      });
    }
    $("account-cancel").addEventListener("click", () => {
      pendingBilling = null;
      $("account-confirm").hidden = true;
    });
    $("account-apply").addEventListener("click", async () => {
      const res = await api.setAccount(pendingBilling);
      $("account-confirm").hidden = true;
      if (res.error) return;
      ui.toast(`Cuenta: ${BILLING[pendingBilling]}`);
      accountState = res;
      renderAccount();
    });
  }
  async function loadAccount() {
    try {
      accountState = await api.account();
      $("account-note").textContent = "";
    } catch (err) {
      $("account-note").textContent = errorText(err);
    }
    renderAccount();
  }

  // ---- En pantalla y Moderación ------------------------------------------------------------------------
  // Today's strikes (harm, insults or threats, sexual content) by viewer (their channel, or the handle when an event
  // has none); `moderation.strikesToBlock` in a day block the channel. Each row can block the channel by hand.
  async function loadStrikes() {
    const t = ui.today();
    const box = $("strikes");
    let data;
    try {
      data = await api.security({ from: t, to: t, type: STRIKES, pageSize: 500 });
    } catch (err) {
      box.replaceChildren(el("p", "muted", errorText(err)));
      return;
    }
    // The handles the blocked channels were seen with while a block lasts (newest first: the latest name wins).
    const seen = await api.security({ from: ui.addDays(t, -(blockDays() - 1)), to: t, type: `${STRIKES},blocked_author`, pageSize: 500 }).catch(() => null);
    for (const e of [...(seen?.items || []), ...data.items].reverse()) if (e.channel && e.actor) channelNames.set(e.channel, e.actor);
    const by = new Map();
    for (const e of data.items) {
      if (!e.actor) continue;
      const key = e.channel || `@${e.actor}`;
      const row = by.get(key) || { actor: e.actor, channel: e.channel || null, strikes: 0, blocked: false, last: e.at };
      if (e.type === "auto_block") row.blocked = true;
      else row.strikes += 1;
      if (e.at >= row.last) row.actor = e.actor; // the latest name it wrote with
      row.last = Math.max(row.last, e.at);
      by.set(key, row);
    }
    const blockedChannels = new Set(app.state.settings.moderation.blockedChannels || []);
    const intro = el("p", "muted", `Hoy: cada mensaje contra Estelita, con insultos o amenazas, o sexual, es una advertencia. ${atStrike().replace(/^a/, "A").replace(" advertencia del día", " en el día")}, el canal del autor queda bloqueado solo, aunque cambie de nombre.`);
    const holder = el("div");
    ui.table(holder, {
      caption: "Advertencias de hoy",
      columns: [
        { label: "Autor", value: (r) => r.actor, nowrap: true },
        { label: "Advertencias", value: (r) => n(r.strikes), num: true },
        { label: "Estado", value: (r) => {
          const blocked = r.blocked || (r.channel && blockedChannels.has(r.channel));
          return el("span", blocked ? "badge danger" : "badge warn", blocked ? "Bloqueado" : "Advertido");
        } },
        { label: "Última", value: (r) => ui.clockTime(r.last), nowrap: true },
        { label: "", value: (r) => (r.channel && !r.blocked && !blockedChannels.has(r.channel) ? tableButton("Bloquear canal", () => blockChannel(r.channel, r.actor)) : "") },
      ],
      rows: [...by.values()].sort((a, b) => b.strikes - a.strikes),
      empty: "Nadie recibió advertencias hoy.",
    });
    box.replaceChildren(intro, holder);
    renderBlocked(app.state.settings.moderation);
  }

  // ---- Seguridad -----------------------------------------------------------------------------------------
  let securityPage = 1;
  const severityBadge = (sev) => el("span", (SEVERITY[sev] || [, "badge"])[1], (SEVERITY[sev] || [sev])[0]);
  const securityParams = () => ({ from: $("sec-from").value, to: $("sec-to").value, type: $("sec-type").value, severity: $("sec-severity").value, q: $("sec-q").value.trim() });
  // The type filter lists what the server knows (GET /api/security answers its types with their labels).
  function fillTypes(types) {
    const select = $("sec-type");
    if (select.options.length > 1 || !types) return;
    for (const [type, t] of Object.entries(types).sort((x, y) => x[1].label.localeCompare(y[1].label, "es"))) {
      const o = el("option", "", t.label);
      o.value = type;
      select.append(o);
    }
  }
  async function loadSecurity(page = 1) {
    securityPage = page;
    let data;
    try {
      data = await api.security({ ...securityParams(), page });
    } catch (err) {
      $("security-note").textContent = errorText(err);
      ui.results($("security-count"), null);
      return;
    }
    $("security-note").textContent = `Del ${ui.dayLabel(data.from)} al ${ui.dayLabel(data.to)}, lo más nuevo primero. Se guarda 30 días como máximo.`;
    fillTypes(data.types);
    ui.results($("security-count"), data.total);
    ui.table($("security-table"), {
      caption: "Registro de seguridad",
      columns: [
        { label: "Fecha y hora", value: (r) => ui.dateTime(r.at), nowrap: true },
        { label: "Gravedad", value: (r) => severityBadge(r.severity) },
        { label: "Tipo", value: (r) => r.label || r.type, width: "180px" },
        { label: "Quién", value: (r) => r.actor || "—", nowrap: true },
        { label: "Qué pasó", value: (r) => r.message, width: "260px" },
      ],
      rows: data.items,
      empty: "Nada en este período.",
      onRow: (r) =>
        ui.drawer("Evento de seguridad", [
          kvList([["Fecha y hora", r.time || ui.dateTime(r.at)], ["Gravedad", (SEVERITY[r.severity] || [r.severity])[0]], ["Tipo", r.label || r.type], ["Quién", r.actor]]),
          el("h3", "", "Qué pasó"),
          el("p", "", r.message),
          el("h3", "", "Detalle"),
          code(r.details),
        ]),
      page,
      pageSize: data.pageSize,
      total: data.total,
      onPage: loadSecurity,
    });
  }
  function setupSecurity() {
    const t = ui.today();
    $("sec-from").value = ui.addDays(t, -6);
    $("sec-to").value = t;
    $("security-filters").addEventListener("submit", (e) => {
      e.preventDefault();
      loadSecurity(1);
    });
    $("security-csv").addEventListener("click", () => api.download(api.securityCsv(securityParams())));
  }

  // ---- Registros -----------------------------------------------------------------------------------------
  function outcome(r) {
    if (r.summary) return r.summary;
    if (r.skipped === "no-requests") return "Sin pedidos válidos: no se llamó a Claude";
    if (r.skipped === "hourly-cap") return "Tope de pasadas por hora";
    if (r.skipped === "brain-off") return "Claude apagado: no se lo llamó";
    if (r.errors && r.errors.length) return `Descartada: ${r.errors.join("; ")}`;
    return r.screen || (r.decision && r.decision.screen) || "—";
  }
  const kvList = (rows) => {
    const kv = el("dl", "kv");
    for (const [k, v] of rows) kv.append(el("dt", "", k), el("dd", "", v == null ? "—" : String(v)));
    return kv;
  };
  const code = (value) => el("pre", "code", value == null ? "—" : typeof value === "string" ? value : JSON.stringify(value, null, 2));
  function roundDrawer(r) {
    const nodes = [
      kvList([
        ["Fecha y hora", ui.dateTime(r.at)],
        ["Modo", MODES[r.mode] || r.mode],
        ["Mensajes", n(r.messages)],
        ["Válidos / saludos / filtrados", `${n(r.valid)} / ${n(r.greetings)} / ${n(r.filtered)}`],
        ["Claude tardó", ui.seconds(r.brainMs)],
        ["Tokens escritos", r.outputTokens == null ? "—" : n(r.outputTokens)],
        ["Equivale a (API)", r.costUsd == null ? "—" : usd(r.costUsd, 4)],
      ]),
      el("h3", "", "Resultado"),
      el("p", "", outcome(r)),
    ];
    const groups = r.groups || [];
    if (groups.length) {
      const list = el("ul", "groups");
      for (const g of groups) {
        const li = el("li");
        li.append(el("span", g.applied ? "applied" : "", `${g.applied ? "✔ " : ""}${g.label}`), el("span", "muted", `${g.votes} voto${g.votes === 1 ? "" : "s"}`));
        list.append(li);
      }
      nodes.push(el("h3", "", "Lo que pidió el público, agrupado"), list);
    }
    const filtered = Object.entries(r.filteredBy || {}).filter(([, v]) => v);
    if (filtered.length) nodes.push(el("h3", "", "Filtrados"), el("p", "", filtered.map(([k, v]) => `${v} ${REASONS[k] || k}`).join(" · ")));
    nodes.push(
      el("h3", "", "Lo que decidió Claude"),
      code(r.decision),
      el("h3", "", "Lo que recibió Claude y lo que escribió el bot"),
      el("p", "muted", "No se guardan: tienen textos del chat y nombres de YouTube. Arriba están los pedidos ya resumidos, sin nombres."),
    );
    if (r.errors && r.errors.length) nodes.push(el("h3", "", "Errores"), el("p", "", r.errors.join("; ")));
    const live = app.state.reports.find((x) => x.at === r.at);
    if (live && live.readings && live.readings.length) nodes.push(el("h3", "", "Qué entendió, mensaje por mensaje"), readingsList(live.readings));
    else if (r.round) nodes.push(el("h3", "", "Qué entendió, mensaje por mensaje"), el("p", "muted", "Solo para las pasadas recientes de esta sesión: los mensajes no se guardan."));
    ui.drawer(r.round ? `Pasada ${r.round}` : "Pasada salteada", nodes);
  }
  // ---- "Lo entendió mal" --------------------------------------------------------------------------------
  const EXPECT_FIELDS = [
    ["music", "genre", "Género", null], // the catalog's genres, read when the form opens
    ["music", "vibe", "Onda", { chill: "tranqui", upbeat: "arriba", night: "de noche" }],
    ["music", "bpm", "Tempo", { up: "más rápido", down: "más lento" }],
    ["scene", "waves", "Olas", { up: "más olas", down: "menos olas" }],
    ["scene", "estelita", "Estelita", { sitting: "que se siente", watching_sea: "que mire el mar", trotting: "que pasee", chasing_foam: "que corra", sleeping: "que duerma" }],
    ["scene", "time_of_day", "Hora", { auto: "la hora real", day: "de día", dusk: "atardecer", night: "de noche" }],
  ];
  function readingsList(readings) {
    const list = el("ul", "readings");
    for (const m of readings) {
      const li = el("li");
      const said = el("p", "", `«${m.text}» `);
      said.append(el("span", "muted", m.author));
      const read = el("p", "muted", `Entendió: ${m.reading.join(" · ") || "nada"}${m.brain ? ` · Claude: ${m.brain.join(" · ")}` : ""}`);
      const wrong = el("button", "btn sm", "Lo entendió mal");
      wrong.type = "button";
      wrong.addEventListener("click", () => {
        if (!app.state.settings.review.enabled) return ui.toast("Prendé «Guardar los casos que marque» en Datos y retención → Lo entendió mal", "bad");
        wrong.replaceWith(reviewForm(m));
      });
      li.append(said, read, wrong);
      list.append(li);
    }
    return list;
  }
  // What it should have been: the golden dataset's fields, as the catalog lists them.
  function reviewForm(m) {
    const form = el("form", "card form-row");
    const { genres, genreLabels } = app.state.config.catalog;
    const selects = EXPECT_FIELDS.map(([group, key, label, fixed]) => {
      const options = fixed || Object.fromEntries(genres.map((g) => [g, genreLabels[g] || g]));
      const id = `rv-${key}-${Math.random().toString(36).slice(2, 7)}`;
      const s = el("select", "select");
      s.id = id;
      s.append(new Option("—", ""));
      for (const [value, text] of Object.entries(options)) s.append(new Option(text, value));
      const field = el("div", "field");
      const l = el("label", "", label);
      l.htmlFor = id;
      field.append(l, s);
      form.append(field);
      return { group, key, s };
    });
    const nothing = el("label", "check");
    const box = el("input");
    box.type = "checkbox";
    nothing.append(box, el("span", "", " No pedía nada"));
    const noteField = el("div", "field");
    const noteId = `rv-note-${Math.random().toString(36).slice(2, 7)}`;
    const noteLabel = el("label", "", "Nota");
    noteLabel.htmlFor = noteId;
    const note = el("input", "input");
    note.id = noteId;
    note.maxLength = 200;
    noteField.append(noteLabel, note);
    const save = el("button", "btn primary", "Guardar el caso");
    save.type = "submit";
    form.append(nothing, noteField, save);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const expected = { music: {}, scene: {} };
      for (const { group, key, s } of selects) if (s.value) expected[group][key] = s.value;
      if (box.checked) expected.intents = ["chatter"];
      const res = await api.addReview({ text: m.text, understood: { reading: m.reading, ...(m.brain && { brain: m.brain }) }, expected, note: note.value.trim() });
      if (res.error) return;
      form.replaceWith(el("p", "muted", "Guardado para las pruebas."));
      ui.toast("Caso guardado");
    });
    return form;
  }
  function expectedText(e) {
    const parts = [];
    for (const [group, key, label, fixed] of EXPECT_FIELDS) {
      const v = e[group] && e[group][key];
      if (v) parts.push(`${label.toLowerCase()}: ${fixed ? fixed[v] || v : app.state.config.catalog.genreLabels[v] || v}`);
    }
    return parts.join(" · ") || "nada";
  }
  async function loadReviews() {
    const data = await api.reviews();
    ui.table($("review-table"), {
      caption: "Casos guardados",
      columns: [
        { label: "Fecha y hora", value: (c) => ui.dateTime(c.at), nowrap: true },
        { label: "Mensaje", value: (c) => c.text },
        { label: "Debía entender", value: (c) => expectedText(c.expected) },
        {
          label: "",
          value: (c) => {
            const b = el("button", "btn sm danger", "Borrar");
            b.type = "button";
            b.addEventListener("click", async (e) => {
              e.stopPropagation();
              if ((await api.deleteReview(c.id)).error) return;
              loadReviews();
            });
            return b;
          },
        },
      ],
      rows: data ? data.items : [],
      empty: "Todavía no hay casos guardados.",
    });
  }

  let roundsPage = 1;
  async function loadRounds(page = 1) {
    roundsPage = page;
    let data;
    try {
      data = await api.rounds({ from: $("rnd-from").value, to: $("rnd-to").value, outcome: $("rnd-outcome").value, q: $("rnd-q").value.trim(), page });
    } catch (err) {
      $("rounds-note").textContent = errorText(err);
      ui.results($("rounds-count"), null);
      return;
    }
    $("rounds-note").textContent = `Del ${ui.dayLabel(data.from)} al ${ui.dayLabel(data.to)}, lo más nuevo primero.`;
    ui.results($("rounds-count"), data.total);
    ui.table($("rounds-table"), {
      caption: "Historial de pasadas",
      columns: [
        { label: "Fecha y hora", value: (r) => ui.dateTime(r.at), nowrap: true },
        { label: "Pasada", value: (r) => r.round || "—", num: true },
        { label: "Modo", value: (r) => MODES[r.mode] || r.mode, nowrap: true },
        { label: "Mensajes", value: (r) => n(r.messages), num: true },
        { label: "Válidos", value: (r) => n(r.valid), num: true },
        { label: "Filtrados", value: (r) => n(r.filtered), num: true },
        { label: "Claude", value: (r) => ui.seconds(r.brainMs), num: true },
        { label: "Tokens", value: (r) => (r.outputTokens == null ? "—" : n(r.outputTokens)), num: true },
        { label: "Resultado", value: outcome, width: "220px" },
      ],
      rows: data.items,
      empty: "No hay pasadas en este período.",
      onRow: roundDrawer,
      page,
      pageSize: data.pageSize,
      total: data.total,
      onPage: loadRounds,
    });
  }
  function setupRounds() {
    const t = ui.today();
    $("rnd-from").value = ui.addDays(t, -6);
    $("rnd-to").value = t;
    $("rounds-filters").addEventListener("submit", (e) => {
      e.preventDefault();
      loadRounds(1);
    });
  }

  // ---- Resumen -------------------------------------------------------------------------------------------
  let statsData = null;
  function bars(list, items, format) {
    list.replaceChildren();
    if (!items.length) {
      list.append(el("li", "muted", "Todavía nada."));
      return;
    }
    const max = Math.max(...items.map((i) => i.value)) || 1;
    for (const item of items) {
      const li = el("li");
      const bar = el("span", "bar");
      bar.style.setProperty("--w", `${Math.round((item.value / max) * 100)}%`);
      const label = el("span", "label", item.label);
      label.title = item.label;
      li.append(label, bar, el("span", "value", format(item.value)));
      list.append(li);
    }
  }
  // One column per day (or month), label under it, the value in the tooltip. stacks: [{ value, className }].
  function columns(box, items, format) {
    box.replaceChildren();
    if (!items.length) {
      box.append(el("p", "muted", "Sin datos en este período."));
      return;
    }
    const max = Math.max(...items.map((i) => i.stacks.reduce((s, x) => s + x.value, 0))) || 1;
    const every = Math.ceil(items.length / 15); // at most ~15 labels so they never overlap
    items.forEach((item, i) => {
      const col = el("div", "col");
      const total = item.stacks.reduce((s, x) => s + x.value, 0);
      col.title = `${item.label}: ${format(total)}`;
      const stack = el("div", "stack");
      for (const part of item.stacks) {
        const bar = el("i", part.className || "");
        bar.style.height = `${(part.value / max) * 100}%`;
        stack.append(bar);
      }
      col.append(stack, el("span", "", i % every === 0 ? item.short : ""));
      box.append(col);
    });
  }
  const sumObjects = (days, key) => {
    const out = {};
    for (const d of days) for (const [k, v] of Object.entries(d[key] || {})) out[k] = (out[k] || 0) + v;
    return out;
  };
  function statCard(title, rows) {
    const card = el("div", "card");
    card.append(el("h2", "", title), kvList(rows));
    return card;
  }
  async function loadStats(range) {
    try {
      statsData = await api.stats(range);
    } catch (err) {
      $("stats-note").textContent = errorText(err);
      return;
    }
    const d = statsData;
    const t = d.totals;
    $("stats-note").textContent = "";
    const filters = Object.entries(sumObjects(d.days, "filteredBy")).filter(([, v]) => v).map(([k, v]) => `${v} ${REASONS[k] || k}`).join(", ");
    const read = (t.inputTokens || 0) + (t.cacheCreationTokens || 0) + (t.cacheReadTokens || 0);
    $("stats-cards").replaceChildren(
      statCard("Audiencia", [
        ["Mensajes", n(t.messages)],
        ["Válidos", n(t.valid)],
        ["Personas distintas (suma por día)", n(t.authors)],
        ["Filtrados", t.filtered ? `${n(t.filtered)} (${filters})` : "0"],
      ]),
      statCard("Claude", [
        ["Pasadas", n(t.rounds)],
        ["Salteadas (apagado / tope)", `${n(t.skippedOff)} / ${n(t.skippedCap)}`],
        ["Prendido / apagado", `${ui.minutes(t.brainOnMinutes || 0)} / ${ui.minutes(t.brainOffMinutes || 0)}`],
        ["Autopiloto", `${ui.minutes(t.autopilotMinutes || 0)} · ${n(t.autopilotEntries)} ${t.autopilotEntries === 1 ? "vez" : "veces"}`],
      ]),
      statCard("En pantalla y visitas", [
        ["Saludos mostrados", n(t.greetingsShown)],
        ["Mensajes lindos y dedicatorias", n(t.shownOnScreen)],
        ["Visitas pedidas / hechas", `${n(t.visitsQueued)} / ${n(t.visitsDone)}`],
        ["Descartadas (fila llena)", n(t.visitsDropped)],
      ]),
      statCard("Consumo", [
        ["Tokens leídos / escritos", `${n(read)} / ${n(t.outputTokens)}`],
        ["Equivale a (API)", usd(t.costUsd)],
        ["Demora media", t.brainCalls ? ui.seconds(t.brainMs / t.brainCalls) : "—"],
        ["Errores de Claude", n(t.brainErrors)],
      ]),
    );
    const byDay = new Map(d.days.map((x) => [x.date, x]));
    columns($("stats-chart"), ui.daysBetween(d.from, d.to).map((date) => ({ label: ui.dayLabel(date), short: date.slice(8), stacks: [{ value: (byDay.get(date) || {}).messages || 0 }] })), n);
    bars($("stats-top"), (d.top || []).map((r) => ({ label: r.label, value: r.votes })), (v) => `${n(v)} ${v === 1 ? "voto" : "votos"}`);
    const cat = app.state.config.catalog;
    const byMinutes = (obj, labels) => Object.entries(obj).map(([k, v]) => ({ label: labels[k] || k, value: v })).sort((a, b) => b.value - a.value);
    bars($("stats-genres"), byMinutes(sumObjects(d.days, "genreMinutes"), cat.genreLabels), ui.minutes);
    bars($("stats-vibes"), byMinutes(sumObjects(d.days, "vibeMinutes"), cat.vibeLabels), ui.minutes);
    ui.table($("stats-table"), {
      caption: "Resumen día por día",
      columns: STATS_COLUMNS,
      rows: [...d.days].sort((a, b) => (a.date < b.date ? 1 : -1)),
      empty: "Sin datos en este período.",
    });
  }
  const STATS_COLUMNS = [
    { label: "Día", value: (d) => ui.dayLabel(d.date), nowrap: true },
    { label: "Mensajes", value: (d) => n(d.messages), num: true },
    { label: "Personas", value: (d) => n(d.authors), num: true },
    { label: "Filtrados", value: (d) => n(d.filtered), num: true },
    { label: "Pasadas", value: (d) => n(d.rounds), num: true },
    { label: "Claude prendido (min)", value: (d) => n(d.brainOnMinutes), num: true },
    { label: "Autopiloto (min)", value: (d) => n(d.autopilotMinutes), num: true },
    { label: "Visitas", value: (d) => n(d.visitsDone), num: true },
    { label: "En pantalla", value: (d) => n((d.greetingsShown || 0) + d.shownOnScreen), num: true },
    { label: "Seguridad", value: (d) => n(d.security ? d.security.total : 0), num: true },
  ];
  function setupStats() {
    const picker = ui.rangePicker({ presets: $("stats-presets"), from: $("stats-from"), to: $("stats-to"), onChange: loadStats });
    setupStats.picker = picker;
    $("stats-csv").addEventListener("click", () => api.download(api.statsCsv(picker.get())));
  }

  // ---- Costos --------------------------------------------------------------------------------------------
  let costsData = null;
  const monthOf = (date) => date.slice(0, 7);
  function groupCosts(days, by) {
    if (by === "day") return days;
    const months = new Map();
    for (const d of days) {
      const m = months.get(monthOf(d.date)) || { date: monthOf(d.date), claude: { rounds_usd: 0, composer_usd: 0, tokens: { in: 0, out: 0, cache_read: 0, cache_write: 0 }, equivalent_usd: 0, limit_warnings: 0 }, infra_usd: 0, infra_source: "entered", total_usd: 0, hours_on_air: 0 };
      m.claude.rounds_usd += d.claude.rounds_usd;
      m.claude.composer_usd += d.claude.composer_usd;
      for (const k of Object.keys(m.claude.tokens)) m.claude.tokens[k] += d.claude.tokens[k] || 0;
      m.claude.equivalent_usd += d.claude.equivalent_usd;
      m.claude.limit_warnings += d.claude.limit_warnings;
      m.infra_usd += d.infra_usd;
      if (d.infra_source === "estimated") m.infra_source = "estimated";
      m.total_usd += d.total_usd;
      m.hours_on_air += d.hours_on_air || 0;
      months.set(m.date, m);
    }
    return [...months.values()];
  }
  function meter(label, spent, budget) {
    const box = el("div", "meter");
    const top = el("div", "top");
    top.append(el("b", "", label), el("span", "num", budget ? `${usd(spent, 2)} de ${usd(budget, 2)}` : `${usd(spent, 2)} · sin presupuesto`));
    const track = el("div", "track");
    const pct = budget ? (spent / budget) * 100 : 0;
    box.classList.toggle("warn", pct >= 80 && pct < 100);
    box.classList.toggle("over", pct >= 100);
    const fill = el("div", "fill");
    fill.style.setProperty("--w", `${Math.min(100, pct)}%`);
    track.append(fill);
    for (const at of [80, 100]) {
      const mark = el("span", "mark");
      mark.style.left = `calc(${at}% - 2px)`;
      mark.title = `${at}%`;
      track.append(mark);
    }
    track.setAttribute("role", "meter");
    track.setAttribute("aria-label", label);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(Math.round(pct)));
    box.append(top, track);
    if (budget && pct >= 100) box.append(el("span", "muted", "Llegó al presupuesto."));
    else if (budget && pct >= 80) box.append(el("span", "muted", "Pasó el 80% del presupuesto."));
    return box;
  }
  const COST_COLUMNS = [
    { label: "Período", value: (d) => (d.date.length === 7 ? ui.monthLabel(d.date) : ui.dayLabel(d.date)), nowrap: true },
    { label: "Pasadas", value: (d) => usd(d.claude.rounds_usd), num: true },
    { label: "Música", value: (d) => usd(d.claude.composer_usd), num: true },
    { label: "Tokens leídos / escritos", value: (d) => `${n(d.claude.tokens.in + d.claude.tokens.cache_read + d.claude.tokens.cache_write)} / ${n(d.claude.tokens.out)}`, num: true },
    { label: "Equivale a (API)", value: (d) => usd(d.claude.equivalent_usd), num: true },
    { label: "Avisos de límite", value: (d) => n(d.claude.limit_warnings), num: true },
    { label: "Infraestructura", value: (d) => `${usd(d.infra_usd)}${d.infra_source === "estimated" ? " (est.)" : ""}`, num: true },
    { label: "Total", value: (d) => usd(d.total_usd), num: true },
  ];
  function costCard(title, value, detail) {
    const card = el("div", "card");
    card.append(el("span", "stat-label", title), el("span", "stat", value));
    if (detail) card.append(el("span", "muted", detail));
    return card;
  }
  // The cost per hour on air: the report's figure, none under its minimum of hours (an older report without the
  // field: the same rule here), so a few minutes on air never read as a large hourly cost.
  function perHourCard(c, hours, total) {
    const min = c.min_hours_for_rate ?? 1;
    const perHour = "cost_per_hour_usd" in c ? c.cost_per_hour_usd : hours >= min ? total / hours : null;
    if (perHour !== null && perHour !== undefined) return costCard("Costo por hora al aire", usd(perHour, 3), `${n(Math.round(hours))} horas al aire en el período`);
    const note = hours > 0 ? `Menos de ${n(min)} hora${min === 1 ? "" : "s"} al aire en el período: todavía no hay un promedio` : "Sin horas al aire en el período";
    return costCard("Costo por hora al aire", "—", note);
  }
  async function loadCosts(range) {
    try {
      costsData = await api.costs(range || setupCosts.picker.get());
    } catch (err) {
      $("costs-note").textContent = errorText(err);
      return;
    }
    const c = costsData;
    const estimated = c.days.some((d) => d.infra_source === "estimated");
    $("costs-note").textContent = estimated ? "La infraestructura de los días sin cifras reales se estima por las horas al aire (est.)." : "";
    const sum = (f) => c.days.reduce((s, d) => s + f(d), 0);
    const claude = sum((d) => d.claude.rounds_usd + d.claude.composer_usd);
    const equivalent = sum((d) => d.claude.equivalent_usd);
    const warnings = sum((d) => d.claude.limit_warnings);
    const infra = sum((d) => d.infra_usd);
    const total = sum((d) => d.total_usd);
    const hours = sum((d) => d.hours_on_air || 0);
    const subscription = c.billing === "subscription";
    $("costs-cards").replaceChildren(
      costCard("Total del período", usd(total, 2), "Claude + infraestructura"),
      costCard("Claude", usd(claude, 2), `Pasadas ${usd(sum((d) => d.claude.rounds_usd), 2)} · música ${usd(sum((d) => d.claude.composer_usd), 2)}`),
      subscription
        ? costCard("Equivale por API", usd(equivalent, 2), `Con la suscripción no se paga por token · ${n(warnings)} ${warnings === 1 ? "aviso" : "avisos"} de límite del plan`)
        : costCard("Avisos de límite", n(warnings), "Por API no hay límites del plan"),
      costCard("Infraestructura", usd(infra, 2), "VM, tráfico, disco e IP"),
      costCard("Mes hasta hoy", usd(c.month_to_date_usd, 2), `Proyección a fin de mes: ${usd(c.projected_month_usd, 2)}`),
      perHourCard(c, hours, total),
    );

    const by = $("costs-group").value;
    const rows = groupCosts(c.days, by);
    $("costs-table-title").textContent = by === "month" ? "Mes por mes" : "Día por día";
    const byDate = new Map(rows.map((x) => [x.date, x]));
    const keys = by === "month" ? rows.map((x) => x.date) : ui.daysBetween(c.from, c.to);
    columns(
      $("costs-chart"),
      keys.filter(Boolean).map((k) => {
        const d = byDate.get(k);
        return {
          label: k.length === 7 ? ui.monthLabel(k) : ui.dayLabel(k),
          short: k.length === 7 ? k.slice(5) : k.slice(8),
          stacks: d ? [{ value: d.claude.rounds_usd, className: "k-rounds" }, { value: d.claude.composer_usd, className: "k-composer" }, { value: d.infra_usd, className: "k-infra" }] : [{ value: 0 }],
        };
      }),
      (v) => usd(v, 2),
    );
    ui.table($("costs-table"), { caption: "Costos", columns: COST_COLUMNS, rows: [...rows].sort((a, b2) => (a.date < b2.date ? 1 : -1)), empty: "Sin datos en este período." });
  }
  // Presupuesto, on the Claude page (#526): over the billable Claude cost of today and of this month.
  let budgetSaved = null; // what the server holds, once read
  async function loadBudgets() {
    let month;
    try {
      month = await api.costs({ from: `${ui.today().slice(0, 7)}-01`, to: ui.today() });
    } catch (err) {
      $("costs-budgets").replaceChildren(el("p", "muted", errorText(err)));
      return;
    }
    const b = month.budgets || {};
    const billable = (d) => (d ? d.claude.rounds_usd + d.claude.composer_usd : 0);
    const monthClaude = month.days.reduce((t, d) => t + billable(d), 0);
    $("costs-budgets").replaceChildren(meter("Claude hoy", billable(month.days.find((d) => d.date === ui.today())), b.daily_usd), meter("Claude este mes", monthClaude, b.monthly_usd));
    budgetSaved = { daily: b.daily_usd ?? null, monthly: b.monthly_usd ?? null, stop: Boolean(b.stop_brain_at_budget) };
    form.refresh("budget");
  }
  function setupCosts() {
    setupCosts.picker = ui.rangePicker({ presets: $("costs-presets"), from: $("costs-from"), to: $("costs-to"), initial: "month", onChange: loadCosts });
    $("costs-group").addEventListener("change", () => loadCosts());
    $("costs-csv").addEventListener("click", () => api.download(api.costsCsv(setupCosts.picker.get())));
  }

  // ---- Configuración -------------------------------------------------------------------------------------
  function renderConfig() {
    const c = app.state.config;
    const st = app.state.settings;
    const kv = $("config-general");
    kv.replaceChildren();
    for (const [k, v] of [
      ["Entorno", c.mode === "development" ? "Desarrollo" : "Producción"],
      ["Zona horaria", "Argentina (UTC−3)"],
      ["Bloque de música", `${st.blocks.blockMinutes} min · una pasada cada ${st.blocks.passMinutes} min`],
    ]) kv.append(el("dt", "", k), el("dd", "", String(v)));
    // How the process runs and its ports: only under "Detalles técnicos" (#526).
    const tech = $("config-tech");
    tech.replaceChildren();
    for (const [k, v] of [
      ["Comando", c.mode === "development" ? "npm run dev" : "npm run control"],
      ["Puerto de la escena", c.scenePort],
      ["Puerto del WebSocket", c.wsPort],
    ]) tech.append(el("dt", "", k), el("dd", "", String(v ?? "—")));
    form.refresh("retention");
    form.refresh("review");
    const db = app.state.storage;
    const dl = $("config-storage");
    dl.replaceChildren();
    const rows = db
      ? [
          ["Tamaño", `${ui.megabytes(db.bytes)}${db.over ? " (pasó el aviso)" : ""}`],
          ["Aviso al pasar", `${n(db.warnMb)} MB`],
          ["Última copia", db.lastBackup ? `${ui.dateTime(db.lastBackup.at)} · ${ui.megabytes(db.lastBackup.bytes)}` : "todavía ninguna"],
        ]
      : [["Estado", "—"]];
    for (const [k, v] of rows) dl.append(el("dt", "", k), el("dd", "", v));
  }
  function setupConfig() {
    $("review-export").addEventListener("click", () => api.download(api.reviewsJsonl()));
  }

  // ---- Pedidos sin cubrir --------------------------------------------------------------------------------
  const UNCOVERED_KINDS = { artist: "Artista", song: "Tema", genre: "Estilo", other: "Otro" };
  const BACKLOG = { pendiente: "Pendiente", investigando: "Investigando", agregado: "Agregado" };
  const playedInstead = (u) => (u.mappedTo ? app.state.config.catalog.genreLabels[u.mappedTo] || u.mappedTo : "—");
  const pedidosParams = () => ({ from: $("ped-from").value, to: $("ped-to").value });
  async function renderPedidos() {
    const [data, list] = await Promise.all([api.uncovered(pedidosParams()), api.backlog()]);
    if (!data || !list) {
      $("pedidos-body").replaceChildren(el("p", "muted", "Todavía no hay datos: esta página se completa cuando la radio empiece a anotar lo que piden y no sabe hacer."));
      ui.results($("pedidos-count"), null);
      return;
    }
    ui.results($("pedidos-count"), data.items.length);
    const inBacklog = new Set(list.items.map((b) => `${b.kind}|${b.name.toLowerCase()}`));
    ui.table($("pedidos-body"), {
      caption: "Pedidos sin cubrir",
      columns: [
        { label: "Pedido", value: (u) => u.name },
        { label: "Tipo", value: (u) => UNCOVERED_KINDS[u.kind] || u.kind, nowrap: true },
        { label: "Veces", value: (u) => n(u.count), nowrap: true },
        { label: "Sonó en su lugar", value: (u) => playedInstead(u), nowrap: true },
        { label: "Última vez", value: (u) => ui.dateTime(u.lastAt), nowrap: true },
        {
          label: "",
          value: (u) => {
            const done = inBacklog.has(`${u.kind}|${u.name.toLowerCase()}`);
            const b = el("button", "btn sm", done ? "En el backlog" : "Pasar al backlog");
            b.type = "button";
            b.disabled = done;
            b.addEventListener("click", async (e) => {
              e.stopPropagation();
              if ((await api.promote(u.kind, u.name)).error) return;
              ui.toast(`«${u.name}» pasó al backlog`);
              renderPedidos();
            });
            return b;
          },
        },
      ],
      rows: data.items,
      empty: "Nada en este período.",
      onRow: (u) => ui.drawer(u.name, [kvList([["Tipo", UNCOVERED_KINDS[u.kind] || u.kind], ["Veces", n(u.count)], ["Sonó en su lugar", playedInstead(u)], ["Primera vez", ui.dateTime(u.firstAt)], ["Última vez", ui.dateTime(u.lastAt)]]), el("h3", "", "Ejemplos"), ...u.examples.map((x) => el("p", "", `«${x}»`))]),
    });
    ui.table($("backlog-body"), {
      caption: "Backlog del catálogo",
      columns: [
        { label: "Nombre", value: (b) => b.name },
        { label: "Tipo", value: (b) => UNCOVERED_KINDS[b.kind] || b.kind, nowrap: true },
        { label: "Pedidos", value: (b) => n(b.total), nowrap: true },
        {
          label: "Estado",
          value: (b) => {
            const s = el("select", "select");
            s.setAttribute("aria-label", `Estado de ${b.name}`);
            for (const [value, label] of Object.entries(BACKLOG)) s.append(new Option(label, value, false, value === b.status));
            s.addEventListener("click", (e) => e.stopPropagation());
            s.addEventListener("change", async () => {
              if ((await api.setBacklogStatus(b.id, s.value)).error) return;
              ui.toast(`«${b.name}»: ${BACKLOG[s.value].toLowerCase()}`);
            });
            return s;
          },
        },
      ],
      rows: list.items,
      empty: "Nada en el backlog todavía.",
    });
  }
  function setupPedidos() {
    const t = ui.today();
    $("ped-from").value = ui.addDays(t, -29);
    $("ped-to").value = t;
    $("pedidos-filters").addEventListener("submit", (e) => {
      e.preventDefault();
      renderPedidos();
    });
    $("pedidos-csv").addEventListener("click", () => api.download(api.uncoveredCsv(pedidosParams())));
  }

  // ---- pages ---------------------------------------------------------------------------------------------
  const LOADERS = {
    inicio: () => {
      renderHome();
      if (!$("home-preview").firstChild) renderPreview();
      loadSecurityToday().then(renderHome);
    },
    monitor: renderMonitorInfo,
    claude: () => {
      renderUsageToday();
      loadBudgets();
      loadAccount();
    },
    "al-aire": () => window.FMScreenMessages && window.FMScreenMessages.load(),
    chat: loadStrikes,
    pedidos: renderPedidos,
    escucha: () => window.FMListening && window.FMListening.load(1),
    seguridad: () => loadSecurity(securityPage),
    registros: () => loadRounds(roundsPage),
    resumen: () => (setupStats.started ? loadStats(setupStats.picker.get()) : ((setupStats.started = true), setupStats.picker.init())),
    costos: () => {
      if (setupCosts.started) loadCosts();
      else {
        setupCosts.started = true;
        setupCosts.picker.init();
      }
    },
    datos: () => {
      renderConfig();
      loadReviews();
    },
  };
  function show(page) {
    current = page;
    for (const section of document.querySelectorAll("#content > .page")) section.hidden = section.dataset.page !== page;
    for (const a of document.querySelectorAll("#sidebar a")) {
      if (a.dataset.page === page) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    syncLocalScene();
    if (page === "monitor") $("monitor-chat").scrollTop = $("monitor-chat").scrollHeight;
    // The Listening room's player stops when its page is left.
    if (page !== "escucha" && window.FMListening && window.FMListening.isPlaying()) window.FMListening.stop();
    if (page !== "inicio" && previewOn) {
      previewOn = false;
      renderPreview();
    }
    (LOADERS[page] || (() => {}))();
    syncFramePoll();
  }
  // Monitor's local copy of the scene ("Vista local, no es lo que sale al aire") runs only while its section is open
  // and Monitor is on screen: it is this browser's own simulation, never what viewers see.
  function syncLocalScene() {
    const frame = $("monitor-scene");
    const url = app.sceneUrl("monitor");
    $("monitor-no-scene").hidden = Boolean(url);
    const on = current === "monitor" && $("monitor-local").open;
    if (on && url && !frame.getAttribute("src")) frame.src = url;
    if (!on && frame.getAttribute("src")) frame.removeAttribute("src");
  }

  function init(appRef) {
    app = appRef;
    ui.split($("monitor-split"), "monitor");
    $("monitor-local").addEventListener("toggle", syncLocalScene);
    setupClaude();
    window.FMScreenMessages.init(app);
    if (window.FMBeachSettings) window.FMBeachSettings.init(app);
    if (window.FMOnAirSettings) window.FMOnAirSettings.init(app);
    if (window.FMListening) window.FMListening.init(app);
    setupPedidos();
    setupSecurity();
    setupRounds();
    setupStats();
    setupCosts();
    setupConfig();
    setupForms();
    const chatInfo = app.state.health && app.state.health.chat;
    $("monitor-chat-source").textContent = chatInfo && chatInfo.source === "simulated" ? "emulado (laboratorio)" : "solo lectura";

    setChatSpeak(savedChatSpeak(), false);
    $("monitor-chat-speak").addEventListener("click", (e) => setChatSpeak(e.currentTarget.getAttribute("aria-pressed") !== "true"));
    app.on("chat", addChat);
    app.on("history", (lines) => {
      $("monitor-chat").replaceChildren();
      seen.clear();
      lines.forEach(addChat);
    });
    app.on("settings", () => {
      renderSettings();
      if (current === "inicio") renderHome();
    });
    app.on("brain", () => {
      $("brain-now").textContent = `Ahora: ${app.brainLine(app.state.brain)}`;
      if (current === "inicio") renderHome();
    });
    app.on("usage", () => {
      renderUsageToday();
      if (current === "inicio") renderHome();
    });
    app.on("report", () => {
      if (current === "monitor") renderMonitorInfo();
      // Live: the first page of the records follows new rounds.
      if (current === "registros" && roundsPage === 1) loadRounds(1);
    });
    app.on("state", () => {
      renderAudioLoad();
      renderMusicSource();
      if (current === "inicio") renderHome();
      if (current === "datos") renderConfig();
    });
    app.on("block", () => {
      renderPace();
      if (current === "inicio") renderHome();
    });
    app.on("tick", () => {
      if (current === "monitor") renderMonitorInfo();
      if (current === "musica") renderPace();
      if (current === "inicio") {
        const next = [...$("home-cards").querySelectorAll("h2")].find((h) => h.textContent === "Próxima pasada");
        if (next) next.nextElementSibling.lastChild.textContent = app.state.running ? "Decidiendo…" : ui.countdown(app.state.nextAt - Date.now());
      }
    });
    app.on("reset", () => {
      $("monitor-chat").replaceChildren();
      seen.clear();
      if (current) show(current);
    });
    setInterval(() => current === "inicio" && loadSecurityToday().then(renderHome), 60_000);
    renderSettings();
    renderAudioLoad();
    renderMusicSource();
  }

  window.FMAdmin = { init, show };
})();
