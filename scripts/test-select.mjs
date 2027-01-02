// Chooses the tests a change runs (#568): the unit tests and E2E specs test-map.json maps its paths to, plus the smoke
// set, or every suite when a path is not in the map or decides what runs. One selector for `make pre-pr`, the pull
// request and the merge queue: they differ only in the base of the diff.
//
//   node scripts/test-select.mjs --merge-base <rev> [--worktree] [--out <file>]   the change since the merge base with <rev>
//   node scripts/test-select.mjs --base <rev> [--out <file>]                      the change since <rev> (the merge queue)
//   node scripts/test-select.mjs --everything [--out <file>]                      every suite (the run on main, by hand)
//   node scripts/test-select.mjs --outputs <selection.json>                       unit=…, e2e=…, all=… for $GITHUB_OUTPUT
//
// Paths are read from git through execFile (argument arrays, never a shell), and only ever leave this script inside
// the written selection.json. A git failure, a missing base or an invalid map exits non-zero, so the `test` check fails.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);

// The paths that decide what runs: a change to one of them runs every suite, so a change cannot skip its own tests.
export const DECIDES = [
  "test-map.json",
  "scripts/test-select.mjs",
  "scripts/build-test-map.mjs",
  "scripts/run-selected.mjs",
  "scripts/unit-tests.mjs",
  "scripts/ci-verdict.mjs",
  "scripts/coverage-report.mjs",
  "scripts/changed-coverage.mjs",
  "coverage.config.json",
  "package.json",
  "package-lock.json",
  "playwright.config.ts",
  ".github/workflows/ci.yml",
  "Makefile",
];

export const UNIT_TEST = /^tests\/(.+\/)?[^/]+\.test\.(js|cjs|mjs|mts|ts)$/;
export const E2E_SPEC = /^e2e\/(.+\/)?[^/]+\.spec\.ts$/;

// Documentation: every *.md but the prompts, which are what Claude reads.
export const isDoc = (f) => f.endsWith(".md") && !f.startsWith("prompts/");

// "controller/**/*.ts", "scene/samples/**", "e2e/*.{json,md}" → a regexp over repo-relative paths.
export function globRegExp(glob) {
  return new RegExp(`^${globBody(glob)}$`);
}

function globBody(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") { out += "(?:.*/)?"; i += 2; } else { out += ".*"; i += 1; }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end < 0) throw new Error(`unclosed { in ${glob}`);
      out += `(?:${glob.slice(i + 1, end).split(",").map(globBody).join("|")})`;
      i = end;
    } else out += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return out;
}

// What makes a map unusable: not the expected shape, a test named that is not a test file, an empty entry with no why.
export function mapProblems(map) {
  const problems = [];
  if (!map || typeof map !== "object" || !Array.isArray(map.entries)) return ["the map has no entries"];
  if (!map.smoke || !Array.isArray(map.smoke.unit) || !Array.isArray(map.smoke.e2e)) problems.push("the map has no smoke set");
  const isList = (l) => Array.isArray(l) && l.every((t) => typeof t === "string");
  for (const e of map.entries) {
    if (!e || typeof e.glob !== "string" || !e.glob) { problems.push(`an entry has no glob: ${JSON.stringify(e)}`); continue; }
    if (!isList(e.unit) || !isList(e.e2e)) { problems.push(`${e.glob}: unit and e2e must be lists of paths`); continue; }
    try { globRegExp(e.glob); } catch (err) { problems.push(`${e.glob}: ${err.message}`); }
    for (const t of e.unit) if (!UNIT_TEST.test(t)) problems.push(`${e.glob}: ${t} is not a unit test file`);
    for (const t of e.e2e) if (!E2E_SPEC.test(t)) problems.push(`${e.glob}: ${t} is not an E2E spec`);
    if (!e.unit.length && !e.e2e.length && !/\.md$/.test(e.glob) && !(typeof e.why === "string" && e.why.trim())) {
      problems.push(`${e.glob}: an entry with no test says why`);
    }
  }
  for (const t of map.smoke?.unit ?? []) if (!UNIT_TEST.test(t)) problems.push(`smoke: ${t} is not a unit test file`);
  for (const t of map.smoke?.e2e ?? []) if (!E2E_SPEC.test(t)) problems.push(`smoke: ${t} is not an E2E spec`);
  return problems;
}

