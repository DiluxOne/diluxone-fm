// Checks each Open-Meteo reading before it goes on air (#634). Open-Meteo's default current conditions are one
// forecast model's output, not a measurement: on 2026-12-25 they drew a storm over a dry, overcast beach. Two
// automatic checks, with no control for anybody:
//   - It rains only when most of 6 forecast models agree (each one's current 15 minutes, 0.1 mm or more).
//   - A storm needs real lightning: NOAA's GOES-19 lightning mapper (controller/glm.ts), asked only while the
//     default reading says storm and at most once every 5 minutes.
// Every rule is in the pure `decideWeather`; `createWeatherCheck` does the asking. A failure of either check
// leaves the default reading's rain or storm, and never stops the radio.
import { describeWeather, type Weather } from "./weather.ts";
import { checkSatellite, type SatelliteAnswer } from "./glm.ts";

type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

export const MODELS = ["ecmwf_ifs025", "gfs_seamless", "icon_seamless", "gem_seamless", "meteofrance_seamless", "ukmo_seamless"] as const;
const URL_BASE = "https://api.open-meteo.com/v1/forecast";
const urlBase = () => process.env.FM_WEATHER_API_BASE || URL_BASE;
const MAR_DE_AJO = { latitude: -36.7167, longitude: -56.6833 };
export const TIMEOUT_MS = 10_000;
export const RAIN_MM = 0.1; // a model says rain with this much or more in its current 15 minutes
export const MIN_MODELS = 4; // fewer answering: the rain stays the default reading's
export const SATELLITE_EVERY_MS = 5 * 60 * 1000;
export const SATELLITE_WINDOW_MS = 15 * 60 * 1000;
const STORM_CODES = [95, 96, 99];

// What the models said: how many answered, and the amounts of the ones that say rain.
export type ModelsAnswer = { answered: number; rainy: number[] };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// Reads the models' answer: `minutely_15.precipitation_<model>[0]` (the current 15 minutes; Open-Meteo's `current`
// gives only the first model's value when several are asked). A model answered with a finite number >= 0.
export function readModels(body: unknown): ModelsAnswer {
  const m = (body as { minutely_15?: Record<string, unknown> } | null)?.minutely_15 ?? {};
  const values = MODELS.map((model) => {
    const list = m[`precipitation_${model}`];
    return Array.isArray(list) ? list[0] : undefined;
  }).filter((v): v is number => finite(v) && v >= 0 && v < 500);
  return { answered: values.length, rainy: values.filter((v) => v >= RAIN_MM) };
}

