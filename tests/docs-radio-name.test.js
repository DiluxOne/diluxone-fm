const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// #446: the radio is DiloFM (#421); "DiluxOne FM" survives in docs/ only as history.
const OLD = "DiluxOne FM";
const HISTORY = "formerly DiluxOne FM";

const walk = (dir) =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return walk(rel);
    return /\.(md|json)$/.test(e.name) ? [rel] : [];
  });

test("no file under docs/ names the radio DiluxOne FM", () => {
  const found = [];
  for (const f of walk("docs")) {
    read(f)
      .split("\n")
      .forEach((line, i) => {
        if (line.split(HISTORY).join("").includes(OLD)) found.push(`${f}:${i + 1}`);
      });
  }
  assert.deepEqual(found, []);
});
