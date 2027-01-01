// A reporter for `node --test`, next to the usual one (scripts/unit-tests.mjs): at the end of a run it says how long
// its slowest test files took, so one that grows is seen in CI's log before its part reaches the time limit (#695).
import path from "node:path";

const SHOWN = 10;

export default async function* slowestFiles(source) {
  const files = [];
  // One summary per file, and a last one with no file for the whole run.
  for await (const { type, data } of source) if (type === "test:summary" && data.file) files.push(data);
  if (!files.length) return;
  files.sort((a, b) => b.duration_ms - a.duration_ms);
  yield "\nSlowest test files:\n";
  for (const { file, duration_ms: ms } of files.slice(0, SHOWN)) {
    yield `${(ms / 1000).toFixed(1).padStart(8)} s  ${path.relative(process.cwd(), file).split(path.sep).join("/")}\n`;
  }
}
