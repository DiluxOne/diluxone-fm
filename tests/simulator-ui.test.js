const test = require("node:test");
const assert = require("node:assert/strict");
const loose = require("node:assert").deepEqual; // values built inside the page have the page's prototypes
const { openSimulator } = require("./helpers/simulator-page");

function page({ now } = {}) {
  const p = openSimulator({ scripts: ["ui.js"], now });
  p.window.requestAnimationFrame = (fn) => fn();
  return { ...p, ui: p.window.FMUI };
}

const key = (window, node, k) => node.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

test("formats: numbers, money, durations and clock labels read the way the panel shows them", () => {
  const { ui } = page();
  assert.equal(ui.n(1234567), "1.234.567");
  assert.equal(ui.n(null), "0");
  assert.equal(ui.usd(1.5), "US$ 1,50");
  assert.equal(ui.usd(0.12345, 4), "US$ 0,1235");
  assert.equal(ui.seconds(1500), "1.5 s");
  assert.equal(ui.seconds(null), "—");
  assert.equal(ui.megabytes(2097152), "2 MB");
  assert.equal(ui.minutes(45), "45 min");
  assert.equal(ui.minutes(125), "2 h 05 min");
  assert.equal(ui.minutes(0), "0 min");
  assert.equal(ui.countdown(65_000), "1:05");
  assert.equal(ui.countdown(-5), "0:00");
  // 2026-10-20 15:30 UTC is 12:30 in Argentina (UTC-3).
  const at = Date.UTC(2026, 9, 20, 15, 30, 45);
  assert.equal(ui.clockTime(at), "12:30");
  assert.equal(ui.clockTime(at, true), "12:30:45");
  assert.match(ui.dateTime(at), /20\/10.*12:30:45/);
  assert.match(ui.dayLabel("2026-10-20"), /mar/);
  assert.match(ui.monthLabel("2026-10"), /octubre.*2026/);
  assert.equal(ui.color("a"), ui.color("a"));
  assert.notEqual(ui.color("a"), ui.color("b"));
  assert.match(ui.color("Estelita"), /^hsl\(\d+ 60% 70%\)$/);
});

