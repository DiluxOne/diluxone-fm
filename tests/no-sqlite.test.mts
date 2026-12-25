// C6 (#594): SQLite is gone from the records. No file imports better-sqlite3 and the package is not a dependency; no
// file opens a `.db` file, but the one-off move of the old SQLite records (controller/sqlite-import.ts, its script and
// its test, through Node's own node:sqlite) and the data archive, which skips an old archive's diluxone.db.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const DIRS = ["controller", "scripts", "simulator", "tests", "e2e", "scene", "site"];
const SELF = "tests/no-sqlite.test.mts";
// What may name a .db file, and why: the migrate tool and its test read the old file; the archive skips it by name;
// the storage test writes old SQLite backups (empty files, never opened) to check they rotate out.
const DB_ALLOWED = new Set(["controller/sqlite-import.ts", "scripts/data-migrate-sqlite.mjs", "tests/data-migrate-sqlite.test.mts", "controller/data-archive.ts", "tests/data-archive.test.mts", "tests/storage.test.mts", SELF]);

function files(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.name === "node_modules" || entry.name === "vendor") continue;
    if (entry.isDirectory()) out.push(...files(rel));
    else if (/\.(m?[jt]s|cjs|mts|sh)$/.test(entry.name)) out.push(rel);
  }
  return out;
}
const all = DIRS.filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap(files);

test("no file imports better-sqlite3, and it is no dependency", () => {
  const importing = all.filter((f) => f !== SELF && /["']better-sqlite3["']/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(importing, []);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.dependencies["better-sqlite3"], undefined);
  assert.equal(pkg.devDependencies["better-sqlite3"], undefined);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"), /node_modules\/better-sqlite3"/);
  for (const f of ["Makefile", "infra/provision.sh"]) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), "utf8"), /better-sqlite3/, f);
});

test("no file opens a .db file but the move of the old records and the archive that skips it", () => {
  const naming = all.filter((f) => !DB_ALLOWED.has(f) && /["'`/][\w.-]*\.db["'`]|\.db-(wal|shm)|DatabaseSync|node:sqlite/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(naming, []);
  assert.equal(fs.existsSync(path.join(ROOT, "controller/store/sqlite.ts")), false);
});

test("the records' SQL lives in controller/store/*: no other module writes a query", () => {
  const sql = all.filter((f) => f.startsWith("controller/") && !f.startsWith("controller/store/") && /\b(SELECT .* FROM|INSERT INTO|DELETE FROM|UPDATE \w+ SET)\b/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(sql.filter((f) => f !== "controller/sqlite-import.ts"), []);
});
