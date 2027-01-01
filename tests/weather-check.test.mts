import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { startWeather } from "../controller/weather.ts";
import type { Weather } from "../controller/weather.ts";

// Loaded so the tests fail on an assertion, not an import, where the check does not exist yet (test first).
const weatherCheck = await import("../controller/weather-check.ts").catch(() => null);
const glm = await import("../controller/glm.ts").catch(() => null);
const sunModule = await import("../controller/sun.ts").catch(() => null);
const present = () => assert.ok(weatherCheck && glm, "controller/weather-check.ts and controller/glm.ts check each reading (#634)");
const { decideWeather, median, cloudCode, readModels, fetchModels, createWeatherCheck, MODELS } = (weatherCheck ?? {}) as typeof import("../controller/weather-check.ts");
type ModelsAnswer = import("../controller/weather-check.ts").ModelsAnswer;
const { checkSatellite } = (glm ?? {}) as typeof import("../controller/glm.ts");
type SatelliteAnswer = import("../controller/glm.ts").SatelliteAnswer;

const measured = () => assert.ok(sunModule, "controller/sun.ts reads the measured sun (#659)");
const { readSun, fetchSun } = (sunModule ?? {}) as typeof import("../controller/sun.ts");

const require = createRequire(import.meta.url);
const weatherModel = require("../scene/weather-model.js");
const { load, seeded } = require("./helpers/scene-sandbox.js");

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