test("dates: Argentina days, ranges and the 'until' label", () => {
  // A fixed clock: 2026-10-20 15:00 UTC is Tuesday 12:00 in Argentina, so the labels do not depend on the hour.
  const { ui, window } = page({ now: Date.UTC(2026, 9, 20, 15, 0) });
  assert.equal(ui.ymd(Date.UTC(2026, 9, 21, 2, 0)), "2026-10-20"); // 23:00 in Argentina is still the 20th
  assert.equal(ui.addDays("2026-02-27", 2), "2026-03-01");
  loose(ui.daysBetween("2026-10-30", "2026-11-02"), ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02"]);
  assert.equal(ui.daysBetween("2020-01-01", "2026-01-01").length, 400);
  assert.equal(ui.today(), "2026-10-20");
  assert.equal(ui.untilLabel(window.Date.now() + 60_000), "hasta las 12:01");
  assert.equal(ui.untilLabel(window.Date.now() + 3 * 86_400_000), "hasta el viernes a las 12:00");
  // At 23:59 in Argentina, a minute on is the next day, and the label names it.
  const late = page({ now: Date.UTC(2026, 9, 21, 2, 59) });
  assert.equal(late.ui.today(), "2026-10-20");
  assert.equal(late.ui.untilLabel(late.window.Date.now() + 60_000), "hasta el miércoles a las 00:00");
});

test("rangePicker: each preset fills the inputs and reports the range; typing a range is the custom one", () => {
  // A fixed day: "Mes anterior" (October) must not leave inputs that change the typed range's swap.
  const { ui, document, click, type } = page({ now: Date.UTC(2026, 10, 15, 15) });
  const presets = document.createElement("div");
  const from = document.createElement("input");
  const to = document.createElement("input");
  const seen = [];
  const picker = ui.rangePicker({ presets, from, to, initial: "7d", onChange: (r) => seen.push(r) });
  picker.init();
  const today = ui.today();
  loose(seen.at(-1), { from: ui.addDays(today, -6), to: today });
  const button = (label) => [...presets.querySelectorAll("button")].find((b) => b.textContent === label);
  assert.equal(button("7 días").getAttribute("aria-pressed"), "true");
  click(button("Hoy"));
  loose(seen.at(-1), { from: today, to: today });
  click(button("Ayer"));
  loose(seen.at(-1), { from: ui.addDays(today, -1), to: ui.addDays(today, -1) });
  click(button("30 días"));
  assert.equal(seen.at(-1).from, ui.addDays(today, -29));
  click(button("Este mes"));
  loose(seen.at(-1), { from: `${today.slice(0, 7)}-01`, to: today });
  click(button("Mes anterior"));
  const prev = seen.at(-1);
  assert.equal(prev.from.slice(8), "01");
  assert.equal(ui.addDays(prev.to, 1).slice(8), "01");

  const badge = presets.querySelector(".badge");
  assert.equal(badge.hidden, true);
  // A start before every date below, whatever month "Mes anterior" picked on the day the test runs.
  from.value = "2000-01-01";
  type(to, "2026-10-20", "change");
  type(from, "2026-10-25", "change"); // after the end: swapped
  loose(picker.get(), { from: "2026-10-20", to: "2026-10-25" });
  loose(seen.at(-1), { from: "2026-10-20", to: "2026-10-25" });
  assert.equal(badge.hidden, false);
  assert.ok([...presets.querySelectorAll("button")].every((b) => b.getAttribute("aria-pressed") === "false"));
  const count = seen.length;
  type(from, "", "change");
  assert.equal(seen.length, count, "an empty date does not fire");
  picker.select("today");
  assert.equal(badge.hidden, true);
});

test("results: the filter count reads in Rioplatense Spanish, with the singular and es-AR numbers", () => {
  const { ui, document } = page();
  const line = document.createElement("p");
  ui.results(line, 1);
  assert.equal(line.textContent, "1 resultado");
  ui.results(line, 0);
  assert.equal(line.textContent, "0 resultados");
  ui.results(line, 1234);
  assert.equal(line.textContent, "1.234 resultados");
  ui.results(line, null);
  assert.equal(line.textContent, "", "no data clears the line");
});

test("toast: an error goes to the alert region, stays past 10 s and leaves with its close button (C2)", () => {
  const { ui, document, timers, click } = page();
  const box = document.getElementById("toasts");
  assert.equal(box.hasAttribute("aria-live"), false, "the stack itself is not a live region");
  const alert = box.querySelector('[role="alert"]');
  ui.toast("No se pudo: full", "bad");
  const t = alert.querySelector(".toast");
  assert.ok(t.classList.contains("bad") && t.classList.contains("in"));
  assert.equal(t.textContent, "No se pudo: full", "the close button adds no text");
  assert.equal(box.querySelector('[role="status"]').children.length, 0);
  timers.tick(10_000);
  assert.equal(t.isConnected, true, "still on screen after 10 s");
  assert.ok(t.classList.contains("in"));
  const close = t.querySelector("button");
  assert.equal(close.getAttribute("aria-label"), "Cerrar aviso");
  click(close);
  assert.equal(t.isConnected, false);
  assert.equal(alert.children.length, 0);
});

test("toast: a confirmation goes to the status region and leaves after 3.5 s; the cap of 4 drops confirmations first (C3)", () => {
  const { ui, document, timers } = page();
  const box = document.getElementById("toasts");
  const status = box.querySelector('[role="status"]');
  const alert = box.querySelector('[role="alert"]');
  ui.toast("Guardado");
  const t = status.querySelector(".toast");
  assert.equal(t.textContent, "Guardado");
  assert.ok(t.classList.contains("in"));
  assert.equal(t.querySelector("button"), null, "a confirmation has no close button");
  assert.equal(alert.children.length, 0);
  timers.tick(3500);
  assert.equal(t.classList.contains("in"), false);
  timers.tick(400);
  assert.equal(t.isConnected, false);
  // The cap: the oldest confirmation goes first; an error only when nothing but errors is left.
  ui.toast("e1", "bad");
  for (let i = 0; i < 6; i++) ui.toast(`t${i}`);
  const texts = () => [...box.querySelectorAll(".toast")].map((x) => x.textContent);
  assert.equal(box.querySelectorAll(".toast").length, 4);
  assert.deepEqual(texts(), ["t3", "t4", "t5", "e1"]);
  for (let i = 2; i <= 5; i++) ui.toast(`e${i}`, "bad");
  assert.deepEqual(texts(), ["e2", "e3", "e4", "e5"]);
  timers.tick(3900);
  assert.equal(alert.children.length, 4, "errors never time out");
});

// #531 C6: per-browser preferences, in this browser's localStorage only, read through a list of allowed values.
test("#531 C6: prefs default to today's values, keep a saved choice, refuse other values and survive blocked storage", () => {
  const { ui, window } = page();
  loose(ui.prefs(), { rowsPerPage: 25, toastSeconds: 3.5, homeRefreshSeconds: 60 });
  const seen = [];
  window.addEventListener("fm-prefs", (e) => seen.push(e.detail.rowsPerPage));
  loose(ui.setPrefs({ rowsPerPage: 50 }), { rowsPerPage: 50, toastSeconds: 3.5, homeRefreshSeconds: 60 });
  assert.deepEqual(seen, [50], "a change is announced");
  assert.equal(ui.prefs().rowsPerPage, 50);
  assert.deepEqual(JSON.parse(window.localStorage.getItem("fm.prefs")), { rowsPerPage: 50, toastSeconds: 3.5, homeRefreshSeconds: 60 });
  // A value outside the list (a crafted one, or a string) is the default, never sent as it is.
  window.localStorage.setItem("fm.prefs", JSON.stringify({ rowsPerPage: 100000, toastSeconds: "6", homeRefreshSeconds: 120 }));
  loose(ui.prefs(), { rowsPerPage: 25, toastSeconds: 3.5, homeRefreshSeconds: 120 });
  ui.setPrefs({ toastSeconds: 1 });
  assert.equal(ui.prefs().toastSeconds, 3.5);
  window.localStorage.setItem("fm.prefs", "{ not json");
  loose(ui.prefs(), { rowsPerPage: 25, toastSeconds: 3.5, homeRefreshSeconds: 60 });
  // Storage blocked: the defaults, and a choice that cannot be kept fails quietly.
  Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  loose(ui.prefs(), { rowsPerPage: 25, toastSeconds: 3.5, homeRefreshSeconds: 60 });
  assert.doesNotThrow(() => ui.setPrefs({ rowsPerPage: 100 }));
});

test("#531 C6: a confirmation stays as long as the toast preference says; an error still stays until closed", () => {
  const { ui, document, timers } = page();
  ui.setPrefs({ toastSeconds: 10 });
  ui.toast("Guardado");
  const t = document.querySelector("#toasts-status .toast");
  timers.tick(9_000);
  assert.ok(t.classList.contains("in"), "still there at 9 s");
  timers.tick(1_000);
  assert.equal(t.classList.contains("in"), false);
  ui.toast("No se pudo", "bad");
  timers.tick(60_000);
  assert.equal(document.querySelector("#toasts-alert").children.length, 1);
});

// #295: axe measured a toast caught before its frame added `.in` or while it faded out, a half-transparent box.
// A toast is visible content only while it has `.in`; a leaving confirmation is also out of the accessibility tree.
test("toast: hidden before its frame and while leaving, shown only with .in (C1)", () => {
  const { ui, document, window, timers } = page();
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "simulator", "styles.css"), "utf8");
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const frames = [];
  window.requestAnimationFrame = (fn) => frames.push(fn);
  const visibility = (t) => window.getComputedStyle(t).visibility;
  ui.toast("Guardado");
  const t = document.querySelector("#toasts-status .toast");
  assert.equal(t.classList.contains("in"), false, "the frame has not run yet");
  assert.equal(visibility(t), "hidden", "mid-entry: not visible content");
  frames.shift()();
  assert.ok(t.classList.contains("in"));
  assert.equal(visibility(t), "visible", "fully shown");
  assert.equal(t.hasAttribute("aria-hidden"), false);
  timers.tick(3500);
  assert.equal(t.isConnected, true, "still in the page for its fade-out");
  assert.equal(visibility(t), "hidden", "mid-exit: not visible content");
  assert.equal(t.getAttribute("aria-hidden"), "true", "mid-exit: out of the accessibility tree");
  timers.tick(400);
  assert.equal(t.isConnected, false);
  // The fade-out still shows without reduced motion (visibility flips after the fade); with it, nothing moves.
  assert.match(css, /\.toast \{[^}]*visibility: hidden;[^}]*transition: opacity 0\.2s, transform 0\.2s, visibility 0s 0\.2s;/);
  assert.match(css, /\.toast\.in \{[^}]*visibility: visible;[^}]*transition: opacity 0\.2s, transform 0\.2s, visibility 0s;/);
  // The reduced-motion rule comes after the toast rules: before them, with the same specificity, it lost to them.
  const reduced = css.indexOf("@media (prefers-reduced-motion: reduce) { .toast, .toast.in { transition: none; } }");
  assert.ok(reduced > css.indexOf(".toast.in {"), "reduced motion turns the toast's transition off");
});

