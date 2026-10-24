// Copies the browser libraries into scene/vendor/: the scene never depends on the internet (AGENTS.md).
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const files = [
  ["node_modules/tone/build/Tone.js", "scene/vendor/Tone.js"],
  ["node_modules/tone/build/Tone.js.LICENSE.txt", "scene/vendor/Tone.js.LICENSE.txt"],
  ["node_modules/tone/LICENSE.md", "scene/vendor/Tone.LICENSE.md"],
];

for (const [from, to] of files) {
  fs.copyFileSync(path.join(root, from), path.join(root, to));
  console.log(`${from} -> ${to}`);
}
