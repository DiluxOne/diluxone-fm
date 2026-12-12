// #423: a test that never settles held the test-first check's `node` way (.github/review-policy.yml,
// `repro.ways.node`) for its whole 10 minutes, and the check ended with no verdict. The way's `node --test` now
// carries a per-test timeout and forces the test process to exit, so a hang fails at the timeout with a JUnit report
// the check can judge; the tests that legitimately take longer declare their own `timeout`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

// The `run:` line of the `node` way, read as text: the lines under `repro:` > `ways:` > `node:`, up to the next key
// at the way's own indentation or less.
function nodeWayRun(): string {
  const lines = read(".github/review-policy.yml").split("\n");
  const start = lines.findIndex((l, i) => /^ {4}node:\s*$/.test(l) && /^ {2}ways:\s*$/.test(lines[i - 1] ?? ""));
  assert.ok(start >= 0, "review-policy.yml has no repro.ways.node");
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,4}\S/.test(line)) break;
    const m = /^ {6}run:\s*(.+)$/.exec(line);
    if (m) return m[1].trim();
  }
  assert.fail("the node way has no run line");
}

// The flags the way's command passes to `node --test`, without the `{test}` placeholder.
function nodeTestFlags(run: string): string[] {
  const m = /\bnode --test((?:\s+--\S+)*)\s+\{test\}\s*$/.exec(run);
  assert.ok(m, `the node way's run does not end in node --test <flags> {test}: ${run}`);
  return m[1].trim().split(/\s+/).filter(Boolean);
}

test("C1: the node way's run passes --test-timeout=60000 and --test-force-exit to node --test", () => {
  const flags = nodeTestFlags(nodeWayRun());
  assert.ok(flags.includes("--test-timeout=60000"), `node --test ${flags.join(" ")}`);
  assert.ok(flags.includes("--test-force-exit"), `node --test ${flags.join(" ")}`);
});
