// Blocks and passes (docs/SPEC.md 4.4): the music runs in blocks of `blockMinutes`, and the chat's vote is counted
// live in code, with no AI. Each valid message goes through the classifier (controller/understand.ts) as it arrives
// and adds one vote per author per parameter, the author's latest one winning. The music's votes build up over the
// block until its vote closes `closeMinutes` before the end; the waves' and Estelita's over one pass (every
// `passMinutes`), when they apply. The time of day and the wind are never voted: they are always the real ones.
// The scene shows the count as it goes (a throttled `vote` message: counts and labels only, never authors).
import catalog from "../scene/catalog.js";
import genres from "../scene/genres.js";
import { label, type Ask, type Count, type Field, type Tally } from "./decide.ts";
import type { Music, Scene } from "./validation.ts";

export const MUSIC_FIELDS: Field[] = ["music.genre", "music.vibe", "music.bpm"];
export const SCENE_FIELDS: Field[] = ["scene.waves", "scene.estelita"];
export const VOTE_FIELDS: Field[] = [...MUSIC_FIELDS, ...SCENE_FIELDS];
export type FieldGroup = "music" | "scene";
export const VOTE_THROTTLE_MS = 1000; // at most one `vote` message a second
const VALUES_SHOWN = 5;
const AUTHORS_KEPT = 3; // a few handles per value, for the reply only (never in the `vote` message)

const DIRECTIONS = ["up", "down"];
const ALLOWED: Record<string, readonly string[]> = {
  "music.genre": catalog.GENRES,
  "music.vibe": catalog.VIBES,
  "music.bpm": DIRECTIONS,
  "scene.waves": DIRECTIONS,
  "scene.estelita": catalog.ESTELITA,
};

type Vote = { value: string; at: number; author: string; text: string; artist?: string };

// One vote per author per parameter: the latest wins. The handles live only in memory, for the one-vote rule.
export class BlockTally {
  #votes = new Map<Field, Map<string, Vote>>();
  #order = 0;

  // A reading (or a resolution) of one author. True when the count changed.
  add(ask: Ask): boolean {
    let changed = false;
    const author = ask.author.toLowerCase();
    for (const [field, value] of Object.entries(ask.values) as [Field, string][]) {
      if (!ALLOWED[field]?.includes(value)) continue; // the time of day (always real) and anything unknown
      const votes = this.#votes.get(field) || this.#votes.set(field, new Map()).get(field)!;
      const before = votes.get(author);
      if (before?.value === value) continue;
      votes.set(author, { value, at: ++this.#order, author: ask.author, text: ask.text, ...(field === "music.genre" && ask.artist && { artist: ask.artist }) });
      changed = true;
    }
    return changed;
  }

  // The count as controller/decide.ts reads it, the most voted first (the earlier one first on a tie).
  counts(group?: FieldGroup): Tally {
    const out: Tally = {};
    for (const field of group === "music" ? MUSIC_FIELDS : group === "scene" ? SCENE_FIELDS : VOTE_FIELDS) {
      const votes = [...(this.#votes.get(field)?.values() || [])].sort((a, b) => a.at - b.at);
      if (!votes.length) continue;
      const list: (Count & { first: number })[] = [];
      for (const v of votes) {
        let c = list.find((x) => x.value === v.value);
        if (c) {
          c.votes++;
          if (c.authors.length < AUTHORS_KEPT) c.authors.push(v.author);
        } else list.push((c = { value: v.value, votes: 1, text: v.text.slice(0, 60), authors: [v.author], first: v.at }));
        if (v.artist) (c.artists ||= {})[v.artist] = (c.artists[v.artist] || 0) + 1;
      }
      out[field] = list.sort((a, b) => b.votes - a.votes || a.first - b.first).map(({ first: _, ...c }) => c);
    }
    return out;
  }

  // How many people voted for anything in a group.
  voters(group?: FieldGroup): number {
    const fields = group === "music" ? MUSIC_FIELDS : group === "scene" ? SCENE_FIELDS : VOTE_FIELDS;
    return new Set(fields.flatMap((f) => [...(this.#votes.get(f)?.keys() || [])])).size;
  }

  reset(group: FieldGroup): void {
    for (const field of group === "music" ? MUSIC_FIELDS : SCENE_FIELDS) this.#votes.delete(field);
  }
}

// ---- what the scene shows --------------------------------------------------------------------------------

export type VoteValue = { value: string; label: string; votes: number; share: number };
export type VoteField = { field: Field; onAir: { value: string; label: string }; values: VoteValue[] };
export type VoteMessage = { type: "vote"; fields: VoteField[]; endsAt: number; closesAt: number };

const ON_AIR_ESTELITA: Record<string, string> = {
  sitting: "sentada", watching_sea: "mirando el mar", trotting: "paseando", chasing_foam: "corriendo", sleeping: "durmiendo", playing_with_friend: "jugando",
};

function valueLabel(field: Field, value: string): string {
  if (field === "music.genre") return genres.get(value)?.name || value;
  return label(field, value);
}

function onAir(field: Field, music: Music, scene: Scene): { value: string; label: string } {
  if (field === "music.genre") return { value: music.genre, label: valueLabel(field, music.genre) };
  if (field === "music.vibe") return { value: music.vibe, label: label(field, music.vibe) };
  if (field === "music.bpm") return { value: String(music.bpm), label: `${music.bpm} bpm` };
  if (field === "scene.waves") return { value: String(scene.waves), label: `olas ${Math.round(scene.waves * 100)} %` };
  return { value: scene.estelita, label: ON_AIR_ESTELITA[scene.estelita] || scene.estelita };
}

// Counts and labels per parameter next to what is on air: no handle, no text.
export function voteMessage(t: BlockTally, now: { music: Music; scene: Scene }, block: { endsAt: number; closesAt: number }): VoteMessage {
  const counts = t.counts();
  const fields = VOTE_FIELDS.map((field) => {
    const list = counts[field] || [];
    const all = list.reduce((n, c) => n + c.votes, 0);
    const values = list.slice(0, VALUES_SHOWN).map((c) => ({ value: c.value, label: valueLabel(field, c.value), votes: c.votes, share: Math.round((100 * c.votes) / all) / 100 }));
    return { field, onAir: onAir(field, now.music, now.scene), values };
  });
  return { type: "vote", fields, endsAt: block.endsAt, closesAt: block.closesAt };
}

// ---- at most one message a second -------------------------------------------------------------------------

export type Timers = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };

// Calls `send` at once when nothing went out in the last `ms`; otherwise once, as soon as `ms` has passed.
export class Throttle {
  #last = -Infinity;
  #timer: unknown = null;
  #timers: Timers;
  #send: () => void;
  #ms: number;

  constructor(timers: Timers, send: () => void, ms = VOTE_THROTTLE_MS) {
    this.#timers = timers;
    this.#send = send;
    this.#ms = ms;
  }

  poke(): void {
    if (this.#timer !== null) return;
    const wait = this.#last + this.#ms - this.#timers.now();
    if (wait <= 0) return this.#fire();
    this.#timer = this.#timers.setTimeout(() => this.#fire(), wait);
  }

  stop(): void {
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  #fire(): void {
    this.#timer = null;
    this.#last = this.#timers.now();
    this.#send();
  }
}