// The tests a list of changed paths runs. Pure: the map is given, nothing is read.
//   all       every suite runs (a path the map does not have, or one that decides what runs)
//   unmapped  the paths that made it run everything, each with its reason
//   unit, e2e the chosen test files, sorted (every suite's when all)
//   why       each chosen test → the changed paths that chose it ("smoke" for the smoke set)
export function selectTests(changedPaths, map, { exists = () => true } = {}) {
  const problems = mapProblems(map);
  if (problems.length) throw new Error(`invalid test map: ${problems.join("; ")}`);
  const entries = map.entries.map((e) => ({ ...e, re: globRegExp(e.glob) }));
  const named = new Set([...map.entries, map.smoke].flatMap((e) => [...e.unit, ...e.e2e]));
  const unmapped = [];
  const why = new Map();
  let smoke = false;
  const choose = (test, by) => {
    if (!why.has(test)) why.set(test, new Set());
    why.get(test).add(by);
  };
  for (const p of [...new Set(changedPaths)].sort()) {
    if (typeof p !== "string" || !p || /[\n\r]/.test(p)) throw new Error(`a changed path cannot be read: ${JSON.stringify(p)}`);
    if (DECIDES.includes(p)) { unmapped.push({ path: p, reason: "it decides what runs" }); continue; }
    if (UNIT_TEST.test(p) || E2E_SPEC.test(p)) {
      // A test file maps to itself. A deleted one cannot run: the smoke set does, or every suite while the map names it.
      if (exists(p)) choose(p, p);
      else if (named.has(p)) unmapped.push({ path: p, reason: "a deleted test the map still names" });
      smoke = true;
      continue;
    }
    const hits = entries.filter((e) => e.re.test(p));
    if (!hits.length) { unmapped.push({ path: p, reason: "not in the map" }); continue; }
    for (const e of hits) for (const t of [...e.unit, ...e.e2e]) choose(t, p);
    // The smoke set comes with any code; documentation alone runs only the tests that read it, if any does.
    if (!isDoc(p)) smoke = true;
  }
  if (unmapped.length) return { all: true, unmapped, unit: [], e2e: [], why: {} };
  if (smoke) for (const t of [...map.smoke.unit, ...map.smoke.e2e]) choose(t, "smoke");
  const chosen = [...why.keys()].sort();
  return {
    all: false,
    unmapped,
    unit: chosen.filter((t) => UNIT_TEST.test(t)),
    e2e: chosen.filter((t) => E2E_SPEC.test(t)),
    why: Object.fromEntries(chosen.map((t) => [t, [...why.get(t)].sort()])),
  };
}

// The log's lines: every chosen test with the paths that chose it, or each path that made it run everything.
export function describeSelection(sel) {
  if (sel.all) {
    if (!sel.unmapped.length) return ["every suite: the whole regression was asked for"];
    return sel.unmapped.map((u) => `unmapped: ${u.path} → every suite (${u.reason})`);
  }
  if (!sel.unit.length && !sel.e2e.length) return ["no test chosen: the change touches only documentation no test reads"];
  const lines = [];
  for (const [suite, list] of [["unit", sel.unit], ["e2e", sel.e2e]]) {
    lines.push(`${suite}: ${list.length ? `${list.length} chosen` : "none chosen"}`);
    for (const t of list) lines.push(`  ${t} ← ${sel.why[t].join(", ")}`);
  }
  return lines;
}

async function git(cwd, args) {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

// NUL-separated output → paths; a rename or a copy gives both its paths.
function nameStatusPaths(out) {
  const parts = out.split("\0").filter((s) => s !== "");
  const paths = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    const n = /^[RC]/.test(status) ? 2 : 1;
    for (let k = 0; k < n && i < parts.length; k++) paths.push(parts[i++]);
  }
  return paths;
}

