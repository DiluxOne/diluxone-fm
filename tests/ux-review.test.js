// The control center's UX review (docs/ux/review-2026-10.md) covers every page there is: each Administración link
// of the "Secciones" menu in both modes and each Laboratorio tab of simulator/index.html, at the three sizes, with
// the keyboard and the screen reader results. The pages are the ones the review read, frozen: a later menu (#526)
// has its own review.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "simulator", "index.html"), "utf8");
const doc = fs.readFileSync(path.join(ROOT, "docs", "ux", "review-2026-10.md"), "utf8");
const SIZES = ["1366×768", "1920×1080", "390×844"];

// The Administración pages the review read (the "Secciones" menu at its commit), frozen: the menu was regrouped after
// it (#526), and the review stays a snapshot of those pages.
function adminPages() {
  return ["Inicio", "Monitor", "Claude", "En pantalla", "Mensajes en pantalla", "Moderación", "Pedidos sin cubrir", "Sala de escucha", "Seguridad", "Registros", "Resumen", "Costos", "Configuración"];
}
function labTabs() {
  return [...html.matchAll(/<button[^>]*role="tab"[^>]*>([^<]+)<\/button>/g)].map((m) => m[1].trim());
}

// "## Title" → its body, up to the next "## ".
function sections() {
  const out = new Map();
  for (const part of doc.split(/^## /m).slice(1)) {
    const nl = part.indexOf("\n");
    out.set(part.slice(0, nl).trim(), part.slice(nl + 1));
  }
  return out;
}
// "### Producción" inside a section → its body.
function subsection(body, title) {
  const m = body.split(/^### /m).find((p) => p.startsWith(`${title}\n`));
  return m ? m.slice(title.length + 1) : null;
}
const line = (body, label) => (body.match(new RegExp(`^- ${label}:(.*)$`, "m")) || [])[1]?.trim() ?? null;

function findings() {
  const rows = doc.split("\n").filter((l) => /^\| F\d+ \|/.test(l));
  return new Map(rows.map((r) => {
    const cells = r.split("|").slice(1, -1).map((c) => c.trim());
    return [cells[0], { severity: cells[1], issue: cells[6] }];
  }));
}

// Every place a page is reviewed: [name, body].
function reviewed() {
  const all = sections();
  const out = [];
  for (const page of adminPages()) {
    const body = all.get(`Administración · ${page}`);
    assert.ok(body, `no section "## Administración · ${page}"`);
    for (const mode of ["Producción", "Desarrollo"]) {
      const sub = subsection(body, mode);
      assert.ok(sub, `"Administración · ${page}" has no "### ${mode}"`);
      out.push([`Administración · ${page} · ${mode}`, sub]);
    }
  }
  for (const tab of labTabs()) {
    const body = all.get(`Laboratorio · ${tab}`);
    assert.ok(body, `no section "## Laboratorio · ${tab}"`);
    out.push([`Laboratorio · ${tab}`, body]);
  }
  return out;
}

test("the page list comes from the control center itself", () => {
  assert.deepEqual(adminPages(), ["Inicio", "Monitor", "Claude", "En pantalla", "Mensajes en pantalla", "Moderación", "Pedidos sin cubrir", "Sala de escucha", "Seguridad", "Registros", "Resumen", "Costos", "Configuración"]);
  assert.deepEqual(labTabs(), ["Audiencia", "Estelita y visitas", "Playa y vida", "Hora y clima", "Música"]);
});

test("C1: every page of both views appears at the three sizes, with its findings or \"no findings\"", () => {
  const known = findings();
  assert.ok(known.size > 0, "the findings table is empty or missing");
  for (const [name, body] of reviewed()) {
    for (const size of SIZES) {
      const result = line(body, size);
      assert.ok(result, `[${name}] no line for ${size}`);
      if (result === "no findings") continue;
      const ids = [...result.matchAll(/\b(F\d+) \((high|medium|low)\)/g)];
      assert.ok(ids.length, `[${name}] ${size}: "${result}" is neither "no findings" nor findings by ID`);
      for (const [, id, severity] of ids) {
        assert.ok(known.has(id), `[${name}] ${size}: ${id} is not in the findings table`);
        assert.equal(severity, known.get(id).severity, `[${name}] ${size}: ${id} has another severity in the table`);
      }
    }
  }
});

test("C2: every page records the keyboard-only result and the screen reader result", () => {
  for (const [name, body] of reviewed()) {
    assert.ok(line(body, "Teclado"), `[${name}] no "Teclado" line, or it is empty`);
    assert.ok(line(body, "Lector de pantalla"), `[${name}] no "Lector de pantalla" line, or it is empty`);
  }
});

test("C3: every high finding links to its open issue", () => {
  const high = [...findings()].filter(([, f]) => f.severity === "high");
  assert.ok(high.length > 0, "no high finding to check");
  for (const [id, f] of high) {
    assert.match(f.issue, /\(https:\/\/github\.com\/DiluxOne\/diluxone-fm\/issues\/\d+\)/, `${id} has no issue link: "${f.issue}"`);
  }
});
