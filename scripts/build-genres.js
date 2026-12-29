// Builds everything that depends on the genre presets (presets/genres/*.json, validated by
// presets/genre.schema.json), so the genres live in one place:
// - scene/genre-data.js: what the scene and the controller play and check (FM.genreData), the genres' styles
//   too (presets/genres/<genre>_<style>.json with `styleOf`, listed under `styles` in index.json);
// - the genre enums of schema/round.schema.json, schema/brain.schema.json and schema/track.schema.json (the sheet's
//   enum only lists the genres that can be composed: a library-only one is never composed, #575);
// - the genre enum of the public feed's schema (schema/public-feed.schema.json and its site copy) and the genre
//   labels of the public page (site/public/site.js);
// - the catalog block of prompts/round.md (genres, the words people use, what maps to what).
// The research bible (docs/music/research/genres.json) supplies the genres not enabled yet and the artists
// people may name: both only map a request to an enabled genre; no artist is ever named on air.
// Usage: node scripts/build-genres.js [--check]   (--check fails if any output is out of date)
const fs = require("node:fs");
const path = require("node:path");
const Ajv2020 = require("ajv/dist/2020.js").default;

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "presets", "genres");
const OUT = {
  data: path.join(ROOT, "scene", "genre-data.js"),
  round: path.join(ROOT, "schema", "round.schema.json"),
  brain: path.join(ROOT, "schema", "brain.schema.json"),
  track: path.join(ROOT, "schema", "track.schema.json"),
  prompt: path.join(ROOT, "prompts", "round.md"),
  feed: path.join(ROOT, "schema", "public-feed.schema.json"),
  siteFeed: path.join(ROOT, "site", "public-feed.schema.json"),
  site: path.join(ROOT, "site", "public", "site.js"),
};
// What the scene and the controller use; the long texts stay in the preset files.
// A style keeps its own engine fields; the ones it leaves out come from its genre (scene/genres.js get).
const STYLE_FIELDS = ["style", "styleOf"];
const ENGINE_FIELDS = ["id", "name", "libraryOnly", "mood", "research", "description", "meter", "tempo", "swing", "grooves", "fills", "defining", "kick", "fx", "mix", "harmony", "instruments", "melody", "arrangement", "surprises", "vibes", "keywords"];

function load() {
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(require(path.join(ROOT, "presets", "genre.schema.json")));
  const { enabled, standIns, styles = {} } = JSON.parse(fs.readFileSync(path.join(DIR, "index.json"), "utf8"));
  const read = (id) => {
    const preset = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), "utf8"));
    if (!check(preset)) throw new Error(`${id}: ${check.errors.map((e) => `${e.instancePath} ${e.message}`).join("; ")}`);
    if (preset.id !== id) throw new Error(`${id}.json says id ${preset.id}`);
    return preset;
  };
  const presets = enabled.map((id) => {
    const preset = read(id);
    if (preset.styleOf) throw new Error(`${id}: a style preset is listed under styles, not enabled`);
    return preset;
  });
  // A genre's styles: presets/genres/<genre>_<style>.json, each a style of that enabled genre.
  const styled = {};
  for (const [genre, keys] of Object.entries(styles)) {
    if (!enabled.includes(genre)) throw new Error(`styles of ${genre}: not an enabled genre`);
    styled[genre] = keys.map((key) => {
      const preset = read(`${genre}_${key}`);
      if (preset.styleOf !== genre || preset.style !== key) throw new Error(`${genre}_${key}.json: styleOf ${preset.styleOf}, style ${preset.style}`);
      return preset;
    });
  }
  const bible = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "music", "research", "genres.json"), "utf8")).genres;
  return { presets, styles: styled, bible, standIns };
}

