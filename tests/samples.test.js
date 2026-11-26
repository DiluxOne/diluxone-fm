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

test("every sample is CC0, from a library pinned to a commit, with matching checksums", () => {
  assert.equal(inventory.license.id, "CC0-1.0");
  const libraries = new Map(inventory.libraries.map((lib) => [lib.name, lib]));
  for (const lib of inventory.libraries) {
    assert.equal(lib.license, "CC0-1.0", lib.name);
    assert.match(lib.commit, /^[0-9a-f]{40}$/, lib.name);
    assert.match(lib.repo, /^https:\/\/github\.com\/(sgossner|sfzinstruments|freepats)\//, lib.name);
  }
  for (const f of inventory.files) {
    assert.equal(f.license, "CC0-1.0", f.file);
    assert.match(f.source.sha256, /^[0-9a-f]{64}$/, f.file);
    if (f.source.library !== "Freesound") {
      const lib = libraries.get(f.source.library);
      assert.ok(lib, `${f.file}: unknown library ${f.source.library}`);
      assert.ok(f.source.url.startsWith(`${lib.repo}/blob/${lib.commit}/`), f.file);
      assert.equal(f.author, lib.author, f.file);
    }
    const bytes = fs.readFileSync(path.join(DIR, f.file));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), f.sha256, `${f.file} changed: rebuild with node scripts/build-samples.js`);
    assert.equal(bytes.length, f.bytes, f.file);
  }
});

test("everything the scene loads is in the inventory", () => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "samples.js"), "utf8"), sandbox, { filename: path.join(DIR, "samples.js") });
  const map = sandbox.FM.samples;
  const loaded = [
    ...Object.values(map.pitched).flatMap((notes) => Object.values(notes)),
    ...Object.values(map.hits),
    ...Object.values(map.kits).flatMap((lanes) => Object.values(lanes).flat(2)),
    ...Object.values(map.layered).flatMap((notes) => Object.values(notes).flat(2)),
    ...Object.values(map.barks || {}).flat(),
  ];
  const listed = new Set(inventory.files.map((f) => f.file));
  for (const file of loaded) assert.ok(listed.has(file), file);
});

test("the kits and the basses have velocity layers and round robins", () => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "samples.js"), "utf8"), sandbox, { filename: path.join(DIR, "samples.js") });
  const { kits, layered } = sandbox.FM.samples;
  for (const lane of ["kick", "snare", "rim", "hat", "hatOpen", "hatPedal", "ride", "crash"]) {
    const layers = kits.studio[lane];
    assert.ok(layers.length >= 2, `studio ${lane}: velocity layers`);
    for (const row of layers) assert.ok(row.length >= 2, `studio ${lane}: round robins`);
  }
  for (const lane of ["snare", "brush", "hat", "hatPedal", "ride"]) assert.ok(kits.brushes[lane].length >= 2, `brushes ${lane}`);
  for (const name of ["upright", "electric"]) {
    const notes = Object.values(layered[name]);
    assert.ok(notes.length >= 8, `${name}: notes`);
    for (const layers of notes) for (const row of layers) assert.ok(row.length >= 2, `${name}: round robins`);
  }
  assert.ok(Object.values(layered.electric).every((layers) => layers.length === 2), "electric: soft and medium picking");
});

// The Latin instruments (#372): sampled from FreePats and VSCO (pinned to a commit like every library) and, for
// the timbales, the güira and the bombo legüero, from Freesound sounds pinned by their id.
const LATIN_PITCHED = ["accordion", "finger", "guitar", "violin", "keyboard"];
const LATIN_HITS = ["timbaleta", "timbaletaLow", "timbalRim", "guiraLong", "guiraShort", "bomboParche", "bomboAro"];

test("the Latin instruments are shipped and inventoried, each from a CC0 source pinned to a commit or a Freesound sound (C2)", () => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "samples.js"), "utf8"), sandbox, { filename: path.join(DIR, "samples.js") });
  const { pitched, hits } = sandbox.FM.samples;
  const byFile = new Map(inventory.files.map((f) => [f.file, f]));
  const libraries = new Map(inventory.libraries.map((lib) => [lib.name, lib]));
  for (const name of LATIN_PITCHED) {
    const files = Object.values(pitched[name] || {});
    assert.ok(files.length >= 5, `${name}: at least 5 notes`);
    for (const file of files) {
      const entry = byFile.get(file);
      assert.ok(entry, `${file} is in the inventory`);
      const lib = libraries.get(entry.source.library);
      assert.ok(lib && /^[0-9a-f]{40}$/.test(lib.commit) && entry.source.url.startsWith(`${lib.repo}/blob/${lib.commit}/`), `${file}: pinned to a commit`);
      assert.ok(entry.author && entry.license === "CC0-1.0", file);
    }
  }
  for (const name of LATIN_HITS) {
    const entry = byFile.get(hits[name]);
    assert.ok(entry, `${name} is shipped and in the inventory`);
    assert.equal(entry.source.library, "Freesound", name);
  }
});

