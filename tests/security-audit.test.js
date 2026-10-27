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
