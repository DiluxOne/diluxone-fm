// #558: the light of "auto" follows the real sun of Mar de Ajó continuously (scene/weather-model.js daylightAt):
// no sun before the real sunrise, a disc that comes out of the sea and climbs, and no jump between minutes.
const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../scene/weather-model.js");

const at = (hhmm) => model.hours(hhmm);
function light(h, sun) {
  assert.equal(typeof model.daylightAt, "function", "weather-model exports daylightAt");
  return model.daylightAt(h, sun);
}

const SUMMER = { sunrise: "05:25", sunset: "20:15" };

test("C1: no sun before the real sunrise, and 36 minutes before it the light is still nearer the night's", () => {
  const early = light(at("04:49"), SUMMER);
  const late = light(at("05:20"), SUMMER);
  assert.equal(early.sun[2], 0, "no disc at 04:49");
  assert.equal(late.sun[2], 0, "no disc at 05:20");
  const { night, dawn } = model.PALETTES;
  assert.ok(Math.abs(early.light - night.light) < Math.abs(early.light - dawn.light), `light ${early.light}`);
  // Deep night two hours before, the stars out and the moon up.
  const deep = light(at("03:00"), SUMMER);
  assert.equal(deep.light, night.light);
  assert.equal(deep.stars, night.stars);
  assert.equal(deep.sun[2], 0);
});
