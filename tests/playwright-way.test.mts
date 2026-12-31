// #602: the organisation's Test first check maps each criterion's test to a reproduction way through `test-first:` in
// .github/review-policy.yml. Only `tests/**/*.test.*` (way `node`) was declared, so a criterion whose test is a
// Playwright spec in e2e/ (AGENTS.md, #459) could never be met. The policy now declares a `playwright` way and maps
// `e2e/**/*.spec.*` to it. The file is read as text, as tests/test-first-setup.test.mts and tests/test-timeout.test.mts
// do (the repository has no YAML dependency).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const policyLines = () => fs.readFileSync(path.join(ROOT, ".github/review-policy.yml"), "utf8").split("\n");

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");
const inlineList = (s: string) => {
  const m = /^\[(.*)\]$/.exec(s.trim());
  return m ? (m[1].trim() ? m[1].split(",").map(unquote) : []) : null;
};

type Value = string | string[];

// The keys of `repro.ways.<name>`: scalars, inline lists, `- ` item lists and `|` block scalars, read up to the next
// key at the way's own indentation or less.
function way(name: string): Record<string, Value> {
  const lines = policyLines();
  const start = lines.findIndex((l, i) => {
    if (!new RegExp(`^ {4}${name}:\\s*$`).test(l)) return false;
    const ways = lines.slice(0, i).findLastIndex((p) => /^ {0,2}\S/.test(p));
    return ways >= 0 && /^ {2}ways:\s*$/.test(lines[ways]) && lines.slice(0, ways).findLast((p) => /^\S/.test(p))?.startsWith("repro:");
  });
  assert.ok(start >= 0, `review-policy.yml has no repro.ways.${name}`);
  const keys: Record<string, Value> = {};
  let current: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,4}\S/.test(line)) break;
    const key = /^ {6}([\w-]+):\s*(.*)$/.exec(line);
    if (key) {
      current = key[1];
      const rest = key[2].trim();
      keys[current] = rest === "|" || rest === "" ? (rest === "|" ? "" : []) : (inlineList(rest) ?? unquote(rest));
      continue;
    }
    if (!current) continue;
    const item = /^ {8}- (.+)$/.exec(line);
    if (item && Array.isArray(keys[current])) (keys[current] as string[]).push(unquote(item[1]));
    else if (typeof keys[current] === "string") keys[current] += `${line.trim()}\n`;
  }
  return keys;
}

// The `tests` entries (paths and way) and the `not-tests` globs of `test-first`.
function testFirst(): { tests: { paths: string[]; way: string }[]; notTests: string[] } {
  const lines = policyLines();
  const start = lines.findIndex((l) => /^test-first:\s*$/.test(l));
  assert.ok(start >= 0, "review-policy.yml has no test-first");
  const tests: { paths: string[]; way: string }[] = [];
  let notTests: string[] = [];
  let section = "";
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const top = /^ {2}([\w-]+):\s*(.*)$/.exec(line);
    if (top) {
      section = top[1];
      if (section === "not-tests") notTests = inlineList(top[2]) ?? [];
      continue;
    }
    if (section === "tests") {
      const paths = /^ {4}- paths:\s*(.+)$/.exec(line);
      if (paths) tests.push({ paths: inlineList(paths[1]) ?? [unquote(paths[1])], way: "" });
      const w = /^ {6}way:\s*(.+)$/.exec(line);
      if (w && tests.length) tests[tests.length - 1].way = unquote(w[1]);
    }
    if (section === "not-tests") {
      const item = /^ {4}- (.+)$/.exec(line);
      if (item) notTests.push(unquote(item[1]));
    }
  }
  return { tests, notTests };
}

