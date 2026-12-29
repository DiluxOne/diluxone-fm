// The E2E tests that failed on loaded runners for no fault of the change (#543) wait on the event that makes their
// state true, never on a fixed time: the scene's hello after a reset or a reload (e2e/helpers/lab.ts, over
// e2e/helpers/scene-ready.mts), the audience's sends being done, the pass reaching the site. A source scan.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const E2E = path.join(import.meta.dirname, "..", "e2e");
const read = (file: string) => fs.readFileSync(path.join(E2E, file), "utf8");
const SPECS = ["lab-estelita.spec.ts", "lab-audience.spec.ts", "lab-time-music.spec.ts", "contract.spec.ts", "development.spec.ts", "site-live.spec.ts"];
// The specs that read the scene's frame (all but site-live, whose scene is a page of its own and never reset).
const READ_SCENE = SPECS.filter((f) => f !== "site-live.spec.ts");

// The body of a top-level test or function, from its start to the next top-level statement.
function body(source: string, start: string): string {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `${start} is in the spec`);
  const next = source.slice(at + 1).search(/\n(test|async function|function|const|test\.describe)\b/);
  return source.slice(at, next < 0 ? undefined : at + 1 + next);
}

test("C1: the listed specs have no fixed wait", () => {
  for (const file of SPECS) assert.doesNotMatch(read(file), /waitForTimeout\(/, `${file}: a fixed wait decided by the runner's load`);
});

test("C1: only e2e/helpers/lab.ts reads the scene's frame; the specs go through it", () => {
  for (const file of SPECS) {
    const source = read(file);
    assert.doesNotMatch(source, /contentFrame\(/, `${file}: contentFrame() outside the helper`);
    assert.doesNotMatch(source, /\.frames\(\)/, `${file}: page.frames() outside the helper`);
    assert.doesNotMatch(source, /frameLocator\([^)]*\)[^;\n]*\.(evaluate|evaluateAll|innerText|textContent)\(/, `${file}: a read of the scene's frame outside the helper`);
    // A name bound to the scene's frame (const canvas = () => page.frameLocator(…)…) is never evaluated either.
    for (const [, name] of source.matchAll(/const (\w+) = \([^)]*\)(?::[^=]+)? => page\.frameLocator\(/g)) {
      assert.doesNotMatch(source, new RegExp(`\\b${name}\\(\\)[^;\\n]*\\.(evaluate|evaluateAll|innerText)\\(`), `${file}: ${name}() read outside the helper`);
    }
  }
  // site-live's scene page is read through the helper too.
  assert.doesNotMatch(read("site-live.spec.ts"), /\bscene\.evaluate\(/);
  assert.match(read("site-live.spec.ts"), /sceneEval\(scene,/);
  const helper = read("helpers/lab.ts");
  assert.match(helper, /export (async )?function sceneEval\b/);
  assert.match(helper, /export async function resetStream\b/);
});

test("C1: every reset in a spec that reads the scene waits for the scene to take it (resetStream)", () => {
  for (const file of READ_SCENE) {
    const source = read(file);
    assert.doesNotMatch(source, /stack\.post\(\s*["'`]\/api\/reset["'`]/, `${file}: a reset that does not wait for the scene`);
  }
  for (const file of ["lab-estelita.spec.ts", "lab-audience.spec.ts", "contract.spec.ts"]) assert.match(read(file), /resetStream\(page, stack\)/, file);
});

test("C1: a reload of the scene waits for its new hello, never a data attribute on a fixed time", () => {
  for (const file of ["development.spec.ts", "lab-time-music.spec.ts"]) {
    const source = read(file);
    assert.doesNotMatch(source, /location\.reload\(\)/, `${file}: reloads through reloadScene`);
    assert.match(source, /reloadScene\(page\)/, file);
  }
});

test("C1: sendOnce waits for the audience to report N sent and stop before any pass", () => {
  const source = read("lab-audience.spec.ts");
  const send = body(source, "async function sendOnce");
  assert.match(send, /#c-sent"\)\)\.toHaveText\(String\(count\)/, "it waits for N sent");
  assert.match(send, /#crowd-toggle"\)\)\.toHaveText\("Empezar"/, "and for the run to end");
  // In every test that sends a batch, the batch is done before the pass or the vote is read.
  for (const t of source.split(/\ntest\(/).slice(1).map((chunk) => chunk.slice(0, chunk.indexOf("\n});")))) {
    const sent = t.lastIndexOf("sendOnce(");
    if (sent < 0) continue;
    const reads = ["stack.round(", "genreVotes()"].map((after) => t.lastIndexOf(after)).filter((at) => at >= 0);
    assert.ok(reads.length > 0, `a batch is read in: ${t.slice(0, 60)}`);
    for (const at of reads) assert.ok(sent < at, `the last batch is sent before what reads it in: ${t.slice(0, 60)}`);
  }
});

test("C1: site-live's C4 waits for the pass to reach the site before it polls the page", () => {
  const c4 = body(read("site-live.spec.ts"), 'test("C4:');
  const ingest = c4.indexOf("site.shown().passes");
  const page = c4.indexOf("expect.poll(firstPass");
  assert.ok(ingest > 0, "it reads the site's ingest");
  assert.ok(page > ingest, "before it polls the page's list");
});
