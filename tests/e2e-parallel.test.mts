// The E2E suite runs on several workers (#364): whole spec files go to different workers, each with its own stack.
import test from "node:test";
import assert from "node:assert/strict";
import * as playwrightConfig from "../playwright.config.ts";

const config = playwrightConfig.default;
// The count the config resolves to for an environment and a number of cores.
function e2eWorkers(env: Record<string, string>, cores: number): number {
  const resolve = (playwrightConfig as { e2eWorkers?: (env: Record<string, string>, cores: number) => number }).e2eWorkers;
  assert.equal(typeof resolve, "function", "playwright.config.ts exports e2eWorkers(env, cores)");
  return resolve!(env, cores);
}

test("C1: on a 4-core machine the suite runs on at least 2 workers", () => {
  assert.ok(e2eWorkers({}, 4) >= 2);
  assert.ok(e2eWorkers({}, 4) <= 4);
});

test("C1: a 2-core machine still gets 2 workers and a big one at most 4", () => {
  assert.equal(e2eWorkers({}, 2), 2);
  assert.equal(e2eWorkers({}, 1), 2);
  assert.equal(e2eWorkers({}, 64), 4);
});

test("C1: FM_E2E_WORKERS overrides the count; a bad value is ignored", () => {
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "1" }, 4), 1);
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "6" }, 4), 6);
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "zero" }, 4), e2eWorkers({}, 4));
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "0" }, 4), e2eWorkers({}, 4));
});

test("C1: the config uses more than one worker and keeps the tests of a file serial", () => {
  if (!process.env.FM_E2E_WORKERS) assert.ok(Number(config.workers) >= 2);
  assert.equal(config.fullyParallel, false);
});

// C2: every spec boots its own stack inside a hook or a test and stops it, so no file sees another's state.
import fs from "node:fs";
import path from "node:path";

// Imported lazily: before #364 the helper did not exist, and its test fails on an assertion, not on the import.
const ports: { retryOnPortClash?: (logs: string[]) => boolean } = await import("../e2e/helpers/ports.ts").catch(() => ({}));

const E2E = path.join(import.meta.dirname, "..", "e2e");
const specs = fs.readdirSync(E2E).filter((f) => f.endsWith(".spec.ts"));
const indent = (line: string) => line.length - line.trimStart().length;

// The line that opens the block a line sits in: the nearest line above it with less indentation.
function opener(lines: string[], at: number): number {
  for (let i = at - 1; i >= 0; i--) if (lines[i].trim() && indent(lines[i]) < indent(lines[at])) return i;
  return -1;
}

test("C2: every spec that starts a stack does it in beforeAll or a test and stops it in afterAll or that test", () => {
  let calls = 0;
  for (const file of specs) {
    const source = fs.readFileSync(path.join(E2E, file), "utf8");
    assert.doesNotMatch(source, /^export\s/m, `${file} exports nothing to other files`);
    assert.doesNotMatch(source, /from "\.\/[\w-]+\.spec"/, `${file} imports no other spec`);
    const lines = source.split("\n");
    lines.forEach((line, at) => {
      const call = line.match(/(?:const\s+)?(\w+)\s*=\s*await startStack\(/);
      if (!call && !/\bstartStack\(/.test(line)) return;
      calls++;
      assert.ok(call, `${file}:${at + 1} keeps its stack in a variable`);
      assert.ok(indent(line) > 0, `${file}:${at + 1} starts its stack inside a hook or a test, not at module level`);
      const from = opener(lines, at);
      const open = from >= 0 ? lines[from].trim() : "";
      const name = call![1];
      const stops = new RegExp(`\\b${name}\\??\\.stop\\(\\)`);
      if (/^test\.beforeAll\(/.test(open)) {
        const after = lines.findIndex((l, i) => i > from && /^\s*test\.afterAll\(/.test(l) && indent(l) === indent(lines[from]));
        assert.ok(after >= 0, `${file}:${at + 1} has an afterAll next to its beforeAll`);
        const body = lines.slice(after, after + 6).join("\n");
        assert.match(body, stops, `${file}:${at + 1} stops ${name} in afterAll`);
      } else {
        assert.match(open, /^test(\.\w+)?\(/, `${file}:${at + 1} starts its stack in beforeAll or a test, not in "${open}"`);
        assert.match(lines.slice(at + 1).join("\n"), stops, `${file}:${at + 1} stops ${name} in the same test`);
      }
    });
  }
  // The public site's specs boot only the site (e2e/site-feed.ts, #477), never a stack.
  const siteOnly = specs.filter((f) => /from "\.\/site-feed"/.test(fs.readFileSync(path.join(E2E, f), "utf8"))).length;
  assert.ok(calls >= specs.length - siteOnly, "the scan found the specs' stacks");
});

test("C2: a start that failed on a taken port is retried; any other failure is not", () => {
  assert.equal(typeof ports.retryOnPortClash, "function", "e2e/helpers/ports.ts exports retryOnPortClash(logs)");
  assert.equal(ports.retryOnPortClash!(["[control] Error: listen EADDRINUSE: address already in use 127.0.0.1:41234"]), true);
  assert.equal(ports.retryOnPortClash!(["[youtube] listening", "[dev] Error: listen EADDRINUSE 127.0.0.1:5000"]), true);
  assert.equal(ports.retryOnPortClash!(["[control] refusing to start: FM_MODE=development"]), false);
  assert.equal(ports.retryOnPortClash!(["[control] Error: Cannot find module 'x'"]), false);
  assert.equal(ports.retryOnPortClash!([]), false);
});

// C1: e2e/ux.spec.ts took over 6 minutes on one worker, last of the run, while the other workers sat idle (run
// 45454517275). Its tests only read the stack, each in its own browser context, so each mode's describe runs them
// in parallel, every worker booting and seeding its own stack in beforeAll.
test("C1: the UX spec spreads each mode's tests over the workers, each worker with its own stack", () => {
  const source = fs.readFileSync(path.join(E2E, "ux.spec.ts"), "utf8");
  const lines = source.split("\n");
  const describe = lines.findIndex((l) => /^\s*test\.describe\(`control center UX · \$\{mode\}`/.test(l));
  assert.ok(describe >= 0, "ux.spec.ts has one describe per mode");
  const inside = lines.slice(describe + 1).filter((l) => indent(l) === indent(lines[describe]) + 2);
  const configure = inside.findIndex((l) => /^\s*test\.describe\.configure\(\{ mode: "parallel" \}\);/.test(l));
  const before = inside.findIndex((l) => /^\s*test\.beforeAll\(/.test(l));
  assert.ok(configure >= 0, "each mode's describe runs its tests in parallel");
  assert.ok(before > configure, "and boots its stack in beforeAll, once per worker");
});
