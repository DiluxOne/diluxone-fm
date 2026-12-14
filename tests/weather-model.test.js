const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../scene/weather-model.js");

test("moon phase: known new and full moons", () => {
  // New moon 2000-01-06 18:14 UTC (reference); full moon 2026-10-26 ~04:12 UTC; new moon 2026-11-09 ~07:02 UTC.
  assert.ok(model.moonPhase(new Date("2000-01-06T18:14:00Z")).phase < 0.01);
  const full = model.moonPhase(new Date("2026-10-26T04:12:00Z"));
  assert.ok(Math.abs(full.phase - 0.5) < 0.03, `full ${full.phase}`);
  assert.ok(full.illumination > 0.98);
  const fresh = model.moonPhase(new Date("2026-11-09T07:02:00Z"));
  assert.ok(fresh.phase < 0.03 || fresh.phase > 0.97, `new ${fresh.phase}`);
  assert.ok(fresh.illumination < 0.02);
  // Waxing between new and full, waning after.
  assert.equal(model.moonPhase(new Date("2026-10-20T00:00:00Z")).waxing, true);
  assert.equal(model.moonPhase(new Date("2026-11-02T00:00:00Z")).waxing, false);
});

test("daylight windows follow the real sunrise and sunset", () => {
  const sun = { sunrise: "05:49", sunset: "19:12" };
  assert.equal(model.periodAt(3, sun), "night");
  assert.equal(model.periodAt(5.6, sun), "dawn");
  assert.equal(model.periodAt(6.4, sun), "dawn");
  assert.equal(model.periodAt(7.5, sun), "day");
  assert.equal(model.periodAt(18.8, sun), "dusk");
  assert.equal(model.periodAt(19.7, sun), "dusk");
  assert.equal(model.periodAt(20.5, sun), "night");
  // Winter: the sun rises later and sets earlier.
  const winter = { sunrise: "08:05", sunset: "17:55" };
  assert.equal(model.periodAt(7, winter), "night");
  assert.equal(model.periodAt(8, winter), "dawn");
  assert.equal(model.periodAt(18.3, winter), "dusk");
  // Without data, sensible defaults.
  assert.equal(model.periodAt(12, null), "day");
  assert.equal(model.periodAt(23, null), "night");
});

test("visuals normalize a weather reading", () => {
  const v = model.visuals({ cloud: 60, precipitation: { rain: 0, showers: 0, snow: 0 }, wind: { speed: 23, direction: 158, gusts: 47 }, visibility: 37460, code: 2 });
  assert.ok(Math.abs(v.cloud - 0.6) < 1e-9);
  assert.equal(v.rain, 0);
  assert.equal(v.storm, false);
  assert.equal(v.fog, 0);
  assert.ok(v.wind > 0.3 && v.wind < 0.5);
  // Wind from the SSE blows toward the NNW: on a camera looking east (north on the left) it drifts left.
  assert.ok(v.windX < 0);
  const storm = model.visuals({ code: 95, cloud: 100, precipitation: { rain: 6, showers: 2, snow: 0 }, wind: { speed: 55, direction: 0, gusts: 80 }, visibility: 4000 });
  assert.equal(storm.storm, true);
  assert.ok(storm.rain > 0.8);
  assert.ok(storm.windX > 0.9); // from the north → drifts right
  const fog = model.visuals({ code: 45, cloud: 100, visibility: 300 });
  assert.ok(fog.fog > 0.9);
  const drizzle = model.visuals({ code: 53, cloud: 90, precipitation: { rain: 0.2, showers: 0, snow: 0 } });
  assert.equal(drizzle.drizzle, true);
  assert.ok(drizzle.rain > 0 && drizzle.rain < 0.4);
  assert.deepEqual(model.visuals(null), model.visuals({}));
});

test("waves are clamped by the real weather", () => {
  const calm = { wind: { speed: 5, direction: 90, gusts: 8 }, code: 0 };
  const windy = { wind: { speed: 45, direction: 90, gusts: 70 }, code: 3 };
  const storm = { wind: { speed: 60, direction: 90, gusts: 90 }, code: 95 };
  assert.ok(model.clampWaves(1, calm) <= 0.6, "a calm day allows a modest increase only");
  assert.ok(model.clampWaves(0.4, calm) === 0.4);
  assert.ok(model.clampWaves(0, windy) >= 0.45, "a windy day never has a flat sea");
  assert.equal(model.clampWaves(1, windy), 1);
  assert.ok(model.clampWaves(0, storm) >= 0.75, "a storm brings big waves whatever the chat asks");
  assert.equal(model.clampWaves(0.7, null), 0.7, "no reading: the chat decides");
  for (const w of [calm, windy, storm, null]) {
    const r = model.wavesRange(w);
    assert.ok(r.min >= 0 && r.max <= 1 && r.min <= r.max);
  }
});

test("validates the richer weather message and drops junk", () => {
  const ok = model.validate({
    type: "weather", temperature: 10.9, description: "parcialmente nublado", code: 2, cloud: 60,
    precipitation: { rain: 0, showers: 0, snow: 0 }, wind: { speed: 23.1, direction: 158, gusts: 47.2 },
    visibility: 37460, isDay: false, sunrise: "05:49", sunset: "19:12", moon: 0.48, forced: true, extra: "<b>",
  });
  assert.equal(ok.temperature, 11);
  assert.equal(ok.cloud, 60);
  assert.equal(ok.sunrise, "05:49");
  assert.equal(ok.forced, true);
  assert.equal(ok.extra, undefined);
  // Old minimal form still valid.
  assert.deepEqual(model.validate({ type: "weather", temperature: 12, description: "nublado" }), { type: "weather", temperature: 12, description: "nublado" });
  assert.equal(model.validate({ type: "weather", temperature: 12, description: "nublado", cloud: 400 }).cloud, undefined);
  assert.equal(model.validate({ type: "weather", temperature: 12, description: "nublado", sunrise: "25:99" }).sunrise, undefined);
  assert.equal(model.validate({ type: "weather", temperature: "12", description: "nublado" }), null);
});

test("dev presets are complete readings", () => {
  for (const [name, p] of Object.entries(model.PRESETS)) {
    const v = model.validate({ type: "weather", ...p });
    assert.ok(v, name);
    assert.ok(typeof v.description === "string" && v.description.length > 0, name);
  }
  assert.ok(model.PRESETS.tormenta && model.PRESETS.niebla && model.PRESETS.dia_soleado);
});

// #437: the fixed line under the live pill, with Open-Meteo's attribution in the same line; none with no reading.
test("C3 (#437): lineText builds the weather line, and nothing without a reading", () => {
  assert.equal(model.lineText({ temperature: 20, description: "parcialmente nublado" }), "20 °C · parcialmente nublado · Clima: Open-Meteo.com");
  assert.equal(model.lineText({ temperature: -10, description: "nublado" }), "-10 °C · nublado · Clima: Open-Meteo.com");
  assert.equal(model.lineText({ temperature: 0, description: "despejado" }), "0 °C · despejado · Clima: Open-Meteo.com");
  for (const none of [null, undefined, {}, { temperature: 20 }, { temperature: 20, description: "" }, { description: "nublado" }, { temperature: "20", description: "nublado" }, { temperature: Infinity, description: "nublado" }]) {
    assert.equal(model.lineText(none), null, JSON.stringify(none));
  }
});
