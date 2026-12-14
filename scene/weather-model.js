// The real weather and daylight of Mar de Ajó as numbers the scene can draw: moon phase, daylight windows from
// the real sunrise and sunset, a normalized reading for the renderer, the wave range the weather allows, the
// validation of the controller's `weather` message, and the dev center's presets. Pure: no DOM, no time of its own.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).weatherModel = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const SYNODIC_DAYS = 29.530588853;
  const NEW_MOON_REF = Date.UTC(2000, 0, 6, 18, 14); // a known new moon
  const DAY_MS = 86_400_000;

  // Mean synodic month from a known new moon: good to about half a day, plenty for drawing it.
  function moonPhase(date) {
    const days = ((date ? date.getTime() : Date.now()) - NEW_MOON_REF) / DAY_MS;
    const phase = (((days / SYNODIC_DAYS) % 1) + 1) % 1; // 0 new, 0.5 full
    return { phase, illumination: (1 - Math.cos(2 * Math.PI * phase)) / 2, waxing: phase < 0.5 };
  }

  function hours(hhmm) {
    if (typeof hhmm !== "string") return null;
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
    return m ? Number(m[1]) + Number(m[2]) / 60 : null;
  }

  // Dawn and dusk are windows around the real sunrise and sunset (civil twilight lasts ~25 min at this latitude;
  // the light keeps its warm colour a while longer). Defaults for when there is no reading yet.
  const DEFAULT_SUN = { sunrise: 6.5, sunset: 19.5 };
  function sunHours(sun) {
    const rise = hours(sun && sun.sunrise);
    const set = hours(sun && sun.sunset);
    return { sunrise: rise == null ? DEFAULT_SUN.sunrise : rise, sunset: set == null ? DEFAULT_SUN.sunset : set };
  }
  function periodAt(h, sun) {
    const { sunrise, sunset } = sunHours(sun);
    if (h >= sunrise - 0.6 && h < sunrise + 0.9) return "dawn";
    if (h >= sunrise + 0.9 && h < sunset - 0.6) return "day";
    if (h >= sunset - 0.6 && h < sunset + 0.8) return "dusk";
    return "night";
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const STORM_CODES = [95, 96, 99];
  const DRIZZLE_CODES = [51, 53, 55, 56, 57];
  const FOG_CODES = [45, 48];

  // What the renderer needs, all 0..1 except windX (-1..1, screen drift: the camera looks east over the sea,
  // so north is on the left; wind FROM the north drifts right).
  function visuals(w) {
    const r = w || {};
    const p = r.precipitation || {};
    const wind = r.wind || {};
    const code = num(r.code, -1);
    const storm = STORM_CODES.includes(code);
    const mm = num(p.rain, 0) + num(p.showers, 0);
    const drizzle = DRIZZLE_CODES.includes(code) || (mm > 0 && mm < 0.5);
    const rain = clamp01(mm > 0 ? 0.15 + mm / 6 : drizzle ? 0.15 : 0);
    const visibility = num(r.visibility, 50_000);
    const fogFromVisibility = clamp01((8_000 - visibility) / 7_000);
    const fog = Math.max(fogFromVisibility, FOG_CODES.includes(code) ? 0.6 : 0);
    const speed = num(wind.speed, 10);
    const dir = (num(wind.direction, 90) * Math.PI) / 180;
    return {
      cloud: clamp01(num(r.cloud, storm ? 100 : 20) / 100),
      rain: storm ? Math.max(rain, 0.6) : rain,
      drizzle,
      snow: clamp01(num(p.snow, 0) / 2),
      storm,
      fog,
      wind: clamp01(speed / 60),
      gust: clamp01(num(wind.gusts, speed) / 90),
      windX: Math.cos(dir),
    };
  }

  // How big the sea can be with this weather: a calm day allows a modest swell, wind raises the floor and the
  // ceiling, a storm brings big waves whatever the chat asks. No reading: the full range.
  function wavesRange(w) {
    if (!w) return { min: 0, max: 1 };
    const v = visuals(w);
    const kmh = v.wind * 60;
    if (v.storm) return { min: 0.75, max: 1 };
    const max = clamp01(Math.max(0.45, 0.45 + kmh / 45));
    const min = Math.min(max, clamp01(kmh / 90));
    return { min, max: Math.min(1, max) };
  }
  function clampWaves(value, w) {
    const r = wavesRange(w);
    return Math.max(r.min, Math.min(r.max, value));
  }

  // The controller's `weather` message. Old readings (temperature + description only) stay valid.
  const DESCRIPTION_MAX = 40;
  function validate(m) {
    if (!m || typeof m !== "object") return null;
    if (typeof m.temperature !== "number" || !(m.temperature >= -30 && m.temperature <= 50)) return null;
    if (typeof m.description !== "string" || !m.description || m.description.length > DESCRIPTION_MAX) return null;
    const out = { type: "weather", temperature: Math.round(m.temperature), description: m.description };
    const inRange = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
    if (Number.isInteger(m.code) && inRange(m.code, 0, 99)) out.code = m.code;
    if (inRange(m.cloud, 0, 100)) out.cloud = m.cloud;
    if (m.precipitation && typeof m.precipitation === "object") {
      const p = m.precipitation;
      if ([p.rain, p.showers, p.snow].every((v) => inRange(v, 0, 200))) out.precipitation = { rain: p.rain, showers: p.showers, snow: p.snow };
    }
    if (m.wind && typeof m.wind === "object") {
      const w = m.wind;
      if (inRange(w.speed, 0, 250) && inRange(w.direction, 0, 360) && inRange(w.gusts, 0, 300)) out.wind = { speed: w.speed, direction: w.direction, gusts: w.gusts };
    }
    if (inRange(m.visibility, 0, 100_000)) out.visibility = m.visibility;
    if (typeof m.isDay === "boolean") out.isDay = m.isDay;
    if (hours(m.sunrise) != null) out.sunrise = m.sunrise;
    if (hours(m.sunset) != null) out.sunset = m.sunset;
    if (inRange(m.moon, 0, 1)) out.moon = m.moon;
    if (m.forced === true) out.forced = true;
    return out;
  }

  // Dev center presets: complete readings, Spanish descriptions as on air.
  const calm = { speed: 8, direction: 90, gusts: 14 };
  const dry = { rain: 0, showers: 0, snow: 0 };
  const PRESETS = {
    dia_soleado: { label: "Día soleado", temperature: 26, description: "despejado", code: 0, cloud: 5, precipitation: dry, wind: calm, visibility: 40_000 },
    nublado: { label: "Nublado", temperature: 16, description: "nublado", code: 3, cloud: 95, precipitation: dry, wind: { speed: 18, direction: 160, gusts: 30 }, visibility: 20_000 },
    llovizna: { label: "Llovizna", temperature: 13, description: "llovizna", code: 53, cloud: 100, precipitation: { rain: 0.3, showers: 0, snow: 0 }, wind: { speed: 15, direction: 150, gusts: 25 }, visibility: 8_000 },
    tormenta: { label: "Tormenta", temperature: 19, description: "tormenta", code: 95, cloud: 100, precipitation: { rain: 6, showers: 3, snow: 0 }, wind: { speed: 55, direction: 120, gusts: 85 }, visibility: 3_000 },
    niebla: { label: "Niebla", temperature: 11, description: "niebla", code: 45, cloud: 100, precipitation: dry, wind: { speed: 4, direction: 90, gusts: 6 }, visibility: 400 },
    viento_fuerte: { label: "Viento fuerte", temperature: 15, description: "parcialmente nublado", code: 2, cloud: 45, precipitation: dry, wind: { speed: 48, direction: 200, gusts: 75 }, visibility: 30_000 },
    noche_luna_llena: { label: "Noche de luna llena", temperature: 14, description: "despejado", code: 0, cloud: 0, precipitation: dry, wind: calm, visibility: 40_000, moon: 0.5, hour: 23 },
  };

  // The fixed line under the live pill (#437): the reading with Open-Meteo's attribution (CC BY 4.0) in the same
  // line; null with no reading.
  function lineText(w) {
    if (!w || !Number.isFinite(w.temperature) || typeof w.description !== "string" || !w.description) return null;
    return `${w.temperature} °C · ${w.description} · Clima: Open-Meteo.com`;
  }

  return { lineText, moonPhase, periodAt, sunHours, hours, visuals, wavesRange, clampWaves, validate, PRESETS };
});
