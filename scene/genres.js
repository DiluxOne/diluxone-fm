// The genre presets (presets/genres/*.json, built into scene/genre-data.js by scripts/build-genres.js): the
// lookups the scene and the controller share. Tempo: the engine's bpm counts the preset's meter.engineBeat
// (a bossa at 66 counts half notes: ♩ = 132); what people read is the real tempo.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./genre-data.js") : root.FM.genreData);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).genres = mod;
})(typeof self !== "undefined" ? self : this, function (data) {
  const ORDER = data.order;
  const get = (id) => data.presets[id] || null;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // The bpm moved into the genre's range, or into the vibe's own when it has one (cumbia tranqui: 88-94).
  function rangeOf(id, vibe) {
    const preset = get(id);
    const own = vibe && preset.vibes[vibe] && preset.vibes[vibe].tempo;
    return own || preset.tempo.range;
  }
  function clampBpm(id, bpm, vibe) {
    const [low, high] = rangeOf(id, vibe);
    return clamp(Math.round(bpm), low, high);
  }

  // The bpm a change lands on: a new genre or vibe starts at its typical bpm; otherwise the asked one, inside
  // the genre's range (reggae never at 94).
  function settle(music, previous) {
    const preset = get(music.genre);
    if (!previous || previous.genre !== music.genre || previous.vibe !== music.vibe) return { ...music, bpm: preset.vibes[music.vibe].bpm };
    return { ...music, bpm: clampBpm(music.genre, music.bpm, music.vibe) };
  }

  // The real tempo for people: "♩ = 132" for a bossa at engine 66.
  const BEATS = { quarter: ["♩", 1], half: ["♩", 2], dotted_quarter: ["♩.", 1], dotted_half: ["𝅗𝅥.", 1] };
  function realTempo(id, bpm) {
    const [symbol, factor] = BEATS[get(id).meter.engineBeat];
    return `${symbol} = ${Math.round(bpm * factor)}`;
  }

  // Artists people may name, only to map the request to a genre: never on screen or in a title.
  const plain = (text) =>
    ` ${String(text)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()} `;
  const ARTISTS = data.artists.map((a) => ({ ...a, plain: plain(a.name) }));
  function namesArtist(text) {
    const t = plain(text);
    const hit = ARTISTS.find((a) => t.includes(a.plain));
    return hit ? hit.name : null;
  }

  // The enabled genre a bible genre plays as (its own preset, a stand-in, or the closest one); null if unknown.
  const BY_RESEARCH = new Map([...ORDER.map((id) => [get(id).research, id]), ...data.others.map((o) => [o.id, o.genre])]);
  function closestTo(bibleId) {
    return get(bibleId) ? bibleId : BY_RESEARCH.get(bibleId) || null;
  }

  return { ORDER, OTHERS: data.others, get, rangeOf, clampBpm, settle, realTempo, namesArtist, closestTo };
});