// A bible genre not enabled yet plays as the closest enabled one: its own preset, a stand-in from
// presets/genres/index.json, the engine slot it maps to, or its fallback chain. A library-only genre (#575) is only
// its own bible entry's: a neighbour of it ("rkt" next to reggaetón) keeps the composable genre it played before.
function closest(id, bible, enabled, standIns) {
  const byId = new Map(bible.map((g) => [g.id, g]));
  const fromResearch = new Map();
  for (const p of enabled) if (p.research && !p.libraryOnly) fromResearch.set(p.research, p.id);
  const ownLibraryOnly = enabled.find((p) => p.libraryOnly && p.research && p.research === id);
  if (ownLibraryOnly) return ownLibraryOnly.id;
  const ids = new Set(enabled.filter((p) => !p.libraryOnly).map((p) => p.id));
  let at = byId.get(id);
  for (let hops = 0; at && hops < 8; hops++) {
    if (fromResearch.has(at.id)) return fromResearch.get(at.id);
    if (ids.has(standIns[at.id])) return standIns[at.id];
    if (at.engine && ids.has(at.engine.mapsTo)) return at.engine.mapsTo;
    at = byId.get(at.fallback);
  }
  throw new Error(`${id}: no enabled genre stands in for it; add it to standIns in presets/genres/index.json`);
}

// "Los Ángeles Azules (con artistas argentinos)" → "Los Ángeles Azules"; "ChilledCow/Lofi Girl" → two names;
// "(playlists de bossa lofi)" is not a name.
function artistNames(raw) {
  if (raw.trim().startsWith("(")) return [];
  return raw
    .replace(/\(.*?\)/g, "")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
}

