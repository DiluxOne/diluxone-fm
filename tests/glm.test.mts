import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import type { Weather } from "../controller/weather.ts";

// Loaded so the tests fail on an assertion, not an import, where the check does not exist yet (test first).
const weatherCheck = await import("../controller/weather-check.ts").catch(() => null);
const glm = await import("../controller/glm.ts").catch(() => null);
const present = () => assert.ok(weatherCheck && glm, "controller/weather-check.ts and controller/glm.ts check each reading (#634)");
const { checkSatellite, countFlashes, distanceKm, listingUrls, parseListing, readFlashes } = (glm ?? {}) as typeof import("../controller/glm.ts");
// The beach, as the satellite check measures from it.
const BEACH = { latitude: -36.7167, longitude: -56.6833 };
const { decideWeather, readModels, MODELS } = (weatherCheck ?? {}) as typeof import("../controller/weather-check.ts");

const require = createRequire(import.meta.url);
const weatherModel = require("../scene/weather-model.js");
const fixture = (name: string) => new URL(`./fixtures/weather/${name}`, import.meta.url);
const arrayBuffer = (name: string) => {
  const b = fs.readFileSync(fixture(name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const MIN = 60_000;
const NOW = Date.parse("2026-12-25T23:15:00Z");
const KM_PER_DEG = (Math.PI / 180) * 6371.0088;
// The latitude `km` north of the beach (along its meridian the haversine distance is the arc).
const north = (km: number) => BEACH.latitude + km / KM_PER_DEG;

const storm: Weather = {
  type: "weather", temperature: 22, description: "tormenta", code: 95, cloud: 100,
  precipitation: { rain: 0.6, showers: 0, snow: 0 }, wind: { speed: 17, direction: 137, gusts: 29 },
};
const models = (values: number[]) => readModels({ minutely_15: Object.fromEntries(MODELS.map((m, i) => [`precipitation_${m}`, [values[i]]])) });
const satellite = (flashes: number) => ({ asked: true, at: NOW, answer: { ok: true as const, flashes, near: 0, newestEnd: NOW - MIN } });

test("#634 C4: a flash counts within 30 km and 15 minutes, both inclusive", () => {
  present();
  const at30 = north(30);
  assert.ok(distanceKm(at30, BEACH.longitude) <= 30 && distanceKm(at30, BEACH.longitude) > 29.999);
  const one = (lat: number, time: number) => countFlashes({ lat: [lat], lon: [BEACH.longitude], time: [time] }, NOW);
  assert.equal(one(at30, NOW - 15 * MIN), 1, "30 km and 15 minutes count");
  assert.equal(one(north(31), NOW - 15 * MIN), 0, "31 km does not");
  assert.equal(one(at30, NOW - 16 * MIN), 0, "16 minutes old does not");
  assert.equal(one(north(31), NOW), 0);
  assert.equal(one(at30, NOW + 1000), 0, "a flash after now does not");
  assert.equal(one(BEACH.latitude, NOW - 15 * MIN - 1), 0);
  assert.equal(one(BEACH.latitude, NOW), 1);
});

test("#634 C4: the edges in a real GLM file: a flash at 30 km counts at 15 minutes, not at 16, and one at 31 km never", () => {
  present();
  const edges = readFlashes(arrayBuffer("glm-edges.nc"));
  const t0 = Date.parse("2026-12-25T23:00:00Z");
  assert.equal(edges.time[0], t0);
  assert.ok(Math.abs(distanceKm(edges.lat[0], edges.lon[0]) - 30) < 0.001);
  assert.ok(Math.abs(distanceKm(edges.lat[1], edges.lon[1]) - 31) < 0.001);
  assert.equal(countFlashes(edges, t0 + 15 * MIN), 1, "the flash at 30 km, 15 minutes old");
  assert.equal(countFlashes(edges, t0 + 16 * MIN), 0, "16 minutes old: none");
  // The recorded file: 443 flashes, none within 30 km.
  const quiet = readFlashes(arrayBuffer("glm-no-flash.nc"));
  assert.equal(quiet.lat.length, 443);
  assert.equal(countFlashes(quiet, Date.parse("2026-12-25T23:00:20Z")), 0);
  assert.ok(Array.from(quiet.time).every((t) => t >= t0 - 5000 && t <= t0 + 21_000), "flash times inside the file's 20 s");
  assert.throws(() => readFlashes(new ArrayBuffer(64)));
});

test("#634 C4: the listing's keys are matched strictly, and the window lists the hour before when it crosses it", () => {
  present();
  const files = parseListing(fs.readFileSync(fixture("glm-listing.xml"), "utf8"));
  assert.equal(files.length, 4, "the odd key is left out");
  assert.equal(files[0].start, Date.parse("2026-12-25T23:00:00Z"));
  assert.equal(files[0].end, Date.parse("2026-12-25T23:00:20Z"));
  assert.equal(files[3].end, Date.parse("2026-12-25T23:01:20Z"));
  assert.deepEqual(listingUrls(NOW), ["https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=GLM-L2-LCFA/2026/359/23/"]);
  assert.deepEqual(listingUrls(Date.parse("2027-01-01T00:10:00Z")), [
    "https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=GLM-L2-LCFA/2026/365/23/",
    "https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=GLM-L2-LCFA/2027/001/00/",
  ]);
});

test("#634 C4: the satellite check reads the files of the window from the bucket", async () => {
  present();
  const listing = fs.readFileSync(fixture("glm-listing.xml"), "utf8");
  const asked: string[] = [];
  const fetcher = async (url: string | URL | Request) => {
    const u = String(url);
    asked.push(u);
    if (u.includes("list-type=2")) return new Response(listing, { status: 200 });
    // The first file holds the edges; the others are the recorded quiet one.
    return new Response(fs.readFileSync(fixture(u.includes("s20263592300000") ? "glm-edges.nc" : "glm-no-flash.nc")), { status: 200 });
  };
  assert.deepEqual(await checkSatellite(fetcher, NOW), { ok: true, flashes: 1, near: 0, newestEnd: Date.parse("2026-12-25T23:01:20Z") });
  assert.equal(asked.length, 5, "one listing and the 4 files");
  assert.ok(asked.every((u) => u.startsWith("https://noaa-goes19.s3.amazonaws.com/")));
  // 16 minutes after the flash, the first file is out of the window, and the flash is not counted.
  asked.length = 0;
  const later = await checkSatellite(fetcher, Date.parse("2026-12-25T23:16:00Z"));
  assert.deepEqual(later, { ok: true, flashes: 0, near: 0, newestEnd: Date.parse("2026-12-25T23:01:20Z") });
});

test("C7: near counts the flashes within 10 km, inclusive, next to the ones within 30 km", () => {
  present();
  const { NEAR_KM, RADIUS_KM } = glm!;
  assert.deepEqual([NEAR_KM, RADIUS_KM], [10, 30]);
  const at = (km: number, radius?: number) => countFlashes({ lat: [north(km)], lon: [BEACH.longitude], time: [NOW] }, NOW, radius);
  assert.ok(distanceKm(north(9.9999), BEACH.longitude) <= 10);
  assert.equal(at(9.9999, NEAR_KM), 1);
  assert.equal(at(10.001, NEAR_KM), 0);
  assert.equal(at(10.001), 1, "30 km with no radius given");
  assert.equal(at(30.001), 0);
  // The limit itself counts: a flash measured at exactly the radius.
  const d = distanceKm(north(10), BEACH.longitude);
  assert.equal(at(10, d), 1);
  assert.equal(at(10, d - 1e-9), 0);
});

test("C7: glm-near.nc has a flash at 10 km and one at 11 km 20 s later, and the window leaves the second alone", async () => {
  present();
  const near = readFlashes(arrayBuffer("glm-near.nc"));
  const t0 = Date.parse("2026-12-25T23:00:00Z");
  assert.deepEqual([near.time[0], near.time[1]], [t0, t0 + 20_000]);
  const [ten, eleven] = [0, 1].map((i) => distanceKm(near.lat[i], near.lon[i]));
  assert.ok(ten <= 10 && ten > 9.999, `${ten} km`);
  assert.ok(Math.abs(eleven - 11) < 0.001, `${eleven} km`);
  const listing = "<ListBucketResult><Contents><Key>GLM-L2-LCFA/2026/359/23/OR_GLM-L2-LCFA_G19_s20263592300000_e20263592300200_c20263592300223.nc</Key></Contents></ListBucketResult>";
  const fetcher = async (url: string | URL | Request) => new Response(String(url).includes("list-type=2") ? listing : fs.readFileSync(fixture("glm-near.nc")), { status: 200 });
  const newestEnd = t0 + 20_000;
  // The same answers with the files kept from one ask to the next, and with none.
  const kept = new Map();
  for (const files of [undefined, kept, kept]) {
    assert.deepEqual(await checkSatellite(fetcher, t0 + 15 * MIN, undefined, files), { ok: true, flashes: 2, near: 1, newestEnd });
    assert.deepEqual(await checkSatellite(fetcher, t0 + 15 * MIN + 10_000, undefined, files), { ok: true, flashes: 1, near: 0, newestEnd });
  }
  assert.equal(kept.size, 1);
});

test("#634 C4: a storm with no flash within 30 km in 15 minutes is no storm, and the rain is the models' count", () => {
  present();
  // 2 of 6 say rain: no rain, no storm, the sky by cloud cover.
  const dry = decideWeather(storm, models([0.31, 0.08, 0, 0, 0, 0.2]), satellite(0), NOW);
  assert.equal(dry.reading.description, "nublado");
  assert.equal(dry.reading.code, 3);
  assert.deepEqual(dry.reading.precipitation, { rain: 0, showers: 0, snow: 0 });
  assert.equal(weatherModel.visuals(dry.reading).storm, false);
  assert.equal(dry.record.storm, "no lightning");
  // 4 of 6 say rain: rain at their median, never a storm code.
  const wet = decideWeather(storm, models([0.31, 0.8, 0.2, 1.5, 0, 0]), satellite(0), NOW);
  assert.equal(wet.reading.description, "lluvia");
  assert.deepEqual(wet.reading.precipitation, { rain: 0.56, showers: 0, snow: 0 });
  assert.equal(weatherModel.visuals(wet.reading).storm, false);
  // Fewer than 4 models: the default reading's rain, described as rain.
  const uncounted = decideWeather(storm, null, satellite(0), NOW);
  assert.equal(uncounted.reading.description, "lluvia");
  assert.deepEqual(uncounted.reading.precipitation, { rain: 0.6, showers: 0, snow: 0 });
  // One flash (the one at 30 km and 15 minutes): it stays a storm, with its rain, whatever the models say.
  const lightning = decideWeather(storm, models([0, 0, 0, 0, 0, 0]), satellite(1), NOW);
  assert.deepEqual(lightning.reading, storm);
  assert.equal(lightning.record.storm, "lightning");
});

test("the E2E fake's bucket listing never echoes what the request sent (no reflected markup)", async (t) => {
  const { startFakeYouTube } = await import("./fake-youtube/server.mjs");
  const fake = await startFakeYouTube({ port: 0, grpcPort: 0 });
  t.after(() => fake.close());
  const evil = "<script>alert(1)</script>";
  const res = await fetch(`${fake.url}/glm/?list-type=2&prefix=${encodeURIComponent(evil)}`);
  const body = await res.text();
  assert.equal(body.includes("<script>"), false);
  assert.equal(body.includes(evil), false);
  // A real prefix still lists the files ending in its hour (the newest one ends 20 s before the request).
  const d = new Date(Date.now() - 25_000);
  const doy = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const prefix = `GLM-L2-LCFA/${d.getUTCFullYear()}/${String(doy).padStart(3, "0")}/${String(d.getUTCHours()).padStart(2, "0")}/`;
  const listed = await (await fetch(`${fake.url}/glm/?list-type=2&prefix=${encodeURIComponent(prefix)}`)).text();
  assert.ok(parseListing(listed).length >= 1, "the hour's files are listed");
});
