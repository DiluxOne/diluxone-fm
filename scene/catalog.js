// Scene catalog. It mirrors schema/round.schema.json; a test keeps them in sync.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).catalog = mod;
})(typeof self !== "undefined" ? self : this, function () {
  return {
    ESTELITA: ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping"],
    TIMES_OF_DAY: ["auto", "day", "dusk", "night"],
    GENRES: ["lofi", "bossa", "cumbia", "reggae", "electronic", "jazz"],
    VIBES: ["chill", "upbeat", "night"],
    // What people read on screen and write in the chat.
    GENRE_LABELS: { lofi: "lofi", bossa: "bossa", cumbia: "cumbia", reggae: "reggae", electronic: "electrónica", jazz: "jazz" },
    VIBE_LABELS: { chill: "tranqui", upbeat: "arriba", night: "de noche" },
    BPM_MIN: 60,
    BPM_MAX: 110,
    SCREEN_MAX: 60,
    TITLE_MAX: 48,
    ROUND_SECONDS: 180,
    nowPlaying(music) {
      return `Suena: ${this.GENRE_LABELS[music.genre]} ${this.VIBE_LABELS[music.vibe]}`;
    },
  };
});