function build() {
  const { presets, styles, bible, standIns } = load();
  const enabledResearch = new Set(presets.map((p) => p.research));
  const others = bible.filter((g) => !enabledResearch.has(g.id)).map((g) => ({ id: g.id, name: g.name, genre: closest(g.id, bible, presets, standIns) }));
  const artists = new Map();
  for (const g of bible) {
    const genre = enabledResearch.has(g.id) ? presets.find((p) => p.research === g.id).id : closest(g.id, bible, presets, standIns);
    for (const raw of g.keywords.artists) for (const name of artistNames(raw)) if (!artists.has(name)) artists.set(name, genre);
  }
  for (const [genre, list] of Object.entries(styles)) for (const p of list) for (const raw of p.keywords?.artists || []) for (const name of artistNames(raw)) if (!artists.has(name)) artists.set(name, genre);
  const fields = (p, keys) => Object.fromEntries(keys.filter((k) => k in p).map((k) => [k, p[k]]));

  const data = {
    order: presets.map((p) => p.id),
    libraryOnly: presets.filter((p) => p.libraryOnly).map((p) => p.id),
    presets: Object.fromEntries(presets.map((p) => [p.id, fields(p, ENGINE_FIELDS)])),
    styles: Object.fromEntries(Object.entries(styles).map(([genre, list]) => [genre, Object.fromEntries(list.map((p) => [p.style, fields(p, [...ENGINE_FIELDS, ...STYLE_FIELDS])]))])),
    others,
    artists: [...artists].map(([name, genre]) => ({ name, genre })),
  };
  const js = `// Generated by scripts/build-genres.js from presets/genres/*.json: do not edit by hand.
(function (root) {
  const data = ${JSON.stringify(data, null, 2).replace(/\n/g, "\n  ")};
  if (typeof module === "object" && module.exports) module.exports = data;
  else (root.FM = root.FM || {}).genreData = data;
})(typeof self !== "undefined" ? self : this);
`;

  const ids = JSON.stringify(data.order).replace(/,/g, ", ");
  const composableIds = JSON.stringify(data.order.filter((id) => !data.libraryOnly.includes(id))).replace(/,/g, ", ");
  // Every genre's style keys, in the order index.json lists them: the `style` enum next to `genre`.
  const styleIds = [...new Set(Object.values(styles).flatMap((list) => list.map((p) => p.style)))];
  const styleLine = (indent) => (styleIds.length ? `${indent}"style": { "enum": ${JSON.stringify(styleIds).replace(/,/g, ", ")} },\n` : "");
  const enumLine = (text, list = ids) =>
    text.replace(/^([ \t]*)"genre": \{ "enum": \[[^\]]*\] \},\n(?:[ \t]*"style": \{ "enum": \[[^\]]*\] \},\n)?/m, (_, indent) => `${indent}"genre": { "enum": ${list} },\n${styleLine(indent)}`);
  // The public feed's genre enum: the one line, without a style enum (the feed carries genres only).
  const feedLine = (text) => text.replace(/^([ \t]*)"genre": \{ "enum": \[[^\]]*\] \},$/m, (_, indent) => `${indent}"genre": { "enum": ${ids} },`);
  // The public page's labels: the ones it has keep their wording ("bossa nova"), a new genre takes its preset's name.
  const siteLine = (text) =>
    text.replace(/^([ \t]*)const GENRES = \{([^}]*)\};$/m, (_, indent, body) => {
      const known = Object.fromEntries([...body.matchAll(/(\w+): "([^"]*)"/g)].map((m) => [m[1], m[2]]));
      return `${indent}const GENRES = { ${presets.map((p) => `${p.id}: ${JSON.stringify(known[p.id] ?? p.name)}`).join(", ")} };`;
    });
  // The bible's entries a style plays are no longer "styles we don't play yet".
  const styleResearch = new Set(Object.values(styles).flatMap((list) => list.map((p) => p.research)));

  const lines = [
    "<!-- genres: generated by scripts/build-genres.js from presets/genres; do not edit by hand -->",
    "- music.genre, with a few of the words people use:",
    ...presets.map((p) => {
      const words = [...new Set([...p.keywords.es, ...p.keywords.en, ...p.keywords.pt])].filter((w) => w !== p.id && w !== p.name).slice(0, 6);
      // A library-only genre (#575) plays only recorded tracks: the code counts it only when the library can play it.
      return `  - "${p.id}" (${p.name})${p.libraryOnly ? " [solo temas grabados]" : ""}: ${words.map((w) => `"${w}"`).join(", ")}.`;
    }),
    ...(styleIds.length
      ? [
          "- music.style, only with its music.genre and only when the item asks for a style (the first one is what the genre alone means):",
          ...Object.entries(styles).map(([genre, list]) => `  - "${genre}": ${list.map((p) => `"${p.style}" (${p.name})`).join(", ")}.`),
        ]
      : []),
    "- Styles we don't play yet, and the genre each one gets:",
    `  ${others.filter((o) => !styleResearch.has(o.id)).map((o) => `${o.name} → ${o.genre}`).join("; ")}.`,
    "<!-- /genres -->",
  ];
  const block = lines.join("\n");
  const promptText = (text) => text.replace(/<!-- genres:[\s\S]*?<!-- \/genres -->/, block);

  return {
    [OUT.data]: js,
    [OUT.round]: enumLine(fs.readFileSync(OUT.round, "utf8")),
    [OUT.brain]: enumLine(fs.readFileSync(OUT.brain, "utf8")),
    [OUT.track]: enumLine(fs.readFileSync(OUT.track, "utf8"), composableIds),
    [OUT.prompt]: promptText(fs.readFileSync(OUT.prompt, "utf8")),
    [OUT.feed]: feedLine(fs.readFileSync(OUT.feed, "utf8")),
    [OUT.siteFeed]: feedLine(fs.readFileSync(OUT.siteFeed, "utf8")),
    [OUT.site]: siteLine(fs.readFileSync(OUT.site, "utf8")),
  };
}

// Writes the outputs that changed (or, with check, lists them without writing). Returns the stale files.
function run({ check = false, log = console } = {}) {
  const stale = [];
  for (const [file, text] of Object.entries(build())) {
    const now = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (now === text) continue;
    stale.push(path.relative(ROOT, file));
    if (check) log.error(`out of date: ${path.relative(ROOT, file)}`);
    else {
      fs.writeFileSync(file, text);
      log.log(`wrote ${path.relative(ROOT, file)}`);
    }
  }
  return stale;
}

if (require.main === module) {
  const check = process.argv.includes("--check");
  if (run({ check }).length && check) process.exit(1);
}

module.exports = { build, run, closest, OUT };
