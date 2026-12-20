// No unit test's result depends on the real hour (#566): the tests that start the controller choose the hour they
// start at, so they give the same results whatever hour the process's clock says. Each check runs test files in a
// child process with the clock moved (`tests/helpers/shift-clock.mjs`) and reads each test's ok / not ok.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type Results = Map<string, string>;

// Runs the files with the process's clock at the Argentina hour `at` (HH:MM); every test's name and result.
function runAt(at: string, files: string[]): Promise<{ results: Results; output: string }> {
  // The child is a test run of its own, not a part of this one.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--test", "--test-concurrency=2", "--import", "./tests/helpers/shift-clock.mjs", "--test-reporter=tap", ...files],
      { cwd: root, env: { ...env, FM_TEST_CLOCK_AT: at }, maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000 },
      (_err, stdout, stderr) => {
        const results: Results = new Map();
        for (const line of String(stdout).split("\n")) {
          const m = /^(\s*)(not ok|ok) \d+ - (.*?)(?: # (?:SKIP|TODO).*)?$/.exec(line);
          if (!m) continue;
          let key = `${m[1].length}:${m[3]}`;
          for (let n = 2; results.has(key); n++) key = `${m[1].length}:${m[3]} (${n})`;
          results.set(key, m[2]);
        }
        resolve({ results, output: String(stdout) + String(stderr) });
      },
    );
  });
}

const failed = (r: Results) => [...r].filter(([, s]) => s === "not ok").map(([k]) => k);

test("C1: library-onair, tracks and storage pass with the process's clock at 18:40, 18:51 and 20:10 in Argentina", { timeout: 10 * 60_000 }, async () => {
  const files = ["tests/library-onair.test.mts", "tests/tracks.test.mts", "tests/storage.test.mts"];
  for (const at of ["18:40", "18:51", "20:10"]) {
    const { results, output } = await runAt(at, files);
    assert.ok(results.size > 0, `no test ran at ${at}:\n${output.slice(-2000)}`);
    assert.deepEqual(failed(results), [], `tests failed at ${at}`);
  }
});
