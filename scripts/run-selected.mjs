// Runs the tests scripts/test-select.mjs chose (#568), one suite at a time:
//   node scripts/run-selected.mjs --suite unit <selection.json> [--part=<part>/<total>]
//                                                                 the chosen unit tests, through scripts/unit-tests.mjs,
//                                                                 as npm test runs them; with --part, that part of them
//                                                                 (CI's 4 parts, #695)
//   node scripts/run-selected.mjs --suite e2e <selection.json> [--shard=<part>/<total>]
//                                                                 the chosen E2E specs, through playwright test; with
//                                                                 --shard, that part of them (CI's 3 parts, #644)
// With every suite (selection.all) it runs each one whole, as npm test and npm run e2e do. With FM_JUNIT_DIR set, the
// suites also write JUnit reports there (scripts/nightly-issue.mjs reads them). A suite with nothing chosen runs nothing
// and passes, saying so; so does a part left with no test, which happens when few are chosen (Playwright splits by the
// specs' tests, so any part may be the empty one, not only the last).
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// node's arguments for the unit tests: every one, or the chosen ones, and the part of them to run when one is given.
// scripts/unit-tests.mjs checks the part and the files, and keeps the render tests alone after the rest.
export function unitArgs(selection, part) {
  if (!selection.all && !selection.unit.length) return null;
  return ["scripts/unit-tests.mjs", ...(part === undefined ? [] : [`--part=${part}`]), ...(selection.all ? [] : selection.unit)];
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
  const option = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
  const [part, shard] = [option("part"), option("shard")];
  const [file, ...rest] = argv.filter((a, i) => a !== "--suite" && argv[i - 1] !== "--suite" && !/^--(part|shard)=/.test(a));
  if (!["unit", "e2e"].includes(suite) || !file || rest.length || (suite === "unit" ? shard : part) !== undefined) {
    throw new Error("usage: run-selected.mjs --suite unit <selection.json> [--part=<part>/<total>] | --suite e2e <selection.json> [--shard=<part>/<total>]");
  }
  const selection = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof selection.all !== "boolean" || !Array.isArray(selection.unit) || !Array.isArray(selection.e2e)) throw new Error(`${file} is not a selection`);
  const junitDir = process.env.FM_JUNIT_DIR ? path.resolve(process.env.FM_JUNIT_DIR) : "";
  if (junitDir) fs.mkdirSync(junitDir, { recursive: true });
  if (suite === "unit") {
    const args = unitArgs(selection, part);
    if (!args) { console.log("unit: no test chosen, nothing runs"); return 0; }
    return exec(process.execPath, args);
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