test("#634 C1: a rainy default reading with 2 or 3 of 6 models saying rain draws no rain, and 4 of 6 rain with their median", () => {
  present();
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

test("#634 C1: the median, the cloud cover's sky and the rain's description", () => {
  present();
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

test("#634 C1: the models are asked for their current 15 minutes at Mar de Ajó", async () => {
  present();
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

test("#634 C2: a dry default reading with 4 of 6 models saying rain rains with their median", () => {
  present();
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

test("#634 C3: with 3 models or fewer answering, or the request failing, the rain is the default reading's", async () => {
  present();
  for (const answer of [models([0.31, 0.2, 0.15, null, null, null]), models([0, 0, 0, null, null, null]), models([]), null]) {
    assert.deepEqual(decideWeather(rainyDefault, answer).reading, rainyDefault);
    assert.deepEqual(decideWeather(dryDefault, answer).reading, dryDefault);
  }
  // The request fails, answers an error or something odd: no models.
  assert.equal(await fetchModels(async () => { throw new Error("offline"); }), null);
  assert.equal(await fetchModels(async () => new Response("nope", { status: 503 })), null);
  assert.deepEqual(await fetchModels(async () => new Response("{}", { status: 200 })), { answered: 0, rainy: [] });
});

test("#634 C3: the request given up after its timeout leaves the default rain, and the radio goes on", async () => {
  present();
  const hang = (_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  assert.equal(await fetchModels(hang, 20), null);
  const records: unknown[] = [];
  const { check } = createWeatherCheck({ fetch: hang, timeoutMs: 20, record: (r) => records.push(r) });
  assert.deepEqual(await check(rainyDefault), rainyDefault);
  assert.equal((records[0] as { models: unknown }).models, null);
  // Through the poll: Open-Meteo answers, the models fail, the reading still goes on air as it came.
  const sent: Weather[] = [];
  const body = { current: { temperature_2m: 22, weather_code: 61, cloud_cover: 100, rain: 0.6, showers: 0, snowfall: 0 } };
  const fetcher = async (url: string | URL | Request) =>
    String(url).includes("models=") ? new Response("down", { status: 500 }) : new Response(JSON.stringify(body), { status: 200 });
  const weather = startWeather((m) => sent.push(m), { fetch: fetcher, everyMs: 60_000, check: createWeatherCheck({ fetch: fetcher }).check });
  await weather.ready;
  weather.stop();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].description, "lluvia");
  assert.deepEqual(sent[0].precipitation, { rain: 0.6, showers: 0, snow: 0 });
  // A check that throws leaves the reading as it came.
  const failing = startWeather((m) => sent.push(m), { fetch: fetcher, everyMs: 60_000, check: async () => { throw new Error("bug"); } });
  await failing.ready;
  failing.stop();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].description, "lluvia");
});

const stormDefault: Weather = { ...rainyDefault, description: "tormenta", code: 95 };
const sixDry = () => answerOf([0, 0, 0, 0, 0, 0]);

// The six ways the satellite can leave a storm unconfirmed.
const STORM_AT = Date.parse("2026-12-25T23:15:00Z");
const unconfirmed: [string, SatelliteAnswer | null][] = [
  ["no answer", null],
  ["http", { ok: false, reason: "http" }],
  ["timeout", { ok: false, reason: "timeout" }],
  ["parse", { ok: false, reason: "parse" }],
  ["empty", { ok: false, reason: "empty" }],
  // Its newest file ended more than 15 minutes ago, even with flashes in it.
  ["stale", { ok: true, flashes: 3, near: 1, newestEnd: STORM_AT - 15 * 60_000 - 1 }],
];
const view = (answer: SatelliteAnswer | null) => ({ asked: true, at: STORM_AT, answer });
const noStorm = (reading: Weather, label: string) => {
  assert.ok(![95, 96, 99].includes(reading.code), `${label}: never a storm code`);
  assert.equal(weatherModel.visuals(reading).storm, false, `${label}: no storm drawn`);
  assert.doesNotMatch(weatherModel.lineText(reading), /tormenta/, `${label}: the weather line says no storm`);
};

test("C5: with the satellite failing, late or stale there is never a storm, and the rain is the models' count", () => {
  present();
  for (const [label, answer] of unconfirmed) {
    // A dry count: no rain, the sky by cloud cover.
    const dry = decideWeather(stormDefault, models([0.31, 0.2, 0, 0, 0, 0]), view(answer), STORM_AT);
    noStorm(dry.reading, `${label}, dry`);
    assert.equal(dry.reading.description, "nublado", label);
    assert.deepEqual(dry.reading.precipitation, { rain: 0, showers: 0, snow: 0 }, label);
    // The log still tells an unconfirmed storm from one the satellite denied.
    assert.equal(dry.record.storm, "unchecked", label);
    assert.equal(dry.record.flashes, null, label);
    assert.equal(dry.record.near, null, label);
    assert.equal(dry.record.decided, "nublado", label);
    assert.equal(dry.record.default, "tormenta", label);
    // A rainy count: rain at the median of the rainy ones.
    const wet = decideWeather(stormDefault, models([0.31, 0.8, 0.2, 1.5, 0, 0]), view(answer), STORM_AT);
    noStorm(wet.reading, `${label}, rainy`);
    assert.equal(wet.reading.description, "lluvia", label);
    assert.deepEqual(wet.reading.precipitation, { rain: 0.56, showers: 0, snow: 0 }, label);
    // No count (3 models, or none): the default's own rain, never as a storm.
    for (const few of [models([0, 0, 0, null, null, null]), null]) {
      const uncounted = decideWeather(stormDefault, few, view(answer), STORM_AT);
      noStorm(uncounted.reading, `${label}, no count`);
      assert.equal(uncounted.reading.description, "lluvia", label);
      assert.deepEqual(uncounted.reading.precipitation, { rain: 0.6, showers: 0, snow: 0 }, label);
    }
    // No count and no rain in the default either: its sky by cloud cover.
    const dryStorm = decideWeather({ ...stormDefault, precipitation: undefined, cloud: 50 }, null, view(answer), STORM_AT);
    noStorm(dryStorm.reading, `${label}, no count, no rain`);
    assert.equal(dryStorm.reading.description, "parcialmente nublado", label);
  }
  // The newest file ended exactly 15 minutes ago: fresh, so its flash keeps the storm and none denies it.
  const edge = (flashes: number) => decideWeather(stormDefault, models([0, 0, 0, 0, 0, 0]), view({ ok: true, flashes, near: 0, newestEnd: STORM_AT - 15 * 60_000 }), STORM_AT);
  assert.deepEqual(edge(1).reading, stormDefault);
  assert.equal(edge(0).reading.description, "nublado");
  assert.equal(edge(0).record.storm, "no lightning");
});

test("C5: through the check, a satellite that rejects, throws or never answers leaves no storm, and the models still count", async () => {
  present();
  const fetcher = async () => new Response(JSON.stringify(answerOf([0.31, 0.8, 0.2, 1.5, 0, 0])), { status: 200 });
  const satellites: [string, () => Promise<SatelliteAnswer>][] = [
    ["rejects", async () => { throw new Error("offline"); }],
    ["throws", () => { throw new Error("bug"); }],
    ["never answers", () => new Promise<SatelliteAnswer>(() => {})],
  ];
  for (const [label, satellite] of satellites) {
    const records: { storm: string | null; models: unknown }[] = [];
    const { check } = createWeatherCheck({ fetch: fetcher, satelliteTimeoutMs: 30, satellite, record: (r) => records.push(r) });
    const reading = await check(stormDefault);
    noStorm(reading, label);
    assert.deepEqual(reading.precipitation, { rain: 0.56, showers: 0, snow: 0 }, `${label}: the count's median`);
    assert.equal(records[0].storm, "unchecked", label);
    assert.deepEqual(records[0].models, { answered: 6, rain: 4 }, label);
  }
});

test("C5: the check itself throwing takes a storm off the air, and leaves any other reading as it came", async () => {
  present();
  const fetcher = async () => new Response(JSON.stringify(sixDry()), { status: 200 });
  const { check } = createWeatherCheck({
    fetch: fetcher,
    satellite: async () => ({ ok: false, reason: "http" }),
    record: () => { throw new Error("bug"); },
  });
  const stormy = await check(stormDefault);
  noStorm(stormy, "the check throws");
  assert.equal(stormy.description, "lluvia");
  assert.deepEqual(stormy.precipitation, { rain: 0.6, showers: 0, snow: 0 }, "the default's own rain");
  assert.deepEqual(await check(rainyDefault), rainyDefault);
  assert.deepEqual(await check(dryDefault), dryDefault);
  // Through the poll, a check that rejects, or throws before it starts.
  for (const failing of [async () => { throw new Error("bug"); }, () => { throw new Error("bug"); }]) {
    for (const [code, rain, description] of [[95, 0.6, "lluvia"], [96, 0, "nublado"], [61, 0.6, "lluvia"], [45, 0, "niebla"]] as const) {
      const body = { current: { temperature_2m: 22, weather_code: code, cloud_cover: 100, rain, showers: 0, snowfall: 0 } };
      const sent: Weather[] = [];
      const weather = startWeather((m) => sent.push(m), { fetch: async () => new Response(JSON.stringify(body), { status: 200 }), everyMs: 60_000, check: failing });
      await weather.ready;
      weather.stop();
      assert.equal(sent.length, 1, `${code}: the reading goes out`);
      noStorm(sent[0], `${code}`);
      assert.equal(sent[0].description, description);
      assert.deepEqual(sent[0].precipitation, { rain, showers: 0, snow: 0 });
    }
  }
});

test("#634 C5: the satellite's answer when the bucket fails, has nothing recent or serves a broken file", async () => {
  present();
  // The satellite itself: the bucket failing, answering an error, a listing with nothing in the window, a broken file.
  const now = Date.parse("2026-12-25T23:15:00Z");
  const listing = `<ListBucketResult><Contents><Key>GLM-L2-LCFA/2026/359/23/OR_GLM-L2-LCFA_G19_s20263592314000_e20263592314200_c20263592314220.nc</Key></Contents></ListBucketResult>`;
  assert.deepEqual(await checkSatellite(async () => { throw new Error("offline"); }, now), { ok: false, reason: "http" });
  assert.deepEqual(await checkSatellite(async () => new Response("no", { status: 503 }), now), { ok: false, reason: "http" });
  assert.deepEqual(await checkSatellite(async () => new Response("<ListBucketResult/>", { status: 200 }), now), { ok: false, reason: "empty" });
  // Only a file that ended 16 minutes ago: nothing in the window.
  const stale = listing.replace(/s20263592314000_e20263592314200/, "s20263592258400_e20263592259000");
  assert.deepEqual(await checkSatellite(async () => new Response(stale, { status: 200 }), now), { ok: false, reason: "empty" });
  const broken = async (url: string | URL | Request) => new Response(String(url).includes("list-type") ? listing : "not hdf5", { status: 200 });
  assert.deepEqual(await checkSatellite(broken, now), { ok: false, reason: "parse" });
  const missing = async (url: string | URL | Request) => new Response(String(url).includes("list-type") ? listing : "gone", { status: String(url).includes("list-type") ? 200 : 404 });
  assert.deepEqual(await checkSatellite(missing, now), { ok: false, reason: "http" });
  const big = async (url: string | URL | Request) =>
    String(url).includes("list-type") ? new Response(listing, { status: 200 }) : new Response("x", { status: 200, headers: { "content-length": String(6 * 1024 * 1024) } });
  assert.deepEqual(await checkSatellite(big, now), { ok: false, reason: "http" });
  const aborted = AbortSignal.abort();
  assert.deepEqual(await checkSatellite(async (_u, init) => { init?.signal?.throwIfAborted(); return new Response(""); }, now, aborted), { ok: false, reason: "timeout" });
});

test("#634 C6: a reading a minute for 60 minutes asks the satellite never with no storm, and at most 12 times in one", async () => {
  present();
  const fetcher = async () => new Response(JSON.stringify(sixDry()), { status: 200 });
  for (const [reading, most, label] of [[rainyDefault, 0, "no storm"], [stormDefault, 12, "storm"]] as const) {
    let clock = Date.parse("2026-12-25T23:00:00Z");
    let asked = 0;
    const { check, satelliteAsks } = createWeatherCheck({
      fetch: fetcher,
      now: () => clock,
      satellite: async (at) => {
        asked += 1;
        // Every other ask fails: a failed ask counts as an ask all the same.
        return asked % 2 ? { ok: true, flashes: 0, near: 0, newestEnd: at - 60_000 } : { ok: false, reason: "http" };
      },
    });
    for (let minute = 0; minute < 60; minute++) {
      await check(reading);
      clock += 60_000;
    }
    assert.ok(asked <= most, `${label}: asked ${asked} times`);
    assert.equal(satelliteAsks(), asked);
    if (most) assert.equal(asked, 12, "once every 5 minutes");
    else assert.equal(asked, 0);
  }
});

// ---- #634 C7: the readings recorded on 2026-12-25 at 20:15 ------------------------------------------------------------
const recorded = (name: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/weather/${name}`, import.meta.url), "utf8"));
const glmKey = (end: number) => {
  const d = new Date(end);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const doy = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const stamp = (t: Date) => `${t.getUTCFullYear()}${p(doy, 3)}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}0`;
  return `GLM-L2-LCFA/${d.getUTCFullYear()}/${p(doy, 3)}/${p(d.getUTCHours())}/OR_GLM-L2-LCFA_G19_s${stamp(new Date(end - 20_000))}_e${stamp(d)}_c${stamp(d)}.nc`;
};
// Open-Meteo's default and models answers as recorded, and a recent satellite file with no flash near the beach.
function recordedFetch(code: number, now: number, asked: string[]) {
  return async (url: string | URL | Request) => {
    const u = String(url);
    asked.push(u);
    if (u.includes("list-type=2")) {
      const keys = [now - 40_000, now - 20_000].map(glmKey).filter((k) => u.includes(k.slice(0, 24)));
      return new Response(`<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`, { status: 200 });
    }
    if (u.includes("noaa-goes19")) return new Response(fs.readFileSync(new URL("./fixtures/weather/glm-no-flash.nc", import.meta.url)), { status: 200 });
    if (u.includes("models=")) return new Response(JSON.stringify(recorded("open-meteo-2026-12-25-models.json")), { status: 200 });
    const body = recorded("open-meteo-2026-12-25-default.json");
    body.current.weather_code = code;
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

// Estelita's shelter as the scene decides it: life.js over the weather the scene draws (sky-weather's view).
function shelters(reading: Weather): boolean {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.beach.UMBRELLA = [1080, 548];
  const life = FM.life.create({ random: seeded(61) });
  const dog = FM.estelita.create({ random: seeded(62) });
  FM.life.setDensity(0);
  const v = weatherModel.visuals(reading);
  const weather = { precipitation: v.rain, drizzle: v.drizzle, snow: v.snow, storm: v.storm, temperature: reading.temperature };
  const env = { estelita: "chasing_foam", waves: 0.6, bpm: 84, light: 0.7, period: "day", life, weather };
  for (let i = 0; i < 30 * 5; i++) {
    dog.update(1 / 30, i * (1000 / 30), env);
    life.update(1 / 30, i * (1000 / 30), env, dog.info());
  }
  return life.sheltering;
}

test("#634 C7: the readings of 2026-12-25 at 20:15 (code 95 and code 80) reach the scene with no rain, no lightning, nublado and no shelter", async () => {
  present();
  const now = Date.parse("2026-12-25T23:15:00Z");
  for (const code of [95, 80]) {
    const asked: string[] = [];
    const fetcher = recordedFetch(code, now, asked);
    const records: { satellite: string; flashes: number | null }[] = [];
    const sent: Weather[] = [];
    const weather = startWeather((m) => sent.push(m), {
      fetch: fetcher,
      everyMs: 60_000,
      check: createWeatherCheck({ fetch: fetcher, now: () => now, record: (r) => records.push(r) }).check,
    });
    await weather.ready;
    weather.stop();
    assert.equal(sent.length, 1, `${code}: one reading`);
    const reading = sent[0];
    const v = weatherModel.visuals(reading);
    assert.equal(v.rain, 0, `${code}: no rain`);
    assert.equal(v.drizzle, false);
    assert.equal(v.storm, false, `${code}: no lightning`);
    assert.equal(weatherModel.lineText(reading), "22 °C · nublado · Clima: Open-Meteo.com");
    assert.equal(shelters(reading), false, `${code}: Estelita has no rain shelter`);
    // The satellite was asked only for the storm, and saw no flash in a recent file.
    if (code === 95) {
      assert.deepEqual(records[0], { ...records[0], satellite: "asked", flashes: 0 });
      assert.ok(asked.some((u) => u.includes("list-type=2")));
    } else {
      assert.equal(records[0].satellite, "not asked");
      assert.ok(!asked.some((u) => u.includes("noaa-goes19")));
    }
  }
  // As Open-Meteo gave it, the storm would have sheltered her: the check is what changes it.
  const raw = startWeather(() => {}, { fetch: recordedFetch(95, now, []), everyMs: 60_000 });
  await raw.ready;
  raw.stop();
  assert.equal(shelters(raw.last()!), true);
});

// ---- C7: what a lightning ask costs --------------------------------------------------------------------------------
const FIXTURE = (name: string) => fs.readFileSync(new URL(`./fixtures/weather/${name}`, import.meta.url));
const at = (time: string) => Date.parse(`2026-12-25T${time}Z`);
// Two flashes in it: 10 km from the beach at 23:00:00, and 11 km at 23:00:20.
const NEAR_FILE = glmKey(at("23:00:20"));

// A bucket whose listing the test grows, with the forecast models dry: `downloads` holds the keys asked since the last
// `take`, and `serve` may answer a file in its own way (a failure, or never).
function bucket(ends: string[]) {
  const net = {
    keys: ends.map((e) => glmKey(at(e))),
    listings: 0,
    downloads: [] as string[],
    signals: [] as AbortSignal[],
    serve: (_key: string): Response | Promise<Response> | null => null,
    add: (...more: string[]) => net.keys.push(...more.map((e) => glmKey(at(e)))),
    take: () => net.downloads.splice(0).sort(),
    fetch: async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = String(url);
      if (u.includes("models=")) return new Response(JSON.stringify(sixDry()), { status: 200 });
      if (init?.signal) net.signals.push(init.signal);
      if (u.includes("list-type=2")) {
        // The hour before, asked while the window crosses it, has no file.
        const keys = net.keys.filter((k) => u.endsWith(`prefix=${k.slice(0, 24)}`));
        if (keys.length) net.listings += 1;
        return new Response(`<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`, { status: 200 });
      }
      const key = u.slice(u.indexOf("GLM-L2-LCFA/"));
      net.downloads.push(key);
      return (await net.serve(key)) ?? new Response(FIXTURE(key === NEAR_FILE ? "glm-near.nc" : "glm-no-flash.nc"), { status: 200 });
    },
  };
  return net;
}
type Checked = { satellite: string; flashes: number | null; near: number | null; storm: string | null };
const settled = () => new Promise((resolve) => setImmediate(resolve));
// Lets the fake network go on until `done`, a bounded number of turns: a check that never gets there fails, not hangs.
async function reach(done: () => boolean, what: string) {
  for (let i = 0; i < 2000 && !done(); i++) await settled();
  assert.ok(done(), what);
}

test("C7: a second lightning check 5 minutes later downloads only the files the first did not read, and still counts theirs", async () => {
  present();
  const net = bucket(["23:00:20", "23:00:40", "23:04:40"]);
  let clock = at("23:05:00");
  const records: Checked[] = [];
  const { check, satelliteAsks } = createWeatherCheck({ fetch: net.fetch, now: () => clock, record: (r) => records.push(r) });
  assert.deepEqual(await check(stormDefault), stormDefault, "lightning: a storm");
  assert.deepEqual(net.take(), [...net.keys].sort(), "the first reads every file");
  net.add("23:05:00", "23:09:40");
  clock += 5 * 60_000;
  assert.deepEqual(await check(stormDefault), stormDefault);
  assert.deepEqual(net.take(), ["23:05:00", "23:09:40"].map((e) => glmKey(at(e))), "the second reads only the new ones");
  assert.equal(net.listings, 2, "the listing is asked again");
  assert.equal(satelliteAsks(), 2);
  // The flashes of a file the first read still count, as the window moves over them.
  clock = at("23:15:10");
  await check(stormDefault);
  assert.deepEqual(net.take(), []);
  assert.deepEqual(records.map((r) => [r.satellite, r.flashes, r.near, r.storm]), [
    ["asked", 2, 1, "lightning"],
    ["asked", 2, 1, "lightning"],
    ["asked", 1, 0, "lightning"],
  ]);
  // Out of the window: no lightning any more, and no storm.
  net.add("23:20:00");
  clock = at("23:20:41");
  noStorm(await check(stormDefault), "the flashes are old");
  assert.deepEqual(records[3], { ...records[3], flashes: 0, near: 0, storm: "no lightning" });
});

test("C7: a file that failed is asked again, a broken one is never kept, and one out of the window is forgotten", async () => {
  present();
  const net = bucket(["23:00:20", "23:00:40", "23:01:00"]);
  const [near, second, third] = net.keys;
  const files: Parameters<typeof checkSatellite>[3] = new Map();
  net.serve = (key) => (key === second ? new Response("gone", { status: 503 }) : null);
  assert.deepEqual(await checkSatellite(net.fetch, at("23:05:00"), undefined, files), { ok: false, reason: "http" });
  await reach(() => files.size === 2, "the files asked with the one that failed are kept");
  assert.ok(!files.has(second), "a failed download is not kept");
  net.take();
  net.serve = (key) => (key === second ? new Response("not hdf5", { status: 200 }) : null);
  assert.deepEqual(await checkSatellite(net.fetch, at("23:05:00"), undefined, files), { ok: false, reason: "parse" });
  assert.deepEqual(net.take(), [second], "only the one that failed is asked again");
  assert.deepEqual([...files.keys()].sort(), [near, third].sort(), "a broken file is not kept");
  net.serve = () => null;
  assert.deepEqual(await checkSatellite(net.fetch, at("23:05:00"), undefined, files), { ok: true, flashes: 2, near: 1, newestEnd: at("23:01:00") });
  assert.deepEqual(net.take(), [second]);
  // 23:15:30: the first file ended more than 15 minutes ago.
  assert.deepEqual(await checkSatellite(net.fetch, at("23:15:30"), undefined, files), { ok: true, flashes: 0, near: 0, newestEnd: at("23:01:00") });
  assert.deepEqual([...files.keys()].sort(), [second, third].sort());
  assert.deepEqual(net.take(), []);
  // Nothing left in the window: nothing kept.
  assert.deepEqual(await checkSatellite(net.fetch, at("23:30:00"), undefined, files), { ok: false, reason: "empty" });
  assert.equal(files.size, 0);
});

test("C7: a lightning check is waited for up to 25 seconds, then given up with no storm, keeping the files it read", async (t) => {
  present();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const net = bucket(["23:00:20", "23:00:40"]);
  let clock = at("23:05:00");
  const records: Checked[] = [];
  const { check } = createWeatherCheck({ fetch: net.fetch, now: () => clock, record: (r) => records.push(r) });
  assert.deepEqual(await check(stormDefault), stormDefault);
  const [first] = net.signals;
  t.mock.timers.tick(60_000);
  assert.equal(first.aborted, false, "an ask that was answered leaves no timer behind");
  net.take();
  net.signals.length = 0;
  // The second one: a new file comes, and another never does, whatever its signal says.
  net.add("23:05:00", "23:09:40");
  const [, , come, hung] = net.keys;
  net.serve = (key) => (key === hung ? new Promise<Response>(() => {}) : null);
  clock += 5 * 60_000;
  let reading: Weather | null = null;
  const checking = check(stormDefault).then((r) => { reading = r; });
  await reach(() => net.downloads.length === 2, "the two new files are asked for");
  t.mock.timers.tick(24_999);
  for (let i = 0; i < 5; i++) await settled();
  assert.equal(reading, null, "still waited for at 24.999 s");
  assert.ok(net.signals.every((s) => !s.aborted));
  t.mock.timers.tick(1);
  await checking;
  noStorm(reading!, "given up at 25 s");
  assert.equal(reading!.description, "nublado");
  assert.ok(net.signals.length > 0 && net.signals.every((s) => s.aborted), "its requests are aborted");
  assert.deepEqual(records[1], { ...records[1], satellite: "asked", flashes: null, near: null, storm: "unchecked" });
  assert.deepEqual(net.take(), [come, hung].sort());
  // The next one goes on from what it had read.
  net.serve = () => null;
  clock += 5 * 60_000;
  await check(stormDefault);
  assert.deepEqual(net.take(), [hung]);
});

test("C7: two checks at once share one lightning ask and its answer", async () => {
  present();
  const net = bucket(["23:00:20", "23:00:40"]);
  const records: Checked[] = [];
  const { check, satelliteAsks } = createWeatherCheck({ fetch: net.fetch, now: () => at("23:05:00"), record: (r) => records.push(r) });
  const readings = await Promise.all([check(stormDefault), check(stormDefault)]);
  assert.deepEqual(readings, [stormDefault, stormDefault], "both wait for the lightning");
  assert.equal(satelliteAsks(), 1);
  assert.equal(net.listings, 1);
  assert.equal(net.take().length, 2);
  assert.deepEqual(records.map((r) => r.satellite).sort(), ["asked", "cached"]);
  assert.ok(records.every((r) => r.flashes === 2 && r.near === 1));
});

// ---- #659: the sky follows the measured sun --------------------------------------------------------------------------
type Radiation = { hourly: { time: string[]; shortwave_radiation: (number | null)[]; terrestrial_radiation: (number | null)[] } };
type Recorded = import("../controller/weather-check.ts").CheckRecord;
const isRadiation = (url: string | URL | Request) => String(url).includes("shortwave_radiation");
// Argentina's local time (UTC-3), as the answers carry it.
const local = (day: string, time: string) => Date.parse(`${day}T${time}:00-03:00`);

test("C2: the answers of 2026-12-25 checked at 17:40 give nublado, with no storm and no rain, from the measured sun", async () => {
  present();
  measured();
  const now = local("2026-12-25", "17:40");
  for (const code of [95, 80]) {
    // As recorded, and with a clear sky in the default, so the name can only come from the measurement.
    for (const cloud of [100, 10]) {
      const label = `code ${code}, cloud ${cloud}`;
      const asked: string[] = [];
      const base = recordedFetch(code, now, asked);
      const fetcher = async (url: string | URL | Request) => {
        if (isRadiation(url)) return new Response(JSON.stringify(recorded("radiation-2026-12-25.json")), { status: 200 });
        const answer = await base(url);
        if (!String(url).includes("current=")) return answer;
        const body = (await answer.json()) as { current: { cloud_cover: number } };
        body.current.cloud_cover = cloud;
        return new Response(JSON.stringify(body), { status: 200 });
      };
      const records: Recorded[] = [];
      const sent: Weather[] = [];
      const weather = startWeather((m) => sent.push(m), {
        fetch: fetcher,
        everyMs: 60_000,
        check: createWeatherCheck({ fetch: fetcher, now: () => now, record: (r) => records.push(r) }).check,
      });
      await weather.ready;
      weather.stop();
      const [reading] = sent;
      assert.equal(reading.description, "nublado", label);
      assert.equal(reading.code, 3, label);
      assert.equal(reading.cloud, 95, label);
      assert.deepEqual(reading.precipitation, { rain: 0, showers: 0, snow: 0 }, label);
      noStorm(reading, label);
      const [record] = records;
      assert.equal(record.sky, "sun", label);
      assert.ok(Math.abs(record.share! - 195 / 699.7) < 1e-12, `${label}: the share, unrounded: ${record.share}`);
      assert.equal(record.ageMin, 10, label);
      assert.equal(record.decided, "nublado", label);
      assert.equal(record.storm, code === 95 ? "no lightning" : null, label);
    }
  }
});

test("C2: the measured sun is asked for the beach's Argentina day, at FM_SATELLITE_API_BASE when it is set", async () => {
  measured();
  // 22:30 in Argentina is already the next day in UTC.
  const at = local("2026-12-25", "22:30");
  const asked: URL[] = [];
  const fetcher = async (url: string | URL | Request) => {
    asked.push(new URL(String(url)));
    return new Response("{}", { status: 200 });
  };
  const before = process.env.FM_SATELLITE_API_BASE;
  try {
    delete process.env.FM_SATELLITE_API_BASE;
    assert.equal(await fetchSun(fetcher, at, 1000), null);
    process.env.FM_SATELLITE_API_BASE = "http://127.0.0.1:9/v1/archive";
    await fetchSun(fetcher, at, 1000);
  } finally {
    if (before === undefined) delete process.env.FM_SATELLITE_API_BASE;
    else process.env.FM_SATELLITE_API_BASE = before;
  }
  assert.equal(asked[0].origin + asked[0].pathname, "https://satellite-api.open-meteo.com/v1/archive");
  assert.deepEqual(Object.fromEntries(asked[0].searchParams), {
    latitude: "-36.7167",
    longitude: "-56.6833",
    hourly: "shortwave_radiation,terrestrial_radiation",
    models: "satellite_radiation_seamless",
    temporal_resolution: "native",
    timezone: "America/Argentina/Buenos_Aires",
    start_date: "2026-12-25",
    end_date: "2026-12-25",
  });
  assert.equal(asked[1].origin + asked[1].pathname, "http://127.0.0.1:9/v1/archive");
});

test("C2: the times not measured yet, the ones to come and the odd ones are skipped", () => {
  measured();
  const day = "2026-12-25";
  const body: Radiation = recorded("radiation-2026-12-25.json");
  const expected = { share: 195 / 699.7, ageMin: 10 };
  assert.deepEqual(readSun(body, local(day, "17:40")), expected);
  const add = (time: unknown, short: unknown, terrestrial: unknown) => {
    body.hourly.time.push(time as string);
    body.hourly.shortwave_radiation.push(short as number);
    body.hourly.terrestrial_radiation.push(terrestrial as number);
  };
  add(`${day}T17:40`, null, 656.7);
  add(`${day}T17:40`, 600, null);
  add(`${day}T17:40`, -1, 656.7);
  add(`${day}T17:40`, 600, "656.7");
  add("17:40", 600, 656.7);
  add(null, 600, 656.7);
  add(`${day}T17:41`, 600, 656.7); // after the check
  assert.deepEqual(readSun(body, local(day, "17:40")), expected);
  for (const odd of [null, undefined, "x", 3, {}, { hourly: null }, { hourly: { time: "x" } }, { hourly: { time: [`${day}T17:30`] } }]) {
    assert.equal(readSun(odd, local(day, "17:40")), null, JSON.stringify(odd));
  }
});

const sixClear = models([0, 0, 0, 0, 0, 0]);
// A share as readSun gives it: 3 readings of `shortwave` under 1000 W/m², the newest 10 minutes old.
const shareOf = (shortwave: number) => {
  const time = ["17:10", "17:20", "17:30"].map((t) => `2026-12-29T${t}`);
  return readSun({ hourly: { time, shortwave_radiation: [shortwave, shortwave, shortwave], terrestrial_radiation: [1000, 1000, 1000] } }, local("2026-12-29", "17:40"));
};
const BANDS = [
  [700, "despejado", 0, 5],
  [699, "mayormente despejado", 1, 30],
  [600, "mayormente despejado", 1, 30],
  [599, "parcialmente nublado", 2, 60],
  [450, "parcialmente nublado", 2, 60],
  [449, "nublado", 3, 95],
] as const;

test("C3: each limit of the measured share, and 0.001 under it, gives its sky and its cloud", () => {
  present();
  measured();
  // A dry default, one the count dries, and a storm the satellite denies: the same sky for the three.
  const denied = view({ ok: true, flashes: 0, near: 0, newestEnd: STORM_AT });
  for (const [shortwave, description, code, cloud] of BANDS) {
    const sun = shareOf(shortwave);
    assert.deepEqual(sun, { share: shortwave / 1000, ageMin: 10 });
    for (const [from, satellite] of [[dryDefault, null], [rainyDefault, null], [stormDefault, denied]] as const) {
      const label = `${shortwave / 1000} over "${from.description}"`;
      const { reading, record } = decideWeather(from, sixClear, satellite, STORM_AT, sun);
      assert.deepEqual(reading, { ...from, description, code, cloud, precipitation: { rain: 0, showers: 0, snow: 0 } }, label);
      assert.equal(record.sky, "sun", label);
      assert.equal(record.share, shortwave / 1000, label);
      assert.equal(record.ageMin, 10, label);
      assert.equal(record.decided, description, label);
      assert.equal(record.default, from.description, label);
    }
  }
  // More than all of it (the edge of a cloud adds light) is a clear sky too, and none of it an overcast one.
  assert.equal(decideWeather(dryDefault, sixClear, null, STORM_AT, { share: 1.05, ageMin: 10 }).reading.description, "despejado");
  assert.equal(decideWeather(dryDefault, sixClear, null, STORM_AT, { share: 0, ageMin: 10 }).reading.description, "nublado");
});

test("C3: the measured sky replaces the fog in every band, and its low visibility goes with any sun", () => {
  present();
  measured();
  for (const [shortwave, description, code, cloud] of BANDS) {
    for (const fogCode of [45, 48]) {
      const fog: Weather = { ...dryDefault, code: fogCode, description: "niebla", cloud: 100, visibility: 400 };
      const { reading } = decideWeather(fog, sixClear, null, STORM_AT, shareOf(shortwave));
      const label = `${shortwave / 1000}, code ${fogCode}`;
      assert.equal(reading.description, description, label);
      assert.equal(reading.code, code, label);
      assert.equal(reading.cloud, cloud, label);
      if (shortwave >= 450) {
        assert.ok(!("visibility" in reading), `${label}: no visibility`);
        assert.equal(weatherModel.visuals(reading).fog, 0, `${label}: no fog drawn`);
      } else {
        assert.equal(reading.visibility, 400, label);
        assert.ok(weatherModel.visuals(reading).fog > 0, `${label}: the mist is still drawn`);
      }
      assert.equal(fog.visibility, 400, "the reading that came is not changed");
    }
  }
  // 8 km is the limit: from there the visibility stays.
  const at = (visibility: number) => decideWeather({ ...dryDefault, visibility }, sixClear, null, STORM_AT, shareOf(700)).reading.visibility;
  assert.equal(at(8000), 8000);
  assert.equal(at(7999), undefined);
});

test("C3: under a share of 0.60 a wet reading and a storm with lightning go out as they were, and the log keeps the share", () => {
  present();
  measured();
  const fourRain = models([0.31, 0.8, 0.2, 1.5, 0, 0]);
  const flash = view({ ok: true, flashes: 1, near: 0, newestEnd: STORM_AT });
  // From 0.60 up the sun rules the rain and the storm (#660, C4 below).
  for (const [shortwave] of BANDS.filter(([w]) => w < 600)) {
    const sun = shareOf(shortwave);
    for (const [from, count, satellite] of [[dryDefault, fourRain, null], [rainyDefault, null, null], [stormDefault, sixClear, flash], [stormDefault, null, null]] as const) {
      const label = `${shortwave / 1000} over "${from.description}"`;
      const without = decideWeather(from, count, satellite, STORM_AT);
      const { reading, record } = decideWeather(from, count, satellite, STORM_AT, sun);
      assert.deepEqual(reading, without.reading, label);
      assert.deepEqual(record, { ...without.record, share: shortwave / 1000, ageMin: 10 }, label);
      assert.equal(record.sky, "default", label);
    }
  }
});

test("C3: the answers of 2026-12-29 give despejado, without the storm the default said", async () => {
  present();
  measured();
  const now = local("2026-12-29", "17:39");
  const fetcher = async (url: string | URL | Request) =>
    new Response(JSON.stringify(recorded(isRadiation(url) ? "radiation-2026-12-29.json" : "open-meteo-2026-12-29-models-by-hand.json")), { status: 200 });
  const fromDefault = async () => new Response(JSON.stringify(recorded("open-meteo-2026-12-29-default-by-hand.json")), { status: 200 });
  const records: Recorded[] = [];
  const { check } = createWeatherCheck({ fetch: fetcher, now: () => now, satellite: async () => ({ ok: false, reason: "timeout" }), record: (r) => records.push(r) });
  const sent: Weather[] = [];
  const weather = startWeather((m) => sent.push(m), { fetch: fromDefault, everyMs: 60_000, check });
  await weather.ready;
  weather.stop();
  assert.equal(weatherModel.lineText(sent[0]), "28 °C · despejado · Clima: Open-Meteo.com");
  assert.equal(sent[0].cloud, 5);
  assert.deepEqual(sent[0].precipitation, { rain: 0, showers: 0, snow: 0 });
  noStorm(sent[0], "2026-12-29");
  assert.deepEqual(records[0], {
    models: { answered: 6, rain: 3 }, satellite: "asked", flashes: null, near: null, storm: "unchecked",
    share: 551 / 747.9, ageMin: 19, sky: "sun", decided: "despejado", default: "tormenta", defaultMm: 0.88,
  });
});

// The models' answer with their cloud covers, in the order of MODELS.
const withClouds = (rain: (number | null)[], clouds: unknown[]) => {
  const { minutely_15 } = answerOf(rain);
  return { minutely_15: { ...minutely_15, ...Object.fromEntries(MODELS.map((m, i) => [`cloud_cover_${m}`, [clouds[i] ?? null]])) } };
};
const CLOUDS = [97, 71, 100, 73, 0, 0]; // 2026-12-29 at 17:45: their median is 72

test("C6: the measured sun is good up to 40 minutes old, with 300 W/m² or more above the 3 readings, and never fewer", () => {
  measured();
  const day = "2026-12-29";
  const body = (): Radiation => recorded("radiation-2026-12-29.json"); // the newest at 17:20
  assert.equal(readSun(body(), local(day, "18:00"))!.ageMin, 40);
  assert.equal(readSun(body(), local(day, "18:00") + 1), null, "a millisecond over 40 minutes");
  assert.equal(readSun(body(), local(day, "18:01")), null);
  assert.equal(readSun(body(), local(day, "17:20"))!.ageMin, 0);
  assert.equal(readSun(body(), local(day, "17:19"))!.ageMin, 9, "the one to come does not count");
  // The sun's limit, on any of the latest 3; an older one does not count.
  for (const [i, value, good] of [[1, 300, true], [1, 299.9, false], [2, 299.9, false], [3, 299.9, false], [3, 0, false], [0, 299.9, true]] as const) {
    const b = body();
    b.hourly.terrestrial_radiation[i] = value;
    assert.equal(readSun(b, local(day, "17:39")) !== null, good, `reading ${i} at ${value} W/m²`);
  }
  const two = body();
  two.hourly.shortwave_radiation[0] = two.hourly.shortwave_radiation[1] = null;
  assert.equal(readSun(two, local(day, "17:39")), null, "2 readings");
});

test("C6: with no measurement the clouds are the models' median, and with 3 models the default reading's", async () => {
  present();
  measured();
  const day = "2026-12-29";
  const now = local(day, "17:39");
  const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
  const radiation = (change: (b: Radiation) => void = () => {}) => {
    const b: Radiation = recorded("radiation-2026-12-29.json");
    change(b);
    return b;
  };
  const hang = (_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  const cases: [string, number, (url: string | URL | Request, init?: RequestInit) => Promise<Response>][] = [
    ["41 minutes old", local(day, "18:01"), answer(radiation())],
    ["a low sun", now, answer(radiation((b) => { b.hourly.terrestrial_radiation[2] = 299.9; }))],
    ["2 readings", now, answer(radiation((b) => { b.hourly.shortwave_radiation[2] = b.hourly.shortwave_radiation[3] = null; }))],
    ["the fake's empty series", now, answer({ hourly: { time: [], shortwave_radiation: [], terrestrial_radiation: [] } })],
    ["the request throwing", now, async () => { throw new Error("offline"); }],
    ["503", now, answer(radiation(), 503)],
    ["not JSON", now, async () => new Response("<html>", { status: 200 })],
    ["something odd", now, answer({ hourly: "x" })],
    ["no answer in time", now, hang],
  ];
  const fog: Weather = { ...dryDefault, code: 45, description: "niebla", cloud: 100, visibility: 400 };
  for (const [label, at, sunFetch] of cases) {
    const run = async (from: Weather, clouds: unknown[]) => {
      const records: Recorded[] = [];
      const { check } = createWeatherCheck({
        fetch: (url, init) => (isRadiation(url) ? sunFetch(url, init) : answer(withClouds([0, 0, 0, 0, 0, 0], clouds))()),
        now: () => at,
        timeoutMs: 100,
        satellite: async (t) => ({ ok: true, flashes: 0, near: 0, newestEnd: t }),
        record: (r) => records.push(r),
      });
      const reading = await check(from);
      assert.equal(records.length, 1, label);
      assert.equal(records[0].share, null, label);
      assert.equal(records[0].ageMin, null, label);
      return { reading, sky: records[0].sky };
    };
    const dried = { rain: 0, showers: 0, snow: 0 };
    // 6 models: their median, for a dry default, one the count dries and a storm the satellite denies.
    for (const from of [{ ...dryDefault, cloud: 10, code: 0, description: "despejado" }, rainyDefault, stormDefault]) {
      const { reading, sky } = await run(from, CLOUDS);
      assert.deepEqual(reading, { ...from, code: 2, description: "parcialmente nublado", cloud: 72, precipitation: dried }, `${label}, from "${from.description}"`);
      assert.equal(sky, "models", label);
    }
    // Fog keeps its name and its visibility: only its cloud changes.
    assert.deepEqual(await run(fog, CLOUDS), { reading: { ...fog, cloud: 72 }, sky: "models" }, label);
    // 4 models are enough, 3 are not: the default's sky as it came.
    assert.equal((await run(dryDefault, [0, 0, 10, 20])).reading.cloud, 5, label);
    for (const from of [dryDefault, fog]) assert.deepEqual(await run(from, [0, 0, 0]), { reading: from, sky: "default" }, label);
    assert.deepEqual(await run(rainyDefault, [0, 0, 0]), { reading: { ...rainyDefault, code: 3, description: "nublado", precipitation: dried }, sky: "default" }, label);
  }
});

test("C6: the models' clouds come in the request already made, counted apart from their rain", async () => {
  present();
  measured();
  let asked = "";
  const answer = await fetchModels(async (url) => {
    asked = String(url);
    return new Response(JSON.stringify(recorded("open-meteo-2026-12-29-models-by-hand.json")), { status: 200 });
  });
  assert.equal(new URL(asked).searchParams.get("minutely_15"), "precipitation,cloud_cover");
  assert.deepEqual(answer, { answered: 6, rainy: [0.48, 1.08, 0.78], clouds: CLOUDS });
  // An odd value is no answer, and with none there are no clouds.
  assert.deepEqual(readModels(withClouds([0], [100, 0, 100.1, -1, "50", null])), { answered: 1, rainy: [], clouds: [100, 0] });
  assert.deepEqual(readModels(withClouds([0], [])), { answered: 1, rainy: [] });
  // 4 clouds with 3 rain amounts: the default's own rain, or its dry sky with the models' clouds.
  const few = readModels(withClouds([0, 0, 0], [0, 0, 10, 20]));
  assert.deepEqual(decideWeather(rainyDefault, few).reading, rainyDefault);
  assert.equal(decideWeather(rainyDefault, few).record.sky, "default");
  assert.equal(decideWeather(dryDefault, few).reading.description, "despejado");
  // Rain by the count keeps the default's clouds, and the measured sun goes before the models.
  const wetCount = decideWeather(dryDefault, readModels(withClouds([1, 1, 1, 1, 0, 0], CLOUDS)));
  assert.equal(wetCount.reading.cloud, 60);
  assert.equal(wetCount.record.sky, "default");
  const sunny = decideWeather(dryDefault, answer, null, STORM_AT, { share: 0.74, ageMin: 19 });
  assert.equal(sunny.reading.cloud, 5);
  assert.equal(sunny.record.sky, "sun");
});

// ---- #660: a measured sun keeps the rain and a far storm off the air ---------------------------------------------------
test("C1: the answers of 2026-12-29 at 17:40, with the lightning satellite failing, are despejado with no rain and no storm", async () => {
  present();
  measured();
  const now = local("2026-12-29", "17:40");
  const satellites: [string, (init?: RequestInit) => Promise<Response>][] = [
    ["503", async () => new Response("down", { status: 503 })],
    ["no answer in time", (init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))],
  ];
  for (const [failure, satellite] of satellites) {
    // The default as it was written down, and with the 2 mm the log of 17:39 had.
    for (const mm of [null, 2]) {
      const label = `${failure}, ${mm ?? "its own"} mm`;
      let lightningAsks = 0;
      const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes("noaa-goes19")) {
          lightningAsks += 1;
          return satellite(init);
        }
        const body = recorded(isRadiation(u) ? "radiation-2026-12-29.json" : `open-meteo-2026-12-29-${u.includes("models=") ? "models" : "default"}-by-hand.json`);
        if (mm !== null && body.current) Object.assign(body.current, { precipitation: mm, rain: mm, showers: 0 });
        return new Response(JSON.stringify(body), { status: 200 });
      };
      const records: Recorded[] = [];
      const sent: Weather[] = [];
      const weather = startWeather((m) => sent.push(m), {
        fetch: fetcher,
        everyMs: 60_000,
        check: createWeatherCheck({ fetch: fetcher, now: () => now, satelliteTimeoutMs: 100, record: (r) => records.push(r) }).check,
      });
      await weather.ready;
      weather.stop();
      assert.ok(lightningAsks > 0, `${label}: the satellite was asked`);
      assert.equal(sent.length, 1, label);
      const [reading] = sent;
      assert.equal(reading.code, 0, label);
      assert.equal(weatherModel.lineText(reading), "28 °C · despejado · Clima: Open-Meteo.com", label);
      assert.deepEqual(reading.precipitation, { rain: 0, showers: 0, snow: 0 }, label);
      noStorm(reading, label);
      assert.equal(weatherModel.visuals(reading).rain, 0, `${label}: no rain drawn`);
      assert.deepEqual(records, [{
        models: { answered: 6, rain: 3 }, satellite: "asked", flashes: null, near: null, storm: "unchecked",
        share: 551 / 747.9, ageMin: 20, sky: "sun", decided: "despejado", default: "tormenta", defaultMm: mm ?? 0.88,
      }], label);
    }
  }
});

// Every shape of rain: the count over a dry default, and a wet default counted dry, counted wet or not counted.
const snowyDefault: Weather = { ...rainyDefault, description: "nieve", code: 73, precipitation: { rain: 0, showers: 0, snow: 0.4 } };
const sixRain = models([1, 1, 1, 1, 1, 1]);
const noRain = { rain: 0, showers: 0, snow: 0 };

test("C4: under a measured sun of 0.60 a flash 10 km away is a storm, and one 11 km away is neither a storm nor rain", async () => {
  present();
  measured();
  // The file's first flash is 10 km away at 23:00:00, and its second 11 km away 20 s later: 15 minutes after the first
  // both are in the window, and 10 s after that only the second one is.
  const run = async (time: string) => {
    const net = bucket(["23:00:20", "23:14:40"]);
    const radiation: Radiation = {
      hourly: { time: ["19:35", "19:45", "19:55"].map((t) => `2026-12-25T${t}`), shortwave_radiation: [600, 600, 600], terrestrial_radiation: [1000, 1000, 1000] },
    };
    const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
      if (isRadiation(url)) return new Response(JSON.stringify(radiation), { status: 200 });
      if (String(url).includes("models=")) return new Response(JSON.stringify(answerOf([1, 1, 1, 1, 1, 1])), { status: 200 });
      return net.fetch(url, init);
    };
    const records: Recorded[] = [];
    const { check } = createWeatherCheck({ fetch: fetcher, now: () => at(time), record: (r) => records.push(r) });
    return { reading: await check(stormDefault), record: records[0] };
  };
  const near = await run("23:15:00");
  assert.deepEqual(near.reading, stormDefault, "10 km: the storm as it came");
  assert.equal(weatherModel.visuals(near.reading).storm, true);
  assert.deepEqual(near.record, { ...near.record, flashes: 2, near: 1, storm: "lightning", share: 0.6, sky: "default" });
  const far = await run("23:15:10");
  noStorm(far.reading, "11 km");
  assert.deepEqual(far.reading.precipitation, noRain, "11 km: no rain, with the 6 models saying rain");
  assert.equal(weatherModel.visuals(far.reading).rain, 0);
  assert.equal(far.reading.description, "mayormente despejado");
  assert.deepEqual(far.record, {
    models: { answered: 6, rain: 6 }, satellite: "asked", flashes: 1, near: 0, storm: "no lightning",
    share: 0.6, ageMin: 20, sky: "sun", decided: "mayormente despejado", default: "tormenta", defaultMm: 0.6,
  });
});

test("C4: from a share of 0.60 up nothing rains and only a flash within 10 km is a storm; 0.001 under it the count and 30 km rule", () => {
  present();
  measured();
  const seen = (flashes: number, near: number) => view({ ok: true, flashes, near, newestEnd: STORM_AT });
  for (const [shortwave, description, code, cloud] of BANDS.filter(([w]) => w >= 600)) {
    const sun = shareOf(shortwave);
    const clear = (from: Weather) => ({ ...from, description, code, cloud, precipitation: noRain });
    // Any default and any count, no count included.
    for (const from of [dryDefault, rainyDefault, snowyDefault]) {
      for (const count of [sixRain, sixClear, models([1, 1, 1]), null]) {
        const label = `${shortwave / 1000} over "${from.description}", ${count?.rainy.length ?? "no"} models with rain`;
        const { reading, record } = decideWeather(from, count, null, STORM_AT, sun);
        assert.deepEqual(reading, clear(from), label);
        assert.equal(record.sky, "sun", label);
        assert.equal(record.storm, null, label);
      }
    }
    // A storm: with the lightning near it stays whatever the models say, else it is that same clear sky.
    for (const count of [sixRain, sixClear, null]) {
      const label = `${shortwave / 1000} over a storm`;
      const near = decideWeather(stormDefault, count, seen(1, 1), STORM_AT, sun);
      assert.deepEqual(near.reading, stormDefault, label);
      assert.equal(near.record.storm, "lightning", label);
      const far = decideWeather(stormDefault, count, seen(5, 0), STORM_AT, sun);
      assert.deepEqual(far.reading, clear(stormDefault), label);
      assert.equal(far.record.storm, "no lightning", label);
      for (const [failure, answer] of unconfirmed) {
        const { reading, record } = decideWeather(stormDefault, count, view(answer), STORM_AT, sun);
        assert.deepEqual(reading, clear(stormDefault), `${label}, ${failure}`);
        assert.equal(record.storm, "unchecked", `${label}, ${failure}`);
      }
    }
  }
  // 0.599, or no measurement: a flash within 30 km keeps the storm, and the count is the rain.
  for (const sun of [shareOf(599), null]) {
    assert.deepEqual(decideWeather(stormDefault, sixClear, seen(1, 0), STORM_AT, sun).reading, stormDefault);
    assert.equal(decideWeather(dryDefault, sixRain, null, STORM_AT, sun).reading.precipitation?.rain, 1);
    assert.deepEqual(decideWeather(rainyDefault, null, null, STORM_AT, sun).reading, rainyDefault);
  }
});
