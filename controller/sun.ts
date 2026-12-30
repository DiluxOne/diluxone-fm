// The sun measured over Mar de Ajó (#659): Open-Meteo's satellite radiation, free and with no key, every 10 minutes
// and some 15 to 20 minutes late. The share of the sunlight that reaches the ground (the radiation measured there over
// the one above the atmosphere) tells a clear sky from an overcast one, which no forecast model does.
// controller/weather-check.ts asks for it with each reading and settles the sky from it.
import { argentinaDate } from "./usage.ts";
import { MAR_DE_AJO } from "./weather.ts";

type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

const URL_BASE = "https://satellite-api.open-meteo.com/v1/archive";
// The full address of the request without its query: the E2E stack points it at its fake.
const urlBase = () => process.env.FM_SATELLITE_API_BASE || URL_BASE;
const READINGS = 3; // the latest ones the share is the median of
const MAX_AGE_MS = 40 * 60 * 1000; // the newest one older than this measures nothing about now
const MIN_ABOVE = 300; // W/m² above the atmosphere: under it (a low sun, the night) the share means nothing

// `share`: 0 (no sun reaches the ground) to about 1, unrounded; `ageMin`: whole minutes since the newest reading.
export type SunAnswer = { share: number; ageMin: number };

const measure = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
// "2026-12-29T16:50", Argentina's local time (UTC-3, no daylight saving); NaN when it is anything else.
const timeMs = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? Date.parse(`${v}:00-03:00`) : Number.NaN);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// The share at `at` (ms), from the latest 3 readings; null when there are fewer, the newest is over 40
// minutes old or any had too low a sun. The times not measured yet come as null and are skipped, like anything odd or
// after `at`.
export function readSun(body: unknown, at: number): SunAnswer | null {
  const hourly = (body as { hourly?: Record<string, unknown> | null } | null | undefined)?.hourly;
  const ground = list(hourly?.shortwave_radiation);
  const above = list(hourly?.terrestrial_radiation);
  const readings: { ms: number; ground: number; above: number }[] = [];
  for (const [i, time] of list(hourly?.time).entries()) {
    const ms = timeMs(time);
    const g = ground[i];
    const a = above[i];
    if (ms <= at && measure(g) && measure(a)) readings.push({ ms, ground: g, above: a });
  }
  const latest = readings.sort((a, b) => b.ms - a.ms).slice(0, READINGS);
  if (latest.length < READINGS || at - latest[0].ms > MAX_AGE_MS || latest.some((r) => r.above < MIN_ABOVE)) return null;
  // Never rounded: 0.699 is not 0.70.
  const share = latest.map((r) => r.ground / r.above).sort((a, b) => a - b)[1];
  return { share, ageMin: Math.floor((at - latest[0].ms) / 60_000) };
}

// Asks for the day's radiation; null when the request fails, times out or has no usable measurement. Never throws.
export async function fetchSun(fetcher: Fetch, at: number, timeoutMs: number): Promise<SunAnswer | null> {
  try {
    const day = argentinaDate(at);
    const params = new URLSearchParams({
      latitude: String(MAR_DE_AJO.latitude),
      longitude: String(MAR_DE_AJO.longitude),
      hourly: "shortwave_radiation,terrestrial_radiation",
      models: "satellite_radiation_seamless",
      temporal_resolution: "native", // every 10 minutes; hourly without it
      timezone: "America/Argentina/Buenos_Aires",
      start_date: day,
      end_date: day,
    });
    const res = await fetcher(`${urlBase()}?${params}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return readSun(await res.json(), at);
  } catch {
    return null;
  }
}