test("C1: repro.ways.playwright declares setup, run with {test}, junit, assertion and minutes; e2e specs map to it", () => {
  const w = way("playwright");
  assert.deepEqual(w.layer, ["browser"]);
  assert.ok(Array.isArray(w.setup) && w.setup.length > 0, `the playwright way has no setup: ${JSON.stringify(w.setup)}`);
  const setup = (w.setup as string[]).join("\n");
  const node = way("node");
  assert.ok((node.setup as string[]).some((c) => /nodejs\.org/.test(c) && (w.setup as string[]).includes(c)), "the playwright way does not download the node way's Node");
  assert.match(setup, /npm ci --ignore-scripts/);
  assert.match(setup, /npm rebuild better-sqlite3/);
  assert.match(setup, /npx playwright install --with-deps chromium/);
  assert.equal(typeof w.run, "string");
  assert.match(w.run as string, /\{test\}/);
  assert.match(w.run as string, /npx playwright test \{test\} --reporter=junit/);
  assert.equal(typeof w.junit, "string");
  assert.ok((w.junit as string).length > 0, "the playwright way has no junit file");
  assert.ok(typeof w.assertion === "string" && w.assertion.length > 0, "the playwright way has no assertion");
  assert.equal(w.minutes, "20");
  assert.equal(w.example, "e2e/vote.spec.ts");
  assert.ok(fs.existsSync(path.join(ROOT, w.example as string)), "the playwright way's example does not exist");
  assert.ok(Array.isArray(w.list) && (w.list as string[]).includes("e2e/**"), `the playwright way's list: ${JSON.stringify(w.list)}`);
  assert.match(w.guide as string, /e2e\/stack\.ts/);

  const { tests } = testFirst();
  assert.ok(tests.some((t) => t.paths.includes("e2e/**/*.spec.*") && t.way === "playwright"), `test-first.tests: ${JSON.stringify(tests)}`);
  assert.ok(tests.some((t) => t.paths.includes("tests/**/*.test.*") && t.way === "node"), `test-first.tests: ${JSON.stringify(tests)}`);
});

// #641: the engine reads every reproduction setting as not valid when a way's layer is not one of its own.
test("#641 C1: the playwright way's layer is browser, one of the engine's layers", () => {
  const w = way("playwright");
  const layers = Array.isArray(w.layer) ? w.layer : [w.layer];
  assert.deepEqual(layers, ["browser"], `repro.ways.playwright.layer: ${JSON.stringify(w.layer)}`);
});

// The names of `repro.ways`: its keys at four spaces, up to the next key at the way's indentation or less.
function wayNames(): string[] {
  const lines = policyLines();
  const repro = lines.findIndex((l) => /^repro:\s*$/.test(l));
  assert.ok(repro >= 0, "review-policy.yml has no repro");
  const ways = lines.findIndex((l, i) => i > repro && /^ {2}ways:\s*$/.test(l));
  assert.ok(ways >= 0, "review-policy.yml has no repro.ways");
  const names: string[] = [];
  for (const line of lines.slice(ways + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    const name = /^ {4}([\w-]+):\s*$/.exec(line);
    if (name) names.push(name[1]);
  }
  return names;
}

// The layers the engine knows (#641).
const LAYERS = ["logic", "browser", "cli", "api", "workflow"];

test("#641 C2: every way of repro.ways declares at least one layer, each one the engine knows", () => {
  const names = wayNames();
  assert.ok(names.includes("node") && names.includes("playwright"), `repro.ways: ${JSON.stringify(names)}`);
  for (const name of names) {
    const { layer } = way(name);
    const layers = Array.isArray(layer) ? layer : layer ? [layer] : [];
    assert.ok(layers.length > 0, `repro.ways.${name} declares no layer`);
    for (const l of layers) assert.ok(LAYERS.includes(l), `repro.ways.${name}.layer: ${l} is not one of ${LAYERS.join(", ")}`);
  }
});

// The command the check runs for one spec: the way's `run` with `{test}` replaced, split into its environment, the
// program and its arguments (no quoting beyond the PATH assignment's double quotes).
function command(run: string, spec: string) {
  const words = run.replaceAll("{test}", spec).match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  const env: Record<string, string> = {};
  while (words.length && /^[A-Z_][A-Z0-9_]*=/.test(words[0])) {
    const [k, ...v] = words.shift()!.split("=");
    env[k] = v.join("=").replace(/^"|"$/g, "");
  }
  return { env, argv: words };
}

test("C2: the playwright way's run, for one spec, runs that spec alone with the JUnit reporter into its junit file", () => {
  const w = way("playwright");
  const spec = w.example as string;
  assert.ok(fs.existsSync(path.join(ROOT, spec)), `${spec} does not exist`);
  const { env, argv } = command(w.run as string, spec);
  assert.deepEqual(argv, ["npx", "playwright", "test", spec, "--reporter=junit"]);
  assert.equal(env.PLAYWRIGHT_JUNIT_OUTPUT_NAME, w.junit, "the JUnit report is not written to the way's junit file");
  assert.match(w.junit as string, /^build\//, "the JUnit report is not under build/, where the way's setup and verdict live (Playwright's own test-results/ is not read)");
  assert.equal(env.PATH, "$PWD/build/node/bin:$PATH", "the run does not use the Node its setup downloads");
  for (const step of w.setup as string[]) {
    if (/\bnpm|\bnpx/.test(step)) assert.match(step, /^PATH="\$PWD\/build\/node\/bin:\$PATH" /, `a setup step does not use the downloaded Node: ${step}`);
  }
  // The repository's playwright.config.ts finds the spec: its testDir holds it, and it boots its own stack.
  assert.match(fs.readFileSync(path.join(ROOT, "playwright.config.ts"), "utf8"), /testDir:\s*"e2e"/);
  assert.match(fs.readFileSync(path.join(ROOT, spec), "utf8"), /from "\.\/stack"/);
  // The assertion matches Playwright's expect failure, and not node:assert's.
  const assertion = new RegExp(w.assertion as string);
  assert.match('Error: expect(locator).toHaveText(expected) failed', assertion);
  assert.match("Error: expect(received).toBe(expected) // Object.is equality", assertion);
  assert.doesNotMatch("AssertionError [ERR_ASSERTION]: Expected values to be strictly equal", assertion);
});

// Every file under e2e/, relative to the repository.
function e2eFiles(dir = "e2e"): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => {
    const rel = `${dir}/${d.name}`;
    return d.isDirectory() ? e2eFiles(rel) : [rel];
  });
}

