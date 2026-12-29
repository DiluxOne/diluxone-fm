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

// The privacy policies and the channel description name the radio as viewers see it,
// quote the bot as the chat shows it, and keep the AI disclosure.
const DISCLOSURE = {
  "docs/privacy-policy.es.md": "inteligencia artificial",
  "docs/privacy-policy.en.md": "artificial intelligence",
  "docs/youtube-description.es.md": "inteligencia artificial",
};

test("the privacy policies and the YouTube description name the radio DiloFM and disclose the AI", () => {
  for (const [f, ai] of Object.entries(DISCLOSURE)) {
    const text = read(f);
    assert.ok(text.includes("DiloFM"), `${f} names the radio DiloFM`);
    assert.ok(text.includes('"DiloFM (IA)') || text.includes('"🤖 DiloFM (IA):'), `${f} quotes the bot as DiloFM (IA)`);
    assert.ok(text.toLowerCase().includes("radio con ia"), `${f} says radio con IA`);
    assert.ok(text.includes(ai), `${f} says ${ai}`);
  }
});