test("every Freesound sample is CC0, by its uploader, pinned by the sound's id, page and preview checksum (C2)", () => {
  const freesound = inventory.freesound;
  assert.ok(freesound, "the inventory lists the Freesound sounds");
  assert.equal(freesound.license, "CC0-1.0");
  assert.match(freesound.licenseChecked, /^\d{4}-\d{2}-\d{2}$/, "the day each licence was checked on its page");
  const sounds = new Map(freesound.sounds.map((s) => [s.id, s]));
  for (const s of freesound.sounds) {
    assert.ok(Number.isInteger(s.id) && s.id > 0, `sound ${s.id}`);
    assert.ok(s.author && s.title, `sound ${s.id}: author and title`);
    assert.equal(s.url, `https://freesound.org/people/${s.author}/sounds/${s.id}/`, `sound ${s.id}: its page`);
    assert.match(s.sha256, /^[0-9a-f]{64}$/, `sound ${s.id}`);
  }
  const files = inventory.files.filter((f) => f.source.library === "Freesound");
  assert.ok(files.length >= LATIN_HITS.length, "the Freesound hits are inventoried");
  for (const f of files) {
    const sound = sounds.get(f.source.sound);
    assert.ok(sound, `${f.file}: sound ${f.source.sound} is pinned`);
    assert.equal(f.license, "CC0-1.0", f.file);
    assert.equal(f.author, sound.author, f.file);
    assert.equal(f.source.url, sound.url, f.file);
    assert.equal(f.source.sha256, sound.sha256, `${f.file}: the preview it was cut from`);
    assert.match(f.source.preview, new RegExp(`^https://cdn\\.freesound\\.org/previews/\\d+/${sound.id}_\\d+-hq\\.mp3$`), f.file);
    assert.equal(f.source.licenseChecked, freesound.licenseChecked, f.file);
  }
});

// Estelita's barks (#371): recorded takes, each cut from a CC0 recording pinned by its Freesound id, its page and
// the checksum of the preview it was cut from, and listed in LICENSES.md.
test("every bark take is CC0, by its author, from a pinned source with checksums, and credited in LICENSES.md (C2)", () => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "samples.js"), "utf8"), sandbox, { filename: path.join(DIR, "samples.js") });
  const { barks } = sandbox.FM.samples;
  assert.ok(barks, "samples.js maps the barks");
  for (const set of ["single", "double", "yip", "soft"]) assert.ok(Array.isArray(barks[set]) && barks[set].length >= 1, `a ${set} take`);
  assert.ok(barks.single.length >= 2, "at least two single barks");
  const byFile = new Map(inventory.files.map((f) => [f.file, f]));
  const sounds = new Map(inventory.freesound.sounds.map((s) => [s.id, s]));
  const licenses = fs.readFileSync(path.join(DIR, "LICENSES.md"), "utf8");
  for (const file of Object.values(barks).flat()) {
    assert.match(file, /^barks\/[a-z0-9]+\.ogg$/, file);
    const entry = byFile.get(file);
    assert.ok(entry, `${file} is in the inventory`);
    assert.ok(["CC0-1.0", "PDM-1.0", "public-domain"].includes(entry.license), `${file}: CC0 or public domain`);
    assert.ok(entry.author, `${file}: its author`);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/, `${file}: the shipped file's checksum`);
    assert.match(entry.source.sha256, /^[0-9a-f]{64}$/, `${file}: the source's checksum`);
    assert.equal(entry.source.library, "Freesound", file);
    const sound = sounds.get(entry.source.sound);
    assert.ok(sound, `${file}: its sound is pinned`);
    assert.equal(entry.source.url, `https://freesound.org/people/${entry.author}/sounds/${entry.source.sound}/`, `${file}: its page`);
    assert.equal(entry.source.sha256, sound.sha256, `${file}: the preview it was cut from`);
    assert.match(entry.source.preview, new RegExp(`^https://cdn\\.freesound\\.org/previews/\\d+/${sound.id}_\\d+-hq\\.mp3$`), file);
    assert.ok(licenses.includes(String(sound.id)), `${file}: sound ${sound.id} is credited in LICENSES.md`);
  }
});

test("the samples folder is 25 MB or less (C2)", () => {
  const total = shipped().reduce((n, file) => n + fs.statSync(path.join(DIR, file)).size, 0);
  assert.ok(total <= 25 * 1024 * 1024, `scene/samples is ${(total / 1024 / 1024).toFixed(1)} MB`);
});