test("busy: the label changes for a moment and comes back; action keeps the label in <b>", () => {
  const { ui, timers } = page();
  const plain = ui.button("Ladrar", () => {});
  ui.busy(plain, "Ladrando…");
  assert.equal(plain.textContent, "Ladrando…");
  assert.ok(plain.classList.contains("busy"));
  ui.busy(plain, "Otra vez…", 100); // a second click keeps the original label
  timers.tick(100);
  assert.equal(plain.textContent, "Ladrar");
  assert.ok(!plain.classList.contains("busy"));

  let clicked = 0;
  const act = ui.action("Premio", "Le da un premio", () => clicked++);
  assert.equal(act.title, "Le da un premio");
  assert.equal(act.querySelector("small").textContent, "Le da un premio");
  ui.busy(act, "Dando…");
  assert.equal(act.querySelector("b").textContent, "Dando…");
  act.click();
  assert.equal(clicked, 1);
  timers.tick(2500);
  assert.equal(act.querySelector("b").textContent, "Premio");
});

test("el and button: text, class and type; press marks only the chosen one", () => {
  const { ui, document } = page();
  const e = ui.el("p", "muted", "hi");
  assert.equal(e.className, "muted");
  assert.equal(e.textContent, "hi");
  assert.equal(ui.el("p", "", 0).textContent, "0");
  assert.equal(ui.el("p").textContent, "");
  const b = ui.button("Ok", () => {}, { title: "t" });
  assert.equal(b.type, "button");
  assert.equal(b.title, "t");
  const group = document.createElement("div");
  const [x, y] = [ui.button("x", () => {}), ui.button("y", () => {})];
  group.append(x, y);
  ui.press(group, y);
  assert.equal(x.getAttribute("aria-pressed"), "false");
  assert.equal(y.getAttribute("aria-pressed"), "true");
});

