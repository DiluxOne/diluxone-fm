// Autopilot schedule (docs/SPEC.md 4.4): the scene runs it by itself when there is no WebSocket
// or when the controller reports that the brain is down.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = isNode ? factory(require("./clock.js"), require("./genres.js")) : factory(root.FM.clock, root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).autopilot = mod;
})(typeof self !== "undefined" ? self : this, function (clock, genres) {
  // Music by Argentina hour (#442): Latin American styles first, cumbia (and its styles), pop and rock take 16 of
  // the 24 hours; every other genre keeps at least one. Night from 21 to 6, tranqui in the morning and at dusk,
  // arriba in the afternoon. Each hour plays at its preset's (or style's) bpm for the vibe.
  const MUSIC = [
    ["pop", "night"], // 0
    ["lofi", "night"],
    ["rock", "night"],
    ["electronic", "night"],
    ["cumbia", "night"],
    ["pop", "night"], // 5
    ["bossa", "chill"],
    ["pop", "chill"],
    ["cumbia", "chill"],
    ["rock", "chill"],
    ["pop", "chill"], // 10
    ["zamba", "chill"],
    ["cumbia", "upbeat"],
    ["pop", "upbeat"],
    ["cuarteto", "upbeat"],
    ["rock", "upbeat"], // 15
    ["cumbia", "upbeat", "villera"],
    ["reggae", "upbeat"],
    ["cumbia", "upbeat", "santafesina"],
    ["jazz", "chill"],
    ["chacarera", "chill"], // 20
    ["pop", "night"],
    ["rock", "night"],
    ["cumbia", "night", "pop"],
  ];
  const WAVES = { dawn: 0.35, day: 0.55, dusk: 0.45, night: 0.3 };

  // So the scene never stands still, Estelita changes state every few minutes.
  const ROUTINE = {
    dawn: ["watching_sea", "trotting", "sitting", "watching_sea"],
    day: ["watching_sea", "trotting", "chasing_foam", "sitting", "trotting", "chasing_foam"],
    dusk: ["sitting", "watching_sea", "trotting", "sitting"],
    night: ["sitting", "watching_sea", "sleeping", "sitting"],
  };
  const BLOCK_SECONDS = 150;

  function musicAt(h) {
    const [genre, vibe, style] = MUSIC[((Math.floor(h) % 24) + 24) % 24];
    return { genre, ...(style && { style }), vibe, bpm: genres.get(genre, style).vibes[vibe].bpm };
  }

  function estelitaAt(h, block) {
    if (h < 6) return "sleeping"; // after midnight, off to sleep
    const routine = ROUTINE[clock.periodAt(h)];
    return routine[block % routine.length];
  }

  function proposal(h, block) {
    return {
      scene: { waves: WAVES[clock.periodAt(h)], estelita: estelitaAt(h, block), time_of_day: "auto" },
      music: musicAt(h),
    };
  }

  function currentBlock(date) {
    return Math.floor((date || new Date()).getTime() / 1000 / BLOCK_SECONDS);
  }

  return { musicAt, estelitaAt, proposal, currentBlock };
});
