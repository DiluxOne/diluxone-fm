// One data volume (#504): every persistent file is joined from FM_DATA_DIR, which only controller/paths.ts reads, and
// no module in controller/ or scene/ names the VM's own data folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { dataDir, runDir } from "../controller/paths.ts";
import { libraryDir } from "../controller/library.ts";

const ROOT = path.join(import.meta.dirname, "..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "vendor" || entry.name === "samples" || entry.name === "fonts") continue;
      out.push(...sources(rel));
    } else if (/\.(ts|mts|js|mjs|cjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const files = [...sources("controller"), ...sources("scene")];

test("no module in controller/ or scene/ names /var/lib/diluxone", () => {
  assert.ok(files.length > 20, "the scan found the sources");
  const named = files.filter((f) => fs.readFileSync(path.join(ROOT, f), "utf8").includes("/var/lib/diluxone"));
  assert.deepEqual(named, []);
});

test("only controller/paths.ts reads FM_DATA_DIR or FM_RUN_DIR from the environment", () => {
  const read = /\.\s*FM_(DATA|RUN)_DIR\b|\[\s*["'`]FM_(DATA|RUN)_DIR["'`]\s*\]|\{[^}]*\bFM_(DATA|RUN)_DIR\b[^}]*\}\s*=\s*(process\.)?env/;
  const readers = files.filter((f) => f !== path.join("controller", "paths.ts") && read.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(readers, []);
});

test("dataDir follows FM_DATA_DIR, else each entry point's development default", () => {
  assert.equal(dataDir({ FM_DATA_DIR: "/mnt/volume" }, "/repo/data"), "/mnt/volume");
  assert.equal(dataDir({}, "/repo/data"), "/repo/data");
  assert.equal(dataDir({ FM_DATA_DIR: "" }, "/repo/data/dev"), "/repo/data/dev");
});

test("libraryDir is the library folder of the data volume", () => {
  assert.equal(libraryDir({ FM_DATA_DIR: "/mnt/volume" }), path.join("/mnt/volume", "library"));
  assert.equal(libraryDir({}, "/repo"), path.join("/repo", "data", "dev", "library"));
});

test("runDir follows FM_RUN_DIR, /run/diluxone by default", () => {
  assert.equal(runDir({ FM_RUN_DIR: "/tmp/run" }), "/tmp/run");
  assert.equal(runDir({}), "/run/diluxone");
});

test("every entry point joins its persistent files from dataDir", () => {
  for (const f of ["controller/data-dir.ts", "controller/bench.ts", "controller/eval-understanding.ts"]) {
    assert.match(fs.readFileSync(path.join(ROOT, f), "utf8"), /import \{[^}]*\bdataDir\b[^}]*\} from "\.\/paths\.ts"/, `${f} resolves its data folder through paths.ts`);
  }
  for (const f of ["controller/control.ts", "controller/simulate.ts"]) {
    assert.match(fs.readFileSync(path.join(ROOT, f), "utf8"), /startDataDir\(env, /, `${f} resolves and checks its data folder`);
  }
});
