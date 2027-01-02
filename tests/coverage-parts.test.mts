// The coverage report merges the raw coverage of every part of the unit tests, and refuses to report when one is
// missing (#695): downloading the parts' artifacts says nothing about one that is not there, and its files would only
// count as less covered.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "unit-tests.mjs");

// Without the outer runner's own context, and with its coverage emptied: left out, Node would pass it on to the child.
function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
  return { ...rest, NODE_V8_COVERAGE: "", ...extra };
}

// A repository of its own with one source, two tests that each call one of its two functions, and no target.
function repo(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "coverage-parts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  for (const f of fs.readdirSync(path.join(ROOT, "scripts")).filter((n) => ["unit-tests.mjs", "slowest-files.mjs", "coverage-report.mjs", "changed-coverage.mjs"].includes(n))) {
    write(`scripts/${f}`, fs.readFileSync(path.join(ROOT, "scripts", f), "utf8"));
  }
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
  write("coverage.config.json", JSON.stringify({ include: ["scene/**/*.js"], exclude: [], target: { lines: 0, branches: 0 }, enforce: true }));
  write("scene/two.js", "exports.one = () => {\n  return 1;\n};\nexports.two = () => {\n  return 2;\n};\n");
  for (const name of ["one", "two"]) {
    write(`tests/${name}.test.js`, `require("node:test")("${name}", () => {\n  require("../scene/two.js").${name}();\n});\n`);
  }
  const node = (script: string, args: string[] = [], extra = {}) => {
    const r = spawnSync(process.execPath, [path.join(dir, "scripts", script), ...args], { cwd: dir, env: env(extra), encoding: "utf8", timeout: 50_000 });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  return {
    dir,
    unit: (...args: string[]) => node("unit-tests.mjs", args, { NODE_V8_COVERAGE: "coverage/raw/node" }),
    report: () => node("coverage-report.mjs"),
    parts: path.join(dir, "coverage/raw/parts"),
    lines: () => JSON.parse(fs.readFileSync(path.join(dir, "coverage/summary.json"), "utf8")).totals.lines as number,
  };
}

test("C4: every part leaves its marker, whether its tests pass, fail or are none, and npm test leaves 1 of 1", (t) => {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs runs the unit tests in parts");
  const r = repo(t);
  assert.equal(r.unit("--part=1/3").status, 0);
  fs.writeFileSync(path.join(r.dir, "tests/two.test.js"), 'require("node:test")("two", () => { throw new Error("no"); });\n');
  assert.equal(r.unit("--part=2/3").status, 1, "the second part's test fails");
  assert.equal(r.unit("--part=3/3").status, 0, "the third part has no file");
  assert.deepEqual(fs.readdirSync(r.parts).sort(), ["unit-1-of-3.json", "unit-2-of-3.json", "unit-3-of-3.json"]);
  fs.rmSync(path.join(r.dir, "coverage"), { recursive: true });
  r.unit();
  assert.deepEqual(fs.readdirSync(r.parts), ["unit-1-of-1.json"]);
});

test("C4: with every part there, the report merges them: what only one of them covers counts", (t) => {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs runs the unit tests in parts");
  const r = repo(t);
  assert.equal(r.unit("--part=1/2").status, 0);
  // The first part's own coverage, reported as if it were the whole suite: a function is not covered. The report empties
  // its folder, so the raw coverage is kept apart meanwhile.
  const kept = path.join(r.dir, "kept");
  fs.cpSync(path.join(r.dir, "coverage"), kept, { recursive: true });
  fs.renameSync(path.join(r.parts, "unit-1-of-2.json"), path.join(r.parts, "unit-1-of-1.json"));
  const alone = r.report();
  assert.equal(alone.status, 0, alone.out);
  assert.ok(r.lines() < 100, `one part alone covers ${r.lines()}%`);
  fs.rmSync(path.join(r.dir, "coverage"), { recursive: true });
  fs.renameSync(kept, path.join(r.dir, "coverage"));
  assert.equal(r.unit("--part=2/2").status, 0);
  const merged = r.report();
  assert.equal(merged.status, 0, merged.out);
  assert.equal(r.lines(), 100, "both parts together cover every line");
});

test("C4: with a part missing, or none there, the report fails and names what is missing", (t) => {
  const r = repo(t);
  fs.mkdirSync(r.parts, { recursive: true });
  const check = (markers: string[], said: RegExp) => {
    for (const f of fs.readdirSync(r.parts)) fs.rmSync(path.join(r.parts, f));
    for (const m of markers) fs.writeFileSync(path.join(r.parts, m), "{}\n");
    const { status, out } = r.report();
    assert.equal(status, 1, `${markers.join(", ") || "no marker"}: exit ${status}\n${out}`);
    assert.match(out, said);
    assert.ok(!fs.existsSync(path.join(r.dir, "coverage/summary.json")), "nothing is reported");
  };
  check(["unit-1-of-4.json", "unit-2-of-4.json", "unit-4-of-4.json"], /part 3 of 4 of the unit tests/);
  check(["unit-2-of-4.json"], /parts 1, 3, 4 of 4 of the unit tests/);
  check([], /no part of the unit tests/);
  check(["unit-1-of-2.json", "unit-2-of-2.json", "unit-1-of-3.json"], /parts of different totals: unit-1-of-2, unit-1-of-3, unit-2-of-2/);
  check(["unit-1-of-1.json", "unit-2-of-1.json"], /unit-2-of-1/);
  fs.rmSync(r.parts, { recursive: true });
  const { status, out } = r.report();
  assert.equal(status, 1, out);
  assert.match(out, /no part of the unit tests/);
});
