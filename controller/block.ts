// Blocks and passes (docs/SPEC.md 4.4): the music runs in blocks, the chat's vote is counted live with no AI,
// and Claude only looks at what the classifier could not read, once per pass.
// - BlockTally: one vote per author per parameter, the author's latest one winning. The music fields (genre,
//   vibe, bpm) build up over the block until its vote closes; the scene fields (waves, Estelita) over one pass.
//   time_of_day and the wind are never counted: the sky, the hour and the weather are real.
// - voteMessage / throttle: what the scene draws as bars (counts and labels only, never authors), at most once
//   a second.
// - BlockClock: the pass, close and block-end timers on the controller's injected clock.
import catalog from "../scene/catalog.js";
import { label, type Count, type Field, type Tally } from "./decide.ts";
import type { Music, Scene } from "./validation.ts";

export const MUSIC_FIELDS = ["music.genre", "music.vibe", "music.bpm"] as const satisfies readonly Field[];
export const SCENE_FIELDS = ["scene.waves", "scene.estelita"] as const satisfies readonly Field[];
export const VOTE_FIELDS: readonly Field[] = [...MUSIC_FIELDS, ...SCENE_FIELDS];
export const VOTE_THROTTLE_MS = 1000;
// Minutes: a block's length, how often Claude looks at the chat, and how long before the end the vote closes.
export const BLOCK_DEFAULTS = Object.freeze({ blockMinutes: 30, passMinutes: 5, closeMinutes: 5 });
export type BlockSettings = { blockMinutes: number; passMinutes: number; closeMinutes: number };
export type BlockTimes = { startedAt: number; endsAt: number; closesAt: number; open: boolean };

// When a block that starts now ends and closes its vote.
export function blockTimes(startedAt: number, s: BlockSettings): BlockTimes {
  const endsAt = startedAt + s.blockMinutes * 60_000;
  return { startedAt, endsAt, closesAt: endsAt - s.closeMinutes * 60_000, open: true };
}
const VALUES_SHOWN = 4; // per parameter, the most voted
const TEXT_KEPT = 60;

type Vote = { value: string; at: number; text: string; artist?: string };

export class BlockTally {
  // field → author (lower case) → their latest vote. Handles only, in memory, never stored or logged.
  #votes = new Map<Field, Map<string, Vote & { author: string }>>();
  #seq = 0;

  // One author's reading (or the brain's resolution of it): each counted field replaces their earlier vote.
  add(author: string, values: Partial<Record<Field, string>>, text = "", artist?: string): boolean {
    let counted = false;
    for (const [field, value] of Object.entries(values) as [Field, string][]) {
      if (!VOTE_FIELDS.includes(field) || typeof value !== "string") continue;
      const map = this.#votes.get(field) ?? new Map();
      this.#votes.set(field, map);
      map.set(author.toLowerCase(), { author, value, at: ++this.#seq, text: text.slice(0, TEXT_KEPT), ...(field === "music.genre" && artist && { artist }) });
      counted = true;
    }
    return counted;
  }

  // decide.ts's Tally over a set of fields: votes per value, the most voted first (the earliest on a draw).
  tally(fields: readonly Field[] = VOTE_FIELDS): Tally {
    const out: Tally = {};
    for (const field of fields) {
      const map = this.#votes.get(field);
      if (!map?.size) continue;
      const list: (Count & { first: number })[] = [];
      for (const v of [...map.values()].sort((a, b) => a.at - b.at)) {
        let c = list.find((x) => x.value === v.value);
        if (!c) list.push((c = { value: v.value, votes: 0, text: v.text, authors: [], first: v.at }));
        c.votes++;
        if (c.authors.length < 3) c.authors.push(v.author);
        if (v.artist) (c.artists ||= {})[v.artist] = (c.artists[v.artist] || 0) + 1;
      }
      out[field] = list.sort((a, b) => b.votes - a.votes || a.first - b.first).map(({ first: _, ...c }) => c);
    }
    return out;
  }

  // How many people voted for anything in these fields.
  voters(fields: readonly Field[] = VOTE_FIELDS): number {
    const all = new Set<string>();
    for (const f of fields) for (const a of this.#votes.get(f)?.keys() ?? []) all.add(a);
    return all.size;
  }

  clear(fields: readonly Field[]): void {
    for (const f of fields) this.#votes.delete(f);
  }
}

export type VoteValue = { value: string; label: string; votes: number; share: number };
export type VoteField = { field: Field; onAir: string; values: VoteValue[] };
export type VoteMessage = { type: "vote"; fields: VoteField[]; endsAt: number; closesAt: number; open: boolean };

const GENRE_LABEL = (value: string): string => (catalog.GENRE_LABELS as Record<string, string>)[value] ?? label("music.genre", value);
const valueLabel = (field: Field, value: string) => (field === "music.genre" ? GENRE_LABEL(value) : label(field, value));

// What is on air now, in the words the bars use.
export function onAirLabel(field: Field, onAir: { scene: Scene; music: Music }): string {
  if (field === "music.genre") return GENRE_LABEL(onAir.music.genre);
  if (field === "music.vibe") return label(field, onAir.music.vibe);
  if (field === "music.bpm") return `${Math.round(onAir.music.bpm)} bpm`;
  if (field === "scene.waves") return `${Math.round(onAir.scene.waves * 100)}%`;
  return label(field, onAir.scene.estelita);
}

// The live count per parameter next to what is on air: counts and labels only.
export function voteMessage(t: Tally, onAir: { scene: Scene; music: Music }, block: { endsAt: number; closesAt: number; open: boolean }): VoteMessage {
  const fields: VoteField[] = [];
  for (const field of VOTE_FIELDS) {
    const list = t[field];
    if (!list?.length) continue;
    const all = list.reduce((n, c) => n + c.votes, 0);
    const values = list.slice(0, VALUES_SHOWN).map((c) => ({ value: c.value, label: valueLabel(field, c.value), votes: c.votes, share: Math.round((100 * c.votes) / all) / 100 }));
    fields.push({ field, onAir: onAirLabel(field, onAir), values });
  }
  return { type: "vote", fields, endsAt: block.endsAt, closesAt: block.closesAt, open: block.open };
}

export type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };

// Calls `send` at once when it has been quiet for `ms`, otherwise once at the end of the wait: never more than
// one call per `ms`, and the latest state always goes out.
export function throttle(send: () => void, clock: Clock, ms = VOTE_THROTTLE_MS): { poke(): void; cancel(): void } {
  let last = -Infinity;
  let timer: unknown = null;
  const fire = () => {
    timer = null;
    last = clock.now();
    send();
  };
  return {
    poke() {
      if (timer !== null) return;
      const wait = last + ms - clock.now();
      if (wait <= 0) fire();
      else timer = clock.setTimeout(fire, wait);
    },
    cancel() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
  };
}
