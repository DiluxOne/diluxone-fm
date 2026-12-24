// DiloFM's public page (#331): paints the radio's feed, live, into its panels. It listens on the site's
// read-only WebSocket (/live): the first message is the last state ("snapshot"), then each message of the feed as
// the radio sends it. Everything is painted with textContent and createElement, never innerHTML: the feed is an
// allow-list of counts and catalog values, and even so no string from it is ever read as markup.
(function () {
  "use strict";

  const GENRES = { lofi: "lofi", bossa: "bossa nova", cumbia: "cumbia", reggae: "reggae", electronic: "electrónica", jazz: "jazz", rock: "rock", pop: "pop", cuarteto: "cuarteto", chacarera: "chacarera", zamba: "zamba", reggaeton: "reggaetón", salsa: "salsa", bachata: "bachata", disco: "disco" };
  const STYLES = { clasica: "clásica", villera: "villera", pop: "pop", santafesina: "santafesina", peruana: "peruana", colombiana: "colombiana" };
  const VIBES = { chill: "tranqui", upbeat: "arriba", night: "de noche" };
  const ESTELITA = { sitting: "sentada", watching_sea: "mirando el mar", trotting: "paseando", chasing_foam: "corriendo la espuma", sleeping: "durmiendo", playing_with_friend: "jugando" };
  const FIELDS = { "music.genre": "Género", "music.vibe": "Onda", "music.bpm": "Velocidad", "scene.waves": "Olas", "scene.estelita": "Estelita" };
  const KINDS = [["link", "Links"], ["injection", "Intentos de manipular a la IA"], ["impersonation", "Nombres que imitan a la radio"], ["abuse", "Agresiones"]];
  const PERIODS = { dawn: "amanecer", day: "de día", dusk: "atardecer", night: "de noche" };
  const COMPOSED = { claude: "compuesto por Claude", generator: "escrito por el generador", repertoire: "repetido del repertorio", library: "de la biblioteca de temas grabados con IA" };
  const SKIPPED = { "no-requests": "Sin pedidos en el chat", "hourly-cap": "Tope por hora: resuelto por código", "brain-off": "Claude apagado: resuelto por código", running: "Pasada en curso" };
  const BRAIN = { on: "Claude encendido", off: "Claude apagado", autopilot: "Claude en piloto automático" };
  const REASONS = { schedule: "por horario", manual: "a mano", budget: "por tope de gasto", failure: "falló y la radio sigue sola" };
  const PASSES_SHOWN = 10;
  const BEACH_KEPT = 300; // the beach log's last lines (#332), as the site keeps them

  const blankKinds = () => ({ link: 0, injection: 0, impersonation: 0, abuse: 0 });
  let shown = { vote: null, passes: [], block: null, blocked24h: blankKinds(), spend: null, brain: null, weather: null, today: null, days: [], beach: [] };

  // ---- formats ----------------------------------------------------------------------------------------------
  const n = (v) => Math.round(Number(v) || 0).toLocaleString("es-AR");
  function usd(v, digits) {
    const x = Number(v) || 0;
    if (x === 0) return "US$ 0";
    const d = digits ?? (x < 0.1 ? 4 : 2);
    return "US$ " + x.toFixed(d).replace(".", ",");
  }
  const genre = (g, s) => (GENRES[g] || g) + (s ? " " + (STYLES[s] || s) : "");
  const genreValue = (v) => {
    const [g, s] = String(v).split("/");
    return genre(g, s);
  };
  // Argentina time (UTC−3, no daylight saving), as the stream shows it.
  function hhmm(at) {
    const d = new Date(Number(at) - 3 * 3600000);
    return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
  }

  // ---- painting ---------------------------------------------------------------------------------------------
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  }
  function fill(id, nodes) {
    const box = document.getElementById(id);
    if (!box) return;
    box.replaceChildren(...nodes);
  }
  const empty = (text) => [el("p", text, "empty")];

  function paintVote() {
    const v = shown.vote;
    if (!v || !v.fields.length) return fill("vote-body", empty("Todavía no llegó la votación."));
    fill("vote-body", v.fields.map((f) => {
      const box = el("div", null, "field");
      box.append(el("h3", FIELDS[f.field] || f.field), el("p", "Al aire: " + f.onAir.label, "on-air"));
      const list = el("ul");
      const total = f.values.reduce((s, x) => s + x.count, 0);
      for (const x of f.values) {
        const li = el("li");
        const bar = el("span", null, "bar");
        bar.style.width = (total ? Math.round((100 * x.count) / total) : 0) + "%";
        li.append(el("span", x.label, "label"), el("span", n(x.count) + (x.count === 1 ? " voto" : " votos"), "count"), bar);
        list.append(li);
      }
      if (!f.values.length) list.append(el("li", "Sin votos todavía", "empty"));
      box.append(list);
      return box;
    }));
  }

  function passLine(p) {
    if (p.skipped && p.skipped !== "hourly-cap") return SKIPPED[p.skipped] || "Pasada sin pedidos";
    const counted = "contado por código: " + n(p.byCode) + " · leído por Claude: " + n(p.toClaude);
    return counted;
  }
  function passCost(p) {
    if (!p.called) return "Resuelto solo por código · US$ 0";
    return "Claude: " + n(p.brainMs) + " ms · " + n(p.tokens.input + p.tokens.output) + " tokens · " + usd(p.costUsd);
  }
  function passDecision(p) {
    const parts = p.changes.map((c) => (FIELDS[c.field] || c.field) + ": " + c.label + " (" + n(c.votes) + ")");
    if (!parts.length && p.decision) parts.push("Sigue igual: olas " + Math.round(p.decision.waves * 100) + " %, Estelita " + (ESTELITA[p.decision.estelita] || p.decision.estelita));
    return parts.length ? "Decisión: " + parts.join(" · ") : "";
  }
  function paintPasses() {
    if (!shown.passes.length) return fill("passes-body", empty("Todavía no hubo pasadas."));
    const list = el("ol", null, "passes");
    for (const { at, pass: p } of shown.passes) {
      const li = el("li", null, p.called ? "pass called" : "pass code");
      const head = el("p", null, "pass-head");
      head.append(el("time", hhmm(at)), el("span", (p.pass ? " Pasada " + n(p.pass) : " Pasada") + " · " + n(p.messages) + " mensajes"));
      li.append(head, el("p", passLine(p)));
      if (!p.skipped || p.skipped === "hourly-cap") li.append(el("p", passCost(p), "cost"));
      const decision = passDecision(p);
      if (decision) li.append(el("p", decision, "decision"));
      list.append(li);
    }
    fill("passes-body", [list]);
  }

  // La IA's two derived numbers (#491), from the last passes the site keeps (stats.js passStats).
  function paintAiNumbers() {
    const box = document.querySelector("#passes .ai-numbers");
    const stats = window.FM && window.FM.stats;
    if (!box || !stats) return;
    const s = stats.passStats(shown.passes);
    const share = s.shareByCode === null ? "—" : percent(s.shareByCode) + " (" + n(s.byCode) + " de " + plural(s.considered, "pasada", "pasadas") + ")";
    const time = (s.avgBrainMs === null ? "—" : (s.avgBrainMs / 1000).toFixed(1).replace(".", ",") + " s") + (s.considered ? " (" + plural(s.called, "llamada", "llamadas") + ")" : "");
    const nodes = [];
    for (const [term, value] of [["Resueltas por código sin llamar a Claude", share], ["Tiempo medio de respuesta de Claude", time]]) {
      const row = el("div");
      row.append(el("dt", term), el("dd", value));
      nodes.push(row);
    }
    box.replaceChildren(...nodes);
  }

  function paintBlock() {
    const b = shown.block;
    if (!b) return fill("block-body", empty("Todavía no llegó el bloque."));
    const nodes = [el("p", "Bloque " + n(b.number) + ": " + genre(b.genre, b.style) + " · " + (VIBES[b.vibe] || b.vibe) + " · " + n(b.bpm) + " bpm", "block-line")];
    if (b.track !== null) nodes.push(el("p", "Tema " + n(b.track) + (b.composedBy ? ", " + COMPOSED[b.composedBy] : "")));
    fill("block-body", nodes);
  }

  function paintBlocked() {
    const k = shown.blocked24h || blankKinds();
    const list = el("ul", null, "kinds");
    for (const [key, name] of KINDS) {
      const li = el("li");
      li.append(el("span", name, "label"), el("span", n(k[key]), "count"));
      list.append(li);
    }
    fill("blocked-body", [list]);
  }

  function meter(spent, cap, label) {
    const box = el("div", null, "meter");
    box.append(el("p", label + ": " + usd(spent) + (cap > 0 ? " de " + usd(cap, 2) : " (sin tope)")));
    if (cap > 0) {
      const bar = el("progress");
      bar.max = cap;
      bar.value = Math.min(cap, spent);
      bar.setAttribute("aria-label", label);
      box.append(bar);
    }
    return box;
  }
  function paintSpend() {
    const s = shown.spend;
    const b = shown.brain;
    const nodes = [];
    if (b) nodes.push(el("p", BRAIN[b.status] + (b.reason ? " (" + REASONS[b.reason] + ")" : ""), "brain " + b.status));
    if (s) nodes.push(meter(s.todayUsd, s.dailyCapUsd, "Hoy"), meter(s.monthUsd, s.monthlyCapUsd, "Este mes"));
    else nodes.push(el("p", "Todavía no llegó el gasto.", "empty"));
    fill("spend-body", nodes);
  }

  function paintWeather() {
    const w = shown.weather;
    if (!w) return fill("weather-body", []);
    const parts = [String(w.temperature).replace(".", ",") + " °C", w.description];
    if (w.precipitation > 0) parts.push(String(w.precipitation).replace(".", ",") + " mm");
    parts.push(PERIODS[w.timeOfDay] || w.timeOfDay);
    fill("weather-body", [el("span", "Mar de Ajó: " + parts.join(" · ")), el("span", " · Clima: Open-Meteo.com", "credit")]);
  }

  const top = (counts, name, limit) =>
    Object.entries(counts || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit || 3)
      .map(([k, v]) => name(k) + " " + n(v))
      .join(", ") || "—";
  function paintDaily() {
    if (!shown.days.length) return fill("daily-body", empty("Todavía no hay totales del día."));
    const table = el("table");
    const head = el("tr");
    const columns = ["Día", "Pasadas", "Pedidos por género", "Pedidos por onda", "Minutos por género", "Ataques", "Tokens", "Costo"];
    for (const h of columns) head.append(el("th", h));
    const thead = el("thead");
    thead.append(head);
    const body = el("tbody");
    for (const d of shown.days) {
      const tr = el("tr");
      const blocked = d.blocked.link + d.blocked.injection + d.blocked.impersonation + d.blocked.abuse;
      const cells = [d.date === (shown.today && shown.today.date) ? "Hoy" : d.date, n(d.passes), top(d.genres, genreValue), top(d.vibes, (v) => VIBES[v] || v), top(d.genreMinutes, genreValue), n(blocked), n(d.tokens.input + d.tokens.output), usd(d.costUsd)];
      // Each cell names its column (a fixed string), which a phone shows when the rows stack (#477).
      cells.forEach((cell, i) => {
        const td = el("td", cell);
        td.dataset.label = columns[i];
        tr.append(td);
      });
      body.append(tr);
    }
    table.append(thead, body);
    fill("daily-body", [table]);
  }

  // ---- the last 7 days (#491) --------------------------------------------------------------------------------
  // Five bar charts under today's totals, drawn as HTML buttons (no chart library): each bar holds its label, its
  // value as text and a fill whose width is set through the CSSOM, as the vote's bars are.
  const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const KIND_SHORT = { link: "links", injection: "manipulación", impersonation: "imitación", abuse: "agresiones" };
  const KIND_LEGEND = { link: "Links", injection: "Manipular a la IA", impersonation: "Imitar a la radio", abuse: "Agresiones" };
  const CHARTS = [
    { id: "minutes", title: "Minutos al aire por género", series: "genreMinutes" },
    { id: "votes", title: "Géneros pedidos por el chat", series: "genreVotes" },
    { id: "passes", title: "Pasadas por día", series: "passes" },
    { id: "cost", title: "Costo de Claude por día (tope diario)", series: "cost" },
    { id: "attacks", title: "Ataques bloqueados por día", series: "attacks" },
  ];
  const percent = (share) => Math.round(share * 100) + " %";
  function dayLabel(date) {
    if (shown.today && date === shown.today.date) return "Hoy";
    const d = new Date(date + "T12:00:00Z");
    return WEEKDAYS[d.getUTCDay()] + " " + d.getUTCDate() + "/" + (d.getUTCMonth() + 1);
  }
  const plural = (v, one, many) => n(v) + " " + (Math.round(Number(v) || 0) === 1 ? one : many);
  function attacksText(bar) {
    const parts = window.FM.stats.KINDS.filter((k) => bar.attacks[k] > 0).map((k) => KIND_SHORT[k] + " " + n(bar.attacks[k]));
    return n(bar.attacksTotal) + (parts.length ? " (" + parts.join(" · ") + ")" : "");
  }
  // A bar's label and its value as text, by chart.
  function barText(chart, bar, h) {
    if (chart.id === "minutes") return [genreValue(bar.key), n(bar.minutes) + " min"];
    if (chart.id === "votes") return [genreValue(bar.key), plural(bar.votes, "voto", "votos")];
    if (bar.missing) return [dayLabel(bar.date), "sin datos"];
    if (chart.id === "passes") return [dayLabel(bar.date), plural(bar.passes, "pasada", "pasadas")];
    if (chart.id === "cost") return [dayLabel(bar.date), usd(bar.costUsd) + (h.cap > 0 ? " de " + usd(h.cap, 2) : "")];
    return [dayLabel(bar.date), attacksText(bar)];
  }

  const history = { signature: "", data: null };
  function paintHistory() {
    const stats = window.FM && window.FM.stats;
    if (!stats) return;
    const cap = shown.spend ? shown.spend.dailyCapUsd : 0;
    // A feed message repaints the page every few seconds: the charts are rebuilt only when what they show changes.
    const signature = JSON.stringify([shown.days, cap, shown.today && shown.today.date]);
    if (signature === history.signature) return;
    history.signature = signature;
    const h = stats.history(shown.days, cap);
    history.data = h;
    // A rebuild replaces the buttons: the focused bar, if any, gets its focus back on its new button.
    const active = document.activeElement;
    const focused = active && active.classList && active.classList.contains("hbar") && active.closest("#history") ? { chart: active.closest("figure").dataset.chart, key: active.dataset.key } : null;
    if (!h.dates.length) {
      openBar = null;
      return fill("history-body", empty("Todavía no hay días para comparar."));
    }
    fill("history-body", CHARTS.map((chart) => {
      const figure = el("figure", null, "chart");
      figure.dataset.chart = chart.id;
      figure.append(el("figcaption", chart.title));
      const bars = h[chart.series];
      const list = el("div", null, "hbars");
      for (const bar of bars) list.append(barButton(chart, bar, h));
      if (!bars.length) list.append(el("p", "Sin datos en estos días.", "empty"));
      figure.append(list);
      if (chart.id === "cost" && h.cap > 0) figure.append(el("p", "La línea marca el tope diario actual: " + usd(h.cap, 2) + ".", "chart-note"));
      if (chart.id === "attacks") {
        const legend = el("ul", null, "legend");
        for (const k of stats.KINDS) {
          const li = el("li");
          li.append(el("span", null, "swatch seg-" + k), el("span", KIND_LEGEND[k]));
          legend.append(li);
        }
        figure.append(legend);
      }
      const detail = el("div", null, "bar-detail");
      detail.id = "detail-" + chart.id;
      detail.setAttribute("role", "region");
      detail.setAttribute("aria-live", "polite");
      detail.setAttribute("aria-label", "Detalle: " + chart.title);
      detail.hidden = true;
      figure.append(detail);
      return figure;
    }));
    // The open detail survives the rebuild, on the same bar, without moving the focus.
    if (openBar) {
      const again = openBar;
      openBar = null;
      openDetail(again.chart, again.key);
    }
    const refocus = focused && buttonOf(figureOf(focused.chart), focused.key);
    if (refocus) refocus.focus({ preventScroll: true });
  }
  // A bar's detail (#491): one open on the whole page, kept across a rebuild; a second click or Escape closes it.
  let openBar = null; // { chart, key }
  const figureOf = (chartId) => [...document.querySelectorAll("#history figure")].find((f) => f.dataset.chart === chartId);
  const buttonOf = (figure, key) => (figure ? [...figure.querySelectorAll(".hbar")].find((b) => b.dataset.key === key) : undefined);
  function detailLines(chart, bar, h) {
    if (chart.series === "genreMinutes" || chart.series === "genreVotes") {
      return [genreValue(bar.key) + " · últimos 7 días", "Minutos al aire: " + n(bar.minutes), "Parte del tiempo al aire: " + percent(bar.share), "Votos del chat: " + n(bar.votes) + " (" + percent(bar.voteShare) + " de los votos)"];
    }
    const d = new Date(bar.date + "T12:00:00Z");
    const full = WEEKDAYS[d.getUTCDay()] + " " + d.getUTCDate() + "/" + (d.getUTCMonth() + 1) + "/" + d.getUTCFullYear();
    const title = dayLabel(bar.date) === "Hoy" ? "Hoy · " + full : full;
    if (bar.missing) return [title, "Sin datos de ese día: la radio no mandó su total."];
    const kinds = window.FM.stats.KINDS.map((k) => KIND_SHORT[k] + " " + n(bar.attacks[k])).join(" · ");
    return [
      title,
      "Pasadas: " + n(bar.passes),
      "Costo de Claude: " + usd(bar.costUsd) + (h.cap > 0 ? " (tope diario actual " + usd(h.cap, 2) + ")" : ""),
      "Tokens: " + n(bar.tokens.input) + " de entrada · " + n(bar.tokens.output) + " de salida",
      "Ataques bloqueados: " + n(bar.attacksTotal) + " (" + kinds + ")",
    ];
  }
  function closeDetail(focusBar) {
    if (!openBar) return;
    const figure = figureOf(openBar.chart);
    const button = buttonOf(figure, openBar.key);
    if (button) button.setAttribute("aria-expanded", "false");
    const detail = figure && figure.querySelector(".bar-detail");
    if (detail) {
      detail.hidden = true;
      detail.replaceChildren();
    }
    openBar = null;
    if (focusBar && button) button.focus();
  }
  function openDetail(chartId, key) {
    closeDetail(false);
    const chart = CHARTS.find((c) => c.id === chartId);
    const figure = figureOf(chartId);
    const button = buttonOf(figure, key);
    const bar = chart && history.data && history.data[chart.series].find((b) => b.key === key);
    if (!chart || !button || !bar) return;
    const detail = figure.querySelector(".bar-detail");
    const lines = detailLines(chart, bar, history.data);
    detail.replaceChildren(el("p", lines[0], "detail-title"), ...lines.slice(1).map((line) => el("p", line)));
    detail.hidden = false;
    button.setAttribute("aria-expanded", "true");
    openBar = { chart: chartId, key };
  }
  function toggleDetail(chartId, key) {
    if (openBar && openBar.chart === chartId && openBar.key === key) closeDetail(false);
    else openDetail(chartId, key);
  }
  const historyBox = document.getElementById("history");
  if (historyBox) {
    historyBox.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !openBar) return;
      event.preventDefault();
      closeDetail(true);
    });
  }

  function barButton(chart, bar, h) {
    const button = el("button", null, "hbar" + (bar.missing ? " missing" : ""));
    button.addEventListener("click", () => toggleDetail(chart.id, bar.key));
    button.type = "button";
    button.dataset.key = bar.key;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "detail-" + chart.id);
    const [label, value] = barText(chart, bar, h);
    const line = el("span", null, "hbar-text");
    line.append(el("span", label, "hbar-label"), document.createTextNode(" · "), el("span", value, "hbar-value"));
    const track = el("span", null, "hbar-track");
    if (chart.id === "attacks") {
      for (const seg of bar.segments) {
        const part = el("span", null, "hbar-seg seg-" + seg.kind);
        part.style.width = seg.width + "%";
        track.append(part);
      }
    } else {
      const fillBar = el("span", null, "hbar-fill");
      fillBar.style.width = bar.width + "%";
      track.append(fillBar);
      if (chart.id === "cost" && h.cap > 0) {
        const mark = el("span", null, "hbar-cap");
        mark.style.left = h.capWidth + "%";
        track.append(mark);
      }
    }
    button.append(line, track);
    return button;
  }

  // The beach log (#332): what happens on the beach, newest first, with the time in Argentina, repeated events
  // grouped as the control center groups them (group-log.js, a copy of scene/group-log.js).
  function paintBeach() {
    if (!shown.beach.length) return fill("beach-body", empty("Todavía no pasó nada en la playa."));
    const list = el("ol", null, "beach-log");
    const grouping = window.FM.groupLog;
    for (const group of grouping.groupLog(shown.beach, BEACH_KEPT)) {
      const li = el("li");
      li.append(el("time", hhmm(group.at)), el("span", " " + grouping.format(group)));
      list.append(li);
    }
    fill("beach-body", [list]);
  }

  // The 4 live numbers above the fold (#477). Each tile keeps the `at` of the feed message that last changed it (the
  // snapshot's updatedAt for the first paint), and a 1 s timer rewrites its "hace N s" (ages, never the numbers).
  const ages = { now: 0, vote: 0, spend: 0, blocked: 0 };
  let blockedKnown = false;
  function stamp(keys, at) {
    for (const key of keys) ages[key] = Number(at) || 0;
  }
  function ago(at) {
    if (!at) return "";
    const s = Math.max(0, Math.floor((Date.now() - at) / 1000));
    if (s < 60) return "hace " + s + " s";
    if (s < 3600) return "hace " + Math.floor(s / 60) + " min";
    return "hace " + Math.floor(s / 3600) + " h";
  }
  function setStat(key, text) {
    const node = document.querySelector("#stat-" + key + " .stat-value");
    if (node && node.textContent !== text) node.textContent = text;
  }
  const onAir = (field) => {
    const f = shown.vote && shown.vote.fields.find((x) => x.field === field);
    return f ? f.onAir.label : "";
  };
  function nowText() {
    const b = shown.block;
    if (b) return genre(b.genre, b.style) + " · " + (VIBES[b.vibe] || b.vibe);
    return [onAir("music.genre"), onAir("music.vibe")].filter(Boolean).join(" · ") || "—";
  }
  function voteText() {
    if (!shown.vote) return "—";
    const f = shown.vote.fields.find((x) => x.field === "music.genre");
    if (!f || !f.values.length) return "Sin votos todavía";
    const best = f.values.reduce((a, x) => (x.count > a.count ? x : a));
    return best.label + " · " + n(best.count) + (best.count === 1 ? " voto" : " votos");
  }
  function paintStats() {
    setStat("now", nowText());
    setStat("vote", voteText());
    const s = shown.spend;
    setStat("spend", s ? usd(s.todayUsd) + (s.dailyCapUsd > 0 ? " de " + usd(s.dailyCapUsd, 2) : " (sin tope)") : "—");
    const bar = document.querySelector("#stat-spend .stat-bar");
    if (bar) {
      bar.hidden = !(s && s.dailyCapUsd > 0);
      if (!bar.hidden) {
        bar.max = s.dailyCapUsd;
        bar.value = Math.min(s.dailyCapUsd, s.todayUsd);
      }
    }
    const k = shown.blocked24h || blankKinds();
    setStat("blocked", blockedKnown ? n(k.link + k.injection + k.impersonation + k.abuse) : "—");
    paintAges();
  }
  function paintAges() {
    for (const key of Object.keys(ages)) {
      const node = document.querySelector("#stat-" + key + " .stat-age");
      const text = ago(ages[key]);
      if (node && node.textContent !== text) node.textContent = text;
    }
  }

  function paintAll() {
    paintStats();
    paintBeach();
    paintVote();
    paintPasses();
    paintAiNumbers();
    paintBlock();
    paintBlocked();
    paintSpend();
    paintWeather();
    paintDaily();
    paintHistory();
  }

  // ---- the feed ---------------------------------------------------------------------------------------------
  function addPass(at, pass) {
    shown.passes = [{ at, pass }, ...shown.passes.filter((p) => p.at !== at)].sort((a, b) => b.at - a.at).slice(0, PASSES_SHOWN);
  }
  function keepDay(daily) {
    shown.days = [daily, ...shown.days.filter((d) => d.date !== daily.date)].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8);
    shown.today = shown.days[0];
  }

  function apply(m) {
    if (!m || typeof m !== "object") return;
    const d = m.data;
    switch (m.type) {
      case "snapshot":
        shown = { ...shown, ...d, blocked24h: d.blocked24h || blankKinds(), passes: d.passes || [], days: d.days || [], beach: d.beach || [] };
        blockedKnown = true;
        // Only the tiles the snapshot fills get its time: a "—" never reads as fresh.
        stamp(["blocked"].concat(shown.vote ? ["vote"] : [], shown.block || shown.vote ? ["now"] : [], shown.spend ? ["spend"] : []), d.updatedAt);
        break;
      case "vote":
        shown.vote = d;
        stamp(shown.block ? ["vote"] : ["vote", "now"], m.at);
        break;
      case "pass":
        addPass(m.at, d);
        break;
      case "block":
        shown.block = d;
        stamp(["now"], m.at);
        break;
      case "blocked": {
        const k = shown.blocked24h || blankKinds();
        shown.blocked24h = { link: k.link + d.kinds.link, injection: k.injection + d.kinds.injection, impersonation: k.impersonation + d.kinds.impersonation, abuse: k.abuse + d.kinds.abuse };
        blockedKnown = true;
        stamp(["blocked"], m.at);
        break;
      }
      case "spend":
        shown.spend = d;
        stamp(["spend"], m.at);
        break;
      case "brain":
        shown.brain = d;
        break;
      case "weather":
        shown.weather = d;
        break;
      case "daily":
        keepDay(d);
        break;
      case "beach":
        shown.beach = [...shown.beach, { at: m.at, kind: d.kind, text: d.text }].slice(-BEACH_KEPT);
        break;
      case "state":
        if (d.vote) shown.vote = d.vote;
        for (const p of d.passes || []) addPass(p.at, p.pass);
        if (d.block) shown.block = d.block;
        if (d.spend) shown.spend = d.spend;
        if (d.brain) shown.brain = d.brain;
        if (d.weather) shown.weather = d.weather;
        if (d.daily) keepDay(d.daily);
        shown.blocked24h = d.blocked24h;
        blockedKnown = true;
        stamp(["blocked"].concat(d.vote ? ["vote"] : [], d.block || (d.vote && !shown.block) ? ["now"] : [], d.spend ? ["spend"] : []), m.at);
        break;
      default:
        return;
    }
    paintAll();
    const live = document.getElementById("live-status");
    if (live) live.textContent = "En vivo · actualizado " + hhmm(m.at || Date.now());
  }

  // The socket: reconnects on its own, waiting a little longer each time (up to 30 s).
  let retry = 1000;
  function connect() {
    if (typeof WebSocket === "undefined") return;
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/live");
    ws.onopen = () => {
      retry = 1000;
    };
    ws.onmessage = (event) => {
      let m;
      try {
        m = JSON.parse(event.data);
      } catch {
        return;
      }
      apply(m);
    };
    ws.onclose = () => {
      const live = document.getElementById("live-status");
      if (live) live.textContent = "Reconectando…";
      setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    };
  }

  paintAll();
  setInterval(paintAges, 1000);
  connect();
  window.FMSite = { apply, usd, hhmm, state: () => shown };
})();
