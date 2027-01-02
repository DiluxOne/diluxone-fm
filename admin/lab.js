// Laboratorio (development only): the scene and an emulated YouTube chat on top, the round status bar, the
// beach's activity, and the emulation tools (Audiencia, Estelita y visitas, Playa y vida, Hora y clima, Música).
// Production never loads it: the server refuses its routes and the page never shows the view.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $, el } = ui;
  const traffic = window.FMSim.traffic;
  const CHAT_MAX = 400;
  const ACTIVITY_MAX = 6;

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
  // Her moments on her own (#556): what each button of "Por su cuenta" does.
  const WHIMS = {
    dig: ["Cavar un pozo", "Cava en la arena y olfatea el pozo."],
    roll: ["Revolcarse", "Se tira en la arena, se revuelca y se sacude."],
    stretch: ["Estirarse y bostezar", "Una reverencia de juego, se acuesta y bosteza."],
    scratch: ["Rascarse una oreja", "Se sienta y se rasca con una pata de atrás."],
    stick: ["Palito o caracol", "Encuentra uno, lo tira, lo lleva un poco y lo deja."],
    gulls: ["Correr a las gaviotas", "Las acecha agachada y corre hasta que vuelan."],
    joy_run: ["Correr de alegría", "Una corrida corta, porque sí."],
    look_far: ["Mirar a lo lejos", "Camina unos pasos y se queda mirando el muelle o a alguien que pasa."],
  };
  const LIVELY_WHIMS = ["dig", "roll", "stick", "gulls", "joy_run", "look_far"];
  const ACTION_THEN = {
    bark: "ladra", look_at_camera: "mira a cámara", head_tilt: "inclina la cabeza", shake: "se sacude", sniff: "olfatea",
    sit: "se sienta", lie_down: "se acuesta", zoomies: "corre", wander: "sale a pasear",
  };
  const ROUTINES = {
    chase: ["Persecución", "Con el amigo: se persiguen y cambian de rol."],
    wrestle: ["Luchita", "Con el amigo: cara a cara, jugando con la boca."],
    tug: ["Tironeo", "Con el amigo: tiran de un palito."],
    ball: ["Pelota para los dos", "Le tiran la pelota a los dos."],
    rest: ["Descanso", "Con el amigo: se tiran un rato en la arena, jadeando."],
  };
  const STATES = { sitting: "Sentada", watching_sea: "Mirando el mar", trotting: "Paseando", chasing_foam: "Persiguiendo la espuma", sleeping: "Durmiendo", playing_with_friend: "Jugando con un amigo" };
  const KINDS = {
    seagulls: ["Gaviotas", "Unas gaviotas aterrizan en la arena."],
    shorebirds: ["Chorlitos", "Una bandada corre con la espuma en la orilla."],
    dog: ["Un perro suelto", "Entra un perro por un costado; a veces se acerca a olerla."],
    person: ["Alguien caminando", "Una persona cruza la playa de un lado al otro."],
    person_toward: ["Alguien hacia Estelita", "Una persona camina derecho hacia ella y la rodea."],
    person_greets: ["Alguien que saluda a Estelita", "Se acerca, espera y la acaricia si ella va."],
    jogger: ["Alguien corriendo", "Pasa alguien trotando por la orilla."],
    leash: ["Alguien con su perro", "Pasea un perro con correa."],
    mate: ["Alguien con el mate", "Pasa caminando con el mate."],
    chair: ["Alguien con reposera", "Pasa con reposera; a veces se sienta un rato."],
    fisherman: ["Pescador en el muelle", "Llega uno más a pescar al muelle."],
    catch: ["Pique en el muelle", "Alguien que pesca en el muelle saca un pescadito."],
    friend: ["Un amigo para Estelita", "Llega alguien con su perro, lo suelta y juegan un largo rato."],
    family_sea: ["Una familia al mar", "Llega un grupo, se mete al mar y sale mojado. A cualquier hora y fecha."],
    family_ball: ["Pelota en la orilla", "Llega un grupo y juega a la pelota en la orilla. A cualquier hora y fecha."],
    family_sand: ["Chicos en la arena", "Llega una familia: los chicos hacen un castillo y escapan de la espuma."],
  };
  const VISITS = {
    greet: ["Saludar", "Se acerca, la saluda y la acaricia.", "saluda"],
    play: ["Jugar", "Le tira la pelota tres veces; ella la trae.", "juega"],
    treat: ["Darle un premio", "Ella se sienta, recibe el premio y mueve la cola.", "le da un premio"],
    pet: ["Acariciar", "Ella se acuesta para que le rasquen la panza.", "la acaricia"],
    play_friend: ["Traer un perro amigo", "Llega con su perro y juegan con Estelita varios minutos.", "trae a su perro"],
  };
  // Visits the chat plans on its own (controller/interactions.ts), named in the visit line.
  const GROUP_VISITS = { greet_group: "Visita en grupo", crowd_greet: "Saludo a la tribuna" };
  const visitLabel = (v) => (GROUP_VISITS[v.kind] ? `${GROUP_VISITS[v.kind]}: ${v.name}` : `${v.name} ${(VISITS[v.kind] || [])[2] || v.kind}`);
  const waitingLabel = (v) => (GROUP_VISITS[v.kind] ? `${GROUP_VISITS[v.kind]} (${v.name})` : `${v.name} (${((VISITS[v.kind] || [])[0] || v.kind).toLowerCase()})`);
  const TIME_LABELS = { auto: "Según la hora", day: "Día", dusk: "Atardecer", night: "Noche" };
  const VIEWERS = ["@mar_azul", "@lu.pinamar", "@juanchi", "@vale", "@nico", "@ana", "@fede", "@meli", "@pablo", "@caro", "@joao_rio", "@emily_uk"];
  const NAMES = ["Rogelio", "Ana", "Marta", "Tomás", "Lucía", "Pili", "Beto", "Sofía"];

  let app = null;
  let crowdRunning = false;
  const dev = (command) => api.dev(command);
  const hourLabel = (h) => `${Math.floor(h)}:${h % 1 ? "30" : "00"}`;

  function range(input, out, [min, max], step, format) {
    input.min = min;
    input.max = max;
    input.step = step;
    const sync = () => (out.textContent = format ? format(Number(input.value)) : input.value);
    input.addEventListener("input", sync);
    return sync;
  }

  // ---- chat (only what YouTube shows) -----------------------------------------------------------------
  const seen = new Set();
  function addChat(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const list = $("lab-chat");
    const li = el("li", m.bot ? "bot" : "");
    const name = m.author; // `bot` comes from the radio's channel plus the prefix, never the name; the owner's own lines show as theirs
    const avatar = el("span", "avatar", name.replace("@", "").slice(0, 1).toUpperCase());
    avatar.style.background = m.bot ? "#2f8a7e" : ui.color(name);
    const line = el("span", "line");
    line.append(el("span", "who-name", name), document.createTextNode(m.text));
    li.append(avatar, line);
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.append(li);
    while (list.children.length > CHAT_MAX) list.firstElementChild.remove();
    if (atBottom) list.scrollTop = list.scrollHeight;
  }
  function setupComposer() {
    const pickAuthor = () => ($("author").value = VIEWERS[Math.floor(Math.random() * VIEWERS.length)]);
    pickAuthor();
    $("random-author").addEventListener("click", pickAuthor);
    $("composer").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = $("text").value.trim();
      if (!text) return;
      await api.post("/api/messages", { author: $("author").value.trim() || "@pablo", text });
      $("text").value = "";
    });
  }

  // ---- status bar --------------------------------------------------------------------------------------
  function renderStatus() {
    const s = app.state;
    const parts = [];
    if (s.lastReport && s.lastReport.round) parts.push(`Pasada ${s.lastReport.round}`);
    parts.push(s.running ? "Claude está decidiendo…" : `próxima pasada en ${ui.countdown(s.nextAt - Date.now())}`);
    $("lab-status").textContent = parts.join(" · ");
    $("lab-pace").textContent = app.blockLine(s.block);
    const badges = $("lab-badges");
    badges.replaceChildren();
    const b = s.brain;
    badges.append(el("span", b && b.on ? "badge ok" : "badge warn", app.brainLine(b)));
    const mode = (s.sceneState && s.sceneState.mode) || (s.lastReport && s.lastReport.mode) || "normal";
    if (mode === "autopilot") badges.append(el("span", "badge warn", "Autopiloto: Estelita de siesta"));
    const sc = s.sceneState;
    if (sc) {
      const e = sc.estelita;
      badges.append(el("span", e.manual ? "badge hand" : "badge", e.manual ? `Estelita: a mano · ${(STATES[e.state] || e.state).toLowerCase()}` : "Estelita: automático"));
      const m = sc.music;
      const tune = tuneLabel(m);
      badges.append(el("span", m.manual ? "badge hand" : "badge", m.manual ? `Música: a mano · ${tune}` : `Música: automática · ${tune}`));
      if (sc.clock.forced) badges.append(el("span", "badge hand", `Reloj: a mano${sc.clock.hour !== null ? ` · ${hourLabel(sc.clock.hour)}` : ""}`));
    }
    if (s.weather) badges.append(el("span", "badge hand", `Clima: simulado · ${s.weather.description}`));
    renderWeather();
    if (s.brainDown) badges.append(el("span", "badge danger", "Claude caído (simulado)"));
    if (crowdRunning) badges.append(el("span", "badge info", "Audiencia emulada en curso"));
    const down = $("brain-down");
    down.setAttribute("aria-pressed", String(Boolean(s.brainDown)));
    down.textContent = s.brainDown ? "Claude caído: tocá para que vuelva" : "Simular caída de Claude";
  }
  function setupStatusbar() {
    $("round-now").addEventListener("click", () => {
      api.post("/api/round-now");
      ui.toast("Pasada pedida: cuenta los votos y Claude lee lo que no se entendió");
    });
    $("block-now").addEventListener("click", () => {
      api.post("/api/block-now");
      ui.toast("Fin de bloque: suena la música que ganó la votación");
    });
    $("brain-down").addEventListener("click", () => api.post("/api/brain-down", { down: !app.state.brainDown }));
    // "Empezar transmisión nueva" asks once more before wiping everything.
    let resetTimer = 0;
    const b = $("reset");
    b.addEventListener("click", () => {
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
      api.post("/api/reset");
    });
  }

  // ---- activity ----------------------------------------------------------------------------------------
  // A watchdog line's tooltip: the level its scene measured and whether its audio ran ("−84.2 dB · audio andando").
  function watchdogDetail(a) {
    const parts = [];
    if (a.db !== undefined) parts.push(`${a.db === null ? "−∞" : String(a.db).replace("-", "−")} dB`);
    if (a.running !== undefined) parts.push(a.running ? "audio andando" : "audio parado");
    return parts.join(" · ");
  }
  function addActivity(a, quiet) {
    const list = $("lab-activity");
    if (list.firstElementChild && list.firstElementChild.classList.contains("muted")) list.replaceChildren();
    const li = el("li");
    li.append(el("time", "", ui.clockTime(a.at || Date.now())), document.createTextNode(a.text));
    const detail = a.kind === "watchdog" ? watchdogDetail(a) : "";
    const said = a.line && a.line !== a.text ? `${a.text}\n${a.line}` : a.text;
    li.title = detail ? `${said}\n${detail}` : said;
    // A line that joined the newest group (scene/group-log.js, grouped by the control server) redraws its line.
    if (a.extends && list.firstElementChild) list.firstElementChild.replaceWith(li);
    else list.prepend(li);
    while (list.children.length > ACTIVITY_MAX) list.lastElementChild.remove();
    if (!quiet) ui.toast(a.text);
  }

  // ---- audience ----------------------------------------------------------------------------------------
  const mixInputs = {};
  const langInputs = {};
  let syncViewers;
  let syncRate;
  function sliders(container, labels, store, sync) {
    for (const [key, label] of Object.entries(labels)) {
      const row = el("label");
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
  function syncMode() {
    const stream = document.querySelector('input[name="mode"]:checked').value === "stream";
    for (const node of document.querySelectorAll(".stream-only")) {
      node.classList.toggle("off", !stream);
      for (const input of node.querySelectorAll("input, select")) input.disabled = !stream;
    }
  }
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
  function explainDefault() {
    $("audience-explain").replaceChildren(
      document.createTextNode("Simula gente escribiendo en el chat de YouTube. Elegí un ejemplo o armá tu audiencia y tocá "),
      el("b", "", "Empezar"),
      document.createTextNode("."),
    );
  }
  function setupAudience() {
    syncViewers = range($("viewers"), $("viewers-out"), traffic.LIMITS.viewers, 1, (v) => `${v} personas`);
    syncRate = range($("per-minute"), $("per-minute-out"), traffic.LIMITS.perMinute, 1, (v) => `${v} por minuto`);
    sliders($("mix"), MIX_LABELS, mixInputs, () => syncPercents(mixInputs));
    sliders($("langs"), LANG_LABELS, langInputs, () => syncPercents(langInputs));
    for (const r of document.querySelectorAll('input[name="mode"]')) r.addEventListener("change", syncMode);
    for (const p of traffic.PRESETS) {
      const b = ui.button(p.label, () => {
        fill(p.config);
        ui.press($("presets"), b);
        $("audience-explain").replaceChildren(el("b", "", `${p.label}: `), document.createTextNode(`${p.hint}. Ajustá lo que quieras y tocá Empezar.`));
        ui.toast(`Audiencia cargada: ${p.label} (${p.hint})`);
      }, { className: "btn sm", title: p.hint });
      $("presets").append(b);
    }
    fill(traffic.DEFAULT);
    $("crowd-toggle").addEventListener("click", async () => {
      renderCrowd(crowdRunning ? await api.post("/api/crowd/stop") : await api.post("/api/crowd/start", { config: read() }));
    });
  }
  // The newest stats drawn (#543): a start's response can arrive after the push of a run that already finished,
  // and an older count is never drawn over a newer one. Stats without a seq are always drawn.
  let crowdSeq = -Infinity;
  function renderCrowd(stats) {
    if (!stats || stats.error) return;
    if (typeof stats.seq === "number") {
      if (stats.seq < crowdSeq) return;
      crowdSeq = stats.seq;
    }
    crowdRunning = stats.running;
    $("c-sent").textContent = stats.sent;
    $("c-rate").textContent = stats.perMinute;
    $("c-authors").textContent = stats.authors;
    const toggle = $("crowd-toggle");
    toggle.textContent = stats.running ? "Parar" : "Empezar";
    toggle.className = stats.running ? "btn danger" : "btn primary";
    renderStatus();
  }

  // ---- who decides, chips -------------------------------------------------------------------------------
  function renderWho(name, manual, explain) {
    for (const b of document.querySelectorAll(`[data-who="${name}"] [role="radio"]`)) b.setAttribute("aria-checked", String((b.dataset.mode === "manual") === manual));
    $(`${name}-explain`).textContent = explain;
  }
  function markChips(container, value, manual) {
    for (const b of container.querySelectorAll("button")) {
      const on = b.dataset.value === value;
      b.classList.toggle("now", on && !manual);
      b.classList.toggle("held", on && manual);
      b.setAttribute("aria-pressed", String(on));
    }
  }
  function onWho(name, handler) {
    for (const b of document.querySelectorAll(`[data-who="${name}"] [role="radio"]`)) b.addEventListener("click", () => handler(b.dataset.mode === "manual"));
  }
  // What an action will do from her pose right now, said on the button before you click it.
  function actionNote(action) {
    const sc = app.state.sceneState;
    const pose = sc && sc.estelita.pose;
    const then = ACTION_THEN[action] || "lo hace";
    if (pose === "asleep") return `Está durmiendo: la despierto y ${then}`;
    if (pose === "down" || pose === "rest") return `Está acostada: se levanta y ${then}`;
    if (pose === "sit" && (action === "sniff" || action === "shake")) return `Está sentada: se para y ${then}`;
    return "";
  }
  function renderScene() {
    const s = app.state.sceneState;
    if (!s) return renderStatus();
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
    // Only the action buttons carry a note (the routines next to them do not).
    for (const span of $("actions").querySelectorAll("button .note")) span.textContent = actionNote(span.closest("button").dataset.action);
    const m = s.music;
    const cat = app.state.config.catalog;
    const playing = `${tuneLabel(m)} · ${bpmText(m.genre, m.bpm)}`;
    renderWho(
      "music",
      m.manual,
      m.manual ? `A mano: suena ${playing} hasta que toques Automático.` : `Automático: suena ${playing}, como lo deciden el chat y el autopiloto. Si tocás un género o una onda, pasa a mano.`,
    );
    markChips($("genres"), m.genre, m.manual);
    markStyles(m);
    $("genre-mood").textContent = cat.genreMoods[m.genre];
    markChips($("vibes"), m.vibe, m.manual);
    if (document.activeElement !== $("bpm")) {
      const [min, max] = cat.tempo[m.genre].range;
      Object.assign($("bpm"), { min, max, value: m.bpm });
      $("bpm-out").textContent = bpmText(m.genre, m.bpm);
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
  // The style chips of the genre that plays, the one that plays marked (held when chosen by hand).
  function markStyles(m) {
    let shown = 0;
    for (const b of $("styles").querySelectorAll("button")) {
      const [genre, style] = b.dataset.style.split("/");
      b.hidden = genre !== m.genre;
      if (!b.hidden) shown++;
      const on = !b.hidden && style === m.style;
      b.classList.toggle("now", on && !m.manual);
      b.classList.toggle("held", on && m.manual);
      b.setAttribute("aria-pressed", String(on));
    }
    $("styles").hidden = shown === 0;
  }
  // "cumbia villera tranqui", or "cumbia tranqui" for a genre's first style or a genre without styles.
  function tuneLabel(m) {
    const cat = app.state.config.catalog;
    const styled = m.style && cat.styleLabels && cat.styleLabels[m.genre] ? cat.styleLabels[m.genre][m.style] : null;
    return `${styled || cat.genreLabels[m.genre]} ${cat.vibeLabels[m.vibe]}`;
  }
  function renderWeather() {
    const w = app.state.weather;
    renderWho(
      "weather",
      Boolean(w),
      w
        ? `Simulado: ${w.description}, ${w.temperature} °C. La escena y las respuestas del bot usan este clima hasta que toques Real (Mar de Ajó).`
        : "Real: el clima de Mar de Ajó ahora. Si elegís un ejemplo o tocás cualquier campo, pasa a simulado al instante.",
    );
  }
  function renderVisits() {
    const line = app.state.visits;
    if (!line) return;
    const box = document.querySelector("[data-visit-line]");
    const now = el("div");
    now.append(el("b", "", "Ahora en la playa: "), document.createTextNode(line.now ? visitLabel(line.now) : "nadie"));
    const waiting = el("div");
    waiting.append(
      el("b", "", "Esperando: "),
      document.createTextNode(line.waiting.length ? line.waiting.map((v, i) => `${i + 1}. ${waitingLabel(v)}`).join(" · ") : "nadie"),
    );
    box.replaceChildren(now, waiting);
  }

  // ---- tools ---------------------------------------------------------------------------------------------
  function setupEstelita(c) {
    for (const action of c.dev.actions) {
      const [label, hint] = ACTIONS[action] || [action, ""];
      const b = ui.action(label, hint, () => {
        const note = actionNote(action);
        dev({ command: "estelita_act", action });
        ui.busy(b, note ? "Despertando…" : `${label}…`, note ? 4500 : 2500);
        ui.toast(note || `Estelita: ${label.toLowerCase()}`);
      });
      b.dataset.action = action;
      b.append(el("small", "note"));
      $("actions").append(b);
    }
    // Her moments on her own, now: in the rain only the calm ones (she stays under the umbrella), and the toast says why.
    for (const whim of c.dev.whims || []) {
      const [label, hint] = WHIMS[whim] || [whim, ""];
      const b = ui.action(label, hint, () => {
        const sc = app.state.sceneState;
        const wet = Boolean(sc && sc.estelita && sc.estelita.sheltering) && LIVELY_WHIMS.includes(whim);
        dev({ command: "estelita_whim", whim });
        ui.busy(b, wet ? "Llueve…" : `${label}…`, wet ? 1500 : 3000);
        ui.toast(wet ? "Llueve: Estelita se queda bajo la sombrilla (ahí solo se estira o se rasca)" : `Estelita: ${label.toLowerCase()}`);
      });
      b.dataset.whim = whim;
      $("whims").append(b);
    }
    // Play routines with a dog friend (one comes if none is on the beach).
    for (const routine of c.dev.routines || []) {
      const [label, hint] = ROUTINES[routine] || [routine, ""];
      const b = ui.action(label, hint, () => {
        // Pinned to another state, the game moves the pin to "playing with a friend" (the scene does it too).
        const e = app.state.sceneState && app.state.sceneState.estelita;
        const plan = e && e.manual && c.dev.plans[e.state] ? c.dev.plans[e.state][routine] : null;
        dev({ command: "friend_routine", routine });
        ui.busy(b, `${label}…`, 3000);
        ui.toast(plan && plan.mode === "adapt" ? plan.toast : `Estelita y su amigo: ${label.toLowerCase()}`);
      });
      $("actions").append(b);
    }
    for (const [kind, [label, hint, verb]] of Object.entries(VISITS)) {
      const b = ui.action(label, hint, async () => {
        const name = $("visit-name").value.trim() || NAMES[Math.floor(Math.random() * NAMES.length)];
        const res = await api.post("/api/visit", { kind, name });
        if (!res.visit) return;
        const waiting = res.line.waiting.length;
        ui.toast(waiting ? `${res.visit.name} va a la fila (${waiting} esperando): entra cuando termine la visita de ahora` : `${res.visit.name} entra a la playa y ${verb}`);
        ui.busy(b, "En la fila…", 2500);
      });
      $("visit-kinds").append(b);
    }
    const manual = () => Boolean(app.state.sceneState && app.state.sceneState.estelita.manual);
    for (const state of c.catalog.estelita) {
      const label = (STATES[state] || state).toLowerCase();
      const b = ui.button(STATES[state] || state, () => {
        dev({ command: "estelita_state", state });
        ui.toast(manual() ? `A mano: ${label}` : `Pasaste a mano: ${label}. Tocá Automático para devolverlo`);
      });
      b.dataset.value = state;
      $("states").append(b);
    }
    onWho("estelita", (toManual) => {
      if (toManual) {
        const state = app.state.sceneState ? app.state.sceneState.estelita.state : "watching_sea";
        dev({ command: "estelita_state", state });
        ui.toast(`A mano: Estelita queda ${(STATES[state] || state).toLowerCase()}. Elegí otro estado abajo`);
      } else {
        dev({ command: "estelita_state", state: "auto" });
        ui.toast("Automático: deciden el chat y el autopiloto");
      }
    });
  }
  function setupBeach(c) {
    for (const kind of c.dev.kinds) {
      const [label, hint] = KINDS[kind] || [kind, ""];
      const b = ui.action(label, hint, () => {
        dev({ command: "life", kind });
        ui.busy(b, "Entrando…", 4000);
      });
      $("kinds").append(b);
    }
    range($("density"), $("density-out"), [0, 2], 0.25, (v) => (v === 0 ? "nadie" : v < 1 ? "poca" : v === 1 ? "normal" : v < 2 ? "bastante" : "mucha"))();
    $("density").addEventListener("change", () => {
      dev({ command: "life_density", value: Number($("density").value) });
      ui.toast(`Gente que pasa sola: ${$("density-out").textContent}`);
    });
    range($("waves"), $("waves-out"), [0, 1], 0.05, (v) => (v < 0.25 ? "mar calmo" : v < 0.6 ? "normal" : v < 0.85 ? "movido" : "muy movido"))();
    $("waves").addEventListener("change", () => {
      dev({ command: "scene", waves: Number($("waves").value) });
      ui.toast(`Olas: ${$("waves-out").textContent}`);
    });
    $("clear").addEventListener("click", () => dev({ command: "life_clear" }));
  }
  function setupTime(c) {
    // A moment of the day moves the radio's clock there, so the sky, the light and the bot's replies agree
    // (the rounds keep the period "auto": they would undo a period forced on the scene alone).
    const TIME_HOURS = { day: 13, dusk: 19.5, night: 23 };
    for (const t of c.catalog.timesOfDay) {
      const b = ui.button(TIME_LABELS[t] || t, () => {
        const hour = TIME_HOURS[t];
        if (hour === undefined) dev({ command: "clock", hour: null, speed: 1 });
        else {
          $("hour").value = String(hour);
          $("hour").dispatchEvent(new Event("input"));
          dev({ command: "clock", hour, speed: 1 });
        }
        ui.press($("times"), b);
        ui.toast(`Momento del día: ${(TIME_LABELS[t] || t).toLowerCase()}`);
      }, { className: "btn sm" });
      $("times").append(b);
    }
    range($("hour"), $("hour-out"), [0, 23.5], 0.5, hourLabel)();
    $("clock-apply").addEventListener("click", () => {
      dev({ command: "clock", hour: Number($("hour").value), speed: Number($("speed").value) });
      ui.toast(`Reloj a mano: las ${hourLabel(Number($("hour").value))}. Tocá Automático para volver a la hora real`);
    });
    onWho("clock", (toManual) => {
      if (toManual) dev({ command: "clock", hour: Number($("hour").value), speed: Number($("speed").value) });
      else {
        $("speed").value = "1";
        dev({ command: "clock", hour: null, speed: 1 });
      }
    });
    for (const d of c.weatherDescriptions) $("sky").append(el("option", "", d));
    // Choosing the sky's words moves the fields that draw it: "niebla" is fog on screen, not only a label.
    const SKY_FIELDS = {
      despejado: { cloud: 5, rain: 0, vis: 40, storm: false },
      "mayormente despejado": { cloud: 20, rain: 0, vis: 40, storm: false },
      "parcialmente nublado": { cloud: 50, rain: 0, vis: 30, storm: false },
      nublado: { cloud: 95, rain: 0, vis: 20, storm: false },
      niebla: { cloud: 100, rain: 0, vis: 0.4, storm: false },
      llovizna: { cloud: 100, rain: 0.3, vis: 8, storm: false },
      lluvia: { cloud: 100, rain: 3, vis: 6, storm: false },
      chaparrones: { cloud: 90, rain: 5, vis: 6, storm: false },
      tormenta: { cloud: 100, rain: 6, vis: 3, storm: true },
    };
    $("sky").addEventListener("change", () => {
      const f = SKY_FIELDS[$("sky").value];
      if (!f) return;
      for (const [id, v] of [["w-cloud", f.cloud], ["w-rain", f.rain], ["w-vis", f.vis]]) {
        $(id).value = String(v);
        $(id).dispatchEvent(new Event("input"));
      }
      $("w-storm").checked = f.storm;
    });
    range($("w-cloud"), $("w-cloud-out"), [0, 100], 5, (v) => `${v}%`)();
    range($("w-rain"), $("w-rain-out"), [0, 10], 0.1, (v) => (v > 0 ? `${v} mm` : "sin lluvia"))();
    range($("w-wind"), $("w-wind-out"), [0, 90], 1, (v) => `${v} km/h`)();
    range($("w-vis"), $("w-vis-out"), [0.2, 40], 0.2, (v) => `${v} km`)();
    const MOON = (v) => (v < 0.03 || v > 0.97 ? "nueva" : Math.abs(v - 0.5) < 0.03 ? "llena" : v < 0.5 ? "creciente" : "menguante");
    range($("w-moon"), $("w-moon-out"), [0, 1], 0.01, MOON)();
    // Any choice simulates at once: it switches to "Simulado" (badge and toast) and holds until "Real".
    function simulate(body, said) {
      app.state.weather = { description: said, temperature: body.temperature ?? (c.weatherPresets[body.preset] || {}).temperature };
      renderStatus();
      api.post("/api/weather", body);
      ui.toast(`Clima simulado: ${said}. Queda así hasta que toques Real (Mar de Ajó)`);
    }
    // Presets: a complete simulated reading; "Noche de luna llena" also moves the radio's clock to the night.
    for (const [id, p] of Object.entries(c.weatherPresets || {})) {
      const b = ui.button(p.label, () => {
        simulate({ preset: id }, p.label.toLowerCase());
        if (typeof p.hour === "number") {
          $("hour").value = String(p.hour);
          $("hour").dispatchEvent(new Event("input"));
          dev({ command: "clock", hour: p.hour, speed: 1 });
        }
      }, { className: "btn sm" });
      b.dataset.preset = id;
      $("weather-presets").append(b);
    }
    // Sunrise and sunset go only once touched: otherwise the simulation keeps today's real ones.
    let sunTouched = false;
    function simulateHand() {
      const rain = Number($("w-rain").value);
      const cloud = Number($("w-cloud").value);
      // Storm, rain and fog name the sky themselves (WMO code and its words); otherwise the chosen words go.
      const [code, said] = $("w-storm").checked ? [95, "tormenta"] : rain >= 0.5 ? [63, "lluvia"] : rain > 0 ? [53, "llovizna"]
        : Number($("w-vis").value) < 1 ? [45, "niebla"] : [cloud > 80 ? 3 : cloud > 30 ? 2 : 0, $("sky").value];
      const reading = {
        temperature: Number($("temperature").value),
        description: said,
        code,
        cloud,
        precipitation: { rain, showers: 0, snow: 0 },
        wind: { speed: Number($("w-wind").value), direction: Number($("w-dir").value), gusts: Math.round(Number($("w-wind").value) * 1.5) },
        visibility: Math.round(Number($("w-vis").value) * 1000),
        moon: Number($("w-moon").value),
        ...(sunTouched && { sunrise: $("w-sunrise").value, sunset: $("w-sunset").value }),
      };
      simulate(reading, `${reading.description}, ${reading.temperature} °C`);
    }
    for (const id of ["temperature", "sky", "w-cloud", "w-rain", "w-wind", "w-dir", "w-vis", "w-moon", "w-storm", "w-sunrise", "w-sunset"]) {
      $(id).addEventListener("change", () => {
        if (id === "w-sunrise" || id === "w-sunset") sunTouched = true;
        simulateHand();
      });
    }
    onWho("weather", (toManual) => {
      if (toManual) simulateHand();
      else {
        app.state.weather = null;
        renderStatus();
        api.post("/api/weather", { real: true });
        ui.toast("Clima real de Mar de Ajó");
      }
    });
  }
  // The engine's bpm and, when the genre counts another beat, the real tempo: "66 BPM (♩ = 132)".
  function bpmText(genre, bpm) {
    const real = app.state.config.catalog.tempo[genre].real;
    const [symbol, factor] = real.split(" = ");
    return factor === "1" && symbol === "♩" ? `${bpm} BPM` : `${bpm} BPM (${symbol} = ${Math.round(bpm * Number(factor))})`;
  }

  function setupMusic(c) {
    const manual = () => Boolean(app.state.sceneState && app.state.sceneState.music.manual);
    const handPick = (what) => ui.toast(manual() ? `A mano: ${what}` : `Pasaste a mano: ${what}. Tocá Automático para devolverlo`);
    for (const g of c.catalog.genres) {
      const b = ui.button(c.catalog.genreLabels[g], () => {
        dev({ command: "music", genre: g });
        handPick(c.catalog.genreLabels[g]);
      });
      b.dataset.value = g;
      b.title = c.catalog.genreMoods[g];
      $("genres").append(b);
    }
    // A genre's styles (#461), shown under it while it plays: "cumbia" (clásica), "cumbia villera", …
    for (const [g, list] of Object.entries(c.catalog.styles || {})) {
      for (const st of list) {
        const label = c.catalog.styleLabels[g][st];
        const b = ui.button(label, () => {
          dev({ command: "music", genre: g, style: st });
          handPick(label);
        });
        b.dataset.style = `${g}/${st}`;
        $("styles").append(b);
      }
    }
    for (const v of c.catalog.vibes) {
      const b = ui.button(c.catalog.vibeLabels[v], () => {
        dev({ command: "music", vibe: v });
        handPick(c.catalog.vibeLabels[v]);
      });
      b.dataset.value = v;
      $("vibes").append(b);
    }
    range($("bpm"), $("bpm-out"), c.ranges.bpm, 1, (v) => bpmText(app.state.sceneState ? app.state.sceneState.music.genre : c.catalog.genres[0], v))();
    $("bpm").addEventListener("change", () => {
      dev({ command: "music", bpm: Number($("bpm").value) });
      handPick($("bpm-out").textContent);
    });
    onWho("music", (toManual) => {
      if (toManual) {
        const m = app.state.sceneState ? app.state.sceneState.music : { genre: c.catalog.genres[0], vibe: c.catalog.vibes[0], bpm: 84 };
        dev({ command: "music", genre: m.genre, ...(m.style && { style: m.style }), vibe: m.vibe, bpm: m.bpm });
        ui.toast(`A mano: sigue ${c.catalog.genreLabels[m.genre]} ${c.catalog.vibeLabels[m.vibe]}. Elegí otro abajo`);
      } else {
        dev({ command: "music", auto: true });
        ui.toast("Automático: la música la eligen el chat y el autopiloto");
      }
    });
    $("mute").addEventListener("click", () => {
      const muted = $("mute").getAttribute("aria-pressed") !== "true";
      dev({ command: "mute", muted });
      $("mute").setAttribute("aria-pressed", String(muted));
      $("mute").textContent = muted ? "Activar sonido" : "Silenciar";
    });
  }

  // Back to a fresh lab: empty chat and activity, default audience and controls (settings stay).
  function reset() {
    $("lab-chat").replaceChildren();
    seen.clear();
    $("lab-activity").replaceChildren(el("li", "muted", "Todavía nada: tocá algo en Estelita o Playa y vida."));
    fill(traffic.DEFAULT);
    explainDefault();
    for (const b of document.querySelectorAll("#presets button, #times button")) b.removeAttribute("aria-pressed");
    for (const [id, value] of [["density", 1], ["waves", 0.5], ["hour", 12], ["temperature", 24]]) {
      $(id).value = value;
      $(id).dispatchEvent(new Event("input"));
    }
    $("speed").value = "1";
    $("sky").selectedIndex = 0;
    $("mute").setAttribute("aria-pressed", "false");
    $("mute").textContent = "Silenciar";
    renderScene();
    ui.toast("Transmisión nueva: todo de cero (los ajustes se mantienen)");
  }

  // The scene runs only while the Laboratorio is on screen.
  function show(on) {
    const frame = $("lab-scene");
    if (on && !frame.src) frame.src = app.sceneUrl("lab");
    if (!on && frame.src) frame.removeAttribute("src");
    if (!on) return;
    $("lab-chat").scrollTop = $("lab-chat").scrollHeight;
    renderStatus();
  }

  function init(appRef) {
    app = appRef;
    const c = app.state.config;
    ui.split($("lab-split"), "lab");
    ui.tabs(document.querySelector(".tools .tabs"), "lab");
    setupComposer();
    setupStatusbar();
    setupAudience();
    setupEstelita(c);
    setupBeach(c);
    setupTime(c);
    setupMusic(c);

    app.on("chat", addChat);
    app.on("history", (lines) => {
      $("lab-chat").replaceChildren();
      seen.clear();
      lines.forEach(addChat);
    });
    app.on("activityHistory", (list) => list.forEach((a) => addActivity(a, true)));
    app.on("activity", (a) => addActivity(a, !app.isLab()));
    app.on("scene", renderScene);
    app.on("visits", renderVisits);
    app.on("crowd", renderCrowd);
    app.on("state", () => {
      if (app.state.crowd) renderCrowd(app.state.crowd);
      renderVisits();
      renderScene();
    });
    for (const evt of ["report", "brain", "settings", "tick", "block"]) app.on(evt, () => app.isLab() && renderStatus());
    app.on("reset", reset);
  }

  window.FMLab = { init, show };
})();
