// #568: the required checks `test` and `coverage` always report. `test` passes when the selection was made and every
// suite it chose passed; a suite it did not choose passes. `coverage` passes saying "no test ran" when nothing ran.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { testVerdict, coverageVerdict } from "../scripts/ci-verdict.mjs";
import { changedCoverage } from "../scripts/changed-coverage.mjs";
import { isDoc, outputs, selectTests, UNIT_TEST } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));

// The verdict script as the workflow runs it: the jobs' results and the selection's outputs in its environment.
function cli(kind: string, env: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-verdict-"));
  const out = path.join(dir, "out");
  fs.writeFileSync(out, "");
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/ci-verdict.mjs"), kind], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ...env }, encoding: "utf8" });
  const written = fs.readFileSync(out, "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, log: r.stdout + r.stderr, output: written };
}

// The selection's outputs, as select writes them to $GITHUB_OUTPUT.
const wantedOf = (text: string) => Object.fromEntries(text.trim().split("\n").map((l) => l.split("="))) as Record<string, string>;

// C5's "no suite runs", as the maintainer read it (2027-01-02, on #570): a change only to documentation starts neither
// the whole unit suite, nor the smoke set, nor any E2E spec. The few unit tests that read the changed document do run,
// so a document cannot break one of them unseen; with none that reads it, nothing runs (the next test). `test` and
// `coverage` pass in both.
test("C5: a change only to documentation runs no suite: not the whole unit suite, not the smoke set, no E2E spec, only the tests that read the document; test and coverage pass", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const every = files.filter((f) => UNIT_TEST.test(f)).length;
  // Every document of the repository, but the ones shipped inside the fonts, samples and vendor folders (assets).
  const docs = files.filter((f) => isDoc(f) && !/^(scene\/(samples|vendor|fonts)|site\/public\/fonts)\//.test(f));
  assert.ok(docs.length > 10 && ["AGENTS.md", "README.md", "docs/SPEC.md", "e2e/README.md", "infra/README.md"].every((d) => docs.includes(d)), "the documents are read");
  for (const change of [...docs.map((d) => [d]), docs]) {
    const name = change.length > 1 ? "every document at once" : change[0];
    const sel = selectTests(change, map);
    assert.equal(sel.all, false, `${name}: not every suite`);
    assert.deepEqual(sel.e2e, [], `${name}: no E2E spec`);
    assert.ok(sel.unit.length < every / 4, `${name}: ${sel.unit.length} of the ${every} files of the unit suite`);
    for (const [t, by] of Object.entries(sel.why) as [string, string[]][]) assert.ok(by.every((p) => change.includes(p)), `${name}: ${t} is there for a document, not for the smoke set`);
  }
  const sel = selectTests(["AGENTS.md", "docs/SPEC.md"], map);
  const out = wantedOf(outputs(sel));
  assert.deepEqual(out, { unit: "true", e2e: "false", all: "false" }, "the E2E job does not start, and the unit job runs the readers alone");
  const env = { SELECT: "success", E2E: "skipped", WANT_UNIT: out.unit, WANT_E2E: out.e2e };
  const passed = cli("test", { ...env, UNIT: "success" });
  assert.equal(passed.status, 0, passed.log);
  const coverage = cli("coverage", { ...env, UNIT: "success" });
  assert.deepEqual([coverage.status, coverage.output], [0, "measure=true\n"], coverage.log);
  // What the coverage check then gates: a document has no executable line, so the gate passes saying so.
  const gate = changedCoverage("TN:\nSF:controller/a.ts\nDA:1,0\nend_of_record\n", { "AGENTS.md": [1, 2], "docs/SPEC.md": [7] }, { lines: 90, branches: 87 }, ROOT);
  assert.equal(gate.ok, true);
  assert.match(gate.report.join("\n"), /no executable changed line/);
  assert.equal(cli("test", { ...env, UNIT: "failure" }).status, 1, "a document that breaks a test that reads it fails test");
});

test("C5: a change to documentation no test reads runs no suite, and test and coverage pass", () => {
  const unread = { ...map, entries: [{ glob: "**/*.md", unit: [], e2e: [] }] };
  const sel = selectTests(["docs/unread.md", "e2e/README.md"], unread);
  assert.equal(sel.all, false);
  assert.deepEqual([sel.unit, sel.e2e], [[], []], "no test is chosen");
  const out = wantedOf(outputs(sel));
  assert.deepEqual(out, { unit: "false", e2e: "false", all: "false" }, "neither suite's job runs");
  const jobs = { select: "success", unit: "skipped", e2e: "skipped", wanted: { unit: false, e2e: false } };
  assert.equal(testVerdict(jobs).ok, true);
  const cov = coverageVerdict(jobs);
  assert.deepEqual([cov.ok, cov.measure], [true, false]);
  assert.match(cov.lines.join("\n"), /no test ran/);
  const env = { SELECT: "success", UNIT: "skipped", E2E: "skipped", WANT_UNIT: out.unit, WANT_E2E: out.e2e };
  const t = cli("test", env);
  assert.equal(t.status, 0, t.log);
  const c = cli("coverage", env);
  assert.equal(c.status, 0, c.log);
  assert.match(c.log, /no test ran/);
  assert.equal(c.output, "measure=false\n");
  // The workflow runs a suite's job only when the selection chose it, and both checks through this script.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /\n  unit:\n    needs: \[current, select\]\n    if: \$\{\{ needs\.current\.outputs\.current == 'true' && needs\.select\.outputs\.unit == 'true' \}\}\n/);
  assert.match(ci, /\n  e2e:\n    needs: \[current, select\]\n    if: \$\{\{ needs\.current\.outputs\.current == 'true' && needs\.select\.outputs\.e2e == 'true' \}\}\n/);
  assert.match(ci, /run: node scripts\/ci-verdict\.mjs test\n/);
  assert.match(ci, /run: node scripts\/ci-verdict\.mjs coverage\n/);
  assert.match(ci, /\n  push:\n    branches: \[main\]\n/, "main keeps its run on every push, every suite and the total, until the nightly run exists");
});

test("C6: a chosen suite that fails, or a selection that cannot be made, fails test", () => {
  const ok = { select: "success", unit: "success", e2e: "success", wanted: { unit: true, e2e: true } };
  assert.equal(testVerdict(ok).ok, true);
  assert.equal(testVerdict({ ...ok, e2e: "skipped", wanted: { unit: true, e2e: false } }).ok, true, "a suite not chosen passes");
  for (const [name, jobs] of Object.entries({
    "unit failed": { ...ok, unit: "failure" },
    "e2e cancelled": { ...ok, e2e: "cancelled" },
    "a chosen suite skipped": { ...ok, unit: "skipped" },
    "the selection failed": { select: "failure", unit: "skipped", e2e: "skipped", wanted: { unit: false, e2e: false } },
    "the selection skipped": { select: "skipped", unit: "skipped", e2e: "skipped", wanted: { unit: false, e2e: false } },
    "a suite ran that was not chosen and failed": { ...ok, e2e: "failure", wanted: { unit: true, e2e: false } },
  })) {
    const v = testVerdict(jobs);
    assert.equal(v.ok, false, name);
    assert.ok(v.lines.length > 0, `${name}: it says why`);
  }
  assert.equal(coverageVerdict({ select: "failure", unit: "skipped", e2e: "skipped", wanted: { unit: false, e2e: false } }).ok, false);
  const failed = cli("test", { SELECT: "success", UNIT: "failure", E2E: "success", WANT_UNIT: "true", WANT_E2E: "true" });
  assert.equal(failed.status, 1);
  assert.match(failed.log, /unit: failure/);
  const noSelection = cli("test", { SELECT: "failure", UNIT: "skipped", E2E: "skipped", WANT_UNIT: "", WANT_E2E: "" });
  assert.equal(noSelection.status, 1);
  assert.match(noSelection.log, /selection/);
  assert.equal(cli("coverage", { SELECT: "failure", UNIT: "skipped", E2E: "skipped", WANT_UNIT: "", WANT_E2E: "" }).status, 1);
  // A selection that cannot be made fails the select job: a broken map, a base git cannot read.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bad-map-"));
  fs.writeFileSync(path.join(dir, "map.json"), JSON.stringify({ entries: [{ glob: "x", unit: ["nope"], e2e: [] }], smoke: { unit: [], e2e: [] } }));
  const select = (args: string[]) => spawnSync(process.execPath, [path.join(ROOT, "scripts/test-select.mjs"), ...args], { cwd: ROOT, encoding: "utf8" });
  const bad = select(["--base", "HEAD", "--map", path.join(dir, "map.json")]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /test selection failed: invalid test map/);
  const noBase = select(["--base", "0123456789abcdef0123456789abcdef01234567"]);
  assert.equal(noBase.status, 1);
  assert.match(noBase.stderr, /cannot be read/);
  fs.rmSync(dir, { recursive: true, force: true });
});
