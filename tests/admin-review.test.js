// Administración's December review (docs/ux/admin-review-2026-12.md): what is still hard-coded that an admin would
// want as a setting, and each page's usability with its screenshots at 1366 and 390 px. Every page the review read
// (frozen below; the menu was regrouped later, #526) has its section and screenshots. The file:line references are a snapshot
// of the commit the document names: this checks they point inside a real file, never that the line still holds the
// value, so later edits to those files never break the suite.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const DOC = path.join(ROOT, "docs", "ux", "admin-review-2026-12.md");
const SHOTS = path.join(ROOT, "docs", "ux", "admin-review-2026-12");
const doc = () => fs.readFileSync(DOC, "utf8");

const PART1 = "Hard-coded values that could be settings";
const PART2 = "Administración's usability";
const NOT_CONFIGURABLE = "Not configurable";
const PROPOSED = "Proposed issues";
const SEVERITY = { high: 3, medium: 2, low: 1 };

// The sidebar's pages the review read (index.html at its commit), frozen: Administración's menu was regrouped after it
// (#526), and the review stays a snapshot of those 13 pages, each with its section and screenshots.
const REVIEWED = [
  { page: "inicio", title: "Inicio" }, { page: "monitor", title: "Monitor" }, { page: "claude", title: "Claude" },
  { page: "pantalla", title: "En pantalla" }, { page: "mensajes", title: "Mensajes en pantalla" }, { page: "moderacion", title: "Moderación" },
  { page: "pedidos", title: "Pedidos sin cubrir" }, { page: "escucha", title: "Sala de escucha" }, { page: "seguridad", title: "Seguridad" },
  { page: "registros", title: "Registros" }, { page: "resumen", title: "Resumen" }, { page: "costos", title: "Costos" },
  { page: "configuracion", title: "Configuración" },
];
const sidebar = () => REVIEWED;

// "## Title" → its body, up to the next "## ", in order.
function sections(text) {
  return text
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const nl = part.indexOf("\n");
      return { title: part.slice(0, nl).trim(), body: part.slice(nl + 1) };
    });
}
function section(text, title) {
  const s = sections(text).find((x) => x.title === title);
  assert.ok(s, `no section "## ${title}"`);
  return s.body;
}
// A markdown table's body rows as cells, header and separator dropped.
function rows(body) {
  return body
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .slice(2)
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
}
// Only the part of a section before its first "### " (the table that leads it).
function tableAfter(body, heading) {
  const at = body.indexOf(heading);
  assert.ok(at >= 0, `no "${heading}"`);
  const rest = body.slice(at + heading.length);
  const next = rest.search(/^#{2,3} /m);
  return next < 0 ? rest : rest.slice(0, next);
}

function pngWidth(file) {
  const buf = fs.readFileSync(file);
  assert.ok(buf.length > 24 && buf.toString("latin1", 1, 4) === "PNG" && buf.toString("latin1", 12, 16) === "IHDR", `${path.basename(file)} is not a PNG`);
  return buf.readUInt32BE(16);
}

test("the page list is the 13 pages the review read", () => {
  assert.equal(sidebar().length, 13);
  assert.deepEqual(sidebar()[0], { page: "inicio", title: "Inicio" });
});

test("C1: the document has both parts and states the commit it was read at", () => {
  const text = doc();
  const titles = sections(text).map((s) => s.title);
  assert.ok(titles.includes(PART1), `no "## ${PART1}"`);
  assert.ok(titles.includes(PART2), `no "## ${PART2}"`);
  assert.match(text, /\bcommit `?[0-9a-f]{7,40}`?/, "the document does not name the commit it was read at");
});

test("C1: every hard-coded item names its file under controller/, scene/ or simulator/, a line inside it and its value", () => {
  const body = section(doc(), PART1);
  const items = rows(tableAfter(body, "### Hard-coded")).filter((r) => !/^\*\*.*\*\*$/.test(r[0])); // "| **Vote** | | |" rows only head an area
  assert.ok(items.length >= 20, `only ${items.length} hard-coded items`);
  for (const [ref, constant, value, change, proposal] of items) {
    const m = ref.match(/^`?((?:controller|scene|simulator)\/[^`:\s]+):(\d+)`?$/);
    assert.ok(m, `"${ref}" is not a path:line under controller/, scene/ or simulator/`);
    const file = path.join(ROOT, m[1]);
    assert.ok(fs.existsSync(file), `${m[1]} does not exist`);
    const lines = fs.readFileSync(file, "utf8").split("\n").length;
    assert.ok(Number(m[2]) >= 1 && Number(m[2]) <= lines, `${ref}: ${m[1]} has ${lines} lines`);
    assert.ok(constant, `${ref}: no constant`);
    assert.ok(value.replace(/`/g, "").trim(), `${ref}: no value`);
    assert.match(change, /^(yes|maybe|no)$/, `${ref}: "would an admin change it" is "${change}"`);
    assert.ok(proposal, `${ref}: no proposal`);
  }
});

test("C1: the not-configurable table is present and each row has its reason", () => {
  const body = section(doc(), PART1);
  const items = rows(tableAfter(body, `### ${NOT_CONFIGURABLE}`));
  assert.ok(items.length >= 5, `only ${items.length} not-configurable rows`);
  for (const [what, reason] of items) {
    assert.ok(what, "a not-configurable row with no item");
    assert.ok(reason && reason.length > 10, `"${what}" has no reason`);
  }
});

test("C1: every page of Administración has its section with its screenshots at 1366 and 390 px", () => {
  const text = doc();
  for (const { page, title } of sidebar()) {
    const body = section(text, title);
    for (const width of [1366, 390]) {
      const rel = `admin-review-2026-12/${page}-${width}.png`;
      assert.ok(body.includes(`(${rel})`), `"## ${title}" does not link ${rel}`);
      const file = path.join(SHOTS, `${page}-${width}.png`);
      assert.ok(fs.existsSync(file), `${rel} is missing`);
      assert.equal(pngWidth(file), width, `${rel} is not ${width} px wide`);
    }
    assert.ok(/^\| A\d+ \|/m.test(body) || body.includes("Sin hallazgos"), `"## ${title}" has neither findings nor "Sin hallazgos"`);
  }
});

test("C2: the proposed issues close the document, each naming its severity and page, by priority", () => {
  const all = sections(doc());
  assert.equal(all.at(-1).title, PROPOSED, `the last section is "${all.at(-1).title}", not "${PROPOSED}"`);
  const pages = new Set([...sidebar().map((s) => s.title), "Every page"]);
  const items = all.at(-1).body.split("\n").filter((l) => /^\d+\. /.test(l));
  assert.ok(items.length >= 1, "no numbered proposal");
  let last = Infinity;
  items.forEach((item, i) => {
    const m = item.match(/^(\d+)\. \*\*(high|medium|low)\*\* · ([^·]+?) · (.+)$/);
    assert.ok(m, `"${item}" is not "N. **severity** · page · change"`);
    assert.equal(Number(m[1]), i + 1, `item ${i + 1} is numbered ${m[1]}`);
    assert.ok(pages.has(m[3]), `"${m[3]}" is not a sidebar page nor "Every page"`);
    assert.ok(m[4].trim().length > 10, `item ${m[1]} has no change`);
    assert.ok(SEVERITY[m[2]] <= last, `item ${m[1]} (${m[2]}) comes after a lower severity`);
    last = SEVERITY[m[2]];
  });
});
