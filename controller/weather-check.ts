// Checks each Open-Meteo reading before it goes on air (#634). Open-Meteo's default current conditions are one
// forecast model's output, not a measurement: on 2026-12-25 they drew a storm over a dry, overcast beach. Four
// automatic checks, with no control for anybody:
//   - It rains only when most of 6 forecast models agree (each one's current 15 minutes, 0.1 mm or more).
//   - A storm needs real lightning: NOAA's GOES-19 lightning mapper (controller/glm.ts), asked only while the
//     default reading says storm and at most once every 5 minutes. With no lightning, or nobody to confirm it (the
//     satellite failing, late or stale, #658), there is no storm and the rain is the models' count.
//   - Under a measured sun (a share of SUNNY_SHARE or more, #660) nothing rains whatever the forecast says, and only
//     lightning close by keeps a storm.
//   - A dry sky is the measured sun's (controller/sun.ts, #659) or, with no measurement, the median of 4 or more
//     models' cloud cover; else the default reading's.
// Every rule is in the pure `decideWeather`; `createWeatherCheck` does the asking. Without the models the rain is the
// default reading's, a failure never leaves a storm on air, and nothing here stops the radio.
import { MAR_DE_AJO, cloudCode, describeWeather, dry, isStorm, precipitationMm, rainy, withoutStorm, type Weather } from "./weather.ts";
import { checkSatellite, type Flashes, type SatelliteAnswer } from "./glm.ts";
import { fetchSun, type SunAnswer } from "./sun.ts";

export { cloudCode } from "./weather.ts";

type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

export const MODELS = ["ecmwf_ifs025", "gfs_seamless", "icon_seamless", "gem_seamless", "meteofrance_seamless", "ukmo_seamless"] as const;
const URL_BASE = "https://api.open-meteo.com/v1/forecast";
const urlBase = () => process.env.FM_WEATHER_API_BASE || URL_BASE;
export const TIMEOUT_MS = 10_000; // the models' request, and the measured sun's
export const SATELLITE_TIMEOUT_MS = 25_000; // the whole lightning ask, which often takes 6 to 10 s (#658)
export const RAIN_MM = 0.1; // a model says rain with this much or more in its current 15 minutes
export const MIN_MODELS = 4; // fewer answering: the rain, or the sky by the models' clouds, stays the default reading's
export const SATELLITE_EVERY_MS = 5 * 60 * 1000;
export const SATELLITE_WINDOW_MS = 15 * 60 * 1000;

// What the models said: how many answered, the amounts of the ones that say rain, and the cloud covers (%) of those
// that gave one (left out when none did).
export type ModelsAnswer = { answered: number; rainy: number[]; clouds?: number[] };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// Reads the models' answer: `minutely_15.precipitation_<model>[0]` and `cloud_cover_<model>[0]` (the current 15
// minutes; Open-Meteo's `current` gives only the first model's value when several are asked). A model answered with a
// finite number of mm >= 0; its cloud cover is one from 0 to 100, counted apart.
export function readModels(body: unknown): ModelsAnswer {
  const m = (body as { minutely_15?: Record<string, unknown> } | null)?.minutely_15 ?? {};
  const current = (name: string, valid: (v: number) => boolean) =>
    MODELS.map((model) => {
      const list = m[`${name}_${model}`];
      return Array.isArray(list) ? list[0] : undefined;
    }).filter((v): v is number => finite(v) && valid(v));
  const values = current("precipitation", (v) => v >= 0 && v < 500);
  const clouds = current("cloud_cover", (v) => v >= 0 && v <= 100);
  return { answered: values.length, rainy: values.filter((v) => v >= RAIN_MM), ...(clouds.length ? { clouds } : {}) };
}

