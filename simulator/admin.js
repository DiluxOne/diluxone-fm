// Administración: the pages production and development share (Inicio, Monitor, Claude, En pantalla, Moderación,
// Seguridad, Registros, Resumen, Costos, Pedidos sin cubrir, Configuración). It reads the live state from the app and the history
// from FMAPI; nothing here emulates anything.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el, n, usd } = ui;

  const DAYS = ["D", "L", "M", "M", "J", "V", "S"];
  const MODES = { autopilot: "autopiloto", off: "Claude apagado", normal: "normal" };
  const REASONS = { link: "links", manipulation: "manipulación", repeat: "repetidos", empty: "vacíos", blocked: "bloqueados", harm: "contra Estelita", abuse: "insultos o amenazas", sexual: "sexuales" };
  const SECURITY_TYPES = { manipulation: "Manipulación", spam: "Spam o links", blocked: "Bloqueado", access: "Acceso", settings: "Ajustes" };
  const SEVERITY = { info: ["Información", "badge info"], warn: ["Aviso", "badge warn"], high: ["Alta", "badge danger"] };
  const CHAT_MAX = 400;
  const GROUP_VISITS = { greet_group: "Visita en grupo", crowd_greet: "Saludo a la tribuna" };

  let app = null;
  let current = null; // the page on screen

  // ---- Inicio --------------------------------------------------------------------------------------------
  let securityToday = null; // { total, stub }
  function healthCard(title, value, detail, tone, href) {
    const card = el("div", "card");
    const head = el("div", "card-head");
    const badge = el("span", `badge ${tone || ""}`);
    badge.append(el("span", "dot"), document.createTextNode(value));
    head.append(el("h2", "", title), badge);
    card.append(head);
    if (detail) card.append(el("p", "muted", detail));
    if (!href) return card;
    const a = el("a", "card-link");
    a.href = href;
    a.append(card);
    return a;
  }
  function renderHome() {
    const s = app.state;
    if (!s.settings) return;
    const box = $("home-cards");
    box.classList.add("health");
    const cards = [];
    const h = s.health || { sceneConnected: false, chat: { source: "none", connected: false } };
    cards.push(healthCard("Transmisión", h.sceneConnected ? "Escena conectada" : "Sin escena", h.sceneConnected ? "La escena recibe las decisiones de Claude." : "Ningún navegador con la escena está conectado al controlador.", h.sceneConnected ? "ok" : "danger", "#/monitor"));
    const chatSource = { youtube: "YouTube", simulated: "chat emulado", none: "sin chat" }[h.chat.source] || h.chat.source;
    cards.push(healthCard("Chat de YouTube", h.chat.connected ? "Conectado" : "Desconectado", `Fuente: ${chatSource}.`, h.chat.connected ? "ok" : "warn", "#/monitor"));
    const b = s.brain;
    const schedule = s.settings.brain.schedule.enabled ? "Con horario." : "Sin horario: prendido todo el día.";
    cards.push(healthCard("Claude", b && b.on ? "Prendido" : "Apagado", `${app.brainLine(b)}. ${schedule}`, b && b.on ? "ok" : "warn", "#/claude"));
    const mode = (s.sceneState && s.sceneState.mode) || (s.lastReport && s.lastReport.mode) || "normal";
    cards.push(healthCard("Autopiloto", mode === "autopilot" ? "Activo" : "No", mode === "autopilot" ? "Claude no respondió: Estelita de siesta y la música según la hora." : "Las rondas llegan bien.", mode === "autopilot" ? "warn" : "ok"));
    const sec = securityToday;
    cards.push(healthCard("Alertas de seguridad hoy", sec && !sec.stub ? n(sec.total) : "—", sec && sec.stub ? "Llegan con el registro de seguridad." : "Gravedad alta, desde la medianoche.", sec && !sec.stub && sec.total ? "danger" : "", "#/seguridad"));
    const t = s.usage && s.usage.today;
    if (t) {
      const read = t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens;
      cards.push(healthCard("Consumo hoy", `${n(t.brainCalls)} rondas`, `${n(read)} tokens leídos · ${n(t.outputTokens)} escritos · equivale a ${usd(t.costUsd)}.`, "info", "#/costos"));
    }
    const v = s.visits;
    if (v) cards.push(healthCard("Visitas", v.now ? GROUP_VISITS[v.now.kind] || `${v.now.name} en la playa` : "Nadie", v.waiting.length ? `${v.waiting.length} esperando en la fila.` : "Nadie en la fila.", v.now ? "info" : ""));
    cards.push(healthCard("Próxima ronda", s.running ? "Decidiendo…" : ui.countdown(s.nextAt - Date.now()), s.lastReport && s.lastReport.round ? `Última: ronda ${s.lastReport.round}.` : "Todavía no hubo rondas.", "", "#/registros"));

    box.replaceChildren(...cards);
    $("home-updated").textContent = `Actualizado ${ui.clockTime(Date.now(), true)}`;
  }
  // The optional live preview: off until asked, so it never counts as a connected scene by itself.
  let previewOn = false;
  function renderPreview() {
    const box = $("home-preview");
    const head = el("div", "card-head");
    head.append(el("h2", "", "Vista previa"));
    head.append(ui.button(previewOn ? "Ocultar" : "Mostrar", () => {
      previewOn = !previewOn;
      renderPreview();
    }, { className: "btn sm" }));
    if (!previewOn) {
      box.replaceChildren(head, el("p", "muted", "Una miniatura de la escena en vivo. Tocá Mostrar, o abrí el Monitor."));
      return;
    }
    const a = el("a", "preview");
    a.href = "#/monitor";
    a.title = "Abrir el Monitor";
    const frame = el("iframe");
    frame.title = "Vista previa de la escena";
    frame.tabIndex = -1;
    frame.src = app.sceneUrl();
    a.append(frame, el("span", "", "Abrir Monitor"));
    box.replaceChildren(head, a);
  }
  async function loadSecurityToday() {
    const t = ui.today();
    const page = await api.security({ from: t, to: t, severity: "high", pageSize: 1 }).catch(() => null);
    securityToday = page ? { total: page.total, stub: Boolean(page.stub) } : null;
    const badge = $("nav-security");
    badge.hidden = !(securityToday && !securityToday.stub && securityToday.total);
    if (!badge.hidden) badge.textContent = n(securityToday.total);
  }

  // ---- Monitor -------------------------------------------------------------------------------------------
  const seen = new Set();
  function chatLine(m) {
    const li = el("li", m.bot ? "bot" : "");
    const name = m.bot ? "DiluxOne FM" : m.author;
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
  function renderMonitorInfo() {
    const s = app.state;
    $("monitor-status").textContent = s.running ? "· Claude está decidiendo…" : `· próxima ronda en ${ui.countdown(s.nextAt - Date.now())}`;
    const r = s.lastReport;
    const box = $("monitor-round");
    if (!r) {
      box.replaceChildren(el("p", "muted", "Todavía no hubo rondas."));
      return;
    }
    const rec = toRecordLike(r);
    const kv = el("dl", "kv");
    for (const [k, v] of [
      ["Ronda", rec.round || "salteada"],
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
    }, { className: "btn sm ghost" });
    li.append(days, el("span", "muted", "de"), from, el("span", "muted", "a"), to, remove);
    return li;
  }
  function renderWindows() {
    const list = $("windows");
    list.replaceChildren(...draftWindows.map(windowRow));
    if (!draftWindows.length) list.append(el("li", "muted", "Sin franjas: con el horario activado, Claude no se prendería nunca."));
  }
  function selectValue(id, value) {
    const select = $(id);
    if (![...select.options].some((o) => Number(o.value) === value)) select.append(el("option", "", String(value)));
    select.value = String(value);
  }
  function renderSettings() {
    const { settings: s, brain } = app.state;
    const first = !renderSettings.done;
    renderSettings.done = true;
    const sw = $("brain-enabled");
    sw.setAttribute("aria-checked", String(s.brain.enabled));
    sw.querySelector(".label").textContent = s.brain.enabled ? "Claude prendido" : "Claude apagado";
    $("brain-now").textContent = `Ahora: ${app.brainLine(brain)}`;
    $("override-clear").disabled = !s.brain.override;
    if (first || !$("windows").contains(document.activeElement)) {
      $("schedule-enabled").checked = s.brain.schedule.enabled;
      draftWindows = s.brain.schedule.windows.map((w) => ({ ...w, days: [...w.days] }));
      renderWindows();
    }
    selectValue("round-seconds", s.rounds.roundSeconds);
    selectValue("max-per-hour", s.rounds.maxPerHour);
    if (document.activeElement !== $("replies-per-day")) $("replies-per-day").value = s.rounds.repliesPerDay;
    for (const box of document.querySelectorAll("[data-screen]")) box.checked = s.onScreen[box.dataset.screen];
    if (first || document.activeElement !== $("blocked-authors")) $("blocked-authors").value = s.moderation.blockedAuthors.join("\n");
    if (first || document.activeElement !== $("blocked-words")) $("blocked-words").value = s.moderation.blockedWords.join("\n");
  }
  function renderUsageToday() {
    const t = app.state.usage && app.state.usage.today;
    if (!t) return;
    const kv = $("usage-today");
    kv.replaceChildren();
    for (const [k, v] of [
      ["Rondas con Claude", n(t.brainCalls)],
      ["Tokens leídos", n(t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens)],
      ["Tokens escritos", n(t.outputTokens)],
      ["Equivale a (API)", usd(t.costUsd)],
      ["Demora media", t.brainCalls ? ui.seconds(t.brainMs / t.brainCalls) : "—"],
      ["Rondas con Claude apagado", n(t.skippedOff)],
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
    });
    $("schedule-save").addEventListener("click", async () => {
      const res = await api.settings({ brain: { schedule: { enabled: $("schedule-enabled").checked, windows: draftWindows } } });
      if (res && res.settings) ui.toast("Horario guardado");
    });
    $("round-seconds").addEventListener("change", (e) => api.settings({ rounds: { roundSeconds: Number(e.target.value) } }));
    $("max-per-hour").addEventListener("change", (e) => api.settings({ rounds: { maxPerHour: Number(e.target.value) } }));
    $("replies-per-day").addEventListener("change", (e) => api.settings({ rounds: { repliesPerDay: Number(e.target.value) } }));
    setupAccount();
  }

  // ---- Claude › Cuenta ----------------------------------------------------------------------------------
  const BILLING = { subscription: "Tu suscripción", api: "API (pago por uso)" };
  let accountState = null;
  let pendingBilling = null;
  function renderAccount() {
    const a = accountState;
    if (!a) return;
    // Production offers only the API: Anthropic's terms ask for it for public services.
    const production = !app.state.dev;
    document.querySelector('[data-billing="subscription"]').hidden = production;
    $("account-why").hidden = !production;
    $("account-now").textContent = `En uso: ${BILLING[a.billing]}`;
    $("account-now").className = "badge ok";
    for (const b of document.querySelectorAll("[data-billing]")) b.setAttribute("aria-checked", String(b.dataset.billing === a.billing));
    for (const span of document.querySelectorAll("[data-cred]")) {
      const c = a.credentials[span.dataset.cred];
      span.className = `cred ${c.present === true ? "ok" : c.present === false ? "missing" : ""}`;
      span.textContent = c.present === true ? `✔ ${c.name} cargada` : c.present === false ? `✖ Falta ${c.name}` : `${c.name}: sin datos todavía`;
    }
    $("account-note").textContent = a.stub ? "Vista previa: el cambio de cuenta se habilita cuando el servidor tenga la API de cuenta." : "";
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
        const warn = cred.present === false ? ` Ojo: falta ${cred.name} en el servidor, así Claude no va a poder responder.` : "";
        $("account-confirm-text").textContent =
          pendingBilling === "api"
            ? `¿Pasar a ${BILLING.api}? Desde la próxima ronda cada llamada a Claude se cobra por token.${warn}`
            : `¿Volver a ${BILLING.subscription}? Desde la próxima ronda Claude usa los límites de tu plan.${warn}`;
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
      accountState = await api.account(app.state.config.mode);
      renderAccount();
    });
  }
  async function loadAccount() {
    accountState = await api.account(app.state.config.mode).catch(() => null);
    renderAccount();
  }

  // ---- En pantalla y Moderación ------------------------------------------------------------------------
  function setupScreenAndModeration() {
    for (const box of document.querySelectorAll("[data-screen]")) {
      box.addEventListener("change", async () => {
        const res = await api.settings({ onScreen: { [box.dataset.screen]: box.checked } });
        if (res && res.settings) $("screen-saved").textContent = `Guardado a las ${ui.clockTime(Date.now())}.`;
      });
    }
    const lines = (id) => $(id).value.split("\n").map((s) => s.trim()).filter(Boolean);
    $("moderation-save").addEventListener("click", async () => {
      const res = await api.settings({ moderation: { blockedAuthors: lines("blocked-authors"), blockedWords: lines("blocked-words") } });
      if (res && res.settings) {
        $("moderation-saved").textContent = `Guardado a las ${ui.clockTime(Date.now())}.`;
        ui.toast("Moderación guardada");
      }
    });
    $("strikes").replaceChildren(el("p", "muted", "Quién recibió advertencias por intentar manipular a Claude o mandar spam. Aparecen acá cuando el servidor tenga el registro de seguridad."));
  }

  // ---- Seguridad -----------------------------------------------------------------------------------------
  let securityPage = 1;
  const securityParams = () => ({ from: $("sec-from").value, to: $("sec-to").value, type: $("sec-type").value, severity: $("sec-severity").value, q: $("sec-q").value.trim() });
  async function loadSecurity(page = 1) {
    securityPage = page;
    const data = await api.security({ ...securityParams(), page });
    $("security-note").textContent = data.stub ? "Vista previa: el registro de seguridad aparece cuando el servidor tenga la API (GET /api/security)." : "";
    ui.table($("security-table"), {
      caption: "Registro de seguridad",
      columns: [
        { label: "Fecha y hora", value: (r) => ui.dateTime(r.at), nowrap: true },
        { label: "Gravedad", value: (r) => el("span", (SEVERITY[r.severity] || [, "badge"])[1], (SEVERITY[r.severity] || [r.severity])[0]) },
        { label: "Tipo", value: (r) => SECURITY_TYPES[r.type] || r.type, nowrap: true },
        { label: "Quién", value: (r) => r.actor, nowrap: true },
        { label: "Qué pasó", value: (r) => r.message, width: "280px" },
      ],
      rows: data.items,
      empty: data.stub ? "Todavía no hay registro de seguridad." : "Nada en este período.",
      onRow: (r) => ui.drawer("Evento de seguridad", [kvList([["Fecha y hora", ui.dateTime(r.at)], ["Gravedad", (SEVERITY[r.severity] || [r.severity])[0]], ["Tipo", SECURITY_TYPES[r.type] || r.type], ["Quién", r.actor]]), el("p", "", r.message), el("h3", "", "Detalle"), code(r.details)]),
      page,
      pageSize: data.pageSize || api.PAGE_SIZE,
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
    $("security-csv").addEventListener("click", () => {
      const a = el("a");
      a.href = api.securityCsv(securityParams());
      a.download = `seguridad-${$("sec-from").value}-${$("sec-to").value}.csv`;
      a.click();
    });
  }

  // ---- Pedidos sin cubrir --------------------------------------------------------------------------------
  const UNCOVERED_KINDS = { artist: "Artista", song: "Tema", genre: "Estilo", other: "Otro" };
  const BACKLOG = { pendiente: "Pendiente", investigando: "Investigando", agregado: "Agregado" };
  const playedInstead = (u) => (u.mappedTo ? app.state.config.catalog.genreLabels[u.mappedTo] || u.mappedTo : "—");
  const uncoveredParams = () => ({ from: $("unc-from").value, to: $("unc-to").value });
  async function loadUncovered() {
    const [data, list] = await Promise.all([api.uncovered(uncoveredParams()), api.backlog()]);
    const inBacklog = new Set(list.items.map((b) => `${b.kind}|${b.name.toLowerCase()}`));
    ui.table($("uncovered-table"), {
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
              loadUncovered();
            });
            return b;
          },
        },
      ],
      rows: data.items,
      empty: data.stub ? "Todavía no hay registro de pedidos sin cubrir." : "Nada en este período.",
      onRow: (u) => ui.drawer(u.name, [kvList([["Tipo", UNCOVERED_KINDS[u.kind] || u.kind], ["Veces", n(u.count)], ["Sonó en su lugar", playedInstead(u)], ["Primera vez", ui.dateTime(u.firstAt)], ["Última vez", ui.dateTime(u.lastAt)]]), el("h3", "", "Ejemplos"), ...u.examples.map((x) => el("p", "", `«${x}»`))]),
    });
    ui.table($("backlog-table"), {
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
  function setupUncovered() {
    const t = ui.today();
    $("unc-from").value = ui.addDays(t, -29);
    $("unc-to").value = t;
    $("uncovered-filters").addEventListener("submit", (e) => {
      e.preventDefault();
      loadUncovered();
    });
    $("uncovered-csv").addEventListener("click", () => {
      const a = el("a");
      a.href = api.uncoveredCsv(uncoveredParams());
      a.download = `pedidos-sin-cubrir-${$("unc-from").value}-${$("unc-to").value}.csv`;
      a.click();
    });
  }

  // ---- Registros -----------------------------------------------------------------------------------------
  function outcome(r) {
    if (r.skipped === "no-requests") return "Sin pedidos válidos: no se llamó a Claude";
    if (r.skipped === "hourly-cap") return "Tope de rondas por hora";
    if (r.skipped === "brain-off") return "Claude apagado: no se lo llamó";
    if (r.errors && r.errors.length) return `Descartada: ${r.errors.join("; ")}`;
    return r.screen || "—";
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
    if (r.chatReply) nodes.push(el("h3", "", "El bot escribió en el chat"), el("p", "", r.chatReply));
    const groups = (r.decision && r.decision.groups) || [];
    if (groups.length) {
      const list = el("ul", "groups");
      for (const g of groups) {
        const li = el("li");
        li.append(el("span", g.applied ? "applied" : "", `${g.applied ? "✔ " : ""}${g.request}${g.note ? ` — ${g.note}` : ""}`), el("span", "muted", `${g.votes} voto${g.votes === 1 ? "" : "s"}`));
        list.append(li);
      }
      nodes.push(el("h3", "", "Lo que pidió el público, agrupado"), list);
    }
    if (r.dropped && r.dropped.length) {
      const counts = {};
      for (const d of r.dropped) counts[d.reason] = (counts[d.reason] || 0) + 1;
      nodes.push(el("h3", "", "Filtrados"), el("p", "", Object.entries(counts).map(([k, v]) => `${v} ${REASONS[k] || k}`).join(" · ")));
    }
    nodes.push(el("h3", "", "Lo que recibió Claude"), code(r.input), el("h3", "", "Lo que decidió Claude"), code(r.decision));
    ui.drawer(r.round ? `Ronda ${r.round}` : "Ronda salteada", nodes);
  }
  let roundsPage = 1;
  async function loadRounds(page = 1) {
    roundsPage = page;
    const data = await api.rounds({ from: $("rnd-from").value, to: $("rnd-to").value, outcome: $("rnd-outcome").value, q: $("rnd-q").value.trim(), page });
    $("rounds-note").textContent = data.stub ? "Vista previa: muestra las rondas desde que abriste esta página. El historial completo llega con la API (GET /api/rounds)." : "";
    ui.table($("rounds-table"), {
      caption: "Historial de rondas",
      columns: [
        { label: "Fecha y hora", value: (r) => ui.dateTime(r.at), nowrap: true },
        { label: "Ronda", value: (r) => r.round || "—", num: true },
        { label: "Modo", value: (r) => MODES[r.mode] || r.mode, nowrap: true },
        { label: "Mensajes", value: (r) => n(r.messages), num: true },
        { label: "Válidos", value: (r) => n(r.valid), num: true },
        { label: "Filtrados", value: (r) => n(r.filtered), num: true },
        { label: "Claude", value: (r) => ui.seconds(r.brainMs), num: true },
        { label: "Tokens", value: (r) => (r.outputTokens == null ? "—" : n(r.outputTokens)), num: true },
        { label: "Resultado", value: outcome, width: "220px" },
      ],
      rows: data.items,
      empty: "No hay rondas en este período.",
      onRow: roundDrawer,
      page,
      pageSize: data.pageSize || api.PAGE_SIZE,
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
    statsData = await api.stats(range);
    const d = statsData;
    const t = d.totals;
    $("stats-note").textContent = d.stub ? "Vista previa: con los últimos 7 días que guarda el proceso. Rangos más largos llegan con la API (GET /api/stats)." : "";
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
        ["Rondas", n(t.rounds)],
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
    { label: "Día", value: (d) => ui.dayLabel(d.date), nowrap: true, csv: (d) => d.date },
    { label: "Mensajes", value: (d) => n(d.messages), num: true, csv: (d) => d.messages },
    { label: "Personas", value: (d) => n(d.authors), num: true, csv: (d) => d.authors },
    { label: "Filtrados", value: (d) => n(d.filtered), num: true, csv: (d) => d.filtered },
    { label: "Rondas", value: (d) => n(d.rounds), num: true, csv: (d) => d.rounds },
    { label: "Claude prendido (min)", value: (d) => n(d.brainOnMinutes), num: true, csv: (d) => d.brainOnMinutes },
    { label: "Autopiloto (min)", value: (d) => n(d.autopilotMinutes), num: true, csv: (d) => d.autopilotMinutes },
    { label: "Visitas", value: (d) => n(d.visitsDone), num: true, csv: (d) => d.visitsDone },
    { label: "En pantalla", value: (d) => n((d.greetingsShown || 0) + d.shownOnScreen), num: true, csv: (d) => (d.greetingsShown || 0) + d.shownOnScreen },
    { label: "Equivale a", value: (d) => usd(d.costUsd), num: true, csv: (d) => d.costUsd },
  ];
  function setupStats() {
    const picker = ui.rangePicker({ presets: $("stats-presets"), from: $("stats-from"), to: $("stats-to"), onChange: loadStats });
    setupStats.picker = picker;
    $("stats-csv").addEventListener("click", () => {
      const r = picker.get();
      api.csvOrLocal(api.statsCsv(r), `resumen-${r.from}-${r.to}.csv`, STATS_COLUMNS.map((c) => c.label), () => (statsData ? statsData.days.map((d) => STATS_COLUMNS.map((c) => c.csv(d))) : []));
    });
  }

  // ---- Costos --------------------------------------------------------------------------------------------
  let costsData = null;
  const monthOf = (date) => date.slice(0, 7);
  function groupCosts(days, by) {
    if (by === "day") return days;
    const months = new Map();
    for (const d of days) {
      const m = months.get(monthOf(d.date)) || { date: monthOf(d.date), claude: { rounds_usd: 0, composer_usd: 0, tokens: { in: 0, out: 0, cache_read: 0, cache_write: 0 }, equivalent_usd: 0, limit_warnings: 0 }, infra_usd: 0, total_usd: 0, hours_on_air: 0 };
      m.claude.rounds_usd += d.claude.rounds_usd;
      m.claude.composer_usd += d.claude.composer_usd;
      for (const k of Object.keys(m.claude.tokens)) m.claude.tokens[k] += d.claude.tokens[k] || 0;
      m.claude.equivalent_usd += d.claude.equivalent_usd;
      m.claude.limit_warnings += d.claude.limit_warnings;
      m.infra_usd += d.infra_usd;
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
    { label: "Período", value: (d) => (d.date.length === 7 ? ui.monthLabel(d.date) : ui.dayLabel(d.date)), nowrap: true, csv: (d) => d.date },
    { label: "Rondas", value: (d) => usd(d.claude.rounds_usd), num: true, csv: (d) => d.claude.rounds_usd },
    { label: "Música", value: (d) => usd(d.claude.composer_usd), num: true, csv: (d) => d.claude.composer_usd },
    { label: "Tokens leídos / escritos", value: (d) => `${n(d.claude.tokens.in + d.claude.tokens.cache_read + d.claude.tokens.cache_write)} / ${n(d.claude.tokens.out)}`, num: true, csv: (d) => `${d.claude.tokens.in + d.claude.tokens.cache_read + d.claude.tokens.cache_write}/${d.claude.tokens.out}` },
    { label: "Equivale a (API)", value: (d) => usd(d.claude.equivalent_usd), num: true, csv: (d) => d.claude.equivalent_usd },
    { label: "Avisos de límite", value: (d) => n(d.claude.limit_warnings), num: true, csv: (d) => d.claude.limit_warnings },
    { label: "Infraestructura", value: (d) => usd(d.infra_usd), num: true, csv: (d) => d.infra_usd },
    { label: "Total", value: (d) => usd(d.total_usd), num: true, csv: (d) => d.total_usd },
  ];
  function costCard(title, value, detail) {
    const card = el("div", "card");
    card.append(el("span", "stat-label", title), el("span", "stat", value));
    if (detail) card.append(el("span", "muted", detail));
    return card;
  }
  async function loadCosts(range) {
    costsData = await api.costs(range || setupCosts.picker.get());
    const c = costsData;
    $("costs-note").textContent = c.stub ? "Vista previa: solo el equivalente por API de Claude de los últimos 7 días. Los costos reales, la infraestructura y los presupuestos llegan con la API (GET /api/costs)." : "";
    const sum = (f) => c.days.reduce((s, d) => s + f(d), 0);
    const claude = sum((d) => d.claude.rounds_usd + d.claude.composer_usd);
    const equivalent = sum((d) => d.claude.equivalent_usd);
    const warnings = sum((d) => d.claude.limit_warnings);
    const infra = sum((d) => d.infra_usd);
    const total = sum((d) => d.total_usd);
    const hours = sum((d) => d.hours_on_air || 0) || c.hours_on_air || 0;
    const subscription = (c.billing || (accountState && accountState.billing)) !== "api";
    $("costs-cards").replaceChildren(
      costCard("Total del período", usd(total, 2), "Claude + infraestructura"),
      costCard("Claude", usd(claude, 2), `Rondas ${usd(sum((d) => d.claude.rounds_usd), 2)} · música ${usd(sum((d) => d.claude.composer_usd), 2)}`),
      subscription
        ? costCard("Equivale por API", usd(equivalent, 2), `Con la suscripción no se paga por token · ${n(warnings)} ${warnings === 1 ? "aviso" : "avisos"} de límite del plan`)
        : costCard("Avisos de límite", n(warnings), "Por API no hay límites del plan"),
      costCard("Infraestructura", usd(infra, 2), "VM, tráfico, disco e IP"),
      costCard("Mes hasta hoy", usd(c.month_to_date_usd, 2), `Proyección a fin de mes: ${usd(c.projected_month_usd, 2)}`),
      costCard("Costo por hora al aire", hours ? usd(total / hours, 3) : "—", hours ? `${n(Math.round(hours))} horas al aire en el período` : "Sin horas al aire en el período"),
    );
    const b = c.budgets || {};
    const todayRow = c.days.find((d) => d.date === ui.today());
    $("costs-budgets").replaceChildren(meter("Hoy", todayRow ? todayRow.total_usd : 0, b.daily_usd), meter("Este mes", c.month_to_date_usd, b.monthly_usd));
    if (document.activeElement !== $("budget-daily")) $("budget-daily").value = b.daily_usd ?? "";
    if (document.activeElement !== $("budget-monthly")) $("budget-monthly").value = b.monthly_usd ?? "";
    $("budget-stop").checked = Boolean(b.stop_brain_at_budget);
    for (const id of ["budget-daily", "budget-monthly", "budget-stop", "budget-save"]) $(id).disabled = Boolean(c.stub);

    const by = $("costs-group").value;
    const rows = groupCosts(c.days, by);
    $("costs-table-title").textContent = by === "month" ? "Mes por mes" : "Día por día";
    const byDate = new Map(rows.map((x) => [x.date, x]));
    const keys = by === "month" ? rows.map((x) => x.date) : ui.daysBetween(c.from || range?.from || rows[0]?.date, c.to || range?.to || rows.at(-1)?.date);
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
  function setupCosts() {
    setupCosts.picker = ui.rangePicker({ presets: $("costs-presets"), from: $("costs-from"), to: $("costs-to"), initial: "month", onChange: loadCosts });
    $("costs-group").addEventListener("change", () => loadCosts());
    $("budget-save").addEventListener("click", async () => {
      const num = (id) => ($(id).value === "" ? null : Number($(id).value));
      const res = await api.setBudgets({ daily_usd: num("budget-daily"), monthly_usd: num("budget-monthly"), stop_brain_at_budget: $("budget-stop").checked });
      if (res.error) return;
      ui.toast("Presupuesto guardado");
      loadCosts();
    });
    $("costs-csv").addEventListener("click", () => {
      const r = setupCosts.picker.get();
      api.csvOrLocal(api.costsCsv(r), `costos-${r.from}-${r.to}.csv`, COST_COLUMNS.map((c) => c.label), () => (costsData ? groupCosts(costsData.days, $("costs-group").value).map((d) => COST_COLUMNS.map((c) => c.csv(d))) : []));
    });
  }

  // ---- Configuración -------------------------------------------------------------------------------------
  function renderConfig() {
    const c = app.state.config;
    const kv = $("config-general");
    kv.replaceChildren();
    for (const [k, v] of [
      ["Entorno", c.mode === "development" ? "Desarrollo (npm run dev)" : "Producción (npm run control)"],
      ["Puerto de la escena", c.scenePort],
      ["Puerto del WebSocket", c.wsPort],
      ["Zona horaria", "Argentina (UTC−3)"],
      ["Ronda cada", `${app.state.settings.rounds.roundSeconds} s`],
    ]) kv.append(el("dt", "", k), el("dd", "", String(v)));
    $("config-retention").replaceChildren(
      el("p", "", "El resumen diario guarda solo cuentas y pedidos resumidos: nunca textos del chat ni nombres."),
      el("p", "muted", "Cuántos días se guardan las rondas y el registro de seguridad se configura acá cuando el servidor tenga el almacén de datos."),
    );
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
      loadAccount();
    },
    seguridad: () => loadSecurity(securityPage),
    "sin-cubrir": loadUncovered,
    registros: () => loadRounds(roundsPage),
    resumen: () => (setupStats.started ? loadStats(setupStats.picker.get()) : ((setupStats.started = true), setupStats.picker.init())),
    costos: () => {
      if (!accountState) loadAccount();
      if (setupCosts.started) loadCosts();
      else {
        setupCosts.started = true;
        setupCosts.picker.init();
      }
    },
    configuracion: renderConfig,
  };
  function show(page) {
    current = page;
    for (const section of document.querySelectorAll("#content > .page")) section.hidden = section.dataset.page !== page;
    for (const a of document.querySelectorAll("#sidebar a")) {
      if (a.dataset.page === page) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    // The monitor's scene runs only while the Monitor is on screen.
    const frame = $("monitor-scene");
    if (page === "monitor" && !frame.src) frame.src = app.sceneUrl();
    if (page === "monitor") $("monitor-chat").scrollTop = $("monitor-chat").scrollHeight;
    if (page !== "monitor" && frame.src) frame.removeAttribute("src");
    if (page !== "inicio" && previewOn) {
      previewOn = false;
      renderPreview();
    }
    (LOADERS[page] || (() => {}))();
  }

  function init(appRef) {
    app = appRef;
    ui.split($("monitor-split"), "monitor");
    setupClaude();
    setupScreenAndModeration();
    setupSecurity();
    setupUncovered();
    setupRounds();
    setupStats();
    setupCosts();
    const chatInfo = app.state.health && app.state.health.chat;
    $("monitor-chat-source").textContent = chatInfo && chatInfo.source === "simulated" ? "emulado (laboratorio)" : "solo lectura";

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
    app.on("state", () => current === "inicio" && renderHome());
    app.on("tick", () => {
      if (current === "monitor") renderMonitorInfo();
      if (current === "inicio") {
        const next = [...$("home-cards").querySelectorAll("h2")].find((h) => h.textContent === "Próxima ronda");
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
  }

  window.FMAdmin = { init, show };
})();
