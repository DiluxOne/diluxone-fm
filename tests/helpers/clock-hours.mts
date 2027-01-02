// The files whose results changed with the hour the process's clock says (#566), run at each hour of the schedule in a
// child run with the clock moved (`shift-clock.mjs`), each test's ok / not ok read. The hours are shared among
// `tests/clock-hours-1.test.mts` to `-3` (#695), so no file runs them all.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

type Results = Map<string, string>;

// Runs the files with the process's clock at the Argentina hour `at` (HH:MM); every test's name and result. A child
// that is killed or runs out of time fails with the reason, never with the partial results it printed. Each file has a
// process of its own, one at a time: a test's records are an in-process PostgreSQL (tests/helpers/pg.mts) whose memory
// only the end of its process gives back, and all of an hour's files in one process passed 11 GB and took the machine.
export function runAt(at: string, files: string[], timeout = 5 * 60_000): Promise<{ results: Results; output: string }> {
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

export const failed = (r: Results) => [...r].filter(([, s]) => s === "not ok").map(([k]) => k);

export const sceneAutopilot = createRequire(import.meta.url)("../../scene/autopilot.js");

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// One hour of each genre of each slot of the schedule, read from the schedule itself: it samples the music every
// 10 minutes from the start of a slot (where the vibe changes) around the day, a slot being a run of one vibe, and
// takes 10 minutes into the first run of each of its genres.
export function scheduleHours(): string[] {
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

// The hours #566 saw fail and one of each genre of each slot, each once. The first is the base the others are compared
// with.
export const [BASE, ...OTHERS] = new Set([...C1_HOURS, ...scheduleHours()]);

// How many files share the hours, and the hours one of them runs: the base first, then its share of the others.
export const SHARES = 3;
export const hoursOf = (share: number): string[] => [BASE, ...OTHERS.filter((_, i) => i % SHARES === share - 1)];

// Runs the files at each hour, one after another: they pass, and give the same results as at the first one.
export async function sameResultsAt(t: TestContext, hours: string[]) {
  let base: { at: string; results: Results } | undefined;
  for (const at of hours) {
    const started = Date.now();
    const { results, output } = await runAt(at, C1_FILES);
    t.diagnostic(`${at}: ${results.size} results in ${Math.round((Date.now() - started) / 1000)} s`);
    assert.ok(results.size > 0, `no test ran at ${at}:\n${output.slice(-2000)}`);
    assert.deepEqual(failed(results), [], `tests failed at ${at}`);
    base ??= { at, results };
    assert.deepEqual([...results].sort(), [...base.results].sort(), `the results at ${at} differ from ${base.at}'s`);
  }
}
