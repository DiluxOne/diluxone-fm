// Scene catalog. It mirrors schema/round.schema.json; a test keeps them in sync.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).catalog = mod;
})(typeof self !== "undefined" ? self : this, function () {
  return {
    ESTELITA: ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping"],
    TIMES_OF_DAY: ["auto", "day", "dusk", "night"],
    MOODS: ["calm", "beach", "mist", "soft_latin", "night", "dawn"],
    BPM_MIN: 60,
    BPM_MAX: 110,
    SCREEN_MAX: 60,
    TITLE_MAX: 48,
    ROUND_SECONDS: 180,
  };
});
