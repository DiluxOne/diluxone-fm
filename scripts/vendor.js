// Copies the browser libraries into scene/vendor/: the scene never depends on the internet (AGENTS.md).
// Each copy gets a `<file>.sha256` next to it (sha256sum format), which tests/vendor.test.js checks.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const files = [
  ["node_modules/tone/build/Tone.js", "scene/vendor/Tone.js"],
  // Tone.js names its source map: without it the page's load has a 404 (#347).
  ["node_modules/tone/build/Tone.js.map", "scene/vendor/Tone.js.map"],
  ["node_modules/tone/build/Tone.js.LICENSE.txt", "scene/vendor/Tone.js.LICENSE.txt"],
  ["node_modules/tone/LICENSE.md", "scene/vendor/Tone.LICENSE.md"],
];

for (const [from, to] of files) {
  const target = path.join(root, to);
  fs.copyFileSync(path.join(root, from), target);
  const hex = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
  fs.writeFileSync(`${target}.sha256`, `${hex}  ${path.basename(target)}\n`);
  console.log(`${from} -> ${to}`);
}
