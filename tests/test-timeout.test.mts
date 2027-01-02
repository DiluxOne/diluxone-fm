// #423: a test that never settles held the test-first check's `node` way (.github/review-policy.yml,
// `repro.ways.node`) for its whole 10 minutes, and the check ended with no verdict. The way's `node --test` now
// carries a per-test timeout and forces the test process to exit, so a hang fails at the timeout with a JUnit report
// the check can judge; the tests that legitimately take longer declare their own `timeout`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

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

// A test that holds a server open and awaits a promise that never settles: the usual hang, a fake that never answers.
const HANGING_TEST = `import test from "node:test";
import net from "node:net";
test("never settles", async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  await new Promise(() => {});
});
`;

test("C2: under the node way's own flags, a test that never settles fails at the timeout with a JUnit report", (t) => {
  const flags = nodeTestFlags(nodeWayRun());
  const timeout = flags.find((f) => f.startsWith("--test-timeout="));
  assert.ok(timeout, `the node way sets no --test-timeout: node --test ${flags.join(" ")}`);
  assert.equal(timeout, "--test-timeout=60000", "about a minute");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dx-test-timeout-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "hang.test.mjs");
  const junit = path.join(dir, "junit.xml");
  fs.writeFileSync(file, HANGING_TEST);
  // The way's flags as they are, but for a 2 s timeout and the report written into the temporary folder.
  const args = flags.map((f) => {
    if (f.startsWith("--test-timeout=")) return "--test-timeout=2000";
    if (f.startsWith("--test-reporter-destination=")) return `--test-reporter-destination=${junit}`;
    return f;
  });
  // Without the outer runner's NODE_TEST_CONTEXT, which would make the child report to it instead of running alone.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const MARGIN = 15_000;
  const started = Date.now();
  const r = spawnSync(process.execPath, ["--test", ...args, file], { cwd: dir, env, encoding: "utf8", timeout: 2000 + MARGIN });
  const elapsed = Date.now() - started;
  assert.equal(r.error, undefined, `the run did not end by itself: ${r.error?.message}`);
  assert.notEqual(r.status, 0, "the hanging test passed");
  assert.ok(elapsed < 2000 + MARGIN, `the run took ${elapsed} ms`);
  assert.match(fs.readFileSync(junit, "utf8"), /timed out/);
});

// The tests measured above 60 s under the unit runner's 4 workers (#423), by the start of their title: each declares
// its own `timeout`, above the global one, instead of the global value being raised for them.
const LONG_TESTS = [
  { file: "tests/stuck-live-day-3.test.js", title: "C1: six hours of the live beach (visits, friends' dogs, fetch, day into night)" },
  { file: "tests/stuck-live-day-7.test.js", title: "C1: six hours of the live beach (visits, friends' dogs, fetch, day into night)" },
  { file: "tests/stuck-live-day-9.test.js", title: "C1: six hours of the live beach (visits, friends' dogs, fetch, day into night)" },
  ...[1, 2, 3].map((n) => ({ file: `tests/clock-hours-${n}.test.mts`, title: "C1, C2: library-onair, tracks and storage pass and give the same results at every hour of the schedule" })),
  ...["issue-646", "issue-646-2"].map((f) => ({ file: `tests/repro/${f}.test.mts`, title: "bows, ball and wrestle keep friendly geometry" })),
  { file: "tests/home.test.mts", title: "provision.sh --home moves the radio off a display another process holds" },
];

test("C3: every test that runs longer than 60 s declares its own timeout above 60000", () => {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const { file, title } of LONG_TESTS) {
    const src = read(file);
    assert.ok(src.includes(`test("${title}`), `${file}: no test titled "${title}…"`);
    const m = new RegExp(`test\\("${escape(title)}[^"]*",\\s*\\{\\s*timeout:\\s*([\\d_]+)\\s*\\}`).exec(src);
    assert.ok(m, `${file}: "${title}…" declares no timeout of its own`);
    assert.ok(Number(m[1].replace(/_/g, "")) > 60_000, `${file}: "${title}…" has timeout ${m[1]}`);
  }
});
