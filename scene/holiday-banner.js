// The holiday banner's rules (#690): what a config may hold and the days it shows, for the scene and, in Node, for the
// controller. No DOM and no clock of its own: scene/overlay.js draws the row and asks `shown` with FM.clock's time.
// What a text may say on air (links, artists, promotion) is not checked here.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).holidayBanner = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const LIMITS = { textsMin: 1, textsMax: 5, textMax: 40 }; // the texts a banner on air has, and the characters of each
  const COLORS = ["dorado", "celeste", "rosa", "verde"]; // `.holiday-banner.color-…` in scene/styles.css
  const KEYS = ["enabled", "texts", "color", "from", "to"];
  const ARGENTINA_MS = 3 * 3600_000; // UTC−3, no daylight saving

  function defaults() {
    return { enabled: false, texts: [], color: "dorado", from: "", to: "" };
  }

  // A day that exists, as YYYY-MM-DD: 2027-02-30 is not one.
  function isDay(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }

  // Whether `config` has the shape of a banner: exactly its keys, each with a value it may have. One with no text or no
  // day is valid (the defaults are); `shown` keeps it off the air.
  function check(config) {
    if (typeof config !== "object" || config === null || Array.isArray(config)) return false;
    const keys = Object.keys(config);
    if (keys.length !== KEYS.length || !KEYS.every((k) => keys.includes(k))) return false;
    const { enabled, texts, color, from, to } = config;
    if (typeof enabled !== "boolean" || !COLORS.includes(color)) return false;
    if (!Array.isArray(texts) || texts.length > LIMITS.textsMax) return false;
    if (!texts.every((t) => typeof t === "string" && t.trim() !== "" && t.length <= LIMITS.textMax)) return false;
    if (![from, to].every((d) => d === "" || isDay(d))) return false;
    return !from || !to || from <= to;
  }

  // Whether a valid config is on air at `ms`: on, with a text, and today in Argentina between its first and last day,
  // both included. With a day missing it never shows, so nothing stays on air without an end.
  function shown(config, ms) {
    if (!config.enabled || config.texts.length < LIMITS.textsMin || !config.from || !config.to) return false;
    const today = new Date(ms - ARGENTINA_MS).toISOString().slice(0, 10);
    return config.from <= today && today <= config.to;
  }

  return { LIMITS, COLORS, defaults, check, shown };
});
