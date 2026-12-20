// #568: a change runs the tests of what it touches and the smoke set (scripts/test-select.mjs over test-map.json),
// every suite when a path is not in the map, and the same choice in make pre-pr, the pull request and the merge queue.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { selectTests, describeSelection } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));
const chosen = (sel: { unit: string[]; e2e: string[] }) => [...sel.unit, ...sel.e2e];

test("C1: a change to the bottom band's text size runs the band's, the type scale's and the smoke tests, not the control center's, the composer's or the site's", () => {
  const sel = selectTests(["scene/styles.css", "scene/type-scale.js"], map);
  assert.equal(sel.all, false, "every path is mapped");
  const tests = chosen(sel);
  for (const t of ["tests/type-scale.test.js", "tests/strip-layout.test.js", "e2e/strip.spec.ts"]) {
    assert.ok(tests.includes(t), `the band's and the type scale's ${t}`);
  }
  for (const t of [...map.smoke.unit, ...map.smoke.e2e]) assert.ok(tests.includes(t), `the smoke set's ${t}`);
  assert.ok(map.smoke.unit.length > 0 && map.smoke.e2e.length > 0, "the smoke set has unit tests and E2E specs");
  const foreign = tests.filter(
    (t) =>
      !map.smoke.e2e.includes(t) &&
      (/^tests\/(simulator-|admin-|lab-|library-)/.test(t) ||
        /^e2e\/(admin-|lab-|tables|table-|phone-|ux|listening|library|development)/.test(t) ||
        /composer/.test(t) ||
        /^(tests|e2e)\/site-/.test(t) ||
        t === "tests/site.test.mts"),
  );
  assert.deepEqual(foreign, [], "no test of the control center, the composer or the site");
  assert.deepEqual(sel.why["tests/type-scale.test.js"], ["scene/styles.css", "scene/type-scale.js"], "the log says which paths chose it");
  const log = describeSelection(sel).join("\n");
  assert.match(log, /tests\/strip-layout\.test\.js ← scene\/styles\.css/);
  assert.match(log, /e2e\/production\.spec\.ts ← smoke/);
});

test("C2: a path the map does not have runs every suite, and the log names that path", () => {
  const sel = selectTests(["scene/styles.css", "infra/not-in-the-map.conf"], map);
  assert.equal(sel.all, true, "every suite runs");
  assert.deepEqual(sel.unmapped, [{ path: "infra/not-in-the-map.conf", reason: "not in the map" }]);
  const log = describeSelection(sel);
  assert.deepEqual(log, ["unmapped: infra/not-in-the-map.conf → every suite (not in the map)"]);
  // A path that decides what runs runs everything too, whatever the map says about it.
  for (const p of ["test-map.json", "scripts/test-select.mjs", "package.json", ".github/workflows/ci.yml", "Makefile", "playwright.config.ts"]) {
    const decided = selectTests([p], map);
    assert.equal(decided.all, true, `${p} runs every suite`);
    assert.match(describeSelection(decided)[0], new RegExp(`^unmapped: ${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} → every suite`));
  }
  // A path that cannot be read, or a broken map, is never a selection.
  assert.throws(() => selectTests(["scene/a\nb.js"], map), /cannot be read/);
  assert.throws(() => selectTests(["scene/styles.css"], { entries: "x" }), /invalid test map/);
});