test("table: header, rows with nodes and nulls, clickable rows by mouse and keyboard, empty state", () => {
  const { ui, document, click, window } = page();
  const box = document.createElement("div");
  document.body.append(box);
  const clicked = [];
  const columns = [
    { label: "Nombre", value: (r) => r.name, clip: true, width: "10em" },
    { label: "Votos", value: (r) => r.votes, num: true },
    { label: "Nodo", value: (r) => ui.el("b", "", r.name), nowrap: true },
  ];
  ui.table(box, { columns, rows: [{ name: "cumbia", votes: 3 }, { name: "reggae", votes: null }], onRow: (r) => clicked.push(r.name), caption: "Pedidos" });
  assert.equal(box.querySelector("caption").textContent, "Pedidos");
  assert.equal(box.querySelector(".table-wrap").getAttribute("aria-label"), "Pedidos");
  // It never scrolls, so it is no Tab stop; the pager can still put focus on it.
  assert.equal(box.querySelector(".table-wrap").tabIndex, -1);
  assert.equal(box.querySelectorAll("th").length, 3);
  assert.equal(box.querySelector("th").style.minWidth, "10em");
  const rows = box.querySelectorAll("tbody tr");
  assert.equal(rows[0].children[0].title, "cumbia");
  assert.equal(rows[1].children[1].textContent, "—");
  assert.equal(rows[0].children[2].firstChild.tagName, "B");
  // Below 1200px each row stacks and every cell shows its column's name (data-label, painted by CSS); the
  // elements keep their table roles, which a block layout drops in some browsers.
  for (const row of rows) assert.deepEqual([...row.children].map((td) => td.dataset.label), ["Nombre", "Votos", "Nodo"]);
  assert.deepEqual(
    [box.querySelector("table"), box.querySelector("thead"), box.querySelector("tbody"), rows[0], box.querySelector("th"), rows[0].children[0]].map((e) => e.getAttribute("role")),
    ["table", "rowgroup", "rowgroup", "row", "columnheader", "cell"],
  );
  click(rows[0]);
  // Each clickable row's one Tab stop is a button in its first cell, named as opening the detail (C3).
  const open = rows[1].querySelector("td:first-child button.row-open");
  assert.equal(open.type, "button");
  assert.equal(open.getAttribute("aria-haspopup"), "dialog");
  assert.equal(open.getAttribute("aria-label"), "Ver detalle: reggae");
  assert.equal(open.textContent, "reggae", "the cell still shows its text");
  assert.equal(rows[1].children[0].title, "reggae");
  assert.equal(rows[1].hasAttribute("tabindex"), false, "the row itself is no Tab stop");
  assert.equal(rows[0].querySelector(".row-open").firstChild.nodeType, window.Node.TEXT_NODE);
  click(open); // the button's click opens it once, through the row
  assert.deepEqual(clicked, ["cumbia", "reggae"]);
  // A click elsewhere on the row puts focus on its button first, so closing the detail comes back to it.
  click(rows[0].children[1]);
  assert.equal(document.activeElement, rows[0].querySelector(".row-open"));
  assert.deepEqual(clicked, ["cumbia", "reggae", "cumbia"]);
  ui.table(box, { columns, rows: [{ name: "x", votes: 1 }] });
  assert.equal(box.querySelector(".row-open"), null, "without onRow, no button");

  // A column without a label (actions) gets an empty one: the cell shows only its value.
  ui.table(box, { columns: [{ label: "", value: () => "x" }], rows: [1] });
  assert.equal(box.querySelector("td").dataset.label, "");

  ui.table(box, { columns, rows: [], empty: "Nada." });
  assert.equal(box.querySelector(".empty").textContent, "Nada.");
  ui.table(box, { columns, rows: [] });
  assert.equal(box.querySelector(".empty").textContent, "Nada para mostrar.");
});

