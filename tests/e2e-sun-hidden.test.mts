// The e2e suite's weather test decides that the sun is hidden from five points of where it was (#646): it read one
// pixel, and a drifting cloud on it turned a storm red with nothing wrong (0.10 against a limit of 0.08).
import test from "node:test";
import assert from "node:assert/strict";

const load = async () => (await import("../e2e/helpers/sun-hidden.mts").catch(() => null)) as typeof import("../e2e/helpers/sun-hidden.mts") | null;

// What each preset paints at noon: its sky's luminance, and a cloud drifting over it.
const PRESETS = { llovizna: 0.55, tormenta: 0.36, niebla: 0.72, nublado: 0.62 };
const CLOUD = 0.1;

test("the points are where the sun is and four more 20 px from it, all well inside its disc", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/sun-hidden.mts reads the sun from five points");
  assert.deepEqual(helper.SUN_POINTS, [[560, 96], [540, 96], [580, 96], [560, 76], [560, 116]]);
});

test("C3: a cloud over any one or two of the points does not decide it: the sun is hidden", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/sun-hidden.mts reads the sun from five points");
  for (const [id, sky] of Object.entries(PRESETS)) {
    assert.equal(helper.sunHidden([sky, sky, sky, sky, sky], sky), true, id);
    for (let i = 0; i < 5; i++) {
      for (let j = i; j < 5; j++) {
        for (const cloud of [CLOUD, -CLOUD]) {
          const readings = [0, 1, 2, 3, 4].map((k) => (k === i || k === j ? sky + cloud : sky + 0.02));
          assert.equal(helper.sunHidden(readings, sky), true, `${id}: ${readings}`);
        }
      }
    }
  }
});

test("C3: a drawn sun, all five points bright, is not hidden, nor with a cloud over one or two of them", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/sun-hidden.mts reads the sun from five points");
  for (const [id, sky] of Object.entries(PRESETS)) {
    assert.equal(helper.sunHidden([0.97, 0.97, 0.97, 0.97, 0.97], sky), false, id);
    assert.equal(helper.sunHidden([sky, 0.97, 0.97, 0.97, 0.97], sky), false, `${id}, one point covered`);
    assert.equal(helper.sunHidden([sky, sky, 0.97, 0.97, 0.97], sky), false, `${id}, two points covered`);
  }
});

test("the limit is today's: under 0.08 of the row's median, either way, and a missing reading never counts", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/sun-hidden.mts reads the sun from five points");
  const five = (value: number) => Array.from({ length: 5 }, () => value);
  assert.equal(helper.sunHidden(five(0.0799), 0), true);
  assert.equal(helper.sunHidden(five(0.08), 0), false);
  assert.equal(helper.sunHidden(five(0.5), 0.5799), true);
  assert.equal(helper.sunHidden(five(0.5), 0.5801), false);
  assert.equal(helper.sunHidden(five(NaN), 0.5), false);
  assert.equal(helper.sunHidden([0.5, 0.5], 0.5), false);
});
