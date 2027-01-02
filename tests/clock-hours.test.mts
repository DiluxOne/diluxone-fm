// No unit test's result depends on the real hour (#566): the tests that start the controller choose the hour they
// start at, so they give the same results whatever hour the process's clock says. The three files whose results did
// change with the hour run at each hour of the schedule in `tests/clock-hours-1.test.mts` to `-3`, with the clock moved
// (`tests/helpers/clock-hours.mts`, whose own checks are here); every other test that starts the controller is held by
// the check that none starts a fake clock at the real time.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BASE, SHARES, failed, hoursOf, runAt, sceneAutopilot, scheduleHours } from "./helpers/clock-hours.mts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

test("#695 C5: the files that share the hours run them all, each comparing its own with the same base", () => {
  const files = fs.readdirSync(path.join(root, "tests")).filter((f) => /^clock-hours-\d+\.test\.mts$/.test(f));
  const shares = files.map((f) => Number(/hoursOf\((\d+)\)/.exec(fs.readFileSync(path.join(root, "tests", f), "utf8"))?.[1]));
  assert.deepEqual(shares.sort(), Array.from({ length: SHARES }, (_, i) => i + 1), "one file a share");
  for (const share of shares) assert.equal(hoursOf(share)[0], BASE);
  const others = shares.flatMap((share) => hoursOf(share).slice(1));
  assert.deepEqual([BASE, ...others].sort(), [...new Set(["18:40", "18:51", "20:10", ...scheduleHours()])].sort(), "every hour, and only the base more than once");
});
