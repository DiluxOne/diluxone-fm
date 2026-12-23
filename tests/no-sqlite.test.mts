// C6 (#594): no file imports better-sqlite3 or opens a .db file. The one module that opens one is the one-off move of
// the old SQLite records (controller/sqlite-import.ts, through Node's own node:sqlite, read-only), with its script and
// its test; the archive only names the old file to leave it out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const SCANNED = ["controller", "scripts", "simulator", "tests", "e2e"];
const SOURCE = /\.(ts|mts|mjs|js|cjs)$/;
// The move from SQLite and its test: the only ones that open a .db file.
const MOVE = new Set(["controller/sqlite-import.ts", "scripts/data-migrate-sqlite.mjs", "tests/helpers/old-sqlite.mts", "tests/data-migrate-sqlite.test.mts"]);
// They name the old file only to leave it out of an archive (and check that they do).
const NAMES_ONLY = new Set(["controller/data-archive.ts", "tests/data-archive.test.mts", "tests/no-sqlite.test.mts"]);

function files(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "fixtures" ? [] : files(rel);
    return SOURCE.test(e.name) ? [rel] : [];
  });
}
const sources = SCANNED.flatMap(files);

test("better-sqlite3 is gone: not a dependency, not in the lockfile, imported nowhere", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal({ ...pkg.dependencies, ...pkg.devDependencies }["better-sqlite3"], undefined);
  assert.ok(!fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8").includes('"node_modules/better-sqlite3"'));
  const importing = sources.filter((f) => /(from\s+|require\(\s*|import\(\s*)["']better-sqlite3["']/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(importing, []);
  assert.ok(!fs.readFileSync(path.join(ROOT, "Makefile"), "utf8").includes("better-sqlite3"));
});

test("only the move from SQLite opens a .db file (node:sqlite, read-only)", () => {
  const opening = sources.filter((f) => !MOVE.has(f) && /["']node:sqlite["']|new\s+DatabaseSync\s*\(/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(opening, []);
  const naming = sources.filter((f) => !MOVE.has(f) && !NAMES_ONLY.has(f) && /["'`][^"'`\s]*\.db["'`]/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(naming, [], "a .db path outside the move");
  assert.match(fs.readFileSync(path.join(ROOT, "controller/sqlite-import.ts"), "utf8"), /new DatabaseSync\(file, \{ readOnly: true \}\)/);
});