test("table pager: range, page count and the buttons call onPage", () => {
  const { ui, document, click } = page();
  const box = document.createElement("div");
  const pages = [];
  const draw = (p) => ui.table(box, { columns: [{ label: "A", value: (r) => r }], rows: ["x"], page: p, pageSize: 25, total: 60, onPage: (n) => pages.push(n) });
  draw(1);
  assert.match(box.querySelector(".pager span").textContent, /1–25 de 60/);
  const [prev, next] = box.querySelectorAll(".pager button");
  assert.equal(prev.disabled, true);
  click(next);
  draw(3);
  const [prev3, next3] = box.querySelectorAll(".pager button");
  assert.equal(next3.disabled, true);
  assert.match(box.querySelector(".pager").textContent, /51–60 de 60.*Página 3 de 3/);
  click(prev3);
  assert.deepEqual(pages, [2, 2]);
  ui.table(box, { columns: [], rows: [], page: 1, pageSize: 25, total: 10, onPage: () => {} });
  assert.equal(box.querySelector(".pager"), null, "one page: no pager");
});

test("table pager: after a page change focus goes back to the button pressed, else the first row, else the table (C2)", () => {
  const { ui, document, click } = page();
  const box = document.createElement("div");
  const other = document.createElement("button");
  document.body.append(box, other);
  const pages = [];
  const draw = (p, { rows = ["x", "y"], total = 120 } = {}) =>
    ui.table(box, { columns: [{ label: "A", value: (r) => r }], rows, page: p, pageSize: 50, total, onPage: (n) => pages.push(n), onRow: () => {} });
  const pager = (label) => [...box.querySelectorAll(".pager button")].find((b) => b.textContent === label);
  draw(1);
  pager("Siguiente").focus();
  click(pager("Siguiente"));
  draw(2); // the new page arrives after the fetch: a new pager
  assert.equal(document.activeElement, pager("Siguiente"), "the same button in the new pager");
  assert.match(box.querySelector(".pager").textContent, /Página 2 de 3/);
  // Pressed on the way to the last page, Siguiente ends up disabled: focus goes to the first row's control.
  click(pager("Siguiente"));
  draw(3);
  assert.equal(pager("Siguiente").disabled, true);
  assert.ok(box.querySelector("tbody tr").contains(document.activeElement), "the first row");
  click(pager("Anterior"));
  draw(2);
  assert.equal(document.activeElement, pager("Anterior"), "Anterior too, while it is enabled");
  // A page with no rows and no pager left: the table region.
  click(pager("Anterior"));
  draw(1, { rows: [], total: 0 });
  assert.equal(document.activeElement, box.querySelector(".table-wrap"));
  // A render the pager did not cause (a filter, a refresh) moves no focus.
  other.focus();
  draw(1);
  assert.equal(document.activeElement, other);
  assert.deepEqual(pages, [2, 3, 2, 1]);
});