test("C3: the e2e code that is not a spec (fixtures, stack, helpers, fake brain) is in test-first.not-tests", () => {
  const { notTests } = testFirst();
  const inNotTests = (file: string) => notTests.some((glob) => path.matchesGlob(file, glob));
  for (const file of ["e2e/fixtures.ts", "e2e/stack.ts", "e2e/helpers/**", "e2e/bin/**"]) {
    assert.ok(notTests.includes(file), `test-first.not-tests misses ${file}: ${JSON.stringify(notTests)}`);
  }
  const files = e2eFiles();
  const specs = files.filter((f) => path.matchesGlob(f, "e2e/**/*.spec.*"));
  assert.ok(specs.includes("e2e/vote.spec.ts"), `no spec found under e2e/: ${JSON.stringify(files)}`);
  const code = files.filter((f) => !specs.includes(f) && (/\.(m|c)?[jt]s$/.test(f) || f.startsWith("e2e/bin/")));
  assert.ok(code.includes("e2e/stack.ts") && code.includes("e2e/bin/claude"), JSON.stringify(code));
  assert.deepEqual(code.filter((f) => !inNotTests(f)), [], "e2e code that is not a spec is not in test-first.not-tests");
  assert.deepEqual(specs.filter(inNotTests), [], "a spec is in test-first.not-tests");
});

// The check runs the spec as a user who may write only build/ (DiluxOne/.github scripts/repro-run.sh): Playwright's
// own output folder, test-results/ at the root, could not be made there, so every spec broke before its first test
// with EACCES. The config writes it under build/ when the checkout's root is not writable, and keeps test-results/
// (what CI uploads) everywhere else.
test("#597: Playwright's output folder goes under build/ when the checkout's root cannot be written", async () => {
  const { e2eOutputDir } = await import("../playwright.config.ts");
  assert.equal(typeof e2eOutputDir, "function", "playwright.config.ts exports no e2eOutputDir");
  assert.equal(e2eOutputDir(() => true), "test-results");
  assert.equal(e2eOutputDir(() => false), path.join("build", "test-results"));
  assert.equal(e2eOutputDir(() => { throw new Error("EACCES"); }), path.join("build", "test-results"));
});
