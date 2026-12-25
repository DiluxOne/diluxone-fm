// Artist profiles the chat names ("una de la Gilda", "algo tipo Calamaro", "poné Libertango"): presets/artists/
// artists.json, researched with its schema next to it. The radio never plays anyone's songs and never names the
// artist on air: a profile only points to a genre we play (its basePresets resolved by scene/genres.js) and lends
// its onAirDescriptor ("cumbia romántica de los 90 con teclado y güiro") for the reply.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export type ArtistProfile = {
  id: string;
  priority: number; // lower wins a tie
  aliases: string[]; // as written in the file; matched without accents or case
  ambiguous: string[]; // aliases that are also common words or names: they need a music trigger
  songs: string[]; // song titles, only to recognize a request, never quoted
  preset: string; // the research genre it points to (basePresets[0])
  genre: string; // the enabled genre we play for it
  style?: string; // the genre's style it clearly is ("villera"), when the profile sets one
  descriptor: string; // how to say it on air without the name
};

const root = path.join(import.meta.dirname, "..");
const genres = createRequire(import.meta.url)("../scene/genres.js");

// A research genre id → the enabled genre we play for it (own preset, stand-in, mapsTo, fallback chain).
export function genreFor(preset: string): string | null {
  return genres.closestTo(preset) ?? null;
}

