// No unit test's result depends on the real hour (#566): the tests that start the controller choose the hour they
// start at, so they give the same results whatever hour the process's clock says. The three files whose results did
// change with the hour run at each hour of the schedule in a child run with the clock moved
// (`tests/helpers/shift-clock.mjs`), each test's ok / not ok read; every other test that starts the controller is held
// by the check that none starts a fake clock at the real time.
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
// that is killed or runs out of time fails with the reason, never with the partial results it printed. Each file has a
// process of its own, one at a time: a test's records are an in-process PostgreSQL (tests/helpers/pg.mts) whose memory
// only the end of its process gives back, and all of an hour's files in one process passed 11 GB and took the machine.
function runAt(at: string, files: string[], timeout = 5 * 60_000): Promise<{ results: Results; output: string }> {
  // The child is a test run of its own, not a part of this one, and adds nothing to the coverage: the same files
  // already run once in the unit run.
  const { NODE_TEST_CONTEXT: _, NODE_V8_COVERAGE: _c, ...env } = process.env;
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--test", "--test-concurrency=1", "--import", "./tests/helpers/shift-clock.mjs", "--test-reporter=tap", ...files],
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

// The files whose results changed with the hour (#566), and the hours it saw them fail at.
const C1_FILES = ["tests/library-onair.test.mts", "tests/tracks.test.mts", "tests/storage.test.mts"];
const C1_HOURS = ["18:40", "18:51", "20:10"];

const failed = (r: Results) => [...r].filter(([, s]) => s === "not ok").map(([k]) => k);

// ---- C2: every hour of the schedule gives the same results -----------------------------------------------------

const sceneAutopilot = createRequire(import.meta.url)("../scene/autopilot.js");

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// One hour of each genre of each slot of the schedule, read from the schedule itself: it samples the music every
// 10 minutes from the start of a slot (where the vibe changes) around the day, a slot being a run of one vibe, and
// takes 10 minutes into the first run of each of its genres.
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
  return hours;
}

test("C2: the schedule's hours are one of each genre of each slot", () => {
  const hours = scheduleHours();
  assert.deepEqual([...hours].sort(), ["06:10", "07:10", "12:10", "13:10", "18:40", "19:10", "20:40", "21:10"]);
  const genresAt = new Set(hours.map((h) => sceneAutopilot.proposal(Number(h.slice(0, 2)) + Number(h.slice(3)) / 60, 0).music.genre));
  assert.deepEqual([...genresAt].sort(), ["bossa", "cumbia", "electronic", "jazz", "lofi", "reggae"]);
});

// The one file that must start at the real time: the dev site checks a push's signed time against its own clock
// (within 5 minutes). Its results were the same at every hour when it ran at each of them (#566).
const REAL_TIME_CLOCKS = new Set(["dev-site.test.mts"]);

test("C2: no test starts a fake clock at the real time", () => {
  const files = fs.readdirSync(path.join(root, "tests"), { recursive: true, encoding: "utf8" }).filter((f) => /\.(m?ts|m?js|cjs)$/.test(f) && !f.includes("node_modules") && !REAL_TIME_CLOCKS.has(f));
  const offenders = files.filter((f) => /fakeClock\(\s*Date\.now\(\)/.test(fs.readFileSync(path.join(root, "tests", f), "utf8")));
  assert.deepEqual(offenders, []);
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

test("C2: an hour's run gives each file a process of its own, one at a time", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clock-hours-"));
  const files = ["a", "b"].map((n) => path.join(dir, `${n}.test.mjs`));
  // Each file holds a folder while its test runs: two at once, and the second cannot make it.
  const body = `import fs from "node:fs";
import test from "node:test";
test(\`pid \${process.pid}\`, async () => {
  const busy = new URL("./busy", import.meta.url);
  fs.mkdirSync(busy);
  await new Promise((r) => setTimeout(r, 300));
  fs.rmdirSync(busy);
});
`;
  for (const f of files) fs.writeFileSync(f, body);
  try {
    const { results, output } = await runAt("12:10", files, 60_000);
    const pids = [...results.keys()].map((k) => /pid (\d+)/.exec(k)?.[1]).filter(Boolean);
    assert.equal(new Set(pids).size, 2, output);
    assert.deepEqual(failed(results), [], output);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// C1 and C2 share this run, so no hour runs twice: the hours #566 saw fail and one of each genre of each slot, one
// after another. The timeout covers the run beside the parallel unit run on a loaded runner.
test("C1, C2: library-onair, tracks and storage pass and give the same results at every hour of the schedule, 18:40, 18:51 and 20:10", { timeout: 20 * 60_000 }, async (t) => {
  let base: { at: string; results: Results } | undefined;
  for (const at of new Set([...C1_HOURS, ...scheduleHours()])) {
    const started = Date.now();
    const { results, output } = await runAt(at, C1_FILES);
    t.diagnostic(`${at}: ${results.size} results in ${Math.round((Date.now() - started) / 1000)} s`);
    assert.ok(results.size > 0, `no test ran at ${at}:\n${output.slice(-2000)}`);
    assert.deepEqual(failed(results), [], `tests failed at ${at}`);
    base ??= { at, results };
    assert.deepEqual([...results].sort(), [...base.results].sort(), `the results at ${at} differ from ${base.at}'s`);
  }
});
