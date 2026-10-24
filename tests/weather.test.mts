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
  assert.deepEqual(w, { type: "weather", temperature: 12, description: "nublado" });
  assert.match(asked, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
  assert.match(asked, /latitude=-36\.7/);
  assert.match(asked, /current=temperature_2m%2Cweather_code/);
});

test("a failed or odd answer gives null instead of throwing", async () => {
  assert.equal(await fetchWeather(async () => new Response("nope", { status: 500 })), null);
  assert.equal(await fetchWeather(async () => new Response("{}", { status: 200 })), null);
  assert.equal(await fetchWeather(async () => { throw new Error("offline"); }), null);
});

test("startWeather broadcasts each reading and keeps the last one", async () => {
  const sent: unknown[] = [];
  const weather = startWeather((m) => sent.push(m), { fetch: okFetch, everyMs: 60_000 });
  await weather.ready;
  assert.deepEqual(sent, [{ type: "weather", temperature: 12, description: "nublado" }]);
  assert.deepEqual(weather.last(), sent[0]);
  weather.stop();
});
