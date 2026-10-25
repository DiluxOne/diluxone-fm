// Validates the messages that arrive through the WebSocket. Anything invalid is dropped whole: validate() returns null.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog, isNode ? require("./sheet.js") : root.FM.sheet);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).messages = mod;
})(typeof self !== "undefined" ? self : this, function (catalog, sheets) {
  const GREETINGS_MAX = 20;
  const AUTHOR_MAX = 60;
  const TEXT_MAX = 200;
  const WEATHER_MAX = 40;
  const NAME_MAX = 20;
  const INTERACTIONS = ["greet", "play", "treat", "pet"];

  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isText = (v, max) => typeof v === "string" && v.length <= max;
  const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

  function scene(s) {
    if (!isObject(s)) return null;
    if (typeof s.waves !== "number" || !(s.waves >= 0 && s.waves <= 1)) return null;
    if (!catalog.ESTELITA.includes(s.estelita)) return null;
    if (!catalog.TIMES_OF_DAY.includes(s.time_of_day)) return null;
    return { waves: s.waves, estelita: s.estelita, time_of_day: s.time_of_day };
  }

  function music(m) {
    if (!isObject(m)) return null;
    if (!catalog.GENRES.includes(m.genre) || !catalog.VIBES.includes(m.vibe)) return null;
    if (!isInt(m.bpm, catalog.BPM_MIN, catalog.BPM_MAX)) return null;
    return { genre: m.genre, vibe: m.vibe, bpm: m.bpm };
  }

  const validators = {
    round(m) {
      if (!isInt(m.round, 1, Number.MAX_SAFE_INTEGER)) return null;
      const s = scene(m.scene);
      const mu = music(m.music);
      if (!s || !mu || !isText(m.screen, catalog.SCREEN_MAX)) return null;
      return { type: "round", round: m.round, scene: s, music: mu, screen: m.screen };
    },
    greetings(m) {
      if (!Array.isArray(m.items)) return null;
      const items = m.items
        .filter((g) => isObject(g) && isText(g.author, AUTHOR_MAX) && typeof g.text === "string")
        .slice(0, GREETINGS_MAX)
        .map((g) => ({ author: g.author, text: g.text.slice(0, TEXT_MAX) }));
      return { type: "greetings", items };
    },
    track(m) {
      if (!isText(m.title, catalog.TITLE_MAX) || !isInt(m.number, 1, Number.MAX_SAFE_INTEGER)) return null;
      return { type: "track", title: m.title, number: m.number };
    },
    // The controller's mode (FM_MODE): only "development" turns the scene's dev features on.
    hello(m) {
      if (m.mode !== "development" && m.mode !== "production") return null;
      return { type: "hello", mode: m.mode };
    },
    status(m) {
      if (m.mode !== "normal" && m.mode !== "autopilot" && m.mode !== "off") return null;
      return { type: "status", mode: m.mode };
    },
    weather(m) {
      if (typeof m.temperature !== "number" || !(m.temperature >= -30 && m.temperature <= 50)) return null;
      if (!isText(m.description, WEATHER_MAX)) return null;
      return { type: "weather", temperature: Math.round(m.temperature), description: m.description };
    },
    track_sheet(m) {
      if (!isInt(m.number, 1, Number.MAX_SAFE_INTEGER)) return null;
      const sheet = sheets.validate(m.sheet);
      return sheet ? { type: "track_sheet", number: m.number, sheet } : null;
    },
    // A viewer comes to the beach to greet, play with, feed or pet Estelita; the name is shown on a tiny tag.
    interaction(m) {
      if (!INTERACTIONS.includes(m.kind) || typeof m.name !== "string") return null;
      const name = m.name.replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
      return name ? { type: "interaction", kind: m.kind, name } : null;
    },
    next_round(m) {
      if (!isInt(m.seconds, 1, 3600)) return null;
      return { type: "next_round", seconds: m.seconds };
    },
  };

  function validate(m) {
    if (!isObject(m) || !Object.hasOwn(validators, m.type)) return null;
    return validators[m.type](m);
  }

  return { validate, GREETINGS_MAX, INTERACTIONS };
});
