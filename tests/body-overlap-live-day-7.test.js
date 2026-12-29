// #609: six hours of the live beach for seed 7, the drawn bodies measured on every frame
// (tests/helpers/body-overlap.js): nobody is drawn over a crouching person.
const test = require("node:test");
const { bodyOverlapDayCheck } = require("./helpers/body-overlap.js");

test("C1: six hours of the live beach: no person drawn over a crouching one for more than 0.5 s, nobody still behind one facing their back (seed 7)", { timeout: 300_000 }, () => {
  bodyOverlapDayCheck(7);
});