// The changed lines (added or modified, in the new file) of a unified diff with no context.
export function parseChangedLines(diff) {
  const lines = {};
  let file = null;
  let body = 0; // the hunk's lines still to come: they are content, whatever they look like
  for (const line of diff.split("\n")) {
    if (body > 0) {
      if (!line.startsWith("\\")) body--;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const name = line.slice(4).replace(/\t$/, ""); // git ends a name that holds a space with a tab
      file = name === "/dev/null" ? null : name.replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      const start = Number(hunk[2]);
      const count = Number(hunk[3] ?? 1);
      body = Number(hunk[1] ?? 1) + count;
      if (file && count) (lines[file] ??= []).push(...Array.from({ length: count }, (_, k) => start + k));
    }
  }
  return lines;
}

// The changed paths and lines since base: committed, and with worktree also staged, unstaged and untracked.
export async function changeSince(cwd, base, { worktree = false } = {}) {
  const range = worktree ? [base] : [base, "HEAD"];
  const names = await git(cwd, ["diff", "--name-status", "-z", "-M", ...range, "--"]);
  const paths = nameStatusPaths(names);
  const diff = await git(cwd, ["-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-M", ...range, "--"]);
  const changedLines = parseChangedLines(diff);
  if (worktree) {
    const untracked = (await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
    for (const p of untracked) {
      paths.push(p);
      const text = fs.readFileSync(path.join(cwd, p), "utf8");
      const count = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
      changedLines[p] = Array.from({ length: count }, (_, k) => k + 1);
    }
  }
  return { paths: [...new Set(paths)].sort(), changedLines };
}

function parseArgs(argv) {
  const args = { worktree: false, everything: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--worktree") args.worktree = true;
    else if (a === "--everything") args.everything = true;
    else if (["--base", "--merge-base", "--out", "--map", "--outputs"].includes(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      args[a.slice(2).replace("-b", "B")] = argv[++i];
    } else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

// The selection's values for $GITHUB_OUTPUT: only true or false, never a path.
export function outputs(selection) {
  const want = selection.all ? { unit: true, e2e: true } : { unit: selection.unit.length > 0, e2e: selection.e2e.length > 0 };
  return `unit=${want.unit}\ne2e=${want.e2e}\nall=${Boolean(selection.all)}\n`;
}

export async function main(argv, { cwd = process.cwd(), log = console.log } = {}) {
  const args = parseArgs(argv);
  if (args.outputs) return outputs(JSON.parse(fs.readFileSync(args.outputs, "utf8")));
  const root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  const mapFile = args.map ?? path.join(root, "test-map.json");
  const map = JSON.parse(fs.readFileSync(mapFile, "utf8"));
  const head = (await git(root, ["rev-parse", "HEAD"])).trim();
  let selection;
  if (args.everything) {
    selection = { all: true, unmapped: [], unit: [], e2e: [], why: {}, base: null, worktree: false, changedLines: {} };
    const problems = mapProblems(map);
    if (problems.length) throw new Error(`invalid test map: ${problems.join("; ")}`);
  } else {
    if (!args.base && !args.mergeBase) throw new Error("no base: give --base <rev>, --merge-base <rev> or --everything");
    let base;
    try {
      base = args.base
        ? (await git(root, ["rev-parse", "--verify", `${args.base}^{commit}`])).trim()
        : (await git(root, ["merge-base", args.mergeBase, "HEAD"])).trim();
    } catch (err) {
      throw new Error(`the base ${args.base ?? `merge-base with ${args.mergeBase}`} cannot be read: ${String(err.stderr || err.message).trim()}`);
    }
    const change = await changeSince(root, base, { worktree: args.worktree });
    const sel = selectTests(change.paths, map, { exists: (p) => fs.existsSync(path.join(root, p)) });
    selection = { ...sel, base, worktree: args.worktree, paths: change.paths, changedLines: change.changedLines };
    log(`base ${base}${args.worktree ? " (with the working tree)" : ""}, ${change.paths.length} changed path(s)`);
  }
  selection.head = head;
  for (const line of describeSelection(selection)) log(line);
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(cwd, args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(cwd, args.out), `${JSON.stringify(selection, null, 2)}\n`);
  }
  return selection;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (result) => { if (typeof result === "string") process.stdout.write(result); },
    (err) => { console.error(`test selection failed: ${err.message}`); process.exit(1); },
  );
}
