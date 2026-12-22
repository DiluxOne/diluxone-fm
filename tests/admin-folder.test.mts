// The control center's page lives in admin/ (#592), the name of what it is: Administración and Laboratorio. The
// old folder is gone, and no tracked file names its path. The needle is built by concatenation so this file never
// matches itself.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const OLD = "simul" + "ator/";

test("C1: the page is in admin/, the old folder is gone and no tracked file names its path", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "admin", "index.html")), "admin/index.html exists");
  assert.ok(!fs.existsSync(path.join(ROOT, OLD)), `${OLD} does not exist`);
  const source = fs.readFileSync(path.join(ROOT, "controller/control-server.ts"), "utf8");
  assert.match(source, /const PAGE_DIR = "admin";/, "the control server serves the page from admin/");

  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const offenders: string[] = [];
  for (const file of files) {
    if (file.startsWith(OLD)) offenders.push(file);
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // binary
    const text = buf.toString("utf8");
    text.split("\n").forEach((line, i) => {
      if (line.includes(OLD)) offenders.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, [], `the path ${OLD} is still named`);
});
