// Autopilot schedule (docs/SPEC.md 4.4): the scene runs it by itself when there is no WebSocket
// or when the controller reports that the brain is down.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = isNode ? factory(require("./clock.js"), require("./genres.js")) : factory(root.FM.clock, root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).autopilot = mod;
})(typeof self !== "undefined" ? self : this, function (clock, genres) {
  // Music slots by Argentina hour; the genre alternates hour by hour inside each slot, at its preset's bpm for
  // the vibe (reggae arriba at 78, never at cumbia's 98).
  const MUSIC = [
    { from: 6, to: 12, genres: ["bossa", "lofi"], vibe: "chill" },
    { from: 12, to: 18.5, genres: ["cumbia", "reggae"], vibe: "upbeat" },
    { from: 18.5, to: 20.5, genres: ["jazz", "bossa"], vibe: "chill" },
    { from: 20.5, to: 30, genres: ["lofi", "electronic"], vibe: "night" },
  ];
  const WAVES = { dawn: 0.35, day: 0.55, dusk: 0.45, night: 0.3 };

  // So the scene never stands still, Estelita changes state every few minutes: every BLOCK_SECONDS unless
  // "Estelita y la playa" (#530) saves another step (estelitaEverySec, passed to currentBlock).
  const ROUTINE = {
    dawn: ["watching_sea", "trotting", "sitting", "watching_sea"],
    day: ["watching_sea", "trotting", "chasing_foam", "sitting", "trotting", "chasing_foam"],
    dusk: ["sitting", "watching_sea", "trotting", "sitting"],
    night: ["sitting", "watching_sea", "sleeping", "sitting"],
  };
  const BLOCK_SECONDS = 150;

  function musicAt(h) {
    const wrapped = h < 6 ? h + 24 : h;
    const slot = MUSIC.find((s) => wrapped >= s.from && wrapped < s.to);
    const genre = slot.genres[Math.floor(h) % slot.genres.length];
    return { genre, vibe: slot.vibe, bpm: genres.get(genre).vibes[slot.vibe].bpm };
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

  function currentBlock(date, seconds) {
    const step = Number.isFinite(seconds) && seconds > 0 ? seconds : BLOCK_SECONDS;
    return Math.floor((date || new Date()).getTime() / 1000 / step);
  }

  return { musicAt, estelitaAt, proposal, currentBlock, BLOCK_SECONDS };
});
