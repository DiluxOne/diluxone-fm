// Scene catalog. It mirrors schema/round.schema.json; a test keeps them in sync. The genres come from the
// presets (scene/genres.js).
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./genres.js") : root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).catalog = mod;
})(typeof self !== "undefined" ? self : this, function (genres) {
  return {
    ESTELITA: ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping", "playing_with_friend"],
    TIMES_OF_DAY: ["auto", "day", "dusk", "night"],
    GENRES: genres.ORDER,
    // A genre's styles, the first being the genre alone ({ cumbia: ["clasica", "villera", …] }).
    STYLES: genres.STYLES,
    VIBES: ["chill", "upbeat", "night"],
    // What people read on screen and write in the chat.
    GENRE_LABELS: Object.fromEntries(genres.ORDER.map((id) => [id, genres.get(id).name])),
    // One line per genre for the control center: what it sounds like.
    GENRE_MOODS: Object.fromEntries(genres.ORDER.map((id) => [id, genres.get(id).mood])),
    VIBE_LABELS: { chill: "tranqui", upbeat: "arriba", night: "de noche" },
    BPM_MIN: 60,
    BPM_MAX: 130,
    SCREEN_MAX: 60,
    TITLE_MAX: 48,
    // A track title the controller sends (#501): a library track's template, " · " and its name (40 at most).
    TRACK_TITLE_MAX: 90,
    TRACK_NAME_MAX: 40,
  };
});