const plain = (text: string) => ` ${text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
let named: { id: string; phrase: string }[] | null = null;

// The artist (id) a text names on air, by an alias that is not an everyday word or a song title of three words or
// more ("Va algo tipo Gilda", "suena Persiana americana"). Null when it names none.
export function artistNamedIn(text: string): string | null {
  named ||= loadArtists().artists.flatMap((a) => [
    ...a.aliases.filter((x) => !a.ambiguous.includes(x) && plain(x).trim().length >= 5).map((x) => ({ id: a.id, phrase: plain(x) })),
    ...a.songs.filter((x) => plain(x).trim().split(" ").length >= 3).map((x) => ({ id: a.id, phrase: plain(x) })),
  ]);
  const t = plain(text);
  return named.find((n) => t.includes(n.phrase))?.id ?? null;
}

// Whether a text names this profile by any of its phrases, everyday words and one-word song titles too ("Flaca"):
// for the round that asked for its style, where such a word on air would point at it.
export function namesProfile(id: string, text: string): boolean {
  const p = rawProfile(id);
  if (!p) return false;
  const t = plain(text);
  return [p.name, ...(p.aliases || []), ...(p.songKeywords || [])].some((x) => typeof x === "string" && plain(x).trim() !== "" && t.includes(plain(x)));
}

let songTitles: string[][] | null = null;

// Whether a text is a known song's title (#501): equal to any profile's song keyword, or holding one of two words
// or more, as whole words, without accents or case. For the library's track names, which must be original.
export function namesSong(text: string): boolean {
  if (!songTitles) {
    rawProfile("");
    songTitles = [...raw!.values()].flatMap((p) => (Array.isArray(p.songKeywords) ? p.songKeywords : [])).filter((x) => typeof x === "string" && plain(x).trim() !== "").map((x: string) => plain(x).trim().split(" "));
  }
  const t = plain(text).trim();
  if (!t) return false;
  return songTitles.some((words) => t === words.join(" ") || (words.length >= 2 && ` ${t} `.includes(` ${words.join(" ")} `)));
}

// Profiles whose genre resolves; the rest are left out (and listed in `unresolved`).
export function loadArtists(file = process.env.FM_ARTISTS_FILE || path.join(root, "presets/artists/artists.json")): { artists: ArtistProfile[]; unresolved: string[] } {
  const artists: ArtistProfile[] = [];
  const unresolved: string[] = [];
  let list: any[] = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    list = Array.isArray(data) ? data : data?.artists || [];
  } catch {
    return { artists, unresolved };
  }
  for (const p of list) {
    if (!p || typeof p.id !== "string" || !Array.isArray(p.aliases) || !Array.isArray(p.basePresets)) continue;
    const preset = p.basePresets.find((b: string) => genreFor(b));
    if (!preset) {
      unresolved.push(p.id);
      continue;
    }
    artists.push({
      id: p.id,
      priority: Number(p.priority) || 999,
      aliases: p.aliases.map(String),
      ambiguous: (p.ambiguousAliases || []).map(String),
      songs: (p.songKeywords || []).map(String),
      preset,
      genre: genreFor(preset)!,
      ...(typeof p.style === "string" && p.style ? { style: p.style } : {}),
      descriptor: String(p.onAirDescriptor || ""),
    });
  }
  return { artists, unresolved };
}

// ---- a profile's style traits, for the composer ------------------------------------------------------------

// What the composer gets from a profile: the sound, never who. Traits in the profile's words, the tempo inside
// the genre's range and the lead and comp instruments the genre's palette has (engine names).
export type Style = {
  descriptor: string;
  tempo: [number, number];
  meter_feel: string;
  key_mode: string;
  harmony: string;
  rhythm_section: string;
  production: string;
  instruments: { lead: string[]; comp: string[] };
};

// The profiles' instrument names that the engine calls otherwise; the rest are the same.
const ENGINE_NAMES: Record<string, string> = { electricGuitar: "guitar", surfGuitar: "guitar", hammond: "organ", farfisa: "organ", bandoneon: "accordion" };
let raw: Map<string, any> | null = null;

function rawProfile(id: string): any {
  if (!raw) {
    raw = new Map();
    try {
      const data = JSON.parse(fs.readFileSync(process.env.FM_ARTISTS_FILE || path.join(root, "presets/artists/artists.json"), "utf8"));
      for (const p of Array.isArray(data) ? data : data?.artists || []) if (p && typeof p.id === "string") raw.set(p.id, p);
    } catch {
      // no profiles: no style
    }
  }
  return raw.get(id);
}

// The text without any phrase that names the profile (its name, an alias or a song keyword), as whole words,
// without accents or case, and without the quotes, slashes or brackets the phrase leaves empty.
function redact(text: string, phrases: string[][]): string {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, plain: plain(m[0]).trim() }));
  const cut = new Set<number>();
  for (const phrase of phrases) {
    for (let i = 0; i + phrase.length <= words.length; i++) {
      if (phrase.every((w, k) => words[i + k].plain === w)) for (let k = 0; k < phrase.length; k++) cut.add(i + k);
    }
  }
  if (!cut.size) return text;
  let out = "";
  let from = 0;
  words.forEach((w, i) => {
    if (!cut.has(i)) return;
    out += text.slice(from, w.at);
    from = w.end;
  });
  out += text.slice(from);
  return out
    .replace(/(['"‘“«])\s*(['"’”»])/g, "")
    .replace(/(^|\s)-[\p{L}]+/gu, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/\/\s*(?=[.,;:)]|$)/g, "")
    .replace(/(^|\()\s*\/\s*/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:)])/g, "$1")
    .replace(/^[\s.,;:]+/, "")
    .trim();
}

// The style traits of a profile for a genre we play; null when the profile or its overlay is missing or
// malformed. Never copies the name, aliases, song keywords, `avoid` or `sources`.
export function styleFor(id: string, genre: string): Style | null {
  const p = rawProfile(id);
  const preset = genres.get(genre);
  const o = p?.overlay;
  // A library-only genre (#575) is never composed: there is no style to compose with.
  if (!preset || !genres.composable(genre) || !o || typeof o !== "object") return null;
  const lo = Number(o.tempo?.[0]);
  const hi = Number(o.tempo?.[1]);
  if (!Array.isArray(o.tempo) || !Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return null;
  const texts = [p.onAirDescriptor, o.meterFeel, o.keyMode, o.harmony, o.rhythmSection, o.production];
  if (texts.some((t) => typeof t !== "string")) return null;
  const phrases = [p.name, ...(p.aliases || []), ...(p.songKeywords || [])]
    .filter((x) => typeof x === "string")
    .map((x: string) => plain(x).trim().split(" "))
    .filter((w) => w[0]);
  const clean = (text: string) => redact(text, phrases);
  const ins = o.instrumentation || {};
  const inPalette = (role: "lead" | "comp") => [...new Set((Array.isArray(ins[role]) ? ins[role] : []).map((x: string) => ENGINE_NAMES[x] || x))].filter((x) => preset.instruments[role].includes(x)) as string[];
  return {
    descriptor: clean(p.onAirDescriptor),
    tempo: [genres.clampBpm(genre, lo), genres.clampBpm(genre, hi)],
    meter_feel: clean(o.meterFeel),
    key_mode: clean(o.keyMode),
    harmony: clean(o.harmony),
    rhythm_section: clean(o.rhythmSection),
    production: clean(o.production),
    instruments: { lead: inPalette("lead"), comp: inPalette("comp") },
  };
}
