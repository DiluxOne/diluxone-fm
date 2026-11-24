// The vendored browser libraries: each file in scene/vendor/ has a `.sha256` next to it (written by
// scripts/vendor.js), and Tone.js is the locked package's own build, so an edited copy fails here (audit F-14).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "scene", "vendor");

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test("every vendored file has a checksum next to it", () => {
  const names = fs.readdirSync(DIR);
  for (const name of names.filter((n) => !n.endsWith(".sha256"))) {
    assert.ok(names.includes(`${name}.sha256`), `scene/vendor/${name} has no scene/vendor/${name}.sha256`);
  }
});

test("every vendored file hashes to its checksum", () => {
  const sums = fs.readdirSync(DIR).filter((n) => n.endsWith(".sha256"));
  assert.ok(sums.length > 0, "scene/vendor/ has no checksums");
  for (const sum of sums) {
    const match = /^([0-9a-f]{64}) {2}(\S+)\n$/.exec(fs.readFileSync(path.join(DIR, sum), "utf8"));
    assert.ok(match, `scene/vendor/${sum} is not in sha256sum format`);
    const [, hex, name] = match;
    assert.equal(`${name}.sha256`, sum, `scene/vendor/${sum} names another file (${name})`);
    const file = path.join(DIR, name);
    assert.ok(fs.existsSync(file), `scene/vendor/${name} is missing`);
    assert.equal(sha256(file), hex, `scene/vendor/${name} does not match scene/vendor/${sum}`);
  }
});

test("scene/vendor/Tone.js is the locked tone package's build", () => {
  const locked = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")).packages["node_modules/tone"];
  const installed = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", "tone", "package.json"), "utf8"));
  assert.equal(installed.version, locked.version, "node_modules/tone is not the locked version");
  assert.ok(
    fs.readFileSync(path.join(DIR, "Tone.js")).equals(fs.readFileSync(path.join(ROOT, "node_modules", "tone", "build", "Tone.js"))),
    "scene/vendor/Tone.js differs from node_modules/tone/build/Tone.js",
  );
});

// The page's load has no 404 (#347): the source map Tone.js names is vendored next to it, the package's own.
test("scene/vendor/Tone.js.map is the locked tone package's source map", () => {
  assert.ok(
    fs.readFileSync(path.join(DIR, "Tone.js.map")).equals(fs.readFileSync(path.join(ROOT, "node_modules", "tone", "build", "Tone.js.map"))),
    "scene/vendor/Tone.js.map differs from node_modules/tone/build/Tone.js.map",
  );
});
