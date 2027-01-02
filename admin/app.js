// The control center's shell: reads GET /api/config, opens the one live event stream (SSE), keeps the shared
// state, and routes between the two views that never mix on one screen:
// - Administración (#/inicio, #/monitor, …): what production shows, in both environments.
// - Laboratorio (#/laboratorio): emulation, only when this process runs in development (FM_MODE).
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $ } = ui;
  // Administración's pages, by what an admin tunes (#526): Al aire, Música, Chat, Claude, the reports, Datos y retención.
  const PAGES = ["inicio", "monitor", "al-aire", "musica", "escucha", "chat", "claude", "resumen", "costos", "registros", "seguridad", "pedidos", "datos"];
  const LAB = "laboratorio";
  const REPORTS_KEPT = 30; // the recent passes as they happened (with what each message was read as), in memory only
  const TITLES = { inicio: "Inicio", monitor: "Monitor", "al-aire": "Al aire", musica: "Música", escucha: "Sala de escucha", chat: "Chat", claude: "Claude", resumen: "Resumen", costos: "Costos", registros: "Registros", seguridad: "Seguridad", pedidos: "Pedidos sin cubrir", datos: "Datos y retención", laboratorio: "Laboratorio" };
  // The routes before the regroup, so a saved link still works: the page that now holds their controls, and the
  // card to scroll to when the old page became part of a new one. A fixed map read by key: the hash never reaches a
  // selector.
  const REDIRECTS = new Map([
    ["#/pantalla", { page: "al-aire" }],
    ["#/mensajes", { page: "al-aire", card: "screen-messages" }],
    ["#/moderacion", { page: "chat", card: "moderation" }],
    ["#/configuracion", { page: "datos" }],
  ]);

  const listeners = {};
  const state = { config: null, dev: false, settings: null, brain: null, sceneState: null, usage: null, visits: null, health: null, nextAt: 0, running: false, lastReport: null, brainDown: false, crowd: null, storage: null, screenMessageDefaults: null, settingsDefaults: null, block: null, reports: [] };
  let route = null;
  let entry = 0; // the history entry the shown page is on (#527: Cancelar undoes a step without duplicating it)

  const app = {
    state,
    on(event, fn) {
      (listeners[event] = listeners[event] || []).push(fn);
    },
    emit(event, data) {
      for (const fn of listeners[event] || []) fn(data);
    },
    isLab: () => route === LAB,
    // Production frames the scene only from its public origin (FM_SCENE_PUBLIC_ORIGIN, allowed by the CSP), where
    // it runs by itself; without one there is no scene on the page (null). On the home target it is also told its
    // public wss:// socket (FM_SCENE_PUBLIC_WS, `sceneWs`), since 127.0.0.1 is not the admin's machine. Development
    // frames the local scene.
    // `embed` ("monitor", "preview", "lab") tells the scene where it is framed, a label for its watchdog lines.
    sceneUrl(embed) {
      const where = embed ? `embed=${embed}` : "";
      if (state.config.sceneOrigin !== undefined) {
        if (!state.config.sceneOrigin) return null;
        const query = [state.config.sceneWs ? `ws=${encodeURIComponent(state.config.sceneWs)}` : "", where].filter(Boolean).join("&");
        return `${state.config.sceneOrigin}/${query && `?${query}`}`;
      }
      const host = location.hostname;
      return `http://${host}:${state.config.scenePort}/?ws=${encodeURIComponent(`ws://${host}:${state.config.wsPort}`)}${where && `&${where}`}`;
    },
    // The block on air (controller/block.ts): "Bloque 3 · la música cambia en 12:30 · la votación cierra en 7:30".
    blockLine(b, now = Date.now()) {
      if (!b) return "";
      const vote = b.closed ? "votación cerrada" : `la votación cierra en ${ui.countdown(b.closesAt - now)}`;
      return `Bloque ${b.number} · la música cambia en ${ui.countdown(b.endsAt - now)} · ${vote} · una pasada cada ${b.passMinutes} min`;
    },
    brainLine(b) {
      if (!b) return "…";
      if (b.reason === "manual") return "Claude apagado (a mano)";
      const until = b.until ? ` ${ui.untilLabel(b.until)}` : "";
      if (b.reason === "override") return `${b.on ? "Claude prendido" : "Claude apagado"} (excepción)${until}`;
      if (b.reason === "schedule") return `${b.on ? "Claude prendido" : "Claude apagado"} (horario)${until}`;
      return "Claude prendido";
    },
  };

  function applyState(s) {
    for (const key of ["station", "settings", "brain", "visits", "health", "crowd", "storage", "block", "screenMessageDefaults", "settingsDefaults", "youtube", "streamKeys", "localDoor", "deploy"]) if (s[key] !== undefined) state[key] = s[key];
    // With a station that may go away (#598), no scene state means nobody knows it any more.
    if (s.sceneState || s.station) state.sceneState = s.sceneState || null;
    if (s.brainDown !== undefined) state.brainDown = s.brainDown;
    if (s.weatherOverride !== undefined) state.weather = s.weatherOverride; // the simulated weather, or null (real)
  }

  // ---- routing -------------------------------------------------------------------------------------------
  // Settings cards with unsaved changes (#527, admin/settings-form.js): leaving asks first. True when the admin
  // stays; confirming throws the drafts away.
  const unsaved = () => (window.FMSettingsForm ? window.FMSettingsForm.unsaved().length > 0 : false);
  function stays() {
    if (!unsaved()) return false;
    if (!window.confirm("Hay cambios sin guardar en esta página. ¿Salir sin guardarlos?")) return true;
    window.FMSettingsForm.discard();
    return false;
  }
  function go() {
    const moved = REDIRECTS.get(location.hash);
    let page = moved ? moved.page : location.hash.replace(/^#\/?/, "") || "inicio";
    if (page === LAB && !state.dev) page = "inicio"; // production has no Laboratorio
    if (page !== LAB && !PAGES.includes(page)) page = "inicio";
    // "Cancelar": the page stays, and so does its hash, by undoing the browser's own step: a link or a typed hash
    // pushed an entry, the only way to reach one the page has not stamped (the page never sets a hash without its
    // stamp), so it goes back over it; Back or Forward moved to a stamped one, so it moves the other way. The step is
    // never read from history.length, which stays the same after Back and a new link, or once the history is full.
    // No entry is ever duplicated.
    if (route && page !== route && stays()) {
      const at = history.state && Number.isInteger(history.state.fmAt) ? history.state.fmAt : null;
      if (at === null) history.back();
      else if (at !== entry) history.go(entry - at);
      else history.replaceState({ fmAt: entry }, "", `#/${route}`);
      return;
    }
    const stamped = history.state && Number.isInteger(history.state.fmAt) ? history.state.fmAt : null;
    if (stamped !== null) entry = stamped;
    else if (route !== null) entry += 1; // a new entry after the current one
    history.replaceState({ fmAt: entry }, "", `#/${page}`);
    const changed = page !== route;
    const previous = route;
    route = page;
    const lab = page === LAB;
    $("admin").hidden = lab;
    if (state.dev) $("lab").hidden = !lab;
    for (const a of document.querySelectorAll("#view-switch a")) {
      if ((a.dataset.view === "lab") === lab) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    document.title = `${TITLES[page]} · Dilo Radio (${state.dev ? "desarrollo" : "producción"})`;
    if (state.dev) window.FMLab.show(lab);
    if (!lab) window.FMAdmin.show(page);
    closeMenu();
    if (changed && previous) {
      window.scrollTo(0, 0);
      if (!lab) $("content").focus({ preventScroll: true });
    }
    if (moved && moved.card && $(moved.card).scrollIntoView) $(moved.card).scrollIntoView({ block: "start" });
  }

  // ---- narrow screens: the sidebar slides in ----------------------------------------------------------------
  // Closed, the menu is hidden (styles.css), so focus left inside it goes back to "Menú" when asked.
  function closeMenu({ restoreFocus = false } = {}) {
    const wasOpen = $("sidebar").classList.contains("open");
    $("sidebar").classList.remove("open");
    $("menu-toggle").setAttribute("aria-expanded", "false");
    if (wasOpen && restoreFocus) $("menu-toggle").focus();
  }
  $("menu-toggle").addEventListener("click", () => {
    if ($("sidebar").classList.contains("open")) return closeMenu({ restoreFocus: true });
    $("sidebar").classList.add("open");
    $("menu-toggle").setAttribute("aria-expanded", "true");
    $("sidebar").querySelector("a").focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu({ restoreFocus: true });
  });

  // ---- environment ---------------------------------------------------------------------------------------
  function setupEnvironment() {
    document.body.classList.add(state.dev ? "env-dev" : "env-prod");
    const tag = $("env-tag");
    if (state.dev) {
      tag.textContent = "DESARROLLO";
      tag.title = "Este proceso corre en desarrollo: con laboratorio y emulación";
      $("view-switch").hidden = false;
    } else {
      tag.textContent = "🔒 PRODUCCIÓN";
      tag.title = "Este proceso corre en producción: sin laboratorio ni emulación";
      $("lab").remove(); // nothing of the emulation stays in a production page
    }
  }

  // The admin on its own (#598): the station this page looks at and whether it is connected. On the radio's own control
  // center there is no `station`, and nothing of this shows.
  function showStation() {
    const s = state.station;
    if (!s) return;
    $("station-tag").hidden = false;
    $("station-tag").className = `badge station-tag ${s.connected ? "ok" : "warn"}`;
    $("station-tag").title = s.connected ? `Radio ${s.id}: conectada` : `Radio ${s.id}: sin conexión`;
    $("station-name").textContent = s.id;
    $("station-link").textContent = s.connected ? "· conectada" : "· sin conexión";
    const note = s.connected ? "" : "La radio no está conectada al panel: lo que guardes queda guardado y se aplica cuando vuelva.";
    // The same text is not written again: a screen reader would read it at every push.
    if ($("station-note").textContent !== note) $("station-note").textContent = note;
    $("station-note").hidden = !note;
  }

  // ---- startup and live events -----------------------------------------------------------------------------
  function listen() {
    const events = window.FMLiveEvents.source();
    const on = (name, fn) => events.addEventListener(name, (e) => fn(e.data ? JSON.parse(e.data) : {}));
    on("hello", (data) => {
      applyState(data);
      showStation();
      state.nextAt = data.next;
      state.usage = data.usage;
      state.lastReport = data.reports.at(-1) || null;
      state.reports = data.reports.slice(-REPORTS_KEPT);
      app.emit("history", data.history);
      if (state.dev) app.emit("activityHistory", data.activityGroups || data.activity);
      for (const evt of ["settings", "brain", "usage", "state", "scene", "visits", "block"]) app.emit(evt);
    });
    on("chat", (m) => app.emit("chat", m));
    on("report", (r) => {
      state.lastReport = r;
      state.reports = [...state.reports, r].slice(-REPORTS_KEPT);
      app.emit("report", r);
    });
    on("running", () => {
      state.running = true;
      app.emit("tick");
    });
    on("next", (d) => {
      state.running = false;
      state.nextAt = d.at;
      if (d.block) {
        state.block = d.block;
        app.emit("block");
      }
      app.emit("tick");
    });
    on("settings", (d) => {
      state.settings = d.settings;
      state.brain = d.brain;
      app.emit("settings");
    });
    on("brain", (b) => {
      state.brain = b;
      app.emit("brain");
    });
    on("usage", (u) => {
      state.usage = u;
      app.emit("usage");
    });
    on("state", (s) => {
      applyState(s);
      showStation();
      app.emit("state");
    });
    on("visits", (v) => {
      state.visits = v;
      app.emit("visits");
    });
    on("scene", (s) => {
      state.sceneState = s;
      app.emit("scene");
    });
    if (state.dev) {
      on("crowd", (c) => {
        state.crowd = c;
        app.emit("crowd", c);
      });
      on("activity", (a) => app.emit("activity", a));
      on("reset", (data) => {
        state.lastReport = null;
        state.running = false;
        state.nextAt = data.next;
        state.sceneState = null;
        applyState(data);
        app.emit("reset");
      });
    }
  }

  api.config().then((c) => {
    state.config = c;
    state.dev = c.mode === "development";
    state.usage = c.usage;
    applyState(c);
    setupEnvironment();
    showStation();
    window.FMAdmin.init(app);
    if (state.dev) window.FMLab.init(app);
    window.addEventListener("hashchange", go);
    // Closing or reloading the tab with unsaved changes: the browser's own dialog asks.
    window.addEventListener("beforeunload", (e) => {
      if (!unsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    });
    go();
    listen();
    setInterval(() => app.emit("tick"), 1000);
  });
})();
