// #153: the security audit (docs/security/audit-2026-10.md) keeps its shape, so it cannot drift: every scope area
// has a section with what was checked and its findings or "No findings"; every finding has all its fields; the
// risk matrix names every finding exactly once; and every high or critical finding links its issue.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const AUDIT = path.join(__dirname, "..", "docs/security/audit-2026-10.md");

// The PRD's scope, in its order: each is one `## ` section of the audit.
const AREAS = [
  "Chat to brain",
  "Scene and control center",
  "Control center access",
  "Cost and availability",
  "Secrets",
  "Data kept",
  "Supply chain",
  "VM hardening",
];
const NO_FINDINGS = "No findings.";
const FINDING = /^### (F-\d{2}) · (.+)$/;

// Splits the markdown into `## ` sections, each with its `### F-xx` findings (plain string handling).
function parse(markdown) {
  const sections = [];
  let section = null;
  let finding = null;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("## ")) {
      section = { title: line.slice(3).trim(), lines: [], findings: [] };
      sections.push(section);
      finding = null;
      continue;
    }
    if (!section) continue;
    const m = FINDING.exec(line);
    if (m) {
      finding = { id: m[1], title: m[2].trim(), lines: [] };
      section.findings.push(finding);
      continue;
    }
    (finding ? finding.lines : section.lines).push(line);
  }
  return sections;
}

// What a scope area's section must have: a "Checked" paragraph, then findings or an explicit "No findings".
function areaProblems(sections) {
  const problems = [];
  const titles = sections.map((s) => s.title);
  let last = -1;
  for (const area of AREAS) {
    const at = titles.indexOf(area);
    if (at < 0) {
      problems.push(`${area}: no section`);
      continue;
    }
    if (at < last) problems.push(`${area}: out of the scope's order`);
    last = at;
    const s = sections[at];
    const checked = s.lines.find((l) => l.startsWith("**Checked:**"));
    if (!checked || !checked.slice("**Checked:**".length).trim()) problems.push(`${area}: no "Checked" paragraph`);
    const none = s.lines.some((l) => l.trim() === NO_FINDINGS);
    if (!s.findings.length && !none) problems.push(`${area}: neither findings nor "${NO_FINDINGS}"`);
    if (s.findings.length && none) problems.push(`${area}: findings and "${NO_FINDINGS}" at once`);
  }
  return problems;
}

// A finding's fields, each a `- **Label:** value` item; a value may go on over the next lines.
const FIELDS = ["Severity", "Likelihood", "Impact", "Affected", "Steps to reproduce", "Proposed fix"];
const SEVERITIES = ["critical", "high", "medium", "low", "info"];
const LEVELS = ["high", "medium", "low"];
const FIELD = /^- \*\*([^*]+):\*\*(.*)$/;

function fields(finding) {
  const out = {};
  let label = null;
  for (const line of finding.lines) {
    const m = FIELD.exec(line);
    if (m) {
      label = m[1];
      out[label] = m[2].trim();
    } else if (label && line.trim()) out[label] = `${out[label]} ${line.trim()}`.trim();
  }
  return out;
}

function findingProblems(sections) {
  const problems = [];
  const seen = new Set();
  for (const f of sections.flatMap((s) => s.findings)) {
    if (seen.has(f.id)) problems.push(`${f.id}: used twice`);
    seen.add(f.id);
    const v = fields(f);
    for (const field of FIELDS) if (!v[field]) problems.push(`${f.id}: no ${field}`);
    if (v.Severity && !SEVERITIES.includes(v.Severity)) problems.push(`${f.id}: severity ${v.Severity}`);
    for (const field of ["Likelihood", "Impact"]) if (v[field] && !LEVELS.includes(v[field])) problems.push(`${f.id}: ${field.toLowerCase()} ${v[field]}`);
  }
  return problems;
}

const audit = () => parse(fs.readFileSync(AUDIT, "utf8"));

