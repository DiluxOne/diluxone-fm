// #613: the engine counts an acceptance criterion as met (gate G7) once the check that runs its tests concluded
// success, and a repository names that check with `check:` on each `test-first.tests` entry of
// .github/review-policy.yml. Without it only "Test first" covers an entry, which judges `fix` and `feat` alone, so a
// `chore` or `ci` pull request stops with its tests green. The check named must be ci.yml's `test` job, which the
// `main` ruleset requires and which fails unless every suite the change chose succeeded (scripts/ci-verdict.mjs, #568). Both files are read as text, as
// tests/test-first-setup.test.mts and tests/ci-workflow.test.mts do.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

type Entry = { paths: string; keys: Record<string, string> };

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");

// The `- paths:` items of `test-first.tests`, each with the keys indented under it.
function testFirstEntries(): Entry[] {
  const lines = read(".github/review-policy.yml").split("\n");
  const top = lines.findIndex((l) => /^test-first:\s*$/.test(l));
  assert.ok(top >= 0, "review-policy.yml has no test-first");
  let start = -1;
  for (let i = top + 1; i < lines.length && !/^\S/.test(lines[i]); i++) {
    if (/^ {2}tests:\s*$/.test(lines[i])) {
      start = i;
      break;
    }
  }
  assert.ok(start >= 0, "review-policy.yml has no test-first.tests");
  const entries: Entry[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^ {4}- paths:\s*(.+)$/.exec(line);
    if (item) {
      entries.push({ paths: item[1].trim(), keys: {} });
      continue;
    }
    const key = /^ {6}([a-z-]+):\s*(.*)$/.exec(line);
    if (key && entries.length) {
      entries[entries.length - 1].keys[key[1]] = unquote(key[2]);
      continue;
    }
    break;
  }
  return entries;
}

// The lines of a top-level job of ci.yml (from `  <name>:` to the next job or the end).
function ciJob(name: string): string[] | undefined {
  const lines = read(".github/workflows/ci.yml").split("\n");
  const jobs = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  assert.ok(jobs >= 0, "ci.yml has no jobs");
  const start = lines.findIndex((l, i) => i > jobs && l === `  ${name}:`);
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^ {2}\S/.test(l));
  return lines.slice(start, end < 0 ? lines.length : end);
}

test("C1: every test-first.tests entry, the unit tests' and the E2E specs' included, names `check: test`", () => {
  const entries = testFirstEntries();
  const globs = entries.map((e) => e.paths);
  assert.ok(globs.some((p) => p.includes("tests/**/*.test.*")), `no test-first.tests entry for tests/**/*.test.*: ${JSON.stringify(globs)}`);
  assert.ok(globs.some((p) => p.includes("e2e/**/*.spec.*")), `no test-first.tests entry for e2e/**/*.spec.*: ${JSON.stringify(globs)}`);
  for (const entry of entries) {
    assert.equal(entry.keys.check, "test", `the test-first.tests entry ${entry.paths} names no \`check: test\``);
  }
});

test("C2: the check every entry names is ci.yml's job that needs unit and e2e and fails unless every chosen one succeeded", () => {
  const names = [...new Set(testFirstEntries().map((e) => e.keys.check))];
  assert.equal(names.length, 1, `the test-first.tests entries name different checks: ${JSON.stringify(names)}`);
  const name = names[0];
  assert.ok(name, "no test-first.tests entry names a check");
  const job = ciJob(name);
  assert.ok(job, `ci.yml has no job named ${name}`);

  const needsLine = job.find((l) => /^ {4}needs:/.test(l));
  assert.ok(needsLine, `ci.yml's ${name} job has no needs`);
  const needs = /\[(.*)\]/.exec(needsLine)?.[1].split(",").map((s) => s.trim()) ?? [needsLine.replace(/^ {4}needs:/, "").trim()];
  for (const suite of ["select", "unit", "e2e"]) assert.ok(needs.includes(suite), `ci.yml's ${name} job does not need ${suite}: ${needsLine.trim()}`);

  // The job's step runs the verdict with each job's result and what the selection chose, all read from `needs`.
  const env = (results: Record<string, string>) =>
    Object.fromEntries(
      job.flatMap((l) => {
        const m = /^\s*([A-Z_][A-Z0-9_]*):\s*\$\{\{\s*(needs\.[a-z0-9.-]+)\s*\}\}\s*$/.exec(l);
        return m ? [[m[1], results[m[2]] ?? ""]] : [];
      }),
    );
  const command = job.map((l) => /^\s*run: (node scripts\/ci-verdict\.mjs test)$/.exec(l)?.[1]).find(Boolean);
  assert.ok(command, `ci.yml's ${name} job does not run the verdict:\n${job.join("\n")}`);
  const passes = (unit: string, e2e: string, chosen = "true", select = "success") => {
    const results = { "needs.select.result": select, "needs.unit.result": unit, "needs.e2e.result": e2e, "needs.select.outputs.unit": "true", "needs.select.outputs.e2e": chosen };
    return spawnSync(process.execPath, command.split(" ").slice(1), { cwd: ROOT, env: { PATH: process.env.PATH, ...env(results) }, encoding: "utf8" }).status === 0;
  };
  assert.equal(passes("success", "success"), true, "both suites succeeded");
  for (const [unit, e2e] of [["failure", "success"], ["success", "failure"], ["cancelled", "success"], ["success", "cancelled"], ["skipped", "success"], ["success", "skipped"]]) {
    assert.equal(passes(unit, e2e), false, `unit ${unit}, e2e ${e2e}: the check fails`);
  }
  assert.equal(passes("success", "skipped", "false"), true, "a suite the change did not choose is skipped");
  assert.equal(passes("skipped", "skipped", "", "failure"), false, "a selection that could not be made");
});
