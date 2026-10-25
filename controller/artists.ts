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
      descriptor: String(p.onAirDescriptor || ""),
    });
  }
  return { artists, unresolved };
}
