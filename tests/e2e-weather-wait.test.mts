// The "Hora y clima" E2E test (#454) waits on the scene's settled state, never a fixed time, before it samples the
// sun and the sky: on a loaded runner the scene paints fewer frames and a fixed wait ends before the light does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(path.join(import.meta.dirname, "..", "e2e", "development.spec.ts"), "utf8");

// The body of the "Hora y clima" test: from its title to the next top-level test.
function body(): string {
  const start = source.indexOf('test("Hora y clima');
  assert.ok(start >= 0, "the Hora y clima test is in e2e/development.spec.ts");
  const next = source.indexOf("\ntest(", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

test("the Hora y clima test has no fixed wait", () => {
  assert.doesNotMatch(body(), /waitForTimeout/);
});

test("the Hora y clima test waits on the palette's and the weather's settled state before it samples pixels", () => {
  const text = body();
  const sample = text.indexOf("pixels(");
  assert.ok(sample > 0, "it samples pixels");
  const before = text.slice(0, sample);
  assert.match(before, /data-palette-settled/, "it waits for the palette fade before sampling");
  assert.match(before, /data-weather-settled/, "it waits for the weather easing before sampling");
  // Both waits sit inside the preset loop, right before the sample, not only once before it.
  const loop = before.slice(before.lastIndexOf("for (const [id, preset]"));
  assert.match(loop, /data-palette-settled/);
  assert.match(loop, /data-weather-settled/);
});

test("the Hora y clima test compares the sun's spot with the median of its own row, never one sky pixel", () => {
  const text = body();
  // A drifting band or cloud on one pixel cannot decide it: several points on y 96, spread across the frame.
  assert.match(text, /median\(/, "it takes the median of the sun's row");
  assert.match(text, /\[\s*x\s*,\s*96\s*\]/, "the row's points sit on y 96, the sun's row");
  assert.match(text, /Math\.abs\(lum\(sun\) - rowLum\)/, "the sun is compared with the row's median");
  assert.doesNotMatch(text, /Math\.abs\(lum\(sun\) - lum\(sky\)\)/, "never with a single sky pixel");
});
