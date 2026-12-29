// How many people fish on the pier (#576): a pure planner the beach's life (scene/life.js) asks how many it wants,
// by the scene's real period of the day and the real weather. The pier (scene/pier.js) walks them in and out.
//
// - night (the small hours included): 2 to 4; dawn and dusk: 2 to 5; day: 1 to 3.
// - a storm, wind from 50 km/h or gusts from 70 km/h: nobody. Rain or drizzle: 1 or 2. Below 8 °C: one fewer at
//   the top. With no weather reading (temperature and description both null) the hour alone decides.
// - the beach's density: 0 leaves the pier empty, over 1.5 adds one at the top, as the beach's other caps do.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).pierCrowd = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const RANGES = { night: [2, 4], dawn: [2, 5], dusk: [2, 5], day: [1, 3] };
  const RAIN = [1, 2];
  const STORM_WIND_KMH = 50;
  const STORM_GUST_KMH = 70;
  const GUST_FULL_KMH = 90; // the scene's gust is 0..1 of 90 km/h (scene/weather-model.js)
  const COLD_C = 8;
  const MIN_GAP_M = 2; // two people fishing stand at least this far apart along the rail
  const MAX = 6; // the most the pier ever holds (the fullest range plus the density's one)

  // The period a bare hour falls in, for when the scene gives none (dawn and dusk around 6:30 and 19:30).
  function periodOfHour(hour) {
    const h = ((Number(hour) % 24) + 24) % 24;
    if (h >= 5.5 && h < 7.5) return "dawn";
    if (h >= 7.5 && h < 18.5) return "day";
    if (h >= 18.5 && h < 20.5) return "dusk";
    return "night";
  }

  const hasReading = (w) => Boolean(w) && !(w.temperature == null && w.description == null);

  // A storm, or wind nobody fishes in: everyone reels in and goes.
  function stormy(w) {
    if (!hasReading(w)) return false;
    return Boolean(w.storm || (Number(w.windKmh) || 0) >= STORM_WIND_KMH || (Number(w.gust) || 0) * GUST_FULL_KMH >= STORM_GUST_KMH);
  }

  // Rain or drizzle (the beach's own test: scene/life.js raining).
  function wet(w) {
    if (!hasReading(w)) return false;
    return Boolean((w.precipitation || 0) > 0.03 || w.drizzle || (w.snow || 0) > 0.03 || w.storm);
  }

  const cold = (w) => hasReading(w) && typeof w.temperature === "number" && w.temperature < COLD_C;

  // [fewest, most] people fishing now.
  function range(period, weather, density, hour) {
    const p = RANGES[period] ? period : periodOfHour(hour);
    const d = density === undefined || density === null ? 1 : Number(density) || 0;
    if (d <= 0 || stormy(weather)) return [0, 0];
    let [lo, hi] = wet(weather) ? RAIN : RANGES[p];
    if (cold(weather)) hi = Math.max(lo, hi - 1);
    if (d > 1.5) hi += 1;
    return [lo, Math.min(MAX, hi)];
  }

  // A number drawn in the range, every value as likely.
  function target(period, weather, hour, rnd, density) {
    const [lo, hi] = range(period, weather, density, hour);
    const r = typeof rnd === "function" ? rnd() : Math.random();
    return Math.min(hi, lo + Math.floor(r * (hi - lo + 1)));
  }

  return { RANGES, RAIN, MIN_GAP_M, MAX, COLD_C, STORM_WIND_KMH, STORM_GUST_KMH, periodOfHour, hasReading, stormy, wet, cold, range, target };
});
