#!/usr/bin/env node
// `npm run library:import -- <folder>` (#485): copies every `<genre>-<vibe>-NN.mp3` of a folder (with its optional
// `<name>.json` sidecar: prompt, bpm, key, seed, tool, version, modelLicense, generatedAt, name) into the library,
// FM_DATA_DIR/library/<sha256>.mp3 (data/dev/library in development) and the records' database (#596), uploaded to the
// storage's `library` container when FM_STORAGE_ACCOUNT is set, as pending, with its duration, sha256 and loudness
// (ffmpeg ebur128). The same file twice is a no-op. A refusal prints the file and the reason (never the prompt), and
// the script exits non-zero when anything was refused. It never deletes anything.
// Then (#501) it names the tracks it added in one Claude call (controller/library-names.ts), through the brain's
// engine and settings; a sidecar's valid `name` is kept and needs no call. A track left unnamed is listed, and
// `npm run library:name` names it later.
import fs from "node:fs";
import { importFolder } from "../controller/library.ts";
import { nameTracks, openNaming, printNaming } from "../controller/library-names.ts";

const folder = process.argv[2];
if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
  console.error("usage: npm run library:import -- <folder with <genre>-<vibe>-NN.mp3 files>");
  process.exit(2);
}
let naming;
try {
  naming = await openNaming(process.env);
} catch (err) {
  console.error(`library: ${err.message}`);
  process.exit(1);
}
const { library } = naming;
const result = await importFolder(folder, library, { blobs: naming.blobs });
for (const name of result.added) console.log(`${name}: added as pending`);
for (const name of result.skipped) console.log(`${name}: already in the library`);
for (const { file, reason } of result.refused) console.error(`${file}: refused: ${reason}`);
console.log(`library: ${result.added.length} added, ${result.skipped.length} already there, ${result.refused.length} refused (${library.dir})`);
const added = result.added.map((name) => name.replace(/\.mp3$/i, ""));
if (added.length) printNaming(await nameTracks(library, naming.brain, { storage: naming.storage, settings: naming.settings, engine: naming.engine, ids: added }));
await naming.close();
process.exit(result.refused.length ? 1 : 0);
