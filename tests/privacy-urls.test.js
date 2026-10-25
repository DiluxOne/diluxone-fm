const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// #148: the privacy policy is published at these two URLs.
const ES = "https://diluxone.com/es/radio/privacidad/";
const EN = "https://diluxone.com/fm/privacy/";

test("privacy policy docs and the YouTube description use the published URLs", () => {
  for (const f of ["docs/privacy-policy.es.md", "docs/privacy-policy.en.md", "docs/youtube-description.es.md"]) {
    const text = read(f);
    assert.ok(text.includes(ES), `${f} links ${ES}`);
  }
  assert.ok(read("docs/privacy-policy.en.md").includes(EN));
  assert.ok(read("docs/youtube-description.es.md").includes(EN));
});

test("no legacy privacy URL is left in the repo", () => {
  const walk = (dir) =>
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) return ["node_modules", ".git", ".claude", "samples"].includes(e.name) ? [] : walk(rel);
      return /\.(md|js|ts|mts|html|json)$/.test(e.name) ? [rel] : [];
    });
  for (const f of [...walk("docs"), ...walk("scene"), ...walk("controller")]) {
    const text = read(f);
    assert.ok(!text.includes("/es/fm/privacidad") && !text.includes("diluxone.com/es/fm"), `${f} has a legacy URL`);
  }
});
