// Dev center page. The chat on the right is only what YouTube would show (viewers and the bot's reply);
// every control lives in the cards below the video. Text from the chat or the brain goes in with textContent.
(function () {
  const $ = (id) => document.getElementById(id);
  const traffic = window.FMSim.traffic;
  const CHAT_MAX = 400; // lines kept in the chat column

  const REASONS = { link: "link", manipulation: "intento de manipular a Claude", repeat: "repetido (un voto por persona)", empty: "vacío", blocked: "bloqueado" };
  const MIX_LABELS = {
    music: "Piden música",
    scene: "Piden cosas a Estelita",
    questions: "Preguntas",
    chatter: "Charla y saludos",
    spam: "Spam con links",
    injection: "Quieren manipular a Claude",
  };
  const LANG_LABELS = { es: "Español", en: "Inglés", pt: "Portugués" };
  const ACTION_LABELS = {
    bark: "Ladrar", look_at_camera: "Mirar a cámara", head_tilt: "Inclinar la cabeza", shake: "Sacudirse", sniff: "Olfatear",
    sit: "Sentarse", lie_down: "Acostarse", zoomies: "Correr como loca", wander: "Pasear",
  };
  const STATE_LABELS = { sitting: "Sentada", watching_sea: "Mirando el mar", trotting: "Trotando", chasing_foam: "Persiguiendo la espuma", sleeping: "Durmiendo" };
  const KIND_LABELS = {
    seagulls: "Gaviotas", shorebirds: "Chorlitos en la orilla", dog: "Un perro suelto", person: "Alguien caminando",
    person_greets: "Alguien que saluda a Estelita", jogger: "Alguien corriendo", leash: "Alguien con su perro",
    mate: "Alguien con el mate", chair: "Alguien con reposera", fisherman: "Pescador en el muelle",
  };
  const TIME_LABELS = { auto: "Según la hora", day: "Día", dusk: "Atardecer", night: "Noche" };
  const VIEWERS = ["@mar_azul", "@lu.pinamar", "@juanchi", "@vale", "@nico", "@ana", "@fede", "@meli", "@pablo", "@caro", "@joao_rio", "@emily_uk"];

  let config = null;
  let settings = null;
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
    return res.json();
  }
  const devCommand = (command) => post("/api/dev", command);
  function press(group, chosen) {
    for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === chosen));
  }
  function fmt(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  const hourLabel = (h) => `${Math.floor(h)}:${h % 1 ? "30" : "00"}`;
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

  // ---- tabs --------------------------------------------------------------------------------------------

  // One settings tab at a time, so the page fits a laptop screen; the last one is remembered.
  const TAB_KEY = "diluxone-fm.dev-tab";
  const tabs = [...document.querySelectorAll('[role="tab"]')];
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
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(t));
    t.addEventListener("keydown", (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectTab(tabs[(next + tabs.length) % tabs.length], true);
    });
  });
  // Video size: drag the handle under it, use the buttons or the arrow keys. Remembered between visits.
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

  let savedTab = null;
  try {
    savedTab = localStorage.getItem(TAB_KEY);
  } catch {
    savedTab = null;
  }
  selectTab(tabs.find((t) => t.id === savedTab) || tabs[0]);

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

  function renderStatus() {
    const parts = [];
    if (lastReport && lastReport.round) parts.push(`Ronda ${lastReport.round}`);
    parts.push(running ? "Claude está decidiendo…" : `próxima ronda en ${fmt(nextAt - Date.now())}`);
    $("status").textContent = parts.join(" · ");
    const badges = $("badges");
    badges.replaceChildren();
    const mode = lastReport ? lastReport.mode : "normal";
    badges.append(el("span", mode === "autopilot" ? "badge warn" : "badge ok", mode === "autopilot" ? "Autopiloto: Estelita de siesta" : "Modo normal"));
    if (brainDown) badges.append(el("span", "badge bad", "Claude caído (simulado)"));
    if (crowdRunning) badges.append(el("span", "badge live", "Audiencia emulada en curso"));
  }

  // ---- audience card -----------------------------------------------------------------------------------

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
    const total = Object.values(store).reduce((n, s) => n + Number(s.input.value), 0) || 1;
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

  // ---- Claude and rounds card --------------------------------------------------------------------------

  $("round-now").addEventListener("click", () => post("/api/round-now"));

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

  // Back to a fresh page: empty chat and rounds, default audience and dev controls.
  function resetPage(data) {
    $("messages").replaceChildren();
    seen.clear();
    $("history").replaceChildren();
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
      for (const b of group.querySelectorAll('button[aria-pressed]')) b.removeAttribute("aria-pressed");
    }
    for (const [id, value] of [["density", 1], ["waves", 0.5], ["hour", 12], ["temperature", 24]]) {
      $(id).value = value;
      $(id).dispatchEvent(new Event("input"));
    }
    $("speed").value = "1";
    $("sky").selectedIndex = 0;
    if (config) {
      $("bpm").value = 84;
      $("bpm").dispatchEvent(new Event("input"));
    }
    $("mute").setAttribute("aria-pressed", "false");
    $("mute").textContent = "Silenciar";
    renderState(data);
  }
  $("round-seconds").addEventListener("change", (e) => post("/api/rounds", { roundSeconds: Number(e.target.value) }));
  $("max-per-hour").addEventListener("change", (e) => post("/api/rounds", { maxPerHour: Number(e.target.value) }));
  $("brain-down").addEventListener("click", () => post("/api/brain", { down: !brainDown }));

  function renderState(s) {
    settings = s.settings;
    brainDown = s.brainDown;
    for (const [id, value] of [["round-seconds", settings.roundSeconds], ["max-per-hour", settings.maxPerHour]]) {
      const select = $(id);
      if (![...select.options].some((o) => Number(o.value) === value)) select.append(el("option", "", String(value)));
      select.value = String(value);
    }
    $("brain-down").setAttribute("aria-pressed", String(brainDown));
    $("brain-down").textContent = brainDown ? "Claude caído: tocá para que vuelva" : "Claude funciona: tocá para tirarlo";
    if (s.crowd) renderCrowd(s.crowd);
    renderStatus();
  }

  function outcome(r) {
    if (r.skipped === "no-requests") return "sin pedidos válidos, no se llamó a Claude";
    if (r.skipped === "hourly-cap") return "tope de rondas por hora";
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
    $("last-summary").textContent = summary.join(" · ");
    $("last-summary").append(el("div", "outcome", outcome(r)));
    if (r.decision && r.decision.chat_reply === null) $("last-summary").append(el("div", "muted", "Esta ronda el bot no escribió en el chat."));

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
    const time = new Date(r.at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    for (const cell of [r.round || "—", time, total, r.accepted.length, r.dropped.length, r.brainMs != null ? `${(r.brainMs / 1000).toFixed(1)} s` : "—", r.mode === "autopilot" ? "autopiloto" : "normal", outcome(r)]) {
      row.append(el("td", "", String(cell)));
    }
    $("history").prepend(row);
    while ($("history").children.length > 30) $("history").lastElementChild.remove();
    renderStatus();
  }

  // ---- scene controls ----------------------------------------------------------------------------------

  function setup(c) {
    config = c;
    const host = location.hostname;
    $("scene").src = `http://${host}:${c.scenePort}/?ws=${encodeURIComponent(`ws://${host}:${c.wsPort}`)}`;

    for (const action of c.dev.actions) $("actions").append(button(ACTION_LABELS[action] || action, () => devCommand({ command: "estelita_act", action })));
    for (const state of c.catalog.estelita) {
      const b = button(STATE_LABELS[state] || state, () => {
        devCommand({ command: "estelita_state", state });
        press($("states"), b);
      });
      $("states").append(b);
    }

    for (const kind of c.dev.kinds) $("kinds").append(button(KIND_LABELS[kind] || kind, () => devCommand({ command: "life", kind })));
    const syncDensity = range($("density"), $("density-out"), [0, 2], 0.25, (v) => (v === 0 ? "nadie" : v < 1 ? "poca" : v === 1 ? "normal" : v < 2 ? "bastante" : "mucha"));
    syncDensity();
    $("density").addEventListener("change", () => devCommand({ command: "life_density", value: Number($("density").value) }));
    const syncWaves = range($("waves"), $("waves-out"), [0, 1], 0.05, (v) => (v < 0.25 ? "mar calmo" : v < 0.6 ? "normal" : v < 0.85 ? "movido" : "muy movido"));
    syncWaves();
    $("waves").addEventListener("change", () => devCommand({ command: "scene", waves: Number($("waves").value) }));
    $("clear").addEventListener("click", () => devCommand({ command: "life_clear" }));

    for (const t of c.catalog.timesOfDay) {
      const b = button(TIME_LABELS[t] || t, () => {
        devCommand({ command: "scene", time_of_day: t });
        press($("times"), b);
      });
      $("times").append(b);
    }
    const syncHour = range($("hour"), $("hour-out"), [0, 23.5], 0.5, hourLabel);
    syncHour();
    $("clock-apply").addEventListener("click", () => devCommand({ command: "clock", hour: Number($("hour").value), speed: Number($("speed").value) }));
    $("clock-real").addEventListener("click", () => {
      $("speed").value = "1";
      devCommand({ command: "clock", hour: null, speed: 1 });
    });

    for (const d of c.weatherDescriptions) $("sky").append(el("option", "", d));
    $("weather-apply").addEventListener("click", () => post("/api/weather", { temperature: Number($("temperature").value), description: $("sky").value }));
    $("weather-real").addEventListener("click", () => post("/api/weather", { real: true }));

    for (const g of c.catalog.genres) {
      const b = button(c.catalog.genreLabels[g], () => {
        devCommand({ command: "music", genre: g });
        press($("genres"), b);
      });
      $("genres").append(b);
    }
    for (const v of c.catalog.vibes) {
      const b = button(c.catalog.vibeLabels[v], () => {
        devCommand({ command: "music", vibe: v });
        press($("vibes"), b);
      });
      $("vibes").append(b);
    }
    const syncBpm = range($("bpm"), $("bpm-out"), c.ranges.bpm, 1, (v) => `${v} BPM`);
    syncBpm();
    $("bpm").addEventListener("change", () => devCommand({ command: "music", bpm: Number($("bpm").value) }));
    $("next-track").addEventListener("click", () => post("/api/music", { compose: true }));
    $("mute").addEventListener("click", () => {
      const muted = $("mute").getAttribute("aria-pressed") !== "true";
      devCommand({ command: "mute", muted });
      $("mute").setAttribute("aria-pressed", String(muted));
      $("mute").textContent = muted ? "Activar sonido" : "Silenciar";
    });

    renderState(c);
  }

  // ---- live events -------------------------------------------------------------------------------------

  fetch("/api/config").then((r) => r.json()).then((c) => {
    setup(c);
    const events = new EventSource("/api/events");
    events.addEventListener("hello", (e) => {
      const data = JSON.parse(e.data);
      data.history.forEach(addLine);
      $("history").replaceChildren();
      data.reports.forEach(renderReport);
      nextAt = data.next;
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
    events.addEventListener("state", (e) => renderState(JSON.parse(e.data)));
    events.addEventListener("crowd", (e) => renderCrowd(JSON.parse(e.data)));
    events.addEventListener("reset", (e) => resetPage(JSON.parse(e.data)));
  });

  setInterval(renderStatus, 500);
})();
