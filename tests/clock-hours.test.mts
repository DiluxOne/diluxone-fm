// No unit test's result depends on the real hour (#566): the tests that start the controller choose the hour they
// start at, so they give the same results whatever hour the process's clock says. Each check runs test files in a
// child process with the clock moved (`tests/helpers/shift-clock.mjs`) and reads each test's ok / not ok.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type Results = Map<string, string>;

// Runs the files with the process's clock at the Argentina hour `at` (HH:MM); every test's name and result. A child
// that is killed or runs out of time fails with the reason, never with the partial results it printed.
function runAt(at: string, files: string[], timeout = 10 * 60_000): Promise<{ results: Results; output: string }> {
  // The child is a test run of its own, not a part of this one, and adds nothing to the coverage: the same files
  // already run once in the unit run.
  const { NODE_TEST_CONTEXT: _, NODE_V8_COVERAGE: _c, ...env } = process.env;
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--test", "--test-concurrency=2", "--import", "./tests/helpers/shift-clock.mjs", "--test-reporter=tap", ...files],
      { cwd: root, env: { ...env, FM_TEST_CLOCK_AT: at }, maxBuffer: 64 * 1024 * 1024, timeout },
      (err, stdout, stderr) => {
        // A failing test only makes the child exit with 1; a signal, a timeout or a full buffer cut the run short.
        const cut = err && (err.killed || err.signal || typeof err.code !== "number");
        if (cut) {
          const why = err.killed ? `killed after ${timeout / 1000} s` : err.signal ? `killed by ${err.signal}` : String(err.code ?? err.message);
          reject(new Error(`the run at ${at} was cut short (${why}):\n${(String(stdout) + String(stderr)).slice(-2000)}`));
          return;
        }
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

const C1_FILES = ["tests/library-onair.test.mts", "tests/tracks.test.mts", "tests/storage.test.mts"];

const failed = (r: Results) => [...r].filter(([, s]) => s === "not ok").map(([k]) => k);

test("C1: library-onair, tracks and storage pass with the process's clock at 18:40, 18:51 and 20:10 in Argentina", { timeout: 10 * 60_000 }, async () => {
  for (const at of ["18:40", "18:51", "20:10"]) {
    const { results, output } = await runAt(at, C1_FILES);
    assert.ok(results.size > 0, `no test ran at ${at}:\n${output.slice(-2000)}`);
    assert.deepEqual(failed(results), [], `tests failed at ${at}`);
  }
});

// ---- C2: every hour of the schedule gives the same results ------------------------------------------------------

const sceneAutopilot = createRequire(import.meta.url)("../scene/autopilot.js");

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// One hour of each genre of each slot of the schedule, read from the schedule itself: it samples the music every
// 10 minutes from the start of a slot (where the vibe changes) around the day, a slot being a run of one vibe, and
// takes 10 minutes into the first run of each of its genres. Plus the hours #566 saw fail.
function scheduleHours(): string[] {
  const at = (m: number) => sceneAutopilot.proposal((m % 1440) / 60, 0).music as { genre: string; vibe: string };
  const first = Array.from({ length: 144 }, (_, i) => i * 10).find((m) => at(m).vibe !== at(m - 10 + 1440).vibe) ?? 0;
  const seen = new Set<string>();
  const hours: string[] = [];
  let slot = 0;
  for (let m = first; m < first + 1440; m += 10) {
    const { genre, vibe } = at(m);
    if (m > first && vibe !== at(m - 10).vibe) slot++;
    const key = `${slot}:${vibe}:${genre}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const next = at(m + 10);
    assert.ok(next.genre === genre && next.vibe === vibe, `the run of ${genre} at ${hhmm(m)} lasts more than 10 minutes`);
    hours.push(hhmm(m + 10));
  }
  for (const h of ["18:40", "18:51", "20:10"]) if (!hours.includes(h)) hours.push(h);
  return hours;
}

// The unit tests that start the controller: every test file that calls it or the vote radio, so a new one is in.
function controllerTestFiles(): string[] {
  const starts = new RegExp(["startController", "radioWith"].map((n) => `\\b${n}\\(`).join("|"));
  return fs
    .readdirSync(path.join(root, "tests"), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".test.mts") && !f.includes("node_modules"))
    .map((f) => path.posix.join("tests", f.split(path.sep).join("/")))
    .filter((f) => f !== "tests/clock-hours.test.mts" && starts.test(fs.readFileSync(path.join(root, f), "utf8")))
    .sort();
}

test("C2: the schedule's hours are one of each genre of each slot, and the hours #566 saw fail", () => {
  const hours = scheduleHours();
  for (const h of ["06:10", "07:10", "12:10", "13:10", "18:40", "18:51", "19:10", "20:10", "21:10"]) assert.ok(hours.includes(h), `${h} in ${hours}`);
  const genresAt = new Set(hours.map((h) => sceneAutopilot.proposal(Number(h.slice(0, 2)) + Number(h.slice(3)) / 60, 0).music.genre));
  assert.deepEqual([...genresAt].sort(), ["bossa", "cumbia", "electronic", "jazz", "lofi", "reggae"]);
});

// The one file that must start at the real time: the dev site checks a push's signed time against its own clock
// (within 5 minutes), and its tests run the same at every hour (the check below runs it).
const REAL_TIME_CLOCKS = new Set(["dev-site.test.mts"]);

test("C2: no test starts a fake clock at the real time", () => {
  const files = fs.readdirSync(path.join(root, "tests"), { recursive: true, encoding: "utf8" }).filter((f) => /\.(m?ts|m?js|cjs)$/.test(f) && !f.includes("node_modules") && !REAL_TIME_CLOCKS.has(f));
  const offenders = files.filter((f) => /fakeClock\(\s*Date\.now\(\)/.test(fs.readFileSync(path.join(root, "tests", f), "utf8")));
  assert.deepEqual(offenders, []);
});

// The controller tests start at a fixed hour and the check above guards it, so every file runs at two hours of a
// different genre and vibe (18:40, which #566 saw fail, and 12:10), and C1's files at every other hour of the
// schedule: the same coverage at a fraction of the time next to the parallel unit run.
const FULL_HOURS = ["18:40", "12:10"];

test("C2: the two full hours have a different genre and vibe", () => {
  const [a, b] = FULL_HOURS.map((h) => sceneAutopilot.proposal(Number(h.slice(0, 2)) + Number(h.slice(3)) / 60, 0).music);
  assert.notEqual(a.genre, b.genre);
  assert.notEqual(a.vibe, b.vibe);
});

test("C2: a child run that is cut short fails with the reason instead of comparing partial results", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clock-hours-"));
  const file = path.join(dir, "hang.test.mjs");
  fs.writeFileSync(file, 'import test from "node:test";\ntest("first", () => {});\ntest("hangs", () => new Promise((r) => setTimeout(r, 60_000)));\n');
  try {
    await assert.rejects(runAt("18:40", [file], 3_000), /the run at 18:40 was cut short \(killed after 3 s\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Runs `files` at every hour two at a time, so the parallel unit run around it is not overloaded, and checks that
// none fails and all give the same results as the first hour.
async function sameAtEvery(hours: string[], files: string[]) {
  const runs = new Map<string, Results>();
  const queue = [...hours];
  await Promise.all(
    [0, 1].map(async () => {
      for (let at = queue.shift(); at; at = queue.shift()) {
        const { results, output } = await runAt(at, files);
        assert.ok(results.size > 0, `no test ran at ${at}:\n${output.slice(-2000)}`);
        runs.set(at, results);
      }
    }),
  );
  for (const at of hours) assert.deepEqual(failed(runs.get(at)!), [], `tests failed at ${at}`);
  const [base, ...rest] = hours;
  for (const at of rest) assert.deepEqual([...runs.get(at)!].sort(), [...runs.get(base)!].sort(), `the results at ${at} differ from ${base}'s`);
}

test("C2: the unit tests that start the controller give the same results at two hours of a different genre and vibe", { timeout: 15 * 60_000 }, async () => {
  const files = controllerTestFiles();
  assert.ok(files.length >= 20, `found ${files.length} files`);
  for (const f of [...C1_FILES, "tests/vote-options.test.mts"]) assert.ok(files.includes(f), f);
  await sameAtEvery(FULL_HOURS, files);
});

test("C2: C1's files give the same results at every hour of the schedule", { timeout: 15 * 60_000 }, async () => {
  await sameAtEvery(scheduleHours(), C1_FILES);
});
