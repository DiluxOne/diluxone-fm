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

test("C1: every test-first.tests entry, the unit tests' and the E2E specs' included, names `check: test`", () => {
  const entries = testFirstEntries();
  const globs = entries.map((e) => e.paths);
  assert.ok(globs.some((p) => p.includes("tests/**/*.test.*")), `no test-first.tests entry for tests/**/*.test.*: ${JSON.stringify(globs)}`);
  assert.ok(globs.some((p) => p.includes("e2e/**/*.spec.*")), `no test-first.tests entry for e2e/**/*.spec.*: ${JSON.stringify(globs)}`);
  for (const entry of entries) {
    assert.equal(entry.keys.check, "test", `the test-first.tests entry ${entry.paths} names no \`check: test\``);
  }
});
