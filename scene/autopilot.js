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

  // With no vote, the schedule plays what the library has (#561): `playable` is the controller's map of the genre
  // values the library plays per vibe (controller/library.ts libraryPlayable). Without it, or with every list empty,
  // the table's own genre is composed. The slot's vibe when it has a playable genre, else the closest that has one
  // ("de noche" goes to "tranqui"); the scheduled genre when the library has it, else a substitute that rotates by
  // the hour among the playable genres the slot does not already play, so the same genre never plays all day.
  const CLOSEST_VIBES = { night: ["night", "chill", "upbeat"], chill: ["chill", "night", "upbeat"], upbeat: ["upbeat", "chill", "night"] };
  const genreOf = (value) => value.split("/")[0];

  function musicOf(genre, style, vibe) {
    const music = { genre, vibe, bpm: genres.get(genre, style).vibes[vibe].bpm };
    if (style) music.style = style;
    return music;
  }

  function musicAt(h, playable) {
    const wrapped = h < 6 ? h + 24 : h;
    const slot = MUSIC.find((s) => wrapped >= s.from && wrapped < s.to);
    const genre = slot.genres[Math.floor(h) % slot.genres.length];
    const lists = playable && typeof playable === "object" ? playable : {};
    const vibe = (CLOSEST_VIBES[slot.vibe] || [slot.vibe]).find((v) => Array.isArray(lists[v]) && lists[v].length);
    if (!vibe) return musicOf(genre, null, slot.vibe);
    const values = lists[vibe];
    const scheduled = values.find((v) => genreOf(v) === genre);
    let value = scheduled;
    if (!value) {
      const own = values.filter((v) => slot.genres.includes(genreOf(v)));
      const pool = values.length > own.length ? values.filter((v) => !own.includes(v)) : values;
      value = pool[Math.floor(h) % pool.length];
    }
    const [g, style] = value.split("/");
    return musicOf(g, style || null, vibe);
  }

  function estelitaAt(h, block) {
    if (h < 6) return "sleeping"; // after midnight, off to sleep
    const routine = ROUTINE[clock.periodAt(h)];
    return routine[block % routine.length];
  }

  function proposal(h, block, playable) {
    return {
      scene: { waves: WAVES[clock.periodAt(h)], estelita: estelitaAt(h, block), time_of_day: "auto" },
      music: musicAt(h, playable),
    };
  }

  function currentBlock(date, seconds) {
    const step = Number.isFinite(seconds) && seconds > 0 ? seconds : BLOCK_SECONDS;
    return Math.floor((date || new Date()).getTime() / 1000 / step);
  }

  return { musicAt, estelitaAt, proposal, currentBlock, BLOCK_SECONDS };
});