// Asks Open-Meteo for the 6 models' current precipitation and cloud cover; null when the request fails or times out.
export async function fetchModels(fetcher: Fetch = fetch, timeoutMs = TIMEOUT_MS): Promise<ModelsAnswer | null> {
  const params = new URLSearchParams({
    latitude: String(MAR_DE_AJO.latitude),
    longitude: String(MAR_DE_AJO.longitude),
    minutely_15: "precipitation,cloud_cover",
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

const wet = (w: Weather) => (w.code >= 51 && w.code <= 99) || precipitationMm(w) > 0;

// What the satellite said, as the decision sees it.
export type SatelliteView = { asked: boolean; answer: SatelliteAnswer | null; at: number };

export type CheckRecord = {
  models: { answered: number; rain: number } | null;
  satellite: "not asked" | "asked" | "cached";
  flashes: number | null; // null: no usable answer (failed, late or stale)
  near: number | null; // the ones within 10 km, the only ones that make a storm under a measured sun
  // "no lightning": no flash close enough, 10 km under a measured sun (the share tells) and 30 km otherwise;
  // "unchecked": nobody could confirm it, so it is off the air like "no lightning"; null: the default had no storm.
  storm: "lightning" | "no lightning" | "unchecked" | null;
  share: number | null; // the sunlight that reaches the ground, measured; null: no usable measurement
  ageMin: number | null; // how old it is
  sky: "sun" | "models" | "default"; // whose sky goes out; a wet reading keeps the default's
  decided: string;
  default: string;
  defaultMm: number;
};

// From this share up the sun is measured shining, so it does not rain (#660).
const SUNNY_SHARE = 0.6;
// The sky the measured share gives (#659): its cloud cover from each limit up, named by `cloudCode` ("despejado",
// "mayormente despejado", "parcialmente nublado"). Under the last limit it is overcast.
const SUN_SKY = [[0.7, 5], [SUNNY_SHARE, 30], [0.45, 60]] as const;
const OVERCAST = 95;
const FOG_VISIBILITY_M = 8_000; // under it the scene draws fog (scene/weather-model.js)

const withCloud = (reading: Weather, cloud: number): Weather => {
  const code = cloudCode(cloud);
  return { ...reading, cloud, code, description: describeWeather(code)! };
};

const isFog = (code: number) => code === 45 || code === 48;

function measuredSky(reading: Weather, share: number): Weather {
  const cloud = SUN_SKY.find(([from]) => share >= from)?.[1];
  const sky = withCloud(reading, cloud ?? OVERCAST);
  // The sun gets through: no fog is drawn under it. Under an overcast sky the mist stays.
  if (cloud !== undefined && (sky.visibility ?? FOG_VISIBILITY_M) < FOG_VISIBILITY_M) delete sky.visibility;
  return sky;
}

// Every rule of the check: the checked reading, and what the log keeps of it. `now` is the time of the check,
// for the satellite's staleness.
export function decideWeather(reading: Weather, models: ModelsAnswer | null, satellite: SatelliteView | null = null, now = Date.now(), sun: SunAnswer | null = null): { reading: Weather; record: CheckRecord } {
  const record: CheckRecord = {
    models: models ? { answered: models.answered, rain: models.rainy.length } : null,
    satellite: satellite ? (satellite.asked ? "asked" : "cached") : "not asked",
    flashes: null,
    near: null,
    storm: null,
    share: sun?.share ?? null,
    ageMin: sun?.ageMin ?? null,
    sky: "default",
    decided: reading.description,
    default: reading.description,
    defaultMm: precipitationMm(reading),
  };
  // The rain and the storm are settled by now: only a dry sky follows the sun or, with no measurement, the models'
  // clouds, under which fog is still fog.
  const done = (decided: Weather) => {
    let out = decided;
    const clouds = models?.clouds ?? [];
    const isDry = !wet(decided);
    if (isDry && sun) {
      out = measuredSky(decided, sun.share);
      record.sky = "sun";
    } else if (isDry && clouds.length >= MIN_MODELS) {
      const cloud = median(clouds);
      out = isFog(decided.code) ? { ...decided, cloud } : withCloud(decided, cloud);
      record.sky = "models";
    }
    record.decided = out.description;
    return { reading: out, record };
  };
  const counted = models !== null && models.answered >= MIN_MODELS;
  const sunny = sun !== null && sun.share >= SUNNY_SHARE;
  if (isStorm(reading.code)) {
    const a = satellite?.answer;
    const usable = a?.ok === true && a.newestEnd >= now - SATELLITE_WINDOW_MS ? a : null;
    record.flashes = usable?.flashes ?? null;
    record.near = usable?.near ?? null;
    // Under a measured sun a storm 11 km away is somebody else's.
    if (usable && (sunny ? usable.near : usable.flashes) >= 1) {
      record.storm = "lightning";
      return done(reading);
    }
    record.storm = usable ? "no lightning" : "unchecked";
  }
  // Not a storm from here on. The sun shining rules over any forecast of rain, the count's and the default's.
  if (sunny) return done(wet(reading) ? dry(reading) : reading);
  // The rain is the models' count or, uncounted, the default reading's own.
  if (!counted) return done(withoutStorm(reading));
  if (models.rainy.length > models.answered / 2) return done(rainy(reading, median(models.rainy)));
  // No rain by the count: a wet reading becomes its sky by cloud cover; a dry one (clear, cloudy, fog) stays.
  return done(wet(reading) || record.storm ? dry(reading) : reading);
}

export type WeatherCheckOptions = {
  fetch?: Fetch;
  now?: () => number;
  record?: (record: CheckRecord) => void; // what the log keeps of each check: counts and decisions only
  timeoutMs?: number;
  satelliteTimeoutMs?: number;
  satellite?: (now: number, signal: AbortSignal) => Promise<SatelliteAnswer>;
};

// The check the poll runs on each reading: the models and the measured sun (each given up after 10 s) and, in a storm
// and at most once every 5 minutes, the satellite (after 25 s), in parallel. A failed or late ask counts as an ask.
export function createWeatherCheck(options: WeatherCheckOptions = {}) {
  const now = options.now ?? Date.now;
  const files = new Map<string, Flashes>(); // the satellite's files read, kept while they are in its window
  const satellite = options.satellite ?? ((at: number, signal: AbortSignal) => checkSatellite(options.fetch ?? fetch, at, signal, files));
  let last: { answer: Promise<SatelliteAnswer>; at: number } | null = null;
  let asks = 0;

  // One ask, with its answer or `timeout`: one timer gives it up and aborts its requests. It never rejects.
  async function ask(at: number): Promise<SatelliteAnswer> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<SatelliteAnswer>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, reason: "timeout" });
        controller.abort();
      }, options.satelliteTimeoutMs ?? SATELLITE_TIMEOUT_MS);
      timer.unref?.();
    });
    // In a closure of its own: a satellite that throws at once is a failed answer too, and the models still count.
    const asked = (async () => satellite(at, controller.signal))().catch((): SatelliteAnswer => ({ ok: false, reason: "http" }));
    const answer = await Promise.race([asked, late]);
    clearTimeout(timer);
    return answer;
  }

  // The answer of the last 5 minutes, waiting for it when its ask is still in progress, or a new one.
  async function askSatellite(at: number): Promise<SatelliteView> {
    if (last && at - last.at < SATELLITE_EVERY_MS) return { asked: false, answer: await last.answer, at: last.at };
    asks += 1;
    const answer = ask(at);
    last = { answer, at };
    return { asked: true, answer: await answer, at };
  }

  async function check(reading: Weather): Promise<Weather> {
    try {
      const at = now();
      const [models, sun, sat] = await Promise.all([
        fetchModels(options.fetch, options.timeoutMs),
        fetchSun(options.fetch ?? fetch, at, options.timeoutMs ?? TIMEOUT_MS),
        isStorm(reading.code) ? askSatellite(at) : Promise.resolve(null),
      ]);
      const { reading: out, record } = decideWeather(reading, models, sat, now(), sun);
      options.record?.(record);
      return out;
    } catch {
      return withoutStorm(reading);
    }
  }
  return { check, satelliteAsks: () => asks };
}
