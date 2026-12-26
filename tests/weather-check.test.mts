import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { decideWeather, median, cloudCode, readModels, fetchModels, MODELS, type ModelsAnswer } from "../controller/weather-check.ts";
import type { Weather } from "../controller/weather.ts";

const require = createRequire(import.meta.url);
const weatherModel = require("../scene/weather-model.js");

// The models' answer as Open-Meteo gives it (minutely_15, the current 15 minutes first).
const answerOf = (values: (number | null)[]) => ({
  minutely_15: Object.fromEntries(MODELS.map((m, i) => [`precipitation_${m}`, [values[i] ?? null]])),
});
const models = (values: (number | null)[]): ModelsAnswer => readModels(answerOf(values));

const rainyDefault: Weather = {
  type: "weather", temperature: 22, description: "lluvia", code: 61, cloud: 100,
  precipitation: { rain: 0.6, showers: 0, snow: 0 }, wind: { speed: 17, direction: 137, gusts: 29 }, visibility: 20_000,
};
const dryDefault: Weather = {
  type: "weather", temperature: 22, description: "parcialmente nublado", code: 2, cloud: 60,
  precipitation: { rain: 0, showers: 0, snow: 0 }, wind: { speed: 17, direction: 137, gusts: 29 },
};

test("C1: a rainy default reading with 2 or 3 of 6 models saying rain draws no rain, and 4 of 6 rain with their median", () => {
  for (const values of [[0.31, 0.08, 0, 0, 0, 0], [0.31, 0.2, 0.15, 0, 0, 0]]) {
    const { reading } = decideWeather(rainyDefault, models(values));
    assert.deepEqual(reading.precipitation, { rain: 0, showers: 0, snow: 0 }, `${values}: no rain`);
    assert.equal(reading.code, 3);
    assert.equal(reading.description, "nublado");
    const v = weatherModel.visuals(reading);
    assert.equal(v.rain, 0);
    assert.equal(v.drizzle, false);
    assert.equal(v.storm, false);
    const line = weatherModel.lineText(reading);
    assert.doesNotMatch(line, /lluvia|llovizna|chaparrones|tormenta/, `${values}: the weather line does not say rain`);
  }
  const { reading } = decideWeather(rainyDefault, models([0.31, 0.8, 0.2, 1.5, 0, 0]));
  // Rainy 0.2, 0.31, 0.8, 1.5: the median is the mean of 0.31 and 0.8.
  assert.deepEqual(reading.precipitation, { rain: 0.56, showers: 0, snow: 0 });
  assert.equal(reading.description, "lluvia");
  assert.equal(reading.code, 61);
  assert.ok(weatherModel.visuals(reading).rain > 0);
  // The other fields pass through.
  assert.equal(reading.temperature, 22);
  assert.deepEqual(reading.wind, rainyDefault.wind);
});

test("C1: the median, the cloud cover's sky and the rain's description", () => {
  assert.equal(median([0.3, 0.1, 0.2]), 0.2);
  assert.equal(median([0.1, 0.2, 0.25, 0.4]), 0.23);
  assert.equal(cloudCode(19.9), 0);
  assert.equal(cloudCode(20), 1);
  assert.equal(cloudCode(45), 2);
  assert.equal(cloudCode(80), 3);
  assert.equal(cloudCode(undefined), 3);
  const fourRain = models([0.2, 0.2, 0.3, 0.3, 0, 0]);
  assert.equal(decideWeather(rainyDefault, fourRain).reading.description, "llovizna");
  assert.equal(decideWeather(rainyDefault, fourRain).reading.code, 51);
  const showers = decideWeather({ ...rainyDefault, precipitation: { rain: 0, showers: 0.6, snow: 0 } }, fourRain).reading;
  assert.equal(showers.description, "chaparrones");
  assert.deepEqual(showers.precipitation, { rain: 0, showers: 0.25, snow: 0 });
  const snow = decideWeather({ ...rainyDefault, precipitation: { rain: 0, showers: 0.6, snow: 0.2 } }, fourRain).reading;
  assert.equal(snow.description, "nieve");
  assert.deepEqual(snow.precipitation, { rain: 0, showers: 0, snow: 0.25 });
  // A model says rain from 0.1 mm; an odd value is no answer.
  assert.deepEqual(models([0.1, 0.09, -1, null, Number.NaN, 0]), { answered: 3, rainy: [0.1] });
  // A dry default reading the count leaves dry keeps its own sky (fog stays fog).
  const fog = { ...dryDefault, code: 45, description: "niebla" };
  assert.deepEqual(decideWeather(fog, models([0, 0, 0, 0, 0, 0])).reading, fog);
});

test("C1: the models are asked for their current 15 minutes at Mar de Ajó", async () => {
  let asked = "";
  const answer = await fetchModels(async (url) => {
    asked = String(url);
    return new Response(JSON.stringify(answerOf([0.31, 0, 0, 0.08, 0, 0])), { status: 200 });
  });
  assert.deepEqual(answer, { answered: 6, rainy: [0.31] });
  assert.match(asked, /latitude=-36\.7167/);
  assert.match(asked, /minutely_15=precipitation/);
  assert.match(asked, /forecast_minutely_15=1/);
  assert.match(asked, /models=ecmwf_ifs025%2Cgfs_seamless%2Cicon_seamless%2Cgem_seamless%2Cmeteofrance_seamless%2Cukmo_seamless/);
});

test("C2: a dry default reading with 4 of 6 models saying rain rains with their median", () => {
  const { reading } = decideWeather(dryDefault, models([0.31, 0.12, 0, 0.4, 0, 2]));
  // Rainy 0.12, 0.31, 0.4, 2: the median is the mean of 0.31 and 0.4.
  assert.deepEqual(reading.precipitation, { rain: 0.36, showers: 0, snow: 0 });
  assert.equal(reading.description, "llovizna");
  assert.equal(reading.code, 51);
  const v = weatherModel.visuals(reading);
  assert.ok(v.rain > 0 && v.drizzle);
  assert.match(weatherModel.lineText(reading), /llovizna/);
  // 5 of 5 answering, with no precipitation in the default reading at all: rain at their median.
  const noPrecipitation: Weather = { ...dryDefault, precipitation: undefined };
  const five = decideWeather(noPrecipitation, models([0.5, 0.6, 0.7, 0.9, 1.2, null])).reading;
  assert.deepEqual(five.precipitation, { rain: 0.7, showers: 0, snow: 0 });
  assert.equal(five.description, "lluvia");
});