test("the checks catch an audit missing an area, a Checked paragraph or its findings", () => {
  const fixture = ["# Audit", "## Chat to brain", "**Checked:** the filter.", "", "No findings.", "## Secrets", "Nothing here."].join("\n");
  const problems = areaProblems(parse(fixture));
  assert.ok(problems.includes("Scene and control center: no section"));
  assert.ok(problems.includes('Secrets: no "Checked" paragraph'));
  assert.ok(problems.includes('Secrets: neither findings nor "No findings."'));
  assert.ok(!problems.some((p) => p.startsWith("Chat to brain")));
});

test("C1: every scope area has a section with what was checked and its findings or No findings", () => {
  assert.deepEqual(areaProblems(audit()), []);
});

test("the checks catch a finding with a field missing, empty or out of its values", () => {
  const fixture = [
    "## Secrets",
    "### F-01 · A leak",
    "- **Severity:** severe",
    "- **Likelihood:** low",
    "- **Impact:** low",
    "- **Affected:**",
    "- **Steps to reproduce:** Run it",
    "  and look.",
    "### F-01 · The same id",
  ].join("\n");
  const sections = parse(fixture);
  assert.equal(fields(sections[0].findings[0])["Steps to reproduce"], "Run it and look.");
  assert.deepEqual(findingProblems(sections), [
    "F-01: no Affected",
    "F-01: no Proposed fix",
    "F-01: severity severe",
    "F-01: used twice",
    "F-01: no Severity",
    "F-01: no Likelihood",
    "F-01: no Impact",
    "F-01: no Affected",
    "F-01: no Steps to reproduce",
    "F-01: no Proposed fix",
  ]);
});

test("C2: every finding has its severity, likelihood, impact, affected file or setting, steps and fix", () => {
  const sections = audit();
  assert.ok(sections.flatMap((s) => s.findings).length > 0, "the audit has findings");
  assert.deepEqual(findingProblems(sections), []);
});

// ---- the risk matrix -------------------------------------------------------------------------------------

// Likelihood × impact → severity, as the audit rates it.
const RATING = {
  high: { low: "medium", medium: "high", high: "critical" },
  medium: { low: "low", medium: "medium", high: "high" },
  low: { low: "info", medium: "low", high: "medium" },
};
const IDS = /F-\d{2}/g;
const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());

// The grid (likelihood rows, impact columns) and the ranked table, from the "Risk matrix" section.
function matrix(sections) {
  const s = sections.find((x) => x.title === "Risk matrix");
  if (!s) return null;
  const rows = s.lines.filter((l) => l.startsWith("|") && !/^\|[\s-|]+\|$/.test(l)).map(cells);
  const gridHead = rows.find((r) => r[0] === "Likelihood \\ Impact");
  const rankHead = rows.find((r) => r[0] === "Rank");
  const grid = [];
  const ranked = [];
  let into = null;
  for (const r of rows) {
    if (r === gridHead) into = "grid";
    else if (r === rankHead) into = "ranked";
    else if (into === "grid") r.slice(1).forEach((cell, i) => grid.push({ likelihood: r[0], impact: gridHead[i + 1], ids: cell.match(IDS) || [] }));
    else if (into === "ranked") ranked.push(Object.fromEntries(rankHead.map((h, i) => [h, r[i]])));
  }
  return { grid, ranked };
}