test("drawer: opens as a modal dialog, replaces the previous one, closes by button, backdrop and Escape, and gives focus back", () => {
  const { ui, document, click, window } = page();
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  ui.drawer("Detalle", [ui.el("p", "", "uno")]);
  const d = document.querySelector(".drawer");
  assert.equal(d.getAttribute("role"), "dialog");
  assert.equal(d.getAttribute("aria-label"), "Detalle");
  assert.equal(d.querySelector("h2").textContent, "Detalle");
  assert.equal(document.activeElement.textContent, "Cerrar");
  ui.drawer("Otro", [ui.el("p", "", "dos")]);
  assert.equal(document.querySelectorAll(".drawer").length, 1);
  assert.equal(document.querySelector(".drawer h2").textContent, "Otro");
  click(document.querySelector(".drawer-backdrop"));
  assert.equal(document.querySelector(".drawer"), null);
  assert.equal(document.activeElement, opener);
  ui.drawer("Tres", []);
  key(window, document.querySelector(".drawer"), "Escape");
  assert.equal(document.querySelector(".drawer"), null);
  ui.drawer("Cuatro", []);
  key(window, document.querySelector(".drawer"), "a"); // other keys leave it open
  assert.ok(document.querySelector(".drawer"));
  click(document.querySelector(".drawer header button"));
  assert.equal(document.querySelector(".drawer-backdrop"), null);
});

test("drawer: Tab and Shift+Tab cycle inside it, and focus that leaves it comes back to Cerrar (C1)", () => {
  const { ui, document, window } = page();
  const opener = document.createElement("button");
  const outside = document.createElement("button");
  document.body.append(opener, outside);
  opener.focus();
  const form = ui.el("form");
  const field = document.createElement("input");
  const hidden = document.createElement("input");
  hidden.type = "hidden";
  const off = document.createElement("button");
  off.disabled = true;
  const link = document.createElement("a");
  link.href = "#x";
  form.append(field, hidden, off, link);
  ui.drawer("Detalle", [form]);
  const d = document.querySelector(".drawer");
  const close = d.querySelector("header button");
  const body = d.querySelector(".drawer-body");
  const tab = (shiftKey) => d.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, close);
  // Shift+Tab on the first one goes to the last; Tab on the last one goes to the first.
  assert.equal(tab(true), false, "the browser's own move is prevented");
  assert.equal(document.activeElement, link);
  assert.equal(tab(false), false);
  assert.equal(document.activeElement, close);
  // In between, the browser moves focus itself: nothing is prevented.
  body.focus();
  assert.equal(tab(false), true);
  assert.equal(document.activeElement, body);
  field.focus();
  assert.equal(tab(true), true);
  // Focus that gets out anyway is brought back.
  outside.focus();
  assert.equal(document.activeElement, close);
  key(window, d, "Escape");
  assert.equal(document.activeElement, opener, "Escape gives focus back to the opener");
  outside.focus();
  assert.equal(document.activeElement, outside, "closed, the drawer no longer pulls focus");
});

test("split: remembers the size, clamps it, and moves with the arrows and the pointer", () => {
  const { ui, document, window } = page();
  const box = document.createElement("div");
  const gutter = document.createElement("div");
  gutter.className = "gutter";
  gutter.setPointerCapture = () => {};
  box.append(gutter);
  window.localStorage.setItem("diluxone-fm.split.mon", "50");
  ui.split(box, "mon");
  assert.equal(box.style.getPropertyValue("--left"), "50%");
  assert.equal(gutter.getAttribute("aria-valuemin"), "40");
  key(window, gutter, "ArrowRight");
  assert.equal(gutter.getAttribute("aria-valuenow"), "53");
  assert.equal(window.localStorage.getItem("diluxone-fm.split.mon"), "53");
  key(window, gutter, "ArrowLeft");
  key(window, gutter, "ArrowLeft");
  assert.equal(gutter.getAttribute("aria-valuenow"), "47");
  key(window, gutter, "Tab");
  assert.equal(gutter.getAttribute("aria-valuenow"), "47");
  for (let i = 0; i < 30; i++) key(window, gutter, "ArrowRight");
  assert.equal(gutter.getAttribute("aria-valuenow"), "82");

  box.getBoundingClientRect = () => ({ left: 0, width: 1000 });
  const ev = (type, x) => Object.assign(new window.Event(type, { bubbles: true }), { clientX: x, pointerId: 1 });
  gutter.dispatchEvent(ev("pointerdown", 0));
  assert.ok(box.classList.contains("resizing"));
  gutter.dispatchEvent(ev("pointermove", 600));
  assert.equal(gutter.getAttribute("aria-valuenow"), "60");
  gutter.dispatchEvent(ev("pointerup", 600));
  assert.ok(!box.classList.contains("resizing"));
  gutter.dispatchEvent(ev("pointermove", 900));
  assert.equal(gutter.getAttribute("aria-valuenow"), "60", "after the drop it no longer follows");
});

