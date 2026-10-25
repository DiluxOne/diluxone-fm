// The license record of the samples: every audio file shipped is in INVENTORY.json, CC0, with its source and
// checksum. It is the evidence against a false copyright claim, so it must never drift from the files.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const DIR = path.join(__dirname, "..", "scene", "samples");
const inventory = JSON.parse(fs.readFileSync(path.join(DIR, "INVENTORY.json"), "utf8"));
const NOT_AUDIO = new Set(["INVENTORY.json", "LICENSES.md", "samples.js"]);
const SOURCE = /^https:\/\/github\.com\/sgossner\/(VSCO-2-CE|VCSL)\/blob\/[0-9a-f]{40}\//;

function shipped(dir = DIR, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.isDirectory()) return shipped(path.join(dir, d.name), rel);
    return NOT_AUDIO.has(rel) ? [] : [rel];
  });
}

test("every file in scene/samples is in the inventory, and nothing else", () => {
  const listed = inventory.files.map((f) => f.file).sort();
  assert.deepEqual(listed, shipped().sort());
  assert.equal(new Set(listed).size, listed.length, "no duplicates");
});

test("every sample is CC0, from a pinned Versilian source, with matching checksums", () => {
  assert.equal(inventory.license.id, "CC0-1.0");
  for (const lib of inventory.libraries) {
    assert.equal(lib.license, "CC0-1.0", lib.name);
    assert.match(lib.commit, /^[0-9a-f]{40}$/, lib.name);
  }
  for (const f of inventory.files) {
    assert.equal(f.license, "CC0-1.0", f.file);
    assert.match(f.source.url, SOURCE, f.file);
    assert.match(f.source.sha256, /^[0-9a-f]{64}$/, f.file);
    assert.ok(f.author && f.author.includes("Versilian"), f.file);
    const bytes = fs.readFileSync(path.join(DIR, f.file));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), f.sha256, `${f.file} changed: rebuild with node scripts/build-samples.js`);
    assert.equal(bytes.length, f.bytes, f.file);
  }
});

test("everything the scene loads is in the inventory", () => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "samples.js"), "utf8"), sandbox);
  const map = sandbox.FM.samples;
  const loaded = [...Object.values(map.pitched).flatMap((notes) => Object.values(notes)), ...Object.values(map.hits)];
  const listed = new Set(inventory.files.map((f) => f.file));
  for (const file of loaded) assert.ok(listed.has(file), file);
});