function matrixProblems(sections) {
  const m = matrix(sections);
  if (!m) return ["no Risk matrix section"];
  const problems = [];
  const findings = new Map(sections.flatMap((s) => s.findings).map((f) => [f.id, fields(f)]));
  const inGrid = m.grid.flatMap((c) => c.ids);
  const inTable = m.ranked.flatMap((r) => (r.Finding || "").match(IDS) || []);
  for (const [where, ids] of [["grid", inGrid], ["ranked table", inTable]]) {
    for (const id of findings.keys()) {
      const n = ids.filter((x) => x === id).length;
      if (n !== 1) problems.push(`${id}: ${n} times in the ${where}`);
    }
    for (const id of new Set(ids)) if (!findings.has(id)) problems.push(`${id}: in the ${where} but not a finding`);
  }
  for (const cell of m.grid) {
    for (const id of cell.ids) {
      const f = findings.get(id);
      if (f && (f.Likelihood !== cell.likelihood || f.Impact !== cell.impact)) problems.push(`${id}: in the ${cell.likelihood} × ${cell.impact} cell`);
    }
  }
  for (const [id, f] of findings) {
    const expected = RATING[f.Likelihood]?.[f.Impact];
    if (expected && f.Severity !== expected) problems.push(`${id}: ${f.Severity}, but ${f.Likelihood} × ${f.Impact} is ${expected}`);
  }
  m.ranked.forEach((r, i) => {
    const f = findings.get(r.Finding);
    if (f && (r.Severity !== f.Severity || r.Likelihood !== f.Likelihood || r.Impact !== f.Impact)) problems.push(`${r.Finding}: the ranked table disagrees with the finding`);
    const prev = m.ranked[i - 1];
    if (prev && SEVERITIES.indexOf(r.Severity) < SEVERITIES.indexOf(prev.Severity)) problems.push(`${r.Finding}: ranked below a less severe finding`);
  });
  return problems;
}

test("the checks catch a finding missing from the matrix, a stray id and a wrong rating", () => {
  const fixture = [
    "## Secrets",
    "**Checked:** all.",
    "### F-01 · A leak",
    "- **Severity:** high",
    "- **Likelihood:** low",
    "- **Impact:** low",
    "### F-02 · Another",
    "- **Severity:** info",
    "- **Likelihood:** low",
    "- **Impact:** low",
    "## Risk matrix",
    "| Likelihood \\ Impact | low | medium | high |",
    "| --- | --- | --- | --- |",
    "| low | F-01, F-02 | F-09 | |",
    "",
    "| Rank | Finding | Severity | Likelihood | Impact |",
    "| --- | --- | --- | --- | --- |",
    "| 1 | F-02 | info | low | low |",
    "| 2 | F-01 | high | low | low |",
    "| 3 | F-02 | info | low | low |",
  ].join("\n");
  assert.deepEqual(matrixProblems(parse(fixture)), [
    "F-09: in the grid but not a finding",
    "F-02: 2 times in the ranked table",
    "F-01: high, but low × low is info",
    "F-01: ranked below a less severe finding",
  ]);
});

test("C3: the risk matrix places and ranks every finding exactly once, by its rating", () => {
  assert.deepEqual(matrixProblems(audit()), []);
});

// ---- the issues ------------------------------------------------------------------------------------------

const ISSUE = /^\[#(\d+)\]\(https:\/\/github\.com\/DiluxOne\/[\w.-]+\/issues\/(\d+)\)/;

// Every high or critical finding links the open issue that tracks its fix (that it is open, the maintainer
// confirms before merging).
function issueProblems(sections) {
  const problems = [];
  for (const f of sections.flatMap((s) => s.findings)) {
    const v = fields(f);
    if (!["high", "critical"].includes(v.Severity)) continue;
    const m = ISSUE.exec(v.Issue || "");
    if (!m) problems.push(`${f.id}: no issue link`);
    else if (m[1] !== m[2]) problems.push(`${f.id}: the link's text and target disagree`);
  }
  return problems;
}

test("the checks catch a high or critical finding without its issue link", () => {
  const fixture = [
    "## Secrets",
    "### F-01 · A leak",
    "- **Severity:** critical",
    "- **Issue:** to open",
    "### F-02 · Another",
    "- **Severity:** high",
    "- **Issue:** [#7](https://github.com/DiluxOne/diluxone-fm/issues/8)",
    "### F-03 · Fine",
    "- **Severity:** high",
    "- **Issue:** [#9](https://github.com/DiluxOne/diluxone-fm/issues/9)",
    "### F-04 · Minor",
    "- **Severity:** low",
  ].join("\n");
  assert.deepEqual(issueProblems(parse(fixture)), ["F-01: no issue link", "F-02: the link's text and target disagree"]);
});

test("C4: every high or critical finding links the issue that tracks its fix", () => {
  assert.deepEqual(issueProblems(audit()), []);
});
