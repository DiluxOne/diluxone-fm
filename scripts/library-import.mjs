#!/usr/bin/env node
// `npm run library:import -- <folder>` (#485): copies every `<genre>-<vibe>-NN.mp3` of a folder (with its optional
// `<name>.json` sidecar: prompt, bpm, key, seed, tool, version, modelLicense, generatedAt) into the library,
// FM_DATA_DIR/library (data/dev/library in development), as pending, with its duration, sha256 and loudness
// (ffmpeg ebur128). The same file twice is a no-op. A refusal prints the file and the reason (never the prompt), and
// the script exits non-zero when anything was refused. It never deletes anything.
import fs from "node:fs";
import { Library, importFolder, libraryDir } from "../controller/library.ts";

const folder = process.argv[2];
if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
  console.error("usage: npm run library:import -- <folder with <genre>-<vibe>-NN.mp3 files>");
  process.exit(2);
}
let library;
try {
  library = new Library({ dir: libraryDir(process.env) });
} catch (err) {
  console.error(`library: ${err.message}`);
  process.exit(1);
}
const result = await importFolder(folder, library);
for (const name of result.added) console.log(`${name}: added as pending`);
for (const name of result.skipped) console.log(`${name}: already in the library`);
for (const { file, reason } of result.refused) console.error(`${file}: refused: ${reason}`);
console.log(`library: ${result.added.length} added, ${result.skipped.length} already there, ${result.refused.length} refused (${library.dir})`);
process.exit(result.refused.length ? 1 : 0);
