// Small UI kit for the control center: DOM helpers, formats, toasts, a paged table, a drawer, the resizable
// split and date ranges. Text from the chat or the brain always goes in with textContent, never as HTML.
(function () {
  const TZ = "America/Argentina/Buenos_Aires";
  const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

  const $ = (id) => document.getElementById(id);
  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function button(label, onClick, { className = "btn", title } = {}) {
    const b = el("button", className, label);
    b.type = "button";
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
  }
  function press(group, chosen) {
    for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === chosen));
  }

  // ---- formats ---------------------------------------------------------------------------------------------
  const n = (v) => Number(v || 0).toLocaleString("es-AR");
  const usd = (v, digits = 3) => `US$ ${Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
  const seconds = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
  const megabytes = (bytes) => `${(Number(bytes || 0) / 1048576).toLocaleString("es-AR", { maximumFractionDigits: 1 })} MB`;
  const minutes = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m || 0} min`);
  const countdown = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  // When a setting that applies at a block or vote boundary reaches the air (#529): the time left in the live block,
  // or the next block when there is no block clock.
  const applyLabel = (block, now = Date.now()) =>
    block && typeof block.endsAt === "number" && Number.isFinite(block.endsAt) ? `Se aplica en ${countdown(block.endsAt - now)}` : "Se aplica al próximo bloque";
  const clockTime = (ms, withSeconds) =>
    new Date(ms).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", ...(withSeconds ? { second: "2-digit" } : {}), hour12: false });
  const dateTime = (ms) =>
    new Date(ms).toLocaleString("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  // "YYYY-MM-DD" (a day in Argentina) to "lun 20 oct".
  const dayLabel = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const monthLabel = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
  function untilLabel(ms) {
    if (today() === ymd(ms)) return `hasta las ${clockTime(ms)}`;
    return `hasta el ${DAY_NAMES[new Date(ms - 3 * 3600_000).getUTCDay()]} a las ${clockTime(ms)}`; // Argentina is UTC−3
  }
  function color(name) {
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
    return `hsl(${h} 60% 70%)`;
  }

  // ---- dates (days in Argentina, as "YYYY-MM-DD") ----------------------------------------------------------
  const ymd = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
  const today = () => ymd(Date.now());
  function addDays(day, delta) {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(from, to) {
    const out = [];
    for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const PRESETS = [
    ["today", "Hoy"],
    ["yesterday", "Ayer"],
    ["7d", "7 días"],
    ["30d", "30 días"],
    ["month", "Este mes"],
    ["prev-month", "Mes anterior"],
  ];
  function presetRange(key) {
    const t = today();
    if (key === "today") return { from: t, to: t };
    if (key === "yesterday") return { from: addDays(t, -1), to: addDays(t, -1) };
    if (key === "7d") return { from: addDays(t, -6), to: t };
    if (key === "30d") return { from: addDays(t, -29), to: t };
    const first = `${t.slice(0, 7)}-01`;
    if (key === "month") return { from: first, to: t };
    const lastPrev = addDays(first, -1);
    return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
  }
  // Preset buttons plus "Desde/Hasta" inputs; editing the inputs is the custom range ("Rango").
  function rangePicker({ presets, from, to, initial = "7d", onChange }) {
    const buttons = {};
    const pick = (key) => {
      const r = presetRange(key);
      from.value = r.from;
      to.value = r.to;
      for (const [k, b] of Object.entries(buttons)) b.setAttribute("aria-pressed", String(k === key));
      onChange(r);
    };
    for (const [key, label] of PRESETS) {
      buttons[key] = button(label, () => pick(key), { className: "btn sm" });
      presets.append(buttons[key]);
    }
    const custom = el("span", "badge", "Rango");
    custom.hidden = true;
    presets.append(custom);
    const manual = () => {
      if (!from.value || !to.value) return;
      if (from.value > to.value) [from.value, to.value] = [to.value, from.value];
      for (const b of Object.values(buttons)) b.setAttribute("aria-pressed", "false");
      custom.hidden = false;
      onChange({ from: from.value, to: to.value });
    };
    from.addEventListener("change", manual);
    to.addEventListener("change", manual);
    const select = (key) => {
      custom.hidden = true;
      pick(key);
    };
    return { select, get: () => ({ from: from.value, to: to.value }), init: () => select(initial) };
  }

  // ---- feedback --------------------------------------------------------------------------------------------
  // A 1 to 5 score as five star buttons (#531): ★ up to the score, ☆ after it; the group is named by the score ("4 de 5",
  // or "Sin puntaje") with `label` as its description, each star is "Ponerle N de 5", and pressing the chosen star
  // again clears it (onPick(null)). `data`: the dataset key each star carries its value in.
  function stars(value, onPick, label, { data = "rating" } = {}) {
    const group = el("div", "rating");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", value ? `${value} de 5` : "Sin puntaje");
    if (label) group.title = label;
    for (const n of [1, 2, 3, 4, 5]) {
      const filled = Boolean(value) && n <= value;
      const star = button(filled ? "★" : "☆", () => onPick(value === n ? null : n), { className: `btn sm star${filled ? " filled" : ""}` });
      star.dataset[data] = String(n);
      star.setAttribute("aria-label", `Ponerle ${n} de 5`);
      star.setAttribute("aria-pressed", String(value === n));
      star.title = value === n ? "Tocá de nuevo para borrar el puntaje" : `Ponerle ${n} de 5`;
      group.append(star);
    }
    return group;
  }
  // This browser's own preferences (#531): kept in its localStorage, never sent to the server. Each is read through
  // its list of allowed values (anything else is the default), so a crafted value never asks for a huge page.
  const PREFS_KEY = "fm.prefs";
  const PREF_CHOICES = { rowsPerPage: [25, 50, 100], toastSeconds: [3.5, 6, 10], homeRefreshSeconds: [30, 60, 120, 300] };
  const PREF_DEFAULTS = { rowsPerPage: 25, toastSeconds: 3.5, homeRefreshSeconds: 60 };
  function cleanPrefs(raw) {
    const out = { ...PREF_DEFAULTS };
    if (raw && typeof raw === "object") for (const [k, allowed] of Object.entries(PREF_CHOICES)) if (allowed.includes(raw[k])) out[k] = raw[k];
    return out;
  }
  function prefs() {
    try {
      return cleanPrefs(JSON.parse(localStorage.getItem(PREFS_KEY) || "null"));
    } catch {
      return { ...PREF_DEFAULTS }; // storage blocked or a broken value: the defaults
    }
  }
  function setPrefs(patch) {
    const next = cleanPrefs({ ...prefs(), ...patch });
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Storage blocked: the choice just won't be remembered.
    }
    window.dispatchEvent(new CustomEvent("fm-prefs", { detail: next }));
    return next;
  }
  // Confirmations go to the polite region and leave after this browser's toast length (#531, 3.5 s by default; or `ms`); an error ("bad") goes to the assertive one
  // and stays until its close button is pressed. A confirmation may carry one action ({ label, onClick }, #527:
  // "Deshacer"), a button that runs it and closes the toast. The stack holds at most 4, a toast with an action kept over
  // the plain ones. Returns the toast.
  function toast(text, kind, { action, ms } = {}) {
    const stay = ms ?? prefs().toastSeconds * 1000;
    const box = $("toasts");
    const bad = kind === "bad";
    const t = el("div", `toast ${kind || ""}`, text);
    if (bad) {
      const close = button("", () => t.remove(), { className: "toast-close" });
      close.setAttribute("aria-label", "Cerrar aviso");
      t.append(close);
    } else if (action) {
      t.classList.add("with-action");
      t.append(button(action.label, () => {
        t.remove();
        action.onClick();
      }, { className: "toast-action" }));
    }
    $(bad ? "toasts-alert" : "toasts-status").append(t);
    requestAnimationFrame(() => t.classList.add("in"));
    if (!bad)
      setTimeout(() => {
        t.classList.remove("in");
        t.setAttribute("aria-hidden", "true"); // leaving: no longer read while it fades
        setTimeout(() => t.remove(), 400);
      }, stay);
    // The status region comes before the alert one, so the oldest confirmation goes first and an error only
    // when the stack holds nothing but errors. A toast with a live action ("Deshacer") leaves only when every
    // other toast already has.
    const all = () => [...box.querySelectorAll(".toast")];
    while (all().length > 4) (all().find((x) => !x.classList.contains("with-action")) || all()[0]).remove();
    return t;
  }
  // The line over a filtered table: how many rows the filter left ("1 resultado", "1.234 resultados"); no data clears it.
  function results(node, total) {
    node.textContent = total == null ? "" : `${n(total)} ${Number(total) === 1 ? "resultado" : "resultados"}`;
  }
  // A button shows it is working for a moment ("Ladrando…"), so a click never feels lost.
  function busy(b, label, ms = 2500) {
    const target = b.querySelector("b") || b;
    if (!b.dataset.label) b.dataset.label = target.textContent;
    target.textContent = label;
    b.classList.add("busy");
    clearTimeout(b._busy);
    b._busy = setTimeout(() => {
      target.textContent = b.dataset.label;
      b.classList.remove("busy");
    }, ms);
  }
  // A described button: the label and one line of what it does.
  function action(label, hint, onClick) {
    const b = button("", onClick, { className: "action", title: hint });
    b.append(el("b", "", label), el("small", "", hint));
    return b;
  }

  // ---- table -----------------------------------------------------------------------------------------------
  // columns: [{ label, value(row) → string|Node, num, nowrap, clip, width }]. Clipped cells keep the full text
  // in a tooltip; nothing is cut mid-word (wrapping only breaks between words). Below 1200px each row stacks
  // and every cell shows its column's name from `data-label` (styles.css); the explicit roles keep it a table
  // for screen readers once the CSS turns its parts into blocks.
  // The pager button last pressed in each container ("prev" or "next"): the render it causes puts focus back on it.
  const pressed = new WeakMap();
  function table(container, { columns, rows, empty = "Nada para mostrar.", onRow, page, pageSize, total, onPage, caption }) {
    const refocus = pressed.get(container);
    pressed.delete(container);
    container.replaceChildren();
    // A named region; it never scrolls (below 1200px its rows stack), so it is no Tab stop, but the pager can focus it.
    const wrap = el("div", "table-wrap");
    wrap.tabIndex = -1;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", caption || "Tabla");
    const t = el("table", "data");
    t.setAttribute("role", "table");
    if (caption) t.append(el("caption", "sr-only", caption));
    const head = el("tr");
    head.setAttribute("role", "row");
    for (const c of columns) {
      const th = el("th", c.num ? "n" : "", c.label);
      th.scope = "col";
      th.setAttribute("role", "columnheader");
      if (c.width) th.style.minWidth = c.width;
      head.append(th);
    }
    const thead = el("thead");
    thead.setAttribute("role", "rowgroup");
    thead.append(head);
    const body = el("tbody");
    body.setAttribute("role", "rowgroup");
    for (const row of rows) {
      const tr = el("tr");
      tr.setAttribute("role", "row");
      for (const c of columns) {
        const td = el("td", [c.num && "n", c.nowrap && "nowrap", c.clip && "clip"].filter(Boolean).join(" "));
        td.setAttribute("role", "cell");
        td.dataset.label = c.label || "";
        const v = c.value(row);
        if (v instanceof Node) td.append(v);
        else td.textContent = v == null ? "—" : String(v);
        if (c.clip) td.title = td.textContent;
        tr.append(td);
      }
      if (onRow) {
        // The row's one Tab stop: a button in its first cell that says it opens the detail. Enter and Space
        // click it, and its click reaches the row's handler; a click anywhere on the row focuses it first, so
        // closing the detail gives focus back to it.
        const cell = tr.firstElementChild;
        const open = el("button", "row-open");
        open.type = "button";
        open.setAttribute("aria-haspopup", "dialog");
        open.setAttribute("aria-label", `Ver detalle: ${cell.textContent}`);
        open.append(...cell.childNodes);
        cell.append(open);
        tr.className = "clickable";
        tr.addEventListener("click", () => {
          open.focus();
          onRow(row);
        });
      }
      body.append(tr);
    }
    t.append(thead, body);
    wrap.append(t);
    container.append(wrap);
    if (!rows.length) wrap.append(el("div", "empty", empty));
    const turn = {};
    if (onPage && total > pageSize) {
      const pages = Math.ceil(total / pageSize);
      const pager = el("div", "pager");
      const first = (page - 1) * pageSize + 1;
      pager.append(el("span", "", `${n(first)}–${n(Math.min(total, page * pageSize))} de ${n(total)}`));
      const nav = el("div", "btn-row");
      const go = (which, to) => () => {
        pressed.set(container, which);
        onPage(to);
      };
      turn.prev = button("Anterior", go("prev", page - 1), { className: "btn sm" });
      turn.next = button("Siguiente", go("next", page + 1), { className: "btn sm" });
      turn.prev.disabled = page <= 1;
      turn.next.disabled = page >= pages;
      nav.append(turn.prev, el("span", "", `Página ${page} de ${pages}`), turn.next);
      pager.append(nav);
      container.append(pager);
    }
    // After a page change: the button pressed if it is still there and enabled, else the first row, else the table.
    if (refocus) {
      const same = turn[refocus];
      (same && !same.disabled ? same : body.querySelector(".row-open") || wrap).focus();
    }
  }

  // ---- drawer ----------------------------------------------------------------------------------------------
  // A modal: Tab and Shift+Tab cycle through what it holds, and focus that gets out anyway comes back to "Cerrar".
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  let lastFocus = null;
  let keepFocus = null;
  function closeDrawer() {
    if (keepFocus) document.removeEventListener("focusin", keepFocus);
    keepFocus = null;
    document.querySelector(".drawer")?.remove();
    document.querySelector(".drawer-backdrop")?.remove();
    lastFocus?.focus();
  }
  function drawer(title, nodes) {
    closeDrawer();
    lastFocus = document.activeElement;
    const backdrop = el("div", "drawer-backdrop");
    backdrop.addEventListener("click", closeDrawer);
    const d = el("aside", "drawer");
    d.setAttribute("role", "dialog");
    d.setAttribute("aria-modal", "true");
    d.setAttribute("aria-label", title);
    const head = el("header");
    const close = button("Cerrar", closeDrawer, { className: "btn sm ghost" });
    head.append(el("h2", "", title), close);
    const body = el("div", "drawer-body");
    body.tabIndex = 0; // it scrolls: reachable by keyboard
    body.append(...nodes);
    d.append(head, body);
    d.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return closeDrawer();
      if (e.key !== "Tab") return;
      const all = [...d.querySelectorAll(FOCUSABLE)];
      const edge = e.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? all.at(-1) : all[0]).focus();
    });
    document.body.append(backdrop, d);
    keepFocus = (e) => {
      if (!d.contains(e.target)) close.focus();
    };
    document.addEventListener("focusin", keepFocus);
    close.focus();
  }

  // ---- resizable split --------------------------------------------------------------------------------------
  // Drag the gutter or use the arrow keys; the share of the left pane is remembered per split.
  function split(box, key, initial = 68) {
    const gutter = box.querySelector(".gutter");
    const storageKey = `diluxone-fm.split.${key}`;
    const set = (pct, save = true) => {
      const v = Math.max(40, Math.min(82, pct));
      box.style.setProperty("--left", `${v}%`);
      gutter.setAttribute("aria-valuenow", String(Math.round(v)));
      if (!save) return;
      try {
        localStorage.setItem(storageKey, String(v));
      } catch {
        // Storage blocked: the size just won't be remembered.
      }
    };
    let current = initial;
    try {
      current = Number(localStorage.getItem(storageKey)) || initial;
    } catch {
      current = initial;
    }
    set(current, false);
    gutter.setAttribute("aria-valuemin", "40");
    gutter.setAttribute("aria-valuemax", "82");
    gutter.addEventListener("pointerdown", (e) => {
      gutter.setPointerCapture(e.pointerId);
      box.classList.add("resizing");
      const rect = box.getBoundingClientRect();
      const move = (ev) => set((current = ((ev.clientX - rect.left) / rect.width) * 100));
      const up = () => {
        box.classList.remove("resizing");
        gutter.removeEventListener("pointermove", move);
        gutter.removeEventListener("pointerup", up);
      };
      gutter.addEventListener("pointermove", move);
      gutter.addEventListener("pointerup", up);
    });
    gutter.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -3, ArrowRight: 3 }[e.key];
      if (!step) return;
      e.preventDefault();
      set((current += step));
    });
  }

  // ---- tabs (roving focus, arrow keys) ---------------------------------------------------------------------
  function tabs(list, key) {
    const all = [...list.querySelectorAll('[role="tab"]')];
    const storageKey = `diluxone-fm.tab.${key}`;
    const select = (tab, focus) => {
      for (const t of all) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        $(t.getAttribute("aria-controls")).hidden = !on;
      }
      if (focus) tab.focus();
      try {
        localStorage.setItem(storageKey, tab.id);
      } catch {
        // Storage blocked: the tab just won't be remembered.
      }
    };
    all.forEach((t, i) => {
      t.addEventListener("click", () => select(t));
      t.addEventListener("keydown", (e) => {
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        select(all[(next + all.length) % all.length], true);
      });
    });
    let saved = null;
    try {
      saved = localStorage.getItem(storageKey);
    } catch {
      saved = null;
    }
    select(all.find((t) => t.id === saved) || all[0]);
  }

  // ---- focus inside a scene frame ---------------------------------------------------------------------------
  // While focus is in a scene frame's document the frame does not match :focus here (the page only gets a blur),
  // so its box is marked and styles.css draws the focus ring on it.
  function markFrameFocus() {
    const f = document.activeElement;
    const inFrame = Boolean(f && f.tagName === "IFRAME");
    for (const box of document.querySelectorAll(".video")) box.classList.toggle("frame-focus", inFrame && box.contains(f));
  }
  window.addEventListener("blur", () => setTimeout(markFrameFocus));
  window.addEventListener("focus", markFrameFocus);
  document.addEventListener("focusin", markFrameFocus);

  // "Detalles técnicos" (#526): what only someone who runs the server needs (a variable, a command, a port), collapsed
  // next to the plain sentence that stays on screen. One line per paragraph, painted with textContent.
  function tech(...lines) {
    const details = el("details", "tech");
    details.append(el("summary", "", "Detalles técnicos"), ...lines.map((line) => el("p", "", line)));
    return details;
  }

  window.FMUI = {
    TZ, DAY_NAMES, $, el, tech, button, press, n, usd, seconds, minutes, countdown, applyLabel, clockTime, dateTime, dayLabel, monthLabel,
    untilLabel, color, ymd, today, addDays, daysBetween, rangePicker, toast, results, busy, action, table, drawer, closeDrawer,
    split, tabs, megabytes, stars, prefs, setPrefs, PREF_CHOICES,
  };
})();
