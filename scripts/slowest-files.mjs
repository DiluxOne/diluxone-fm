// A reporter for `node --test`, next to the usual one (scripts/unit-tests.mjs): at the end of a run it says how long
// its slowest test files took, so one that grows is seen in CI's log before its part reaches the time limit (#695).
import path from "node:path";

const SHOWN = 10;

export default async function* slowestFiles(source) {
  const files = [];
  // Node reports each file as a test named by its path, from its process's start to its end. Its `test:summary` would
  // leave out the time the file takes to load.
  for await (const { type, data } of source) {
    if (type === "test:complete" && data.nesting === 0 && data.file && path.resolve(data.name) === data.file) {
      files.push({ file: data.name, ms: data.details.duration_ms });
    }
  }
  if (!files.length) return;
  files.sort((a, b) => b.ms - a.ms);
  yield "\nSlowest test files:\n";
  for (const { file, ms } of files.slice(0, SHOWN)) yield `${(ms / 1000).toFixed(1).padStart(8)} s  ${file}\n`;
}