// Asks Open-Meteo for the 6 models' current precipitation; null when the request fails or times out.
export async function fetchModels(fetcher: Fetch = fetch, timeoutMs = TIMEOUT_MS): Promise<ModelsAnswer | null> {
  const params = new URLSearchParams({
    latitude: String(MAR_DE_AJO.latitude),
    longitude: String(MAR_DE_AJO.longitude),
    minutely_15: "precipitation",
    forecast_minutely_15: "1",
    models: MODELS.join(","),
    timezone: "America/Argentina/Buenos_Aires",
  });
  try {
    const res = await fetcher(`${urlBase()}?${params}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return readModels(await res.json());
  } catch {
    return null;
  }
}

// The median, an even count's being the mean of the two in the middle, to 2 decimals.
export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return 0;
  const mid = Math.floor(v.length / 2);
  const m = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  return Math.round(m * 100) / 100;
}

// The sky with no rain, by the reading's cloud cover (none: overcast).
export function cloudCode(cloud: number | undefined): number {
  if (!finite(cloud)) return 3;
  if (cloud < 20) return 0;
  if (cloud < 45) return 1;
  if (cloud < 80) return 2;
  return 3;
}

const isStorm = (code: number) => STORM_CODES.includes(code);
const total = (w: Weather) => (w.precipitation ? w.precipitation.rain + w.precipitation.showers + w.precipitation.snow : 0);
const wet = (w: Weather) => (w.code >= 51 && w.code <= 99) || total(w) > 0;

// Rain with no storm: "nieve", "chaparrones", "lluvia" or "llovizna", in that order, with that description's own code.
function rainy(reading: Weather, mm: number): Weather {
  const p = reading.precipitation;
  if (p && p.snow > 0) return { ...reading, code: 71, description: describeWeather(71)!, precipitation: { rain: 0, showers: 0, snow: mm } };
  if (p && p.showers > 0) return { ...reading, code: 80, description: describeWeather(80)!, precipitation: { rain: 0, showers: mm, snow: 0 } };
  const code = mm >= 0.5 ? 61 : 51;
  return { ...reading, code, description: describeWeather(code)!, precipitation: { rain: mm, showers: 0, snow: 0 } };
}

function dry(reading: Weather): Weather {
  const code = cloudCode(reading.cloud);
  return { ...reading, code, description: describeWeather(code)!, precipitation: { rain: 0, showers: 0, snow: 0 } };
}

// What the satellite said, as the decision sees it.
export type SatelliteView = { asked: boolean; answer: SatelliteAnswer | null; at: number };

export type CheckRecord = {
  models: { answered: number; rain: number } | null;
  satellite: "not asked" | "asked" | "cached";
  flashes: number | null; // null: no usable answer (failed, late or stale)
  storm: "lightning" | "no lightning" | "unchecked" | null; // null: the default reading had no storm
  decided: string;
  default: string;
  defaultMm: number;
};

// Every rule of the check: the checked reading, and what the log keeps of it. `now` is the time of the check,
// for the satellite's staleness.
export function decideWeather(reading: Weather, models: ModelsAnswer | null, satellite: SatelliteView | null = null, now = Date.now()): { reading: Weather; record: CheckRecord } {
  const record: CheckRecord = {
    models: models ? { answered: models.answered, rain: models.rainy.length } : null,
    satellite: satellite ? (satellite.asked ? "asked" : "cached") : "not asked",
    flashes: null,
    storm: null,
    decided: reading.description,
    default: reading.description,
    defaultMm: Math.round(total(reading) * 100) / 100,
  };
  const done = (out: Weather) => {
    record.decided = out.description;
    return { reading: out, record };
  };
  const counted = models !== null && models.answered >= MIN_MODELS;
  if (isStorm(reading.code)) {
    const a = satellite?.answer;
    const fresh = a?.ok === true && a.newestEnd >= now - SATELLITE_WINDOW_MS;
    if (!a || a.ok !== true || !fresh) {
      record.storm = "unchecked";
      return done(reading);
    }
    record.flashes = a.flashes;
    if (a.flashes >= 1) {
      record.storm = "lightning";
      return done(reading);
    }
    record.storm = "no lightning";
    // No lightning: no storm, and the rain is the models' count (or, uncounted, the default reading's rain).
    if (!counted) return done(total(reading) > 0 ? rainy(reading, Math.round(total(reading) * 100) / 100) : dry(reading));
  }
  if (!counted) return done(reading);
  if (models.rainy.length > models.answered / 2) return done(rainy(reading, median(models.rainy)));
  // No rain by the count: a wet reading becomes its sky by cloud cover; a dry one (clear, cloudy, fog) stays.
  return done(wet(reading) || record.storm ? dry(reading) : reading);
}

// The log line: counts and decisions only.
export function checkLine(r: CheckRecord): string {
  const models = r.models ? `models ${r.models.rain}/${r.models.answered} rain (${r.models.answered} answered)` : "models failed";
  const satellite = r.satellite === "not asked" ? "satellite not asked" : `satellite ${r.satellite} ${r.flashes === null ? "no answer" : `flashes ${r.flashes}`}`;
  return `weather check: ${models}, ${satellite}, decided ${r.decided} (default ${r.default} ${r.defaultMm}mm)`;
}

export type WeatherCheckOptions = {
  fetch?: Fetch;
  now?: () => number;
  log?: (line: string) => void;
  timeoutMs?: number;
  satellite?: (now: number, signal: AbortSignal) => Promise<SatelliteAnswer>;
};

// The check the poll runs on each reading: the models and (in a storm, at most once every 5 minutes) the
// satellite, in parallel, each given up after 10 s. A failed or late ask counts as an ask.
export function createWeatherCheck(options: WeatherCheckOptions = {}) {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const satellite = options.satellite ?? ((at: number, signal: AbortSignal) => checkSatellite(options.fetch ?? fetch, at, signal));
  let cached: { answer: SatelliteAnswer | null; at: number } | null = null;
  let asks = 0;

  async function askSatellite(at: number): Promise<SatelliteView> {
    if (cached && at - cached.at < SATELLITE_EVERY_MS) return { asked: false, answer: cached.answer, at: cached.at };
    asks += 1;
    cached = { answer: null, at };
    const signal = AbortSignal.timeout(timeoutMs);
    const late = new Promise<null>((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref?.();
    });
    const answer = await Promise.race([satellite(at, signal).catch((): SatelliteAnswer => ({ ok: false, reason: "http" })), late]);
    cached = { answer: answer ?? { ok: false, reason: "timeout" }, at };
    return { asked: true, answer: cached.answer, at };
  }

  async function check(reading: Weather): Promise<Weather> {
    try {
      const at = now();
      const [models, sat] = await Promise.all([
        fetchModels(options.fetch, timeoutMs),
        isStorm(reading.code) ? askSatellite(at) : Promise.resolve(null),
      ]);
      const { reading: out, record } = decideWeather(reading, models, sat, now());
      options.log?.(checkLine(record));
      return out;
    } catch {
      return reading;
    }
  }
  return { check, satelliteAsks: () => asks };
}
