// Inicio's cards (#531): what each card says, pure, so it is tested in node (tests/simulator-home-cards.test.js) and
// admin/admin.js only draws it. homeCard(kind, state, fmt) → { title, value, detail, tone, href, todo, tech }:
// every card links to its page (`href`), and a card in trouble (`warn` or `danger`) says what to do in one sentence
// (`todo`, null otherwise). `tech` is the card's "Detalles técnicos", when it has any. `fmt` holds the page's
// formats (FMUI's n, usd, clockTime, dateTime, countdown, megabytes).
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.FMHomeCards = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const MODEL_NAMES = { haiku: "Haiku", sonnet: "Sonnet" };
  const GROUP_VISITS = { greet_group: "Visita en grupo", crowd_greet: "Saludo a la tribuna" };
  // The restart steps (controller/music-health.ts, #414): the browser, then PulseAudio with it, then the whole radio.
  const RESTART_STEPS = { browser: "reinicio del navegador", audio: "reinicio del audio, el navegador y el stream", stack: "reinicio de toda la radio" };
  const RECOVERY_LABELS = { replay: "tema nuevo", restart: "reinicio del motor", reload: "recarga de la página", ...RESTART_STEPS };
  const RESTART_SOURCES = { page: "la escena dejó de sonar", on_air: "no salía sonido al aire" };
  const ON_AIR_SILENT_DB = -70; // controller/music-health.ts: below it the air is fully silent, no waves either
  const dbText = (db) => `${Math.round(db) < 0 ? "−" : ""}${Math.abs(Math.round(db))} dB`;
  // How the chat is read (#513): why it is read by list, and how the chat is, which sets how often the list looks.
  const READING_WHY = { quota: "por la cuota", "stream-failing": "el stream de YouTube falla y se vuelve a probar solo", configured: "como está configurado en el servidor", cheaper: "con este ritmo del chat cuesta menos que el stream" };
  const PACE_WORDS = { active: " El chat está votando.", quiet: " El chat está tranquilo.", empty: " No hay nadie mirando." };
  // Why it composes against "Temas ya creados" (#569, controller musicSource).
  const SOURCE_REASONS = { no_approved: "No hay temas aprobados", files_missing: "Faltan los archivos de los temas", library_error: "La biblioteca no se pudo leer" };
  // The deploy's last run (infra/deploy.sh, #584).
  const DEPLOY_RESULTS = { deployed: ["Desplegado", "ok"], unchanged: ["Sin cambios", "ok"], rolled_back: ["Revertido", "danger"], held: ["Retenido", "warn"] };
  const hours = (h) => String(h).replace(".", ",");

  const card = (title, value, detail, tone, href, todo, tech) => ({ title, value, detail: detail || "", tone: tone || "", href, todo: tone === "warn" || tone === "danger" ? todo : null, tech: tech || null });

  const CARDS = {
    // The admin on its own (#598): whether the station is connected to it. Shown only there, first.
    station: (s) =>
      s.connected
        ? card("Radio", "Conectada", `${s.id} manda su estado en vivo.`, "ok", "#/monitor")
        : card("Radio", "Sin conexión", `${s.id} no está conectada al panel: no se sabe qué hace ahora. Los ajustes, los registros y la biblioteca andan igual.`, "warn", "#/monitor", "Fijate si la transmisión sigue en YouTube; la radio se vuelve a conectar sola."),
    // The emergency door (FM_ALLOW_LOCAL_UNTIL): shown only while it is open.
    door: (d, f) =>
      card("Puerta local de emergencia", `Abierta hasta ${f.dateTime(d.until)}`, "Cualquier proceso de la VM entra sin Cloudflare Access hasta esa hora.", "danger", "#/seguridad",
        "Cerrala apenas termines lo que tenías que hacer.", "Se cierra sacando FM_ALLOW_LOCAL_UNTIL del servidor."),
    stream: (s) =>
      s.connected
        ? card("Transmisión", "Escena conectada", "La escena recibe las decisiones de Claude.", "ok", "#/monitor")
        : card("Transmisión", "Sin escena", "Ningún navegador con la escena está conectado al controlador.", "danger", "#/monitor", "Mirá en Monitor si sale imagen al aire y, si no, reiniciá la radio."),
    // The music on air (the kiosk's watchdog, controller/music-health.ts): playing, or silent since when, and the
    // last recovery with its time.
    music: (m, f) => {
      const recovery = m && m.lastRecovery ? `Última recuperación: ${f.clockTime(m.lastRecovery.at)} · ${RECOVERY_LABELS[m.lastRecovery.stage] || m.lastRecovery.stage}.` : "Sin recuperaciones.";
      const air = m && m.onAir && typeof m.onAir.db === "number" ? m.onAir : null;
      const airLine = air ? `Al aire: ${dbText(air.db)} (${f.clockTime(air.at)}).` : "Al aire: sin medición.";
      const restart = m && m.lastRestart ? `Último reinicio: ${f.clockTime(m.lastRestart.at)} · ${RESTART_SOURCES[m.lastRestart.source] || m.lastRestart.source}${m.lastRestart.step ? ` · ${RESTART_STEPS[m.lastRestart.step] || m.lastRestart.step}` : ""}.` : "Sin reinicios.";
      // The kiosk's late notes (#370): only while there are any.
      const lateLine = m && m.lateNotes && m.lateNotes.perMinute > 0 ? ` Notas tarde: ${m.lateNotes.perMinute}/min.` : "";
      const last = `${airLine} ${restart} ${recovery}${lateLine}`;
      const silentTodo = "La radio se recupera sola; si en 15 minutos sigue sin sonar, reiniciala.";
      if (!m || m.state === "unknown") return card("Música", "Sin datos", `La escena del stream todavía no informó su música. ${last}`, "warn", "#/monitor", "Esperá unos minutos y, si sigue sin datos, mirá Monitor.");
      if (m.state === "silent") return card("Música", `En silencio desde ${f.clockTime(m.since)}`, last, "danger", "#/monitor", silentTodo);
      if (air && air.db < ON_AIR_SILENT_DB) return card("Música", `Sin sonido al aire desde ${f.clockTime(m.onAirSilentSince || air.at)}`, `La escena dice que suena, pero no sale sonido al stream. ${last}`, "danger", "#/monitor", silentTodo);
      return card("Música", "Sonando", last, "ok", "#/monitor");
    },
    // The chat and, on its card, the silence it warns at (settings.youtube.silentWarnHours).
    chat: (c) => {
      const source = { youtube: "YouTube", simulated: "chat emulado", none: "sin chat" }[c.source] || c.source;
      // The station is not connected (#598): nobody knows how its chat is.
      if (c.source === "unknown") return card("Chat de YouTube", "Sin datos", "La radio no está conectada al panel.", "", "#/chat");
      const silence = c.silentWarnHours ? ` Avisa si pasan ${hours(c.silentWarnHours)} h sin mensajes con gente mirando.` : "";
      return card("Chat de YouTube", c.connected ? "Conectado" : "Desconectado", `Fuente: ${source}.${silence}`, c.connected ? "ok" : "warn", "#/chat",
        "Revisá en YouTube Studio que la transmisión esté en vivo con el chat abierto.");
    },
    // YouTube's quota (controller/youtube.ts, #357): the day's count against Google's limit, the reset (midnight in
    // Los Angeles) in Argentina time, a warning above 80 % and danger while YouTube refuses for quota.
    quota: (yt, f) => {
      const q = yt.quota;
      const pct = q.perDay > 0 ? Math.round((q.used / q.perDay) * 100) : 0;
      const used = `${f.n(q.used)} / ${f.n(q.perDay)} unidades (${pct} %)`;
      // The day's spend by share (#513): reading, the replies and the margin nobody spends.
      const sh = q.shares;
      const split = sh && sh.reading && sh.messages ? ` Lectura ${f.n(sh.reading.used)} / ${f.n(sh.reading.limit)} · respuestas ${f.n(sh.messages.used)} / ${f.n(sh.messages.limit)} · margen ${f.n(sh.margin)} sin tocar.` : "";
      if (yt.state === "quota-exhausted" && yt.lastError === "readingShareSpent") return card("Cuota de YouTube", "Lectura sin cuota", `${used} · la lectura del chat gastó su parte hasta las ${f.clockTime(q.resetAt)}; las respuestas siguen con la suya.${split}`, "warn", "#/monitor", "Si pasa seguido, dale más unidades a la lectura en Chat.");
      if (yt.state === "quota-exhausted") return card("Cuota de YouTube", "Sin cuota", `${used} · sin cuota hasta ${f.clockTime(q.exhaustedUntil || q.resetAt)}; la radio sigue sonando.${split}`, "danger", "#/monitor", "No hace falta tocar nada: el chat vuelve solo cuando se renueva la cuota.");
      const over = q.used > q.perDay * 0.8;
      return card("Cuota de YouTube", over ? "Casi sin cuota" : "Bien", `${used} · se renueva a las ${f.clockTime(q.resetAt)}.${split}`, over ? "warn" : "ok", "#/monitor", "Si pasa seguido, bajá las respuestas por día en Chat.");
    },
    // How the chat is read (controller/youtube.ts status().reading, #513): the stream, near real time, or list polling
    // every N s and why. Counts and fixed words only; a warning while list polling is not by configuration.
    reading: (yt, f) => {
      const r = yt.reading;
      const pace = PACE_WORDS[r.pace] || "";
      if (r.transport === "stream") return card("Lectura del chat", "Por stream", `Por stream, casi en tiempo real.${pace}`, "ok", "#/monitor");
      const every = typeof r.everyMs === "number" && Number.isFinite(r.everyMs) && r.everyMs > 0 ? ` cada ${f.n(Math.round(r.everyMs / 1000))} s` : "";
      let detail = `Por lista${every}.`;
      if (r.reason === "quota") detail = `Por lista${every} por la cuota: el stream vuelve cuando entre (se renueva a las ${f.clockTime(yt.quota.resetAt)}).`;
      else if (r.reason === "stream-failing") detail = `Por lista${every}: ${READING_WHY["stream-failing"]}.`;
      else if (r.reason === "configured") detail = `Por lista${every}, ${READING_WHY.configured}.`;
      else if (r.reason === "cheaper") detail = `Por lista${every}: ${READING_WHY.cheaper}.`;
      // The variable is for whoever runs the server: only inside the collapsed "Detalles técnicos".
      const tech = r.reason === "configured" ? "FM_YOUTUBE_TRANSPORT=list" : null;
      const fine = r.reason === "configured" || r.reason === "cheaper";
      const todo = r.reason === "quota" ? "No hace falta tocar nada: el stream vuelve solo cuando se renueva la cuota." : "Si sigue así más de una hora, revisá en YouTube Studio que el chat esté abierto.";
      return card("Lectura del chat", "Por lista", detail + pace, fine ? "ok" : "warn", "#/monitor", todo, tech);
    },
    // Composing against "Temas ya creados" (#569): shown only while there is a reason.
    musicSource: (m) =>
      card("Qué música suena", "Compuesta en tiempo real", `Se compone en tiempo real: ${SOURCE_REASONS[m.reason] || m.reason}.`, "warn", "#/musica",
        "Aprobá temas en Sala de escucha o elegí \"Compuesta en tiempo real\" en Música."),
    // The library's sync (#596): storage the radio cannot reach; it keeps playing what is on its disk. Counts only.
    librarySync: (sync) =>
      card("Biblioteca", "Sin acceso al almacenamiento", `Suenan los temas que ya están en la máquina (${sync.verified}); faltan ${sync.missing} por traer.`, "warn", "#/musica",
        "No hace falta tocar nada: los temas que faltan se traen solos cuando vuelva el acceso."),
    // A long silence with viewers (controller/youtube.ts, #395): the chat id was re-resolved; counts only.
    silentChat: (w, f) => {
      const viewers = Number(w.viewers) || 0;
      const id = w.replaced ? "El id del chat cambió y ya se lee el nuevo." : "El id del chat era el mismo.";
      return card("Chat de YouTube sin mensajes", `${w.silentMinutes} min sin mensajes`, `${f.n(viewers)} ${viewers === 1 ? "espectador" : "espectadores"} mirando desde ${f.clockTime(w.at)}. ${id}`, "warn", "#/chat",
        "Abrí el chat en YouTube y fijate si la gente escribe y la radio no lo ve.");
    },
    // The broadcast recovery (controller/youtube.ts, #412): YouTube ended the broadcast with the stream still
    // pushing. Ids only, never a stream key, title or description.
    broadcast: (r, f) => {
      const at = f.clockTime(r.at);
      if (r.outcome === "created") {
        const how = r.restarted ? " El auto-inicio no arrancó solo: se reconectó el stream (y el navegador)." : " Arrancó sola con el auto-inicio.";
        return card("Transmisión de YouTube", "Recreada", `YouTube terminó ${r.previousId}; a las ${at} se creó ${r.newId} con el mismo título, descripción y privacidad.${how}`, "warn", "#/seguridad", "Revisá en YouTube Studio que la transmisión nueva esté en vivo.");
      }
      if (r.outcome === "refused") return card("Transmisión de YouTube", "No recreada", `YouTube terminó ${r.previousId} (${at}) y ya se había creado una en la última hora: se vuelve a probar pasada la hora.`, "danger", "#/seguridad", "Si no vuelve sola, creá la transmisión a mano en YouTube Studio.");
      return card("Transmisión de YouTube", "Falló", `A las ${at} se intentó reemplazar ${r.previousId}${r.newId ? ` con ${r.newId}` : ""} y no se completó.`, "danger", "#/seguridad", "Revisá la transmisión en YouTube Studio y creala a mano si hace falta.");
    },
    claude: (c) =>
      card("Claude", c.on ? "Prendido" : "Apagado", `${c.line}. ${c.scheduled ? "Con horario." : "Sin horario: prendido todo el día."}`, c.on ? "ok" : "warn", "#/claude", "Si no lo apagaste a propósito, prendelo en Claude o revisá su horario y su presupuesto."),
    autopilot: (a) =>
      a.active
        ? card("Autopiloto", "Activo", "Claude no respondió: Estelita de siesta y la música según la hora.", "warn", "#/registros", "Mirá en Registros el error de la última pasada; la radio sigue sola mientras tanto.")
        : card("Autopiloto", "No", "Las pasadas llegan bien.", "ok", "#/registros"),
    security: (sec, f) => card("Alertas de seguridad hoy", sec ? f.n(sec.total) : "—", "Gravedad alta, desde la medianoche.", sec && sec.total ? "danger" : sec ? "ok" : "", "#/seguridad", "Mirá en Seguridad qué pasó y bloqueá a quien haga falta."),
    usage: (t, f) => {
      const read = t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens;
      return card("Consumo hoy", `${f.n(t.brainCalls)} pasadas`, `${f.n(read)} tokens leídos · ${f.n(t.outputTokens)} escritos · equivale a ${f.usd(t.costUsd)}.`, "info", "#/costos");
    },
    // The composer model and what a track cost today on average (today's composer calls).
    musicToday: (m, f) => {
      const c = m.composer;
      const tracks = (c && c.tracks) || 0;
      const detail = tracks ? `${f.usd(c.costUsd / tracks)} por tema en promedio · ${f.n(tracks)} ${tracks === 1 ? "tema compuesto" : "temas compuestos"} hoy.` : "— por tema: Claude no compuso temas hoy.";
      return card("Música hoy", MODEL_NAMES[m.model] || m.model, detail, "info", "#/musica");
    },
    visits: (v) => card("Visitas", v.now ? GROUP_VISITS[v.now.kind] || `${v.now.name} en la playa` : "Nadie", v.waiting.length ? `${v.waiting.length} esperando en la fila.` : "Nadie en la fila.", v.now ? "info" : "", "#/al-aire"),
    nextPass: (p, f) =>
      card("Próxima pasada", p.running ? "Decidiendo…" : f.countdown(p.nextAt - Date.now()), [p.blockLine, p.round ? `Última: pasada ${p.round}.` : "Todavía no hubo pasadas."].filter(Boolean).join(" · "), "", "#/registros"),
    // The public site's feed (#331): counts only. Off without its settings; retrying while the site does not answer.
    feed: (fd, f) => {
      if (!fd) return card("Sitio público", "Apagado", "Falta su configuración en el servidor: la radio no manda nada al sitio.", "", "#/datos", null, "Sin FM_SITE_INGEST_URL o FM_PUBLIC_FEED_TOKEN.");
      const d = fd.dropped;
      const detail = `${f.n(fd.sent)} mensajes enviados · ${f.n(fd.failed)} envíos fallidos · descartados: ${f.n(d.invalid)} fuera de la lista permitida, ${f.n(d.overflow + d.stale)} viejos o de más, ${f.n(d.refused)} rechazados por el sitio.`;
      if (fd.retryMs > 0) return card("Sitio público", "Reintentando", `${detail} Próximo intento en ${Math.round(fd.retryMs / 1000)} s; la radio sigue igual.`, "warn", "#/datos", "Si sigue reintentando en una hora, revisá que el sitio esté andando.");
      return card("Sitio público", "Enviando", detail, d.invalid || fd.errors ? "warn" : "ok", "#/datos", "Revisá con quien mantiene el sitio por qué descarta o rechaza mensajes.");
    },
    // The deploy (infra/deploy.sh, 5 minutes after each run ends, #584): the commit on air and its title, when it went
    // out, the last run's result and the pin. Only from a valid status file.
    deploy: (d, f) => {
      const [label, tone] = DEPLOY_RESULTS[d.result] || ["—", ""];
      const parts = [`Al aire: ${d.commit}${d.title ? ` · ${d.title}` : ""}.`];
      parts.push(d.deployedAt ? `Desplegado ${f.dateTime(Date.parse(d.deployedAt))}.` : "Puesto a mano, sin despliegue automático todavía.");
      if (d.refused) parts.push(`${d.refused} no pasó la prueba al aire: se volvió a ${d.commit} y no se reintenta hasta que main cambie.`);
      if (d.result === "held") parts.push(d.hold ? `Fijado en ${d.hold}: no se despliega main hasta soltarlo.` : "Fijado a mano: no se despliega main hasta soltarlo.");
      parts.push(`Revisado ${f.dateTime(Date.parse(d.checkedAt))}.`);
      const todo = d.result === "rolled_back" ? "Mirá en Seguridad por qué no pasó la prueba al aire; la radio sigue con la versión anterior." : "Soltalo cuando quieras que main vuelva a desplegarse solo.";
      return card("Despliegue", label, parts.join(" "), tone, d.result === "rolled_back" ? "#/seguridad" : "#/monitor", todo,
        "infra/deploy.sh revisa main 5 minutos después de cada revisión (fm-deploy.timer). Fijar, soltar y volver atrás a mano: infra/README.md, \"Deploys\".");
    },
    storage: (db, f) =>
      card("Base de datos", db.over ? "Pasó el aviso" : "Bien", `${f.megabytes(db.bytes)} de ${f.n(db.warnMb)} MB de aviso · ${db.lastBackup ? `copia ${f.dateTime(db.lastBackup.at)}` : db.lastBackup === undefined ? "la copia la hace la radio" : "sin copia todavía"}.`, db.over ? "warn" : "ok", "#/datos",
        "Bajá cuántos días se guardan los registros o subí el aviso en Datos y retención."),
  };
  const KINDS = Object.keys(CARDS);

  function homeCard(kind, state, fmt) {
    const make = Object.hasOwn(CARDS, kind) ? CARDS[kind] : null;
    if (!make) throw new RangeError(`homeCard: unknown kind ${kind}`);
    return make(state, fmt || (typeof window !== "undefined" && window.FMUI));
  }

  return { KINDS, homeCard };
});
