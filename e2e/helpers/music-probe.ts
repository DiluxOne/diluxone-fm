// The music E2E's probe (#462, e2e/music.spec.ts): a sampler installed in the scene's own page that reads the music
// bus's level every 250 ms from FM.devProbe (development only) on the page's own clock, so Playwright's round trips
// never count as silence; the longest silence in what it read; and each genre's or style's instruments from its
// preset (presets/genres/, a style's missing fields taken from its genre).
import fs from "node:fs";
import path from "node:path";
import type { Frame, Page } from "@playwright/test";

const ROOT = path.join(__dirname, "..", "..");

export const SAMPLE_MS = 250;

// A reading: the page's clock, the bus's level (dBFS; -999 for none), the genre and style the scene was asked for,
// and how many instruments the current track has played lately (0 right after a new track replaced the last one).
export type Sample = { at: number; db: number; genre: string | null; style: string | null; played: number };

// Starts (or starts over) the sampler in the scene's frame. A reading the probe cannot give is no sound.
export async function startSampler(frame: Frame): Promise<void> {
  await frame.evaluate((every) => {
    const w = window as any;
    clearInterval(w.__fmSampler);
    w.__fmSamples = [];
    w.__fmSampler = setInterval(() => {
      const p = w.FM && w.FM.devProbe;
      const db = p ? Number(p.level()) : -Infinity;
      const asked = p ? p.genre() : { genre: null, style: null };
      const played = p ? p.instruments().length : 0;
      w.__fmSamples.push({ at: Date.now(), db: Number.isFinite(db) ? db : -999, genre: asked.genre, style: asked.style, played });
    }, every);
  }, SAMPLE_MS);
}

// The page's clock now (its Date.now(), which a reload keeps going), to cut the samples from a moment on.
export async function pageNow(frame: Frame): Promise<number> {
  return frame.evaluate(() => Date.now());
}

// What the sampler read from `since` on (the page's clock).
export async function readSamples(frame: Frame, since = 0): Promise<Sample[]> {
  return frame.evaluate((from) => ((window as any).__fmSamples || []).filter((s: Sample) => s.at >= from), since);
}

// The music bus's level now, and silence's threshold (FM.director.SILENT_DB, -70 dB).
export async function probe(frame: Frame): Promise<{ db: number; silentDb: number }> {
  return frame.evaluate(() => {
    const p = (window as any).FM.devProbe;
    const db = p ? Number(p.level()) : -Infinity;
    return { db: Number.isFinite(db) ? db : -999, silentDb: p ? p.silentDb : -70 };
  });
}

// Whether the new track for `genre` (and `style`) sounded: a reading taken once the scene was asked for it and the
// track had played, above `silentDb`. Pure.
export function newTrackSounded(samples: Sample[], silentDb: number, genre: string, style: string | null): boolean {
  return samples.some((s) => s.genre === genre && (!style || s.style === style) && s.played > 0 && s.db > silentDb);
}

// The music_state reports a page's scene sends over its WebSocket, parsed, from now on (reloads included): the
// returned array fills as they go out.
export function watchMusicStates(page: Page): any[] {
  const reports: any[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      if (typeof f.payload !== "string") return;
      try {
        const m = JSON.parse(f.payload);
        if (m && m.type === "music_state") reports.push(m);
      } catch {
        // not JSON: not a report
      }
    });
  });
  return reports;
}

// The longest run of readings at or under `silentDb`, in ms: from its first silent reading to the next one above it
// (or the last reading when it never came back). Pure.
export function longestSilence(samples: Sample[], silentDb: number): number {
  let longest = 0;
  let from: number | null = null;
  for (const s of samples) {
    if (s.db <= silentDb) {
      if (from === null) from = s.at;
      longest = Math.max(longest, s.at - from);
    } else if (from !== null) {
      longest = Math.max(longest, s.at - from);
      from = null;
    }
  }
  return longest;
}

export type Instruments = { comp: string[]; lead: string[]; bass: string[] };
const preset = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, "presets", "genres", `${file}.json`), "utf8"));

// The instruments a genre's or style's sheet may use: the style's own lists, each missing one taken from the genre.
export function presetInstruments(genre: string, style?: string | null): Instruments {
  const own = preset(genre).instruments || {};
  const styled = style ? preset(`${genre}_${style}`).instruments || {} : {};
  return { comp: styled.comp ?? own.comp ?? [], lead: styled.lead ?? own.lead ?? [], bass: styled.bass ?? own.bass ?? [] };
}

// The enabled genres the engine composes and their styles, in catalog order (presets/genres/index.json). A
// library-only genre (#575) has no instruments and plays only recorded tracks: e2e/library-only-genres.spec.ts.
export function catalog(): { genres: string[]; styles: Record<string, string[]> } {
  const index = preset("index");
  return { genres: index.enabled.filter((g: string) => !preset(g).libraryOnly), styles: index.styles || {} };
}

// Whether a music_state names the preset's instruments: at least one entry (a track's first bars may be the kit
// alone, whose hits no preset list holds), and each comp, lead and bass entry in its part's list.
export function namesPresetInstruments(instruments: unknown, lists: Instruments): boolean {
  if (!Array.isArray(instruments) || instruments.length === 0) return false;
  return instruments.every((i: any) => i && (i.part === "perc" || ((lists as any)[i.part] ?? []).includes(i.instrument)));
}
