// Control center page, in two modes of the same app (GET /api/config tells which):
// - production: status, Claude on/off and its schedule, round settings, what goes on screen, moderation and the
//   daily summary; the chat column shows the real chat, read only.
// - development: all of that plus the emulation tabs (audience, Estelita, beach and life, time and weather,
//   music), an emulated chat to write in, and an activity feed of what happens on the beach.
// The chat on the right is only what YouTube would show. Text from the chat or the brain goes in with textContent.
(function () {
  const $ = (id) => document.getElementById(id);
  const traffic = window.FMSim.traffic;
  const CHAT_MAX = 400; // lines kept in the chat column
  const ACTIVITY_MAX = 60;
  const STRIP_MAX = 3; // activity lines under the status bar
  const TZ = "America/Argentina/Buenos_Aires";

  const REASONS = { link: "link", manipulation: "intento de manipular a Claude", repeat: "repetido (un voto por persona)", empty: "vacío", blocked: "bloqueado" };
  const MIX_LABELS = {
    music: "Piden música",
    scene: "Piden cosas a Estelita",
    visits: "Piden visitar a Estelita",
    questions: "Preguntas",
    chatter: "Charla y saludos",
    spam: "Spam con links",
    injection: "Quieren manipular a Claude",
  };
  const LANG_LABELS = { es: "Español", en: "Inglés", pt: "Portugués" };
  // Every button says what it will do and where it will show.
  const ACTIONS = {
    bark: ["Ladrar", "Ladra dos veces. Dormida no ladra."],
    look_at_camera: ["Mirar a cámara", "Gira la cabeza hacia la cámara unos segundos."],
    head_tilt: ["Inclinar la cabeza", "Inclina la cabeza, como cuando escucha algo."],
    shake: ["Sacudirse", "Se sacude; si estaba mojada, salpica."],
    sniff: ["Olfatear", "Olfatea la arena unos segundos."],
    sit: ["Sentarse", "Se sienta un rato (25 s) donde está."],
    lie_down: ["Acostarse", "Se acuesta un rato (25 s) donde está."],
    zoomies: ["Correr como loca", "Corre por la playa unos 9 segundos."],
    wander: ["Pasear", "Elige otro lugar y sale caminando."],
  };
  // What she does after getting up for an action (the inline note and the toast).
  const ACTION_THEN = {
    bark: "ladra", look_at_camera: "mira a cámara", head_tilt: "inclina la cabeza", shake: "se sacude", sniff: "olfatea",
    sit: "se sienta", lie_down: "se acuesta", zoomies: "corre", wander: "sale a pasear",
  };
  const STATES = { sitting: "Sentada", watching_sea: "Mirando el mar", trotting: "Paseando", chasing_foam: "Persiguiendo la espuma", sleeping: "Durmiendo" };
  const KINDS = {
    seagulls: ["Gaviotas", "Unas gaviotas aterrizan en la arena."],
    shorebirds: ["Chorlitos", "Una bandada corre con la espuma en la orilla."],
    dog: ["Un perro suelto", "Entra un perro por un costado; a veces se acerca a olerla."],
    person: ["Alguien caminando", "Una persona cruza la playa de un lado al otro."],
    person_greets: ["Alguien que saluda a Estelita", "Se acerca, espera y la acaricia si ella va."],
    jogger: ["Alguien corriendo", "Pasa alguien trotando por la orilla."],
    leash: ["Alguien con su perro", "Pasea un perro con correa."],
    mate: ["Alguien con el mate", "Pasa caminando con el mate."],
    chair: ["Alguien con reposera", "Pasa con reposera; a veces se sienta un rato."],
    fisherman: ["Pescador en el muelle", "Un pescador se queda en el muelle 3 minutos."],
  };
  const VISITS = {
    greet: ["Saludar", "Se acerca, la saluda y la acaricia.", "saluda"],
    play: ["Jugar", "Le tira la pelota tres veces; ella la trae.", "juega"],
    treat: ["Darle un premio", "Ella se sienta, recibe el premio y mueve la cola.", "le da un premio"],
    pet: ["Acariciar", "Ella se acuesta para que le rasquen la panza.", "la acaricia"],
  };
  const TIME_LABELS = { auto: "Según la hora", day: "Día", dusk: "Atardecer", night: "Noche" };
  const DAYS = ["D", "L", "M", "M", "J", "V", "S"];
  const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const VIEWERS = ["@mar_azul", "@lu.pinamar", "@juanchi", "@vale", "@nico", "@ana", "@fede", "@meli", "@pablo", "@caro", "@joao_rio", "@emily_uk"];

  let config = null;
  let dev = false;
  let settings = null;
  let brain = null;
  let sceneState = null;
  let nextAt = 0;
  let running = false;
  let lastReport = null;
  let crowdRunning = false;
  let brainDown = false;

  // ---- helpers -----------------------------------------------------------------------------------------

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function button(label, onClick, title) {
    const b = el("button", "", label);
    b.type = "button";
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
  }
  async function post(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast(`No se pudo: ${data.error || res.status}`, "bad");
    return data;
  }
  const devCommand = (command) => post("/api/dev", command);
  const saveSettings = (patch) => post("/api/settings", patch);
  function press(group, chosen) {
    for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === chosen));
  }
  function fmt(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  const hourLabel = (h) => `${Math.floor(h)}:${h % 1 ? "30" : "00"}`;
  const clockTime = (ms) => new Date(ms).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  function untilLabel(ms) {
    const sameDay = new Date(ms).toLocaleDateString("es-AR", { timeZone: TZ }) === new Date().toLocaleDateString("es-AR", { timeZone: TZ });
    if (sameDay) return `hasta las ${clockTime(ms)}`;
    const day = DAY_NAMES[new Date(ms - 3 * 3600_000).getUTCDay()]; // Argentina is UTC−3
    return `hasta el ${day} a las ${clockTime(ms)}`;
  }
  const n = (v) => Number(v || 0).toLocaleString("es-AR");
  const usd = (v) => `US$ ${Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 3, maximumFractionDigits: 4 })}`;
  function color(name) {
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
    return `hsl(${h} 60% 70%)`;
  }
  function range(input, out, [min, max], step, format) {
    input.min = min;
    input.max = max;
    input.step = step;
    const sync = () => (out.textContent = format ? format(Number(input.value)) : input.value);
    input.addEventListener("input", sync);
    return sync;
  }

  // Short-lived notes in a corner: what a button just did, and what the scene reports back.
  function toast(text, kind) {
    const t = el("div", `toast ${kind || ""}`, text);
    $("toasts").append(t);
    requestAnimationFrame(() => t.classList.add("in"));
    setTimeout(() => {
      t.classList.remove("in");
      setTimeout(() => t.remove(), 400);
    }, 3500);
    while ($("toasts").children.length > 4) $("toasts").firstElementChild.remove();
  }
  // A button shows that it is working for a moment ("Ladrando…"), so a click never feels lost.
  function busy(b, label, ms = 2500) {
    if (!b.dataset.label) b.dataset.label = b.firstChild.textContent;
    b.firstChild.textContent = label;
    b.classList.add("busy");
    clearTimeout(b._busy);
    b._busy = setTimeout(() => {
      b.firstChild.textContent = b.dataset.label;
      b.classList.remove("busy");
    }, ms);
  }

  // ---- tabs --------------------------------------------------------------------------------------------

  // One tab at a time, so the page fits a laptop screen; the last one is remembered.
  const TAB_KEY = "diluxone-fm.control-tab";
  let tabs = [];
  function selectTab(tab, focus) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    if (focus) tab.focus();
    try {
      localStorage.setItem(TAB_KEY, tab.id);
    } catch {
      // Storage blocked: the page still works, it just won't remember the tab.
    }
  }
  function setupTabs() {
    tabs = [...document.querySelectorAll('[role="tab"]')].filter((t) => dev || !t.classList.contains("dev-only"));
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => selectTab(t));
      t.addEventListener("keydown", (e) => {
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        selectTab(tabs[(next + tabs.length) % tabs.length], true);
      });
    });
    let saved = null;
    try {
      saved = localStorage.getItem(TAB_KEY);
    } catch {
      saved = null;
    }
    selectTab(tabs.find((t) => t.id === saved) || tabs[0]);
  }

  // ---- video size --------------------------------------------------------------------------------------

  // Drag the handle under the video, use the buttons or the arrow keys. Remembered between visits.
  const SIZE_KEY = "fm-dev-player-h";
  const player = $("player");
  const handle = $("player-handle");
  const minH = 160;
  const maxH = () => Math.max(minH, Math.min(window.innerHeight - 140, ((player.parentElement.clientWidth || 1) * 9) / 16));
  function setPlayerHeight(h, save = true) {
    const px = Math.round(Math.max(minH, Math.min(maxH(), h)));
    document.documentElement.style.setProperty("--player-h", `${px}px`);
    if (!save) return;
    try {
      localStorage.setItem(SIZE_KEY, String(px));
    } catch {
      // Storage blocked: the size just won't be remembered.
    }
  }
  const currentHeight = () => player.getBoundingClientRect().height;
  handle.addEventListener("pointerdown", (e) => {
    const startY = e.clientY;
    const startH = currentHeight();
    handle.setPointerCapture(e.pointerId);
    player.classList.add("resizing");
    const move = (ev) => setPlayerHeight(startH + (ev.clientY - startY));
    const up = () => {
      player.classList.remove("resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
  handle.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 40, ArrowUp: -40 }[e.key];
    if (!step) return;
    e.preventDefault();
    setPlayerHeight(currentHeight() + step);
  });
  document.querySelectorAll(".player-buttons button").forEach((b) =>
    b.addEventListener("click", () => {
      const size = b.dataset.size;
      if (size === "max") setPlayerHeight(maxH());
      else if (size === "fit") {
        document.documentElement.style.removeProperty("--player-h");
        try {
          localStorage.removeItem(SIZE_KEY);
        } catch {
          // Nothing to forget.
        }
      } else setPlayerHeight(currentHeight() + Number(size) * 60);
    }),
  );
  try {
    const saved = Number(localStorage.getItem(SIZE_KEY));
    if (saved) setPlayerHeight(saved, false);
  } catch {
    // Storage blocked: start with the default size.
  }

  // ---- chat (only what YouTube shows) -----------------------------------------------------------------

  const seen = new Set();
  function addLine(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const li = el("li", m.bot ? "bot" : "");
    const name = m.bot ? "DiluxOne FM" : m.author;
    const avatar = el("span", "avatar", name.replace("@", "").slice(0, 1).toUpperCase());
    avatar.style.background = m.bot ? "#2f8a7e" : color(name);
    const line = el("span", "line");
    line.append(el("span", "author", name), el("span", "text", m.text));
    li.append(avatar, line);
    const list = $("messages");
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.append(li);
    while (list.children.length > CHAT_MAX) list.firstElementChild.remove();
    if (atBottom) list.scrollTop = list.scrollHeight;
  }

  $("author").value = VIEWERS[Math.floor(Math.random() * VIEWERS.length)];
  $("random-author").addEventListener("click", () => ($("author").value = VIEWERS[Math.floor(Math.random() * VIEWERS.length)]));
  $("composer").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("text").value.trim();
    if (!text) return;
    await post("/api/messages", { author: $("author").value.trim() || "@pablo", text });
    $("text").value = "";
  });

  // ---- status bar --------------------------------------------------------------------------------------

  function brainLine(b) {
    if (!b) return "…";
    if (b.reason === "manual") return "Claude apagado (a mano)";
    const until = b.until ? ` ${untilLabel(b.until)}` : "";
    if (b.reason === "override") return `${b.on ? "Claude prendido" : "Claude apagado"} (excepción)${until}`;
    if (b.reason === "schedule") return `${b.on ? "Claude prendido" : "Claude apagado"} (horario)${until}`;
    return "Claude prendido";
  }

  function renderStatus() {
    const parts = [];
    if (lastReport && lastReport.round) parts.push(`Ronda ${lastReport.round}`);
    parts.push(running ? "Claude está decidiendo…" : `próxima ronda en ${fmt(nextAt - Date.now())}`);
    $("status").textContent = parts.join(" · ");
    const badges = $("badges");
    badges.replaceChildren();
    badges.append(el("span", brain && brain.on ? "badge ok" : "badge warn", brainLine(brain)));
    const mode = (sceneState && sceneState.mode) || (lastReport && lastReport.mode) || "normal";
    if (mode === "autopilot") badges.append(el("span", "badge warn", "Autopiloto: Estelita de siesta"));
    if (dev && sceneState) {
      const e = sceneState.estelita;
      badges.append(el("span", e.manual ? "badge hand" : "badge", e.manual ? `Estelita: a mano · ${(STATES[e.state] || e.state).toLowerCase()}` : "Estelita: automático"));
      const m = sceneState.music;
      const tune = `${config.catalog.genreLabels[m.genre]} ${config.catalog.vibeLabels[m.vibe]}`;
      badges.append(el("span", m.manual ? "badge hand" : "badge", m.manual ? `Música: a mano · ${tune}` : `Música: automática · ${tune}`));
      if (sceneState.clock.forced) badges.append(el("span", "badge hand", `Reloj: a mano${sceneState.clock.hour !== null ? ` · ${hourLabel(sceneState.clock.hour)}` : ""}`));
    }
    if (brainDown) badges.append(el("span", "badge bad", "Claude caído (simulado)"));
    if (crowdRunning) badges.append(el("span", "badge live", "Audiencia emulada en curso"));
  }

  // ---- activity (development) --------------------------------------------------------------------------

  function addActivity(a, quiet) {
    const list = $("activity");
    if (list.firstElementChild && list.firstElementChild.classList.contains("muted")) list.replaceChildren();
    const li = el("li");
    li.append(el("time", "", clockTime(a.at || Date.now())), document.createTextNode(` ${a.text}`));
    list.prepend(li);
    while (list.children.length > ACTIVITY_MAX) list.lastElementChild.remove();
    // The strip under the status bar keeps the last three, newest first.
    const strip = $("last-activity");
    if (strip.firstElementChild && strip.firstElementChild.classList.contains("muted")) strip.replaceChildren();
    const line = el("li", quiet ? "" : "new");
    line.append(el("time", "", clockTime(a.at || Date.now())), document.createTextNode(` ${a.text}`));
    strip.prepend(line);
    while (strip.children.length > STRIP_MAX) strip.lastElementChild.remove();
    if (!quiet) toast(a.text);
  }

  // ---- audience ----------------------------------------------------------------------------------------

  const syncViewers = range($("viewers"), $("viewers-out"), traffic.LIMITS.viewers, 1, (v) => `${v} personas`);
  const syncRate = range($("per-minute"), $("per-minute-out"), traffic.LIMITS.perMinute, 1, (v) => `${v} por minuto`);
  const mixInputs = {};
  const langInputs = {};

  function sliders(container, labels, store, sync) {
    for (const [key, label] of Object.entries(labels)) {
      const row = el("label", "slider");
      const input = el("input");
      input.type = "range";
      input.min = 0;
      input.max = 100;
      input.step = 5;
      input.addEventListener("input", sync);
      const out = el("output");
      row.append(el("span", "", label), input, out);
      store[key] = { input, out };
      container.append(row);
    }
  }
  function syncPercents(store) {
    const total = Object.values(store).reduce((sum, s) => sum + Number(s.input.value), 0) || 1;
    for (const s of Object.values(store)) s.out.textContent = `${Math.round((Number(s.input.value) / total) * 100)}%`;
  }
  sliders($("mix"), MIX_LABELS, mixInputs, () => syncPercents(mixInputs));
  sliders($("langs"), LANG_LABELS, langInputs, () => syncPercents(langInputs));

  function syncMode() {
    const stream = document.querySelector('input[name="mode"]:checked').value === "stream";
    for (const node of document.querySelectorAll(".stream-only")) node.classList.toggle("off", !stream);
  }
  for (const r of document.querySelectorAll('input[name="mode"]')) r.addEventListener("change", syncMode);

  function fill(c) {
    $("viewers").value = c.viewers;
    $("per-minute").value = c.perMinute;
    $("minutes").value = String(c.minutes);
    document.querySelector(`input[name="mode"][value="${c.mode}"]`).checked = true;
    document.querySelector(`input[name="opinion"][value="${c.opinion}"]`).checked = true;
    for (const [k, s] of Object.entries(mixInputs)) s.input.value = c.mix[k];
    for (const [k, s] of Object.entries(langInputs)) s.input.value = c.langs[k];
    syncViewers();
    syncRate();
    syncMode();
    syncPercents(mixInputs);
    syncPercents(langInputs);
  }
  function read() {
    const pick = (store) => Object.fromEntries(Object.entries(store).map(([k, s]) => [k, Number(s.input.value)]));
    return traffic.sanitize({
      viewers: Number($("viewers").value),
      mode: document.querySelector('input[name="mode"]:checked').value,
      perMinute: Number($("per-minute").value),
      minutes: Number($("minutes").value),
      mix: pick(mixInputs),
      langs: pick(langInputs),
      opinion: document.querySelector('input[name="opinion"]:checked').value,
    });
  }

  // Presets fill the form; the chosen one's description replaces the explanation line.
  for (const p of traffic.PRESETS) {
    const b = button(p.label, () => {
      fill(p.config);
      press($("presets"), b);
      const explain = $("audience-explain");
      explain.replaceChildren(el("b", "", `${p.label}: `), document.createTextNode(`${p.hint}. Ajustá lo que quieras y tocá Empezar.`));
    }, p.hint);
    $("presets").append(b);
  }
  fill(traffic.DEFAULT);

  function renderCrowd(stats) {
    crowdRunning = stats.running;
    $("c-sent").textContent = stats.sent;
    $("c-rate").textContent = stats.perMinute;
    $("c-authors").textContent = stats.authors;
    const toggle = $("crowd-toggle");
    toggle.textContent = stats.running ? "Parar" : "Empezar";
    toggle.classList.toggle("stop", stats.running);
    renderStatus();
  }
  $("crowd-toggle").addEventListener("click", async () => {
    renderCrowd(crowdRunning ? await post("/api/crowd/stop") : await post("/api/crowd/start", { config: read() }));
  });

  // ---- status bar buttons ------------------------------------------------------------------------------

  $("round-now").addEventListener("click", () => {
    post("/api/round-now");
    toast("Ronda pedida: Claude decide con lo que haya en el chat");
  });

  // "Empezar transmisión nueva" asks once more before wiping everything.
  let resetTimer = 0;
  $("reset").addEventListener("click", () => {
    const b = $("reset");
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1";
      b.textContent = "¿Seguro? Tocá de nuevo para borrar todo";
      resetTimer = setTimeout(() => {
        b.dataset.confirm = "";
        b.textContent = "Empezar transmisión nueva";
      }, 5000);
      return;
    }
    clearTimeout(resetTimer);
    b.dataset.confirm = "";
    b.textContent = "Empezar transmisión nueva";
    post("/api/reset");
  });

  // Back to a fresh page: empty chat, rounds and activity, default audience and dev controls.
  function resetPage(data) {
    $("messages").replaceChildren();
    seen.clear();
    $("history").replaceChildren();
    $("activity").replaceChildren(el("li", "muted", "Todavía nada."));
    $("last-activity").replaceChildren(el("li", "muted", "Todavía nada: tocá algo en Estelita o Playa y vida."));
    lastReport = null;
    running = false;
    nextAt = data.next;
    $("last-summary").textContent = "Todavía no hubo rondas.";
    for (const id of ["groups", "filtered"]) $(id).replaceChildren(el("li", "muted", "—"));
    $("input").textContent = "—";
    $("decision").textContent = "—";
    fill(traffic.DEFAULT);
    $("audience-explain").replaceChildren(
      document.createTextNode("Simula gente escribiendo en el chat de YouTube, como pasaría en vivo. Elegí un ejemplo o armá tu audiencia y tocá "),
      el("b", "", "Empezar"),
      document.createTextNode("."),
    );
    for (const group of document.querySelectorAll(".presets, .buttons")) {
      for (const b of group.querySelectorAll("button[aria-pressed]")) if (b.id !== "brain-down") b.removeAttribute("aria-pressed");
    }
    for (const [id, value] of [["density", 1], ["waves", 0.5], ["hour", 12], ["temperature", 24]]) {
      $(id).value = value;
      $(id).dispatchEvent(new Event("input"));
    }
    $("speed").value = "1";
    $("sky").selectedIndex = 0;
    $("bpm").value = 84;
    $("bpm").dispatchEvent(new Event("input"));
    $("mute").setAttribute("aria-pressed", "false");
    $("mute").textContent = "Silenciar";
    sceneState = null;
    renderState(data);
    toast("Transmisión nueva: todo de cero (los ajustes se mantienen)");
  }

  // ---- Claude tab --------------------------------------------------------------------------------------

  $("brain-enabled").addEventListener("click", () => {
    const on = !settings.brain.enabled;
    saveSettings({ brain: { enabled: on } });
    toast(on ? "Claude prendido" : "Claude apagado: no se gasta nada hasta que lo prendas");
  });
  for (const b of document.querySelectorAll("[data-override]")) {
    b.addEventListener("click", () => {
      const on = b.dataset.override === "on";
      const until = Date.now() + Number(b.dataset.hours) * 3600_000;
      saveSettings({ brain: { override: { on, until } } });
      toast(`${on ? "Claude prendido" : "Claude apagado"} ${untilLabel(until)}`);
    });
  }
  $("override-clear").addEventListener("click", () => {
    saveSettings({ brain: { override: null } });
    toast("Sin excepción: manda el horario");
  });

  // The schedule editor works on a draft; nothing changes until "Guardar horario".
  let draftWindows = [];
  function windowRow(w, i) {
    const li = el("li", "window");
    const days = el("div", "days");
    DAYS.forEach((label, d) => {
      const b = button(label, () => {
        const set = new Set(w.days);
        if (set.has(d)) set.delete(d);
        else set.add(d);
        w.days = [...set].sort();
        b.setAttribute("aria-pressed", String(set.has(d)));
      }, DAY_NAMES[d]);
      b.setAttribute("aria-pressed", String(w.days.includes(d)));
      days.append(b);
    });
    const from = el("input");
    from.type = "time";
    from.value = w.from;
    from.setAttribute("aria-label", "Desde");
    from.addEventListener("change", () => (w.from = from.value));
    const to = el("input");
    to.type = "text";
    to.value = w.to;
    to.size = 5;
    to.setAttribute("aria-label", "Hasta (HH:MM o 24:00)");
    to.addEventListener("change", () => (w.to = to.value.trim()));
    const remove = button("Quitar", () => {
      draftWindows.splice(i, 1);
      renderWindows();
    });
    li.append(days, el("span", "muted", "de"), from, el("span", "muted", "a"), to, remove);
    return li;
  }
  function renderWindows() {
    const list = $("windows");
    list.replaceChildren(...draftWindows.map(windowRow));
    if (!draftWindows.length) list.append(el("li", "muted", "Sin franjas: con el horario activado, Claude no se prendería nunca."));
  }
  $("window-add").addEventListener("click", () => {
    draftWindows.push({ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" });
    renderWindows();
  });
  $("schedule-save").addEventListener("click", async () => {
    const res = await saveSettings({ brain: { schedule: { enabled: $("schedule-enabled").checked, windows: draftWindows } } });
    if (res && res.settings) toast("Horario guardado");
  });

  $("round-seconds").addEventListener("change", (e) => saveSettings({ rounds: { roundSeconds: Number(e.target.value) } }));
  $("max-per-hour").addEventListener("change", (e) => saveSettings({ rounds: { maxPerHour: Number(e.target.value) } }));
  $("replies-per-day").addEventListener("change", (e) => saveSettings({ rounds: { repliesPerDay: Number(e.target.value) } }));
  $("brain-down").addEventListener("click", () => post("/api/brain-down", { down: !brainDown }));

  function renderUsage(usage) {
    if (!usage) return;
    const t = usage.today;
    const box = $("usage-today");
    box.replaceChildren();
    const cell = (value, label) => {
      const d = el("div");
      d.append(el("b", "", value), el("span", "", label));
      return d;
    };
    const read = t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens;
    box.append(
      cell(n(t.brainCalls), "rondas con Claude"),
      cell(n(read), "tokens leídos"),
      cell(n(t.outputTokens), "tokens escritos"),
      cell(usd(t.costUsd), "equivale a (API)"),
      cell(t.brainCalls ? `${(t.brainMs / t.brainCalls / 1000).toFixed(1)} s` : "—", "demora media"),
      cell(n(t.skippedOff), "rondas con Claude apagado"),
    );
    renderSummary(usage);
  }

  // ---- summary tab -------------------------------------------------------------------------------------

  const FILTER_LABELS = { link: "links", manipulation: "manipulación", repeat: "repetidos", empty: "vacíos", blocked: "bloqueados" };
  const minutes = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`);

  // A list of bars: label, a bar sized against the biggest, and the value.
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
      li.append(el("span", "label", item.label), bar, el("span", "value", format(item.value)));
      list.append(li);
    }
  }

  function renderSummary(usage) {
    const t = usage.today;
    const card = (title, rows) => {
      const box = el("div", "summary-card");
      box.append(el("h5", "", title));
      const dl = el("dl");
      for (const [label, value] of rows) dl.append(el("dt", "", label), el("dd", "", String(value)));
      box.append(dl);
      return box;
    };
    const filters = Object.entries(t.filteredBy || {})
      .filter(([, v]) => v)
      .map(([k, v]) => `${v} ${FILTER_LABELS[k] || k}`)
      .join(", ");
    $("summary-cards").replaceChildren(
      card("Audiencia", [
        ["Mensajes", n(t.messages)],
        ["Válidos", n(t.valid)],
        ["Personas distintas", n(t.authors)],
        ["Filtrados", t.filtered ? `${n(t.filtered)} (${filters})` : "0"],
      ]),
      card("Claude", [
        ["Rondas", n(t.rounds)],
        ["Salteadas (apagado / tope)", `${n(t.skippedOff)} / ${n(t.skippedCap)}`],
        ["Prendido / apagado", `${minutes(t.brainOnMinutes || 0)} / ${minutes(t.brainOffMinutes || 0)}`],
        ["Autopiloto", `${minutes(t.autopilotMinutes || 0)} · ${n(t.autopilotEntries)} ${t.autopilotEntries === 1 ? "vez" : "veces"}`],
      ]),
      card("En pantalla y visitas", [
        ["Saludos mostrados", n(t.greetingsShown)],
        ["Mensajes lindos y dedicatorias", n(t.shownOnScreen)],
        ["Visitas pedidas / hechas", `${n(t.visitsQueued)} / ${n(t.visitsDone)}`],
        ["Visitas descartadas (fila llena)", n(t.visitsDropped)],
      ]),
      card("Consumo", [
        ["Tokens leídos / escritos", `${n(t.inputTokens + t.cacheCreationTokens + t.cacheReadTokens)} / ${n(t.outputTokens)}`],
        ["Equivale a (API)", usd(t.costUsd)],
        ["Demora media", t.brainCalls ? `${(t.brainMs / t.brainCalls / 1000).toFixed(1)} s` : "—"],
        ["Errores de Claude", n(t.brainErrors)],
      ]),
    );
    bars($("top-requests"), (usage.top || []).map((r) => ({ label: r.label, value: r.votes })), (v) => `${n(v)} ${v === 1 ? "voto" : "votos"}`);
    const byMinutes = (obj, labels) =>
      Object.entries(obj || {})
        .map(([k, v]) => ({ label: labels[k] || k, value: v }))
        .sort((a, b) => b.value - a.value);
    bars($("genre-minutes"), byMinutes(t.genreMinutes, config.catalog.genreLabels), minutes);
    bars($("vibe-minutes"), byMinutes(t.vibeMinutes, config.catalog.vibeLabels), minutes);

    const days = $("days");
    days.replaceChildren();
    for (const d of usage.days) {
      const row = el("tr");
      const label = new Date(`${d.date}T12:00:00Z`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
      const cells = [
        label, n(d.messages), n(d.authors), n(d.filtered), n(d.rounds), n(d.skippedOff),
        `${n(d.brainOnMinutes)} / ${n(d.brainOffMinutes)}`, n(d.autopilotMinutes), n(d.visitsDone), n((d.greetingsShown || 0) + d.shownOnScreen),
        `${n(d.inputTokens + d.cacheCreationTokens + d.cacheReadTokens)} / ${n(d.outputTokens)}`, usd(d.costUsd),
        d.brainCalls ? `${(d.brainMs / d.brainCalls / 1000).toFixed(1)} s` : "—",
      ];
      for (const c of cells) row.append(el("td", "", String(c)));
      days.append(row);
    }
  }

  // ---- visits ------------------------------------------------------------------------------------------

  function renderVisits(line) {
    if (!line) return;
    for (const box of document.querySelectorAll("[data-visit-line]")) {
      box.replaceChildren();
      const now = el("div", "visit-now");
      now.append(el("b", "", "Ahora en la playa: "));
      now.append(document.createTextNode(line.now ? `${line.now.name} ${(VISITS[line.now.kind] || [])[2] || line.now.kind}` : "nadie"));
      box.append(now);
      const waiting = el("div", "visit-waiting");
      waiting.append(el("b", "", "Esperando: "));
      waiting.append(document.createTextNode(line.waiting.length ? line.waiting.map((v, i) => `${i + 1}. ${v.name} (${((VISITS[v.kind] || [])[0] || v.kind).toLowerCase()})`).join(" · ") : "nadie"));
      box.append(waiting);
    }
  }

  // ---- on screen and moderation ------------------------------------------------------------------------

  for (const box of document.querySelectorAll("[data-screen]")) {
    box.addEventListener("change", async () => {
      const res = await saveSettings({ onScreen: { [box.dataset.screen]: box.checked } });
      if (res && res.settings) $("screen-saved").textContent = `Guardado a las ${clockTime(Date.now())}.`;
    });
  }
  const lines = (id) => $(id).value.split("\n").map((s) => s.trim()).filter(Boolean);
  $("moderation-save").addEventListener("click", async () => {
    const res = await saveSettings({ moderation: { blockedAuthors: lines("blocked-authors"), blockedWords: lines("blocked-words") } });
    if (res && res.settings) $("moderation-saved").textContent = `Guardado a las ${clockTime(Date.now())}.`;
  });

  // ---- settings and state ------------------------------------------------------------------------------

  function selectValue(id, value) {
    const select = $(id);
    if (![...select.options].some((o) => Number(o.value) === value)) select.append(el("option", "", String(value)));
    select.value = String(value);
  }

  function renderSettings(s, b) {
    const first = !settings;
    settings = s;
    if (b) brain = b;
    $("brain-enabled").setAttribute("aria-checked", String(s.brain.enabled));
    $("brain-enabled").textContent = s.brain.enabled ? "Claude prendido" : "Claude apagado";
    $("brain-now").textContent = brainLine(brain);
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
    renderStatus();
  }

  function renderState(s) {
    if (s.settings) renderSettings(s.settings, s.brain);
    if (s.sceneState !== undefined && s.sceneState) renderScene(s.sceneState);
    if (s.brainDown !== undefined) brainDown = s.brainDown;
    $("brain-down").setAttribute("aria-pressed", String(brainDown));
    $("brain-down").textContent = brainDown ? "Claude caído: tocá para que vuelva" : "Claude funciona: tocá para tirarlo";
    if (s.crowd) renderCrowd(s.crowd);
    if (s.visits) renderVisits(s.visits);
    renderStatus();
  }

  // "¿Quién decide?": the segmented switch shows the mode, one line explains it.
  function renderWho(name, manual, explain) {
    for (const b of document.querySelectorAll(`[data-who="${name}"] [role="radio"]`)) {
      b.setAttribute("aria-checked", String((b.dataset.mode === "manual") === manual));
    }
    $(`${name}-explain`).textContent = explain;
  }
  // The chips always show what is active: "ahora" in automatic, held "a mano" in manual.
  function markChips(container, value, manual) {
    for (const b of container.querySelectorAll("button")) {
      const on = b.dataset.value === value;
      b.classList.toggle("now", on && !manual);
      b.classList.toggle("held", on && manual);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  // What an action will do from her pose right now, said on the button before you click it.
  function actionNote(action) {
    const pose = sceneState && sceneState.estelita.pose;
    const then = ACTION_THEN[action] || "lo hace";
    if (pose === "asleep") return `Está durmiendo: la despierto y ${then}`;
    if (pose === "down" || pose === "rest") return `Está acostada: se levanta y ${then}`;
    if (pose === "sit" && (action === "sniff" || action === "shake")) return `Está sentada: se para y ${then}`;
    return "";
  }
  function renderActionNotes() {
    for (const b of $("actions").querySelectorAll("button")) {
      const note = actionNote(b.dataset.action);
      b.querySelector(".note").textContent = note;
      b.classList.toggle("wakes", Boolean(note));
    }
  }

  // Who controls Estelita, the music and the clock, as the scene reports it.
  function renderScene(s) {
    sceneState = s;
    const e = s.estelita;
    const stateLabel = (STATES[e.state] || e.state).toLowerCase();
    renderWho(
      "estelita",
      e.manual,
      e.manual
        ? `A mano: queda ${stateLabel} hasta que toques Automático; ni el chat ni el autopiloto la cambian.`
        : `Automático: ahora está ${stateLabel}. Deciden las rondas del chat y, sin Claude, el autopiloto. Si tocás un estado, pasa a mano.`,
    );
    markChips($("states"), e.state, e.manual);
    renderActionNotes();

    const m = s.music;
    const labels = config.catalog;
    const playing = `${labels.genreLabels[m.genre]} ${labels.vibeLabels[m.vibe]} · ${m.bpm} BPM`;
    renderWho(
      "music",
      m.manual,
      m.manual
        ? `A mano: suena ${playing} hasta que toques Automático.`
        : `Automático: suena ${playing}, como lo deciden el chat y el autopiloto. Si tocás un género o una onda, pasa a mano.`,
    );
    markChips($("genres"), m.genre, m.manual);
    markChips($("vibes"), m.vibe, m.manual);
    if (document.activeElement !== $("bpm")) {
      $("bpm").value = m.bpm;
      $("bpm-out").textContent = `${m.bpm} BPM`;
    }

    const c = s.clock;
    renderWho(
      "clock",
      c.forced,
      c.forced
        ? `A mano: la radio cree que son las ${c.hour !== null ? hourLabel(c.hour) : "—"}${c.speed > 1 ? `, y el tiempo corre ${c.speed} veces más rápido` : ""}. Afecta los colores, el autopiloto y la hora en pantalla.`
        : "Automático: la radio usa la hora real de Argentina.",
    );
    renderStatus();
  }

  // ---- status tab: rounds ------------------------------------------------------------------------------

  function outcome(r) {
    if (r.skipped === "no-requests") return "sin pedidos válidos, no se llamó a Claude";
    if (r.skipped === "hourly-cap") return "tope de rondas por hora";
    if (r.skipped === "brain-off") return "Claude apagado: no se lo llamó";
    if (r.errors && r.errors.length) return `descartada: ${r.errors.join("; ")}`;
    return r.decision ? r.decision.screen : "—";
  }

  function renderReport(r) {
    lastReport = r;
    const total = r.accepted.length + r.dropped.length + r.greetings.length;
    const audience = r.input && r.input.audience;
    const summary = [
      r.round ? `Ronda ${r.round}` : "Ronda salteada",
      `${total} mensajes`,
      `${r.accepted.length} válidos`,
      `${r.greetings.length} saludos`,
      `${r.dropped.length} filtrados`,
    ];
    if (audience) summary.push(`Claude recibió ${r.input.messages ? r.input.messages.length : 0} ítems de ${audience.authors} personas`);
    if (r.brainMs != null) summary.push(`Claude tardó ${(r.brainMs / 1000).toFixed(1)} s`);
    if (r.usage) summary.push(`${n(r.usage.outputTokens)} tokens escritos (${usd(r.usage.costUsd)})`);
    $("last-summary").textContent = summary.join(" · ");
    $("last-summary").append(el("div", "outcome", outcome(r)));
    if (r.decision && r.decision.chat_reply === null) $("last-summary").append(el("div", "muted", "Esta ronda el bot no escribió en el chat."));
    if (r.shown && r.shown.length) $("last-summary").append(el("div", "muted", `En pantalla: ${r.shown.map((s) => `${s.author}: "${s.text}"`).join(" · ")}`));

    const groups = $("groups");
    groups.replaceChildren();
    const list = (r.decision && r.decision.groups) || [];
    if (!list.length) groups.append(el("li", "muted", "—"));
    for (const g of list) {
      const li = el("li");
      const left = el("span", g.applied ? "applied" : "", `${g.applied ? "✔ " : ""}${g.request}`);
      if (g.note) left.append(el("span", "note", g.note));
      li.append(left, el("span", "muted", `${g.votes} voto${g.votes === 1 ? "" : "s"}`));
      groups.append(li);
    }

    const filtered = $("filtered");
    filtered.replaceChildren();
    if (!r.dropped.length) filtered.append(el("li", "muted", "Nada filtrado."));
    for (const d of r.dropped.slice(0, 60)) {
      const li = el("li", "", `${d.message.author}: ${d.message.text}`);
      li.append(el("span", "reason", REASONS[d.reason] || d.reason));
      filtered.append(li);
    }
    if (r.dropped.length > 60) filtered.append(el("li", "muted", `… y ${r.dropped.length - 60} más`));

    if (r.input) $("input").textContent = JSON.stringify(r.input, null, 2);
    if (r.decision) $("decision").textContent = JSON.stringify(r.decision, null, 2);

    const row = el("tr");
    const time = new Date(r.at).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const modes = { autopilot: "autopiloto", off: "Claude apagado", normal: "normal" };
    for (const cell of [r.round || "—", time, total, r.accepted.length, r.dropped.length, r.brainMs != null ? `${(r.brainMs / 1000).toFixed(1)} s` : "—", r.usage ? n(r.usage.outputTokens) : "—", modes[r.mode] || r.mode, outcome(r)]) {
      row.append(el("td", "", String(cell)));
    }
    $("history").prepend(row);
    while ($("history").children.length > 30) $("history").lastElementChild.remove();
    renderStatus();
  }

  // ---- scene controls (development) --------------------------------------------------------------------

  // A described button: the label, and one line of what it does.
  function described(label, hint, onClick) {
    const b = button(label, onClick, hint);
    b.append(el("small", "", hint));
    return b;
  }

  function setupScene(c) {
    for (const action of c.dev.actions) {
      const [label, hint] = ACTIONS[action] || [action, ""];
      const b = described(label, hint, () => {
        const note = actionNote(action);
        devCommand({ command: "estelita_act", action });
        busy(b, note ? "Despertando…" : `${label}…`, note ? 4500 : 2500);
        toast(note || `Estelita: ${label.toLowerCase()}`);
      });
      b.dataset.action = action;
      b.append(el("small", "note"));
      $("actions").append(b);
    }
    // Visits by hand: into the same line as the chat's, one at a time on the beach.
    const NAMES = ["Rogelio", "Ana", "Marta", "Tomás", "Lucía", "Pili", "Beto", "Sofía"];
    for (const [kind, [label, hint]] of Object.entries(VISITS)) {
      const b = described(label, hint, async () => {
        const name = $("visit-name").value.trim() || NAMES[Math.floor(Math.random() * NAMES.length)];
        const res = await post("/api/visit", { kind, name });
        if (!res.visit) return;
        const waiting = res.line.waiting.length;
        toast(waiting
          ? `${res.visit.name} va a la fila (${waiting} esperando): entra cuando termine la visita de ahora`
          : `${res.visit.name} entra a la playa y ${VISITS[kind][2]}`);
        busy(b, "En la fila…", 2500);
      });
      $("visit-kinds").append(b);
    }

    const stateManual = () => Boolean(sceneState && sceneState.estelita.manual);
    for (const state of c.catalog.estelita) {
      const label = (STATES[state] || state).toLowerCase();
      const b = button(STATES[state] || state, () => {
        devCommand({ command: "estelita_state", state });
        toast(stateManual() ? `A mano: ${label}` : `Pasaste a mano: ${label}. Tocá Automático para devolverlo`);
      });
      b.dataset.value = state;
      $("states").append(b);
    }

    for (const kind of c.dev.kinds) {
      const [label, hint] = KINDS[kind] || [kind, ""];
      const b = described(label, hint, () => {
        devCommand({ command: "life", kind });
        busy(b, "Entrando…", 4000);
      });
      $("kinds").append(b);
    }
    const syncDensity = range($("density"), $("density-out"), [0, 2], 0.25, (v) => (v === 0 ? "nadie" : v < 1 ? "poca" : v === 1 ? "normal" : v < 2 ? "bastante" : "mucha"));
    syncDensity();
    $("density").addEventListener("change", () => {
      devCommand({ command: "life_density", value: Number($("density").value) });
      toast(`Gente que pasa sola: ${$("density-out").textContent}`);
    });
    const syncWaves = range($("waves"), $("waves-out"), [0, 1], 0.05, (v) => (v < 0.25 ? "mar calmo" : v < 0.6 ? "normal" : v < 0.85 ? "movido" : "muy movido"));
    syncWaves();
    $("waves").addEventListener("change", () => {
      devCommand({ command: "scene", waves: Number($("waves").value) });
      toast(`Olas: ${$("waves-out").textContent}`);
    });
    $("clear").addEventListener("click", () => devCommand({ command: "life_clear" }));

    for (const t of c.catalog.timesOfDay) {
      const b = button(TIME_LABELS[t] || t, () => {
        devCommand({ command: "scene", time_of_day: t });
        press($("times"), b);
        toast(`Momento del día: ${(TIME_LABELS[t] || t).toLowerCase()}`);
      });
      $("times").append(b);
    }
    const syncHour = range($("hour"), $("hour-out"), [0, 23.5], 0.5, hourLabel);
    syncHour();
    $("clock-apply").addEventListener("click", () => {
      devCommand({ command: "clock", hour: Number($("hour").value), speed: Number($("speed").value) });
      toast(`Reloj a mano: las ${hourLabel(Number($("hour").value))}. Tocá Automático para volver a la hora real`);
    });

    for (const d of c.weatherDescriptions) $("sky").append(el("option", "", d));
    $("weather-apply").addEventListener("click", () => {
      post("/api/weather", { temperature: Number($("temperature").value), description: $("sky").value });
      toast(`Clima en pantalla: ${$("temperature").value} °C ${$("sky").value}`);
    });
    $("weather-real").addEventListener("click", () => {
      post("/api/weather", { real: true });
      toast("Clima real de Mar de Ajó");
    });

    const musicManual = () => Boolean(sceneState && sceneState.music.manual);
    const handPick = (what) => toast(musicManual() ? `A mano: ${what}` : `Pasaste a mano: ${what}. Tocá Automático para devolverlo`);
    for (const g of c.catalog.genres) {
      const b = button(c.catalog.genreLabels[g], () => {
        devCommand({ command: "music", genre: g });
        handPick(c.catalog.genreLabels[g]);
      });
      b.dataset.value = g;
      $("genres").append(b);
    }
    for (const v of c.catalog.vibes) {
      const b = button(c.catalog.vibeLabels[v], () => {
        devCommand({ command: "music", vibe: v });
        handPick(c.catalog.vibeLabels[v]);
      });
      b.dataset.value = v;
      $("vibes").append(b);
    }
    const syncBpm = range($("bpm"), $("bpm-out"), c.ranges.bpm, 1, (v) => `${v} BPM`);
    syncBpm();
    $("bpm").addEventListener("change", () => {
      devCommand({ command: "music", bpm: Number($("bpm").value) });
      handPick(`${$("bpm").value} BPM`);
    });

    // "¿Quién decide?" switches. A mano keeps what is active right now until you change it.
    function onWho(name, handler) {
      for (const b of document.querySelectorAll(`[data-who="${name}"] [role="radio"]`)) b.addEventListener("click", () => handler(b.dataset.mode === "manual"));
    }
    onWho("estelita", (manual) => {
      if (manual) {
        const state = sceneState ? sceneState.estelita.state : "watching_sea";
        devCommand({ command: "estelita_state", state });
        toast(`A mano: Estelita queda ${(STATES[state] || state).toLowerCase()}. Elegí otro estado abajo`);
      } else {
        devCommand({ command: "estelita_state", state: "auto" });
        toast("Automático: deciden el chat y el autopiloto");
      }
    });
    onWho("music", (manual) => {
      if (manual) {
        const m = sceneState ? sceneState.music : { genre: c.catalog.genres[0], vibe: c.catalog.vibes[0], bpm: 84 };
        devCommand({ command: "music", genre: m.genre, vibe: m.vibe, bpm: m.bpm });
        toast(`A mano: sigue ${c.catalog.genreLabels[m.genre]} ${c.catalog.vibeLabels[m.vibe]}. Elegí otro abajo`);
      } else {
        devCommand({ command: "music", auto: true });
        toast("Automático: la música la eligen el chat y el autopiloto");
      }
    });
    onWho("clock", (manual) => {
      if (manual) devCommand({ command: "clock", hour: Number($("hour").value), speed: Number($("speed").value) });
      else {
        $("speed").value = "1";
        devCommand({ command: "clock", hour: null, speed: 1 });
      }
    });
    $("next-track").addEventListener("click", () => {
      post("/api/music", { compose: true });
      toast("Próximo tema: se está componiendo, arranca en unos segundos");
    });
    $("mute").addEventListener("click", () => {
      const muted = $("mute").getAttribute("aria-pressed") !== "true";
      devCommand({ command: "mute", muted });
      $("mute").setAttribute("aria-pressed", String(muted));
      $("mute").textContent = muted ? "Activar sonido" : "Silenciar";
    });
  }

  // ---- startup and live events -------------------------------------------------------------------------

  function setup(c) {
    config = c;
    dev = c.mode === "development";
    document.body.classList.add(dev ? "mode-development" : "mode-production");
    $("mode-tag").textContent = dev ? "Desarrollo" : "Producción";
    document.title = `DiluxOne FM · centro de control (${dev ? "desarrollo" : "producción"})`;
    const host = location.hostname;
    $("scene").src = `http://${host}:${c.scenePort}/?ws=${encodeURIComponent(`ws://${host}:${c.wsPort}`)}`;
    setupTabs();
    if (dev) setupScene(c);
    renderUsage(c.usage);
    renderState(c);
  }

  fetch("/api/config").then((r) => r.json()).then((c) => {
    setup(c);
    const events = new EventSource("/api/events");
    events.addEventListener("hello", (e) => {
      const data = JSON.parse(e.data);
      data.history.forEach(addLine);
      $("history").replaceChildren();
      data.reports.forEach(renderReport);
      if (dev) data.activity.forEach((a) => addActivity(a, true));
      nextAt = data.next;
      renderUsage(data.usage);
      renderState(data);
    });
    events.addEventListener("chat", (e) => addLine(JSON.parse(e.data)));
    events.addEventListener("report", (e) => renderReport(JSON.parse(e.data)));
    events.addEventListener("running", () => {
      running = true;
      renderStatus();
    });
    events.addEventListener("next", (e) => {
      running = false;
      nextAt = JSON.parse(e.data).at;
      renderStatus();
    });
    events.addEventListener("settings", (e) => {
      const data = JSON.parse(e.data);
      renderSettings(data.settings, data.brain);
    });
    events.addEventListener("brain", (e) => {
      brain = JSON.parse(e.data);
      $("brain-now").textContent = brainLine(brain);
      renderStatus();
    });
    events.addEventListener("usage", (e) => renderUsage(JSON.parse(e.data)));
    events.addEventListener("state", (e) => renderState(JSON.parse(e.data)));
    events.addEventListener("crowd", (e) => renderCrowd(JSON.parse(e.data)));
    events.addEventListener("activity", (e) => addActivity(JSON.parse(e.data)));
    events.addEventListener("scene", (e) => renderScene(JSON.parse(e.data)));
    events.addEventListener("visits", (e) => renderVisits(JSON.parse(e.data)));
    events.addEventListener("reset", (e) => resetPage(JSON.parse(e.data)));
  });

  setInterval(renderStatus, 500);
})();
