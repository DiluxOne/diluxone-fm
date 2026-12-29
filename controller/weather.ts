// Current weather in Mar de Ajó from Open-Meteo (free, no key). The scene never reaches the internet, so the
// controller fetches it and sends it to the scene as a `weather` message.
import { createRequire } from "node:module";
import type { SceneMessage } from "./round.ts";

const require = createRequire(import.meta.url);
const weatherModel = require("../scene/weather-model.js");

const URL_BASE = "https://api.open-meteo.com/v1/forecast";
// The E2E stack points this at its fake, so the waves a test expects do not depend on the real wind.
const urlBase = () => process.env.FM_WEATHER_API_BASE || URL_BASE;
const MAR_DE_AJO = { latitude: -36.7167, longitude: -56.6833 };
const EVERY_MS = 10 * 60 * 1000;
// The E2E stack polls its fake faster (FM_WEATHER_EVERY_MS), read only next to FM_WEATHER_API_BASE: production keeps
// its 10 minutes.
function everyMs(): number {
  const ms = Number(process.env.FM_WEATHER_EVERY_MS);
  return process.env.FM_WEATHER_API_BASE && Number.isInteger(ms) && ms >= 500 ? ms : EVERY_MS;
}
const TIMEOUT_MS = 10_000;

export type Weather = Extract<SceneMessage, { type: "weather" }>;
type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

// WMO weather codes in plain Spanish, short enough for the on-air line.
const CODES: [number[], string][] = [
  [[0], "despejado"],
  [[1], "mayormente despejado"],
  [[2], "parcialmente nublado"],
  [[3], "nublado"],
  [[45, 48], "niebla"],
  [[51, 53, 55, 56, 57], "llovizna"],
  [[61, 63, 65, 66, 67], "lluvia"],
  [[71, 73, 75, 77, 85, 86], "nieve"],
  [[80, 81, 82], "chaparrones"],
  [[95, 96, 99], "tormenta"],
];

export const WEATHER_DESCRIPTIONS = CODES.map(([, description]) => description);

export function describeWeather(code: number): string | null {
  return CODES.find(([codes]) => codes.includes(code))?.[1] ?? null;
}

const CURRENT = [
  "temperature_2m", "weather_code", "cloud_cover", "precipitation", "rain", "showers", "snowfall",
  "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "visibility", "is_day",
].join(",");

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
// "2026-10-25T05:49" (already Argentina time) → "05:49".
const localTime = (iso: unknown): string | undefined => (typeof iso === "string" && /T\d{2}:\d{2}/.test(iso) ? iso.slice(11, 16) : undefined);

// One reading: what the overlay shows (temperature, description) plus what the scene draws (clouds, rain,
// wind, fog, real sunrise and sunset, the moon). Fields Open-Meteo leaves out are simply missing.
export async function fetchWeather(fetcher: Fetch = fetch, at: Date = new Date()): Promise<Weather | null> {
  const params = new URLSearchParams({
    latitude: String(MAR_DE_AJO.latitude),
    longitude: String(MAR_DE_AJO.longitude),
    current: CURRENT,
    daily: "sunrise,sunset",
    forecast_days: "1",
    timezone: "America/Argentina/Buenos_Aires",
  });
  try {
    const res = await fetcher(`${urlBase()}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = await res.json();
    const c = body?.current ?? {};
    const temperature = c.temperature_2m;
    const description = describeWeather(c.weather_code);
    if (typeof temperature !== "number" || !description) return null;
    const reading: Weather = { type: "weather", temperature: Math.round(temperature), description, code: c.weather_code };
    if (num(c.cloud_cover) !== undefined) reading.cloud = c.cloud_cover;
    if ([c.rain, c.showers, c.snowfall].some((v) => num(v) !== undefined)) {
      reading.precipitation = { rain: num(c.rain) ?? 0, showers: num(c.showers) ?? 0, snow: num(c.snowfall) ?? 0 };
    }
    if (num(c.wind_speed_10m) !== undefined && num(c.wind_direction_10m) !== undefined) {
      reading.wind = { speed: c.wind_speed_10m, direction: c.wind_direction_10m, gusts: num(c.wind_gusts_10m) ?? c.wind_speed_10m };
    }
    if (num(c.visibility) !== undefined) reading.visibility = Math.min(100_000, c.visibility);
    if (c.is_day === 0 || c.is_day === 1) reading.isDay = c.is_day === 1;
    const sunrise = localTime(body?.daily?.sunrise?.[0]);
    const sunset = localTime(body?.daily?.sunset?.[0]);
    if (sunrise) reading.sunrise = sunrise;
    if (sunset) reading.sunset = sunset;
    reading.moon = Math.round(weatherModel.moonPhase(at).phase * 1000) / 1000;
    return reading;
  } catch {
    return null;
  }
}

// Polls the weather and broadcasts each reading; a failed poll keeps the last one on screen. `check` (the
// controller's controller/weather-check.ts, #634) checks each reading before it goes out; until it answers, what
// is on air stays, and a check that fails leaves the reading as Open-Meteo gave it.
export function startWeather(
  broadcast: (message: Weather) => void,
  options: { fetch?: Fetch; everyMs?: number; check?: (reading: Weather) => Promise<Weather> } = {},
) {
  let last: Weather | null = null;
  async function poll() {
    const fetched = await fetchWeather(options.fetch);
    if (!fetched) return;
    const reading = options.check ? await options.check(fetched).catch(() => fetched) : fetched;
    last = reading;
    broadcast(reading);
  }
  const ready = poll();
  const timer = setInterval(poll, options.everyMs ?? everyMs());
  return {
    ready,
    last: () => last,
    stop: () => clearInterval(timer),
  };
}
