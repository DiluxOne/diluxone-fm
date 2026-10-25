import test from "node:test";
import assert from "node:assert/strict";
import { describeWeather, fetchWeather, startWeather } from "../controller/weather.ts";

test("describes the WMO weather codes in plain Spanish", () => {
  assert.equal(describeWeather(0), "despejado");
  assert.equal(describeWeather(1), "mayormente despejado");
  assert.equal(describeWeather(2), "parcialmente nublado");
  assert.equal(describeWeather(3), "nublado");
  assert.equal(describeWeather(45), "niebla");
  assert.equal(describeWeather(53), "llovizna");
  assert.equal(describeWeather(63), "lluvia");
  assert.equal(describeWeather(81), "chaparrones");
  assert.equal(describeWeather(95), "tormenta");
  assert.equal(describeWeather(1234), null);
});

const body = { current: { temperature_2m: 11.9, weather_code: 3 } };
const okFetch = async () => new Response(JSON.stringify(body), { status: 200 });

test("fetches Mar de Ajó from Open-Meteo", async () => {
  let asked = "";
  const w = await fetchWeather(async (url: string | URL | Request) => {
    asked = String(url);
    return okFetch();
  });
  assert.deepEqual({ type: w?.type, temperature: w?.temperature, description: w?.description, code: w?.code }, { type: "weather", temperature: 12, description: "nublado", code: 3 });
  assert.match(asked, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
  assert.match(asked, /latitude=-36\.7/);
  assert.match(asked, /current=temperature_2m%2Cweather_code/);
});

test("a failed or odd answer gives null instead of throwing", async () => {
  assert.equal(await fetchWeather(async () => new Response("nope", { status: 500 })), null);
  assert.equal(await fetchWeather(async () => new Response("{}", { status: 200 })), null);
  assert.equal(await fetchWeather(async () => { throw new Error("offline"); }), null);
});

test("reads the full current weather, sunrise and sunset, and adds the moon phase", async () => {
  const full = {
    current: {
      temperature_2m: 10.9, weather_code: 2, cloud_cover: 60, precipitation: 0, rain: 0, showers: 0, snowfall: 0,
      wind_speed_10m: 23.1, wind_direction_10m: 158, wind_gusts_10m: 47.2, visibility: 37460, is_day: 0,
    },
    daily: { sunrise: ["2026-10-25T05:49"], sunset: ["2026-10-25T19:12"] },
  };
  let asked = "";
  const w = await fetchWeather(async (url: string | URL | Request) => {
    asked = String(url);
    return new Response(JSON.stringify(full), { status: 200 });
  }, new Date("2026-10-26T04:12:00Z"));
  assert.ok(w);
  assert.equal(w.temperature, 11);
  assert.equal(w.description, "parcialmente nublado");
  assert.equal(w.code, 2);
  assert.equal(w.cloud, 60);
  assert.deepEqual(w.precipitation, { rain: 0, showers: 0, snow: 0 });
  assert.deepEqual(w.wind, { speed: 23.1, direction: 158, gusts: 47.2 });
  assert.equal(w.visibility, 37460);
  assert.equal(w.isDay, false);
  assert.equal(w.sunrise, "05:49");
  assert.equal(w.sunset, "19:12");
  assert.ok(Math.abs((w.moon ?? 0) - 0.5) < 0.03);
  assert.match(asked, /cloud_cover/);
  assert.match(asked, /wind_speed_10m/);
  assert.match(asked, /daily=sunrise%2Csunset/);
});

test("startWeather broadcasts each reading and keeps the last one", async () => {
  const sent: unknown[] = [];
  const weather = startWeather((m) => sent.push(m), { fetch: okFetch, everyMs: 60_000 });
  await weather.ready;
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...(sent[0] as object), moon: undefined }, { type: "weather", temperature: 12, description: "nublado", code: 3, moon: undefined });
  assert.deepEqual(weather.last(), sent[0]);
  weather.stop();
});
