// Runs the tests scripts/test-select.mjs chose (#568), one suite at a time:
//   node scripts/run-selected.mjs --suite unit <selection.json>   the chosen unit tests, as npm test runs them
//   node scripts/run-selected.mjs --suite e2e <selection.json> [--shard=<part>/<total>]
//                                                                 the chosen E2E specs, through playwright test; with
//                                                                 --shard, that part of them (CI's 3 parts, #644)
// With every suite (selection.all) it runs npm test's own commands (read from package.json: the parallel run, then the
// render tests alone after it) and playwright test whole. A chosen render test (`npm test`'s second run) still runs
// alone after the parallel run. With FM_JUNIT_DIR set, the suites also write JUnit reports there (scripts/nightly-issue.mjs
// reads them). A suite with nothing chosen runs nothing and passes, saying so; so does a part Playwright gives no test,
// which happens when few specs are chosen (it splits by their tests, so any part may be the empty one, not only the last).
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// npm test's two runs: `node --test --test-concurrency=N "<glob>" && node --test --test-concurrency=1 <files…>`.
export function unitRuns(testScript) {
  const [parallel, alone, ...rest] = testScript.split("&&").map((s) => s.trim());
  const p = /^node --test --test-concurrency=(\d+) "([^"]+)"$/.exec(parallel ?? "");
  // The files are checked one by one: a pattern over the whole list backtracks (CodeQL's js/redos).
  const a = /^node --test --test-concurrency=1 (.+)$/.exec(alone ?? "");
  const files = a ? a[1].split(/\s+/) : [];
  if (!p || !files.length || !files.every((f) => /[^.]\.test\.\w+$/.test(f)) || rest.length) throw new Error(`npm test's script is not the two runs this script knows: ${testScript}`);
  return { concurrency: Number(p[1]), glob: p[2], alone: files };
}

// The node commands (argument lists) that run the chosen unit tests.
export function unitCommands(selection, testScript, junitDir) {
  const runs = unitRuns(testScript);
  const reporters = (name) =>
    junitDir ? ["--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=junit", `--test-reporter-destination=${path.join(junitDir, name)}`] : [];
  const parallel = selection.all ? [runs.glob] : selection.unit.filter((t) => !runs.alone.includes(t));
  const alone = selection.all ? runs.alone : runs.alone.filter((t) => selection.unit.includes(t));
  const commands = [];
  if (parallel.length) commands.push(["--test", `--test-concurrency=${runs.concurrency}`, ...reporters("unit.xml"), ...parallel]);
  if (alone.length) commands.push(["--test", "--test-concurrency=1", ...reporters("unit-alone.xml"), ...alone]);
  return commands;
}

// playwright test's arguments: every spec, or the chosen ones, and the part of them to run when one is given.
export function e2eArgs(selection, shard) {
  const part = [];
  if (shard !== undefined) {
    const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
    if (!m || Number(m[1]) > Number(m[2])) throw new Error(`--shard=${shard} is not a part of the suite, as 2/3`);
    part.push(`--shard=${shard}`);
  }
  if (selection.all) return ["test", ...part];
  return selection.e2e.length ? ["test", ...selection.e2e, ...part] : null;
}

// Whether playwright test --list counted no test.
export const listedNone = (out) => /^Total: 0 tests in 0 files$/m.test(out);

function exec(command, args) {
  console.log(`$ ${[path.basename(command), ...args].join(" ")}`);
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: "inherit" });
    child.on("error", (err) => { console.error(err.message); resolve(1); });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

async function main(argv) {
  const suite = argv[argv.indexOf("--suite") + 1];
  const shard = argv.find((a) => a.startsWith("--shard="))?.slice("--shard=".length);
  const [file, ...rest] = argv.filter((a, i) => a !== "--suite" && argv[i - 1] !== "--suite" && !a.startsWith("--shard="));
  if (!["unit", "e2e"].includes(suite) || !file || rest.length || (suite === "unit" && shard !== undefined)) {
    throw new Error("usage: run-selected.mjs --suite unit <selection.json> | --suite e2e <selection.json> [--shard=<part>/<total>]");
  }
  const selection = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof selection.all !== "boolean" || !Array.isArray(selection.unit) || !Array.isArray(selection.e2e)) throw new Error(`${file} is not a selection`);
  const junitDir = process.env.FM_JUNIT_DIR ? path.resolve(process.env.FM_JUNIT_DIR) : "";
  if (junitDir) fs.mkdirSync(junitDir, { recursive: true });
  if (suite === "unit") {
    const script = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.test;
    const commands = unitCommands(selection, script, junitDir);
    if (!commands.length) { console.log("unit: no test chosen, nothing runs"); return 0; }
    for (const args of commands) {
      const code = await exec(process.execPath, args);
      if (code) return code;
    }
    return 0;
  }
  const args = e2eArgs(selection, shard);
  if (!args) { console.log("e2e: no spec chosen, nothing runs"); return 0; }
  const playwright = path.join(ROOT, "node_modules", ".bin", "playwright");
  // A chosen list's part may be empty: Playwright says which. A listing that fails is no answer, so the part runs.
  if (shard !== undefined && !selection.all) {
    const listed = spawnSync(playwright, [...args, "--list"], { cwd: ROOT, encoding: "utf8" });
    if (listed.status === 0 && listedNone(listed.stdout)) {
      console.log(`e2e: none of the ${selection.e2e.length} chosen spec(s) falls in part ${shard}, nothing runs`);
      return 0;
    }
  }
  return exec(playwright, args);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => { console.error(`run-selected: ${err.message}`); process.exit(1); },
  );
}
