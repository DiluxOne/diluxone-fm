// #613: the engine counts an acceptance criterion as met (gate G7) once the check that runs its tests concluded
// success, and a repository names that check with `check:` on each `test-first.tests` entry of
// .github/review-policy.yml. Without it only "Test first" covers an entry, which judges `fix` and `feat` alone, so a
// `chore` or `ci` pull request stops with its tests green. The check named must be ci.yml's `test` job, which the
// `main` ruleset requires and which fails unless both suites succeeded. Both files are read as text, as
// tests/test-first-setup.test.mts and tests/ci-workflow.test.mts do.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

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

test("C2: the check every entry names is ci.yml's job that needs unit and e2e and fails unless both succeeded", () => {
  const names = [...new Set(testFirstEntries().map((e) => e.keys.check))];
  assert.equal(names.length, 1, `the test-first.tests entries name different checks: ${JSON.stringify(names)}`);
  const name = names[0];
  assert.ok(name, "no test-first.tests entry names a check");
  const job = ciJob(name);
  assert.ok(job, `ci.yml has no job named ${name}`);

  const needsLine = job.find((l) => /^ {4}needs:/.test(l));
  assert.ok(needsLine, `ci.yml's ${name} job has no needs`);
  const needs = /\[(.*)\]/.exec(needsLine)?.[1].split(",").map((s) => s.trim()) ?? [needsLine.replace(/^ {4}needs:/, "").trim()];
  for (const suite of ["unit", "e2e"]) assert.ok(needs.includes(suite), `ci.yml's ${name} job does not need ${suite}: ${needsLine.trim()}`);

  // The shell variables the job's env maps from each suite's result, or the expressions themselves.
  const text = job.join("\n");
  const refs = (suite: string) => {
    const expr = `needs.${suite}.result`;
    const vars = job.flatMap((l) => {
      const m = /^\s*([A-Z_][A-Z0-9_]*):\s*\$\{\{\s*needs\.([a-z0-9-]+)\.result\s*\}\}\s*$/.exec(l);
      return m && m[2] === suite ? [m[1]] : [];
    });
    assert.ok(vars.length > 0 || text.includes(expr), `ci.yml's ${name} job does not read ${expr}`);
    return vars;
  };
  const unitVars = refs("unit");
  const e2eVars = refs("e2e");
  const compares = (vars: string[], suite: string) =>
    new RegExp(`(${[...vars.map((v) => `\\$\\{?${v}\\}?`), `\\$\\{\\{\\s*needs\\.${suite}\\.result\\s*\\}\\}`].join("|")})"?\\s*\\]?\\s*!=\\s*"?success"?`);
  const unitCheck = compares(unitVars, "unit");
  const e2eCheck = compares(e2eVars, "e2e");

  // One condition, `unit != success || e2e != success`, that leads to `exit 1`.
  const lines = job.map((l) => l.trim());
  const cond = lines.findIndex((l) => unitCheck.test(l) && e2eCheck.test(l) && /\|\|/.test(l));
  assert.ok(cond >= 0, `ci.yml's ${name} job does not fail when unit or e2e is not success:\n${text}`);
  const after = lines.slice(cond, cond + 3).join("\n");
  assert.match(after, /\bexit\s+[1-9]/, `ci.yml's ${name} job does not exit with an error when unit or e2e is not success:\n${text}`);
});
