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
  // The library-only genres (#575): played only from approved library tracks, never composed (no meter, grooves or
  // instruments in their presets). `composable` says whether the composer and the generator may write a genre.
  const LIBRARY_ONLY = new Set(data.libraryOnly || []);
  const composable = (id) => ORDER.includes(id) && !LIBRARY_ONLY.has(id);
  const BY_STYLE = data.styles || {};
  // A genre's styles, in order: the first is what the genre alone means ("cumbia" is clásica).
  const STYLES = Object.fromEntries(Object.entries(BY_STYLE).map(([genre, styles]) => [genre, Object.keys(styles)]));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // A style of the genre, or null: anything else (unknown, another genre's, none) is no style.
  const styleOf = (genre, style) => (typeof style === "string" && BY_STYLE[genre] && Object.hasOwn(BY_STYLE[genre], style) ? style : null);
  // The style that plays: the asked one if the genre has it, else the genre's first; null for a genre without styles.
  const playing = (genre, style) => styleOf(genre, style) || (STYLES[genre] ? STYLES[genre][0] : null);

  // The genre's preset, or with a style of it, the style's fields over the genre's (its id stays the genre's,
  // its name is the style's: "cumbia villera"). An unknown style is the genre itself.
  const merged = new Map();
  function get(id, style) {
    const base = data.presets[id] || null;
    const key = base && styleOf(id, style);
    if (!key) return base;
    const at = `${id}/${key}`;
    if (!merged.has(at)) merged.set(at, { ...base, ...BY_STYLE[id][key], id });
    return merged.get(at);
  }

  // The genre's (or its style's) bpm range, or the vibe's own when it has one (cumbia tranqui: 88-94).
  function rangeOf(id, style, vibe) {
    const preset = get(id, style);
    const own = vibe && preset.vibes[vibe] && preset.vibes[vibe].tempo;
    return own || preset.tempo.range;
  }

  // The bpm moved into that range.
  function clampBpm(id, bpm, style, vibe) {
    const [low, high] = rangeOf(id, style, vibe);
    return clamp(Math.round(bpm), low, high);
  }

  // The bpm a change lands on: a new genre, style or vibe starts at its typical bpm; otherwise the asked one,
  // inside the range (reggae never at 94).
  function settle(music, previous) {
    const preset = get(music.genre, music.style);
    const restyled = previous && previous.genre === music.genre && playing(music.genre, previous.style) !== playing(music.genre, music.style);
    if (!previous || previous.genre !== music.genre || previous.vibe !== music.vibe || restyled) return { ...music, bpm: preset.vibes[music.vibe].bpm };
    return { ...music, bpm: clampBpm(music.genre, music.bpm, music.style, music.vibe) };
  }

  // The real tempo for people: "♩ = 132" for a bossa at engine 66.
  const BEATS = { quarter: ["♩", 1], half: ["♩", 2], dotted_quarter: ["♩.", 1], dotted_half: ["𝅗𝅥.", 1] };
  function realTempo(id, bpm) {
    const meter = get(id).meter;
    const [symbol, factor] = BEATS[(meter && meter.engineBeat) || "quarter"];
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
  const BY_RESEARCH = new Map([...ORDER.filter((id) => get(id).research).map((id) => [get(id).research, id]), ...data.others.map((o) => [o.id, o.genre])]);
  function closestTo(bibleId) {
    return get(bibleId) ? bibleId : BY_RESEARCH.get(bibleId) || null;
  }

  return { ORDER, LIBRARY_ONLY, composable, STYLES, OTHERS: data.others, get, styleOf, playing, rangeOf, clampBpm, settle, realTempo, namesArtist, closestTo };
});