test("split without usable storage starts from the default and does not throw when saving", () => {
  const { ui, document, window } = page();
  Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
  const box = document.createElement("div");
  const gutter = document.createElement("div");
  gutter.className = "gutter";
  box.append(gutter);
  ui.split(box, "x", 61);
  assert.equal(gutter.getAttribute("aria-valuenow"), "61");
  key(window, gutter, "ArrowRight");
  assert.equal(gutter.getAttribute("aria-valuenow"), "64");
});

function tabsFixture(document) {
  const list = document.createElement("div");
  const panels = [];
  for (const id of ["a", "b", "c"]) {
    const tab = document.createElement("button");
    tab.id = `tab-${id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `panel-${id}`);
    const panel = document.createElement("div");
    panel.id = `panel-${id}`;
    document.body.append(panel);
    panels.push(panel);
    list.append(tab);
  }
  document.body.append(list);
  return { list, panels, tabs: [...list.children] };
}

test("tabs: first one by default, click selects, arrows wrap, Home/End jump, the choice is remembered", () => {
  const { ui, document, click, window } = page();
  const { list, panels, tabs } = tabsFixture(document);
  ui.tabs(list, "demo");
  loose(panels.map((p) => p.hidden), [false, true, true]);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].tabIndex, -1);
  click(tabs[2]);
  loose(panels.map((p) => p.hidden), [true, true, false]);
  assert.equal(window.localStorage.getItem("diluxone-fm.tab.demo"), "tab-c");
  key(window, tabs[2], "ArrowRight");
  assert.equal(document.activeElement, tabs[0]);
  key(window, tabs[0], "ArrowLeft");
  assert.equal(document.activeElement, tabs[2]);
  key(window, tabs[2], "Home");
  assert.equal(document.activeElement, tabs[0]);
  key(window, tabs[0], "End");
  assert.equal(document.activeElement, tabs[2]);
  key(window, tabs[2], "x");
  assert.equal(document.activeElement, tabs[2]);

  const again = tabsFixture(document);
  window.localStorage.setItem("diluxone-fm.tab.back", "tab-b");
  ui.tabs(again.list, "back");
  assert.equal(again.tabs[1].getAttribute("aria-selected"), "true");
});

test("tabs without storage still work", () => {
  const { ui, document, window } = page();
  Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
  const { list, panels } = tabsFixture(document);
  ui.tabs(list, "demo");
  assert.equal(panels[0].hidden, false);
});

test("scene frame focus: the box is marked while the page's focus is in its frame, and unmarked when it leaves", () => {
  const { window, document, timers } = page();
  document.body.insertAdjacentHTML("beforeend", '<div class="video" id="v1"><iframe id="f1"></iframe></div><div class="video" id="v2"></div><button id="b">b</button>');
  const marked = () => [...document.querySelectorAll(".video")].filter((b) => b.classList.contains("frame-focus")).map((b) => b.id);
  document.getElementById("f1").focus();
  window.dispatchEvent(new window.Event("blur"));
  timers.tick(0);
  assert.deepEqual(marked(), ["v1"]);
  document.getElementById("b").focus();
  assert.deepEqual(marked(), []);
  document.getElementById("f1").focus();
  window.dispatchEvent(new window.Event("blur"));
  timers.tick(0);
  window.dispatchEvent(new window.Event("focus"));
  document.getElementById("b").focus();
  window.dispatchEvent(new window.Event("focus"));
  assert.deepEqual(marked(), []);
});
