// Laboratorio, Música: how Claude is reached (Claude Code or the API directly, model, effort, billing) and the
// cost benchmark ("Medir costos"). Kept in its own file so the rest of the dev center can change without touching
// it. Text from the server goes in with textContent.
(function () {
  const $ = (id) => document.getElementById(id);
  const root = $("engine-controls");
  if (!root) return;

  const el = (tag, props, children) => {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    for (const c of children || []) e.append(c);
    return e;
  };
  const post = (url, body) =>
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const select = (id, options) => el("select", { id }, options.map(([value, text]) => el("option", { value, textContent: text })));
  const field = (label, input) => el("div", { className: "field" }, [el("label", { htmlFor: input.id, textContent: label }), input]);
  const usd = (v, d = 4) => `US$ ${Number(v || 0).toFixed(d).replace(".", ",")}`;

  const EFFORT = [["low", "Bajo"], ["medium", "Medio"], ["high", "Alto"]];
  const controls = {
    engine: select("engine-engine", [["claude-code", "Claude Code (claude -p)"], ["api", "API directa (más barata)"]]),
    billing: select("engine-billing", [["subscription", "Tu suscripción (solo desarrollo)"], ["api", "API key"]]),
    roundModel: select("engine-round-model", [["haiku", "Haiku"], ["sonnet", "Sonnet"]]),
    roundEffort: select("engine-round-effort", EFFORT),
    composerEffort: select("engine-composer-effort", EFFORT),
    thinking: select("engine-thinking", [["adaptive", "Sí (adaptativo)"], ["disabled", "No"]]),
  };
  for (const [key, input] of Object.entries(controls)) input.addEventListener("change", () => post("/api/engine", { [key]: input.value }));

  const key = el("p", { className: "muted", id: "engine-key" });
  const settings = el("div", { className: "section" }, [
    el("h4", { textContent: "Cómo se llama a Claude" }),
    field("Motor", controls.engine),
    field("Con Claude Code, se paga con", controls.billing),
    field("Modelo de las rondas", controls.roundModel),
    field("Esfuerzo en rondas (API)", controls.roundEffort),
    field("Esfuerzo del compositor (API)", controls.composerEffort),
    field("Pensar antes de responder (API)", controls.thinking),
    key,
  ]);

  const tracks = el("input", { type: "number", id: "bench-tracks", min: 1, max: 20, value: 3 });
  const rounds = el("input", { type: "number", id: "bench-rounds", min: 1, max: 10, value: 2 });
  const maxUsd = el("input", { type: "number", id: "bench-max", min: 0.1, max: 5, step: 0.1, value: 1 });
  const run = el("button", { type: "button", className: "btn", textContent: "Medir costos" });
  const status = el("p", { className: "muted", id: "bench-status", textContent: "Hace llamadas reales con los dos motores y proyecta el costo por hora y por mes." });
  const result = el("div", { className: "table-box", id: "bench-result" });
  run.addEventListener("click", () => {
    run.disabled = true;
    status.textContent = "Midiendo… (compone temas y corre rondas reales; puede tardar unos minutos)";
    post("/api/bench", { tracks: Number(tracks.value), rounds: Number(rounds.value), maxUsd: Number(maxUsd.value) }).then((r) => {
      if (r.error) {
        status.textContent = r.error;
        run.disabled = false;
      }
    });
  });
  const bench = el("div", { className: "section" }, [
    el("h4", { textContent: "Medir costos" }),
    field("Temas a componer por motor", tracks),
    field("Rondas por audiencia", rounds),
    field("Tope de gasto de la medición (US$)", maxUsd),
    el("div", { className: "btn-row" }, [run]),
    status,
  ]);
  // The result spans both columns: its 8 columns do not fit in one at 1200px or wider.
  root.append(el("div", { className: "grid-2" }, [settings, bench]), result);

  function renderEngine(state) {
    const e = state.engine;
    if (!e) return;
    for (const [k, input] of Object.entries(controls)) if (document.activeElement !== input) input.value = e[k];
    key.textContent = state.apiKey ? "API key: cargada (.env.local o el entorno)." : "API key: falta. Cargala en .env.local como ANTHROPIC_API_KEY=… para usar la API directa.";
  }

  function renderBench(b) {
    if (!b) return;
    run.disabled = b.running;
    if (b.running) return;
    if (b.error) status.textContent = `No se pudo medir: ${b.error}`;
    const s = b.result;
    if (!s) return;
    status.textContent = `Gastado en la medición: ${usd(s.spentUsd)}${s.stoppedByCap ? " (se cortó en el tope)" : ""}.${Object.values(s.skipped || {}).map((w) => ` Omitido: ${w}.`).join("")}`;
    const rows = [];
    for (const [engine, e] of Object.entries(s.engines || {})) for (const p of Object.values(e.presets || {})) rows.push({ engine, e, p, pr: p.projection });
    // The shared table component: below 1200px each row stacks with its column names, like every other table.
    window.FMUI.table(result, {
      caption: "Medir costos",
      columns: [
        { label: "Motor", value: (r) => r.engine },
        { label: "US$ por tema", value: (r) => usd(r.e.tracks.usdPerTrack), num: true },
        { label: "Audiencia", value: (r) => r.p.label },
        { label: "US$ por ronda", value: (r) => usd(r.p.usdPerRound), num: true },
        { label: "Cada", value: (r) => `${r.pr.intervalSeconds} s`, nowrap: true },
        { label: "US$ por hora", value: (r) => usd(r.pr.usdPerHour, 3), num: true },
        { label: "Mes 4 h/día", value: (r) => usd(r.pr.month4h, 2), num: true },
        { label: "Mes 24 h", value: (r) => usd(r.pr.month24h, 2), num: true },
      ],
      rows,
      empty: "La medición no dejó resultados.",
    });
  }

  const render = (state) => {
    renderEngine(state);
    renderBench(state.bench);
  };
  // Development only: production's engine comes from the environment and its page has no Laboratorio.
  fetch("/api/config").then((r) => r.json()).then((c) => {
    if (c.mode !== "development") return;
    render(c);
    const events = new EventSource("/api/events");
    events.addEventListener("state", (e) => render(JSON.parse(e.data)));
  });
})();
