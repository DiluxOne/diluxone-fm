// Blocks and passes (docs/SPEC.md 4.4): the music runs in blocks of `blockMinutes`, and the chat's vote is counted
// live in code, with no AI. Each valid message goes through the classifier (controller/understand.ts) as it arrives
// and adds one vote per author per parameter, the author's latest one winning. The music's votes build up over the
// block until its vote closes `closeMinutes` before the end; the waves' and Estelita's over one pass (every
// `passMinutes`), when they apply. The time of day and the wind are never voted: they are always the real ones.
// The scene shows the count as it goes (a throttled `vote` message: counts and labels only, never authors).
import catalog from "../scene/catalog.js";
import genres from "../scene/genres.js";
import stripMessages from "../scene/strip-messages.js";
import { REPLY_DEFAULTS, type ReplyTexts } from "./reply-texts.ts";
import { genreValue, label, RESOLVED_FIELDS, splitGenre, templateReply, type Ask, type Count, type Field, type Outcome, type Resolution, type Tally } from "./decide.ts";
import { voterKey } from "./chat.ts";
import type { Music, Scene } from "./validation.ts";
import type { VoteOption } from "./vote-options.ts";

export const MUSIC_FIELDS: Field[] = ["music.genre", "music.vibe", "music.bpm"];
export const SCENE_FIELDS: Field[] = ["scene.waves", "scene.estelita"];
export const VOTE_FIELDS: Field[] = [...MUSIC_FIELDS, ...SCENE_FIELDS];
export type FieldGroup = "music" | "scene";
export const VOTE_THROTTLE_MS = 1000; // at most one `vote` message a second
const VALUES_SHOWN = 5;
const AUTHORS_KEPT = 3; // a few handles per value, for the reply only (never in the `vote` message)

const DIRECTIONS = ["up", "down"];
const ALLOWED: Record<string, readonly string[]> = {
  "music.genre": catalog.GENRES, // with its styles: "cumbia/villera" (allowed())
  "music.vibe": catalog.VIBES,
  "music.bpm": DIRECTIONS,
  "scene.waves": DIRECTIONS,
  "scene.estelita": catalog.ESTELITA,
};

// A genre with one of its styles counts as its own value under music.genre; an unknown style is not counted.
function allowed(field: Field, value: string): boolean {
  if (field !== "music.genre" || !value.includes("/")) return Boolean(ALLOWED[field]?.includes(value));
  const { genre, style } = splitGenre(value);
  return catalog.GENRES.includes(genre) && genreValue(genre, style) === value;
}

type Vote = { value: string; at: number; author: string; text: string; artist?: string };

// One vote per viewer (channel) per parameter: the latest wins, whatever display name it came with. The channels and
// handles live only in memory, for the one-vote rule and the reply.
export class BlockTally {
  #votes = new Map<Field, Map<string, Vote>>();
  #order = 0;

  // A reading (or a resolution) of one author. True when the count changed. `at`: the vote's place in the order
  // (a resolution takes the pass's mark, so it goes with the pass; see reset).
  add(ask: Ask, at?: number): boolean {
    let changed = false;
    const voter = voterKey(ask);
    for (const [field, value] of Object.entries(ask.values) as [Field, string][]) {
      if (!allowed(field, value)) continue; // the time of day (always real) and anything unknown
      const votes = this.#votes.get(field) || this.#votes.set(field, new Map()).get(field)!;
      const before = votes.get(voter);
      if (before?.value === value) continue;
      votes.set(voter, { value, at: at ?? ++this.#order, author: ask.author, text: ask.text, ...(field === "music.genre" && ask.artist && { artist: ask.artist }) });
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

  // Where the order stands: votes after it came in later.
  mark(): number {
    return this.#order;
  }

  // Moves a group's votes into a tally of their own (the closed vote's, #587): this one starts that group over.
  take(group: FieldGroup): BlockTally {
    const out = new BlockTally();
    for (const field of group === "music" ? MUSIC_FIELDS : SCENE_FIELDS) {
      const votes = this.#votes.get(field);
      if (!votes) continue;
      out.#votes.set(field, votes);
      this.#votes.delete(field);
    }
    out.#order = this.#order;
    return out;
  }

  // Starts a group over; with `upTo`, only the votes up to that mark go (later ones wait for the next pass).
  reset(group: FieldGroup, upTo = Infinity): void {
    for (const field of group === "music" ? MUSIC_FIELDS : SCENE_FIELDS) {
      const votes = this.#votes.get(field);
      if (!votes) continue;
      for (const [author, v] of votes) if (v.at <= upTo) votes.delete(author);
      if (!votes.size) this.#votes.delete(field);
    }
  }
}

// The music's vote as counts per value only ({ genre: { cumbia: 4 }, bpm: { up: 2 } }), never authors or text: what
// the Listening room keeps of the vote that chose a track's music.
export function musicVotes(t: BlockTally): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [field, counts] of Object.entries(t.counts("music"))) out[field.replace("music.", "")] = Object.fromEntries((counts || []).map((c) => [c.value, c.votes]));
  return out;
}

// ---- what a pass adds --------------------------------------------------------------------------------------

// The values of a brain resolution the live count takes (never the time of day: it is always the real one).
export function resolvedValues(r: Resolution): Partial<Record<Field, string>> {
  const out: Partial<Record<Field, string>> = {};
  for (const [key, field] of RESOLVED_FIELDS) if (typeof r[key] === "string" && field !== "scene.time_of_day") out[field] = key === "genre" ? genreValue(r.genre!, r.style) : (r[key] as string);
  return out;
}

const LEADERS_KEPT = 3;
// The block's music vote so far, as the brain reads it (labels and counts only).
export function blockVote(t: BlockTally) {
  const counts = t.counts("music");
  return {
    voters: t.voters("music"),
    leading: MUSIC_FIELDS.flatMap((field) => (counts[field] || []).slice(0, LEADERS_KEPT).map((c) => ({ field, what: valueLabel(field, c.value), votes: c.votes }))),
  };
}

// The most asked value of each parameter, the most voted first.
function leaders(t: BlockTally): { field: Field; label: string; votes: number }[] {
  const counts = t.counts();
  return VOTE_FIELDS.flatMap((field) => {
    const [first] = counts[field] || [];
    return first ? [{ field, label: valueLabel(field, first.value), votes: first.votes }] : [];
  }).sort((a, b) => b.votes - a.votes);
}

export const SCREEN_LINE_MAX = 60;
// The pass's line on screen when the brain writes none: what the chat is asking for.
export function passScreen(t: BlockTally, o: Outcome): string {
  const asked = leaders(t).map((l) => l.label);
  for (const c of o.changes) if (!asked.includes(label(c.field, c.value))) asked.push(label(c.field, c.value));
  for (let n = Math.min(3, asked.length); n > 0; n--) {
    const list = asked.slice(0, n);
    const line = `El chat pide ${list.length > 1 ? `${list.slice(0, -1).join(", ")} y ${list.at(-1)}` : list[0]}`;
    if (line.length <= SCREEN_LINE_MAX) return line;
  }
  return "";
}

// The pass's reply when the brain writes none: today's template, and how the block's music vote goes.
// `vote` (#486): the closed vote's options and how many asked for a genre outside them; `turn` (#562): the options
// line's variant; `voted` (#562): the options voted for this pass, by label.
// `texts`: the template replies (controller/reply-texts.ts, #528).
export function passReply(o: Outcome, visits: { names: string[]; tier: string }, audience: number, asked: boolean, t: BlockTally, vote: { options: readonly VoteOption[] | null; outside: number; turn?: number; voted?: readonly string[] } = { options: null, outside: 0 }, texts: ReplyTexts = REPLY_DEFAULTS): string | null {
  const base = templateReply(o, visits, audience, asked, vote.options, vote.outside, texts, vote.turn, vote.voted);
  const [genre] = t.counts("music")["music.genre"] || [];
  const lead = genre ? `La música se vota por bloque: va ganando ${valueLabel("music.genre", genre.value)}.` : "";
  if (!lead) return base;
  if (!base) return lead;
  return `${base} ${lead}`.length <= 200 ? `${base} ${lead}` : base;
}

// The screen line when a block's new music goes on air.
export function blockScreen(music: Music): string {
  const genre = valueLabel("music.genre", genreValue(music.genre, music.style));
  return `Arranca un bloque de ${genre} ${label("music.vibe", music.vibe)}`.slice(0, SCREEN_LINE_MAX);
}

// ---- what the scene shows --------------------------------------------------------------------------------

export type VoteValue = { value: string; label: string; votes: number; share: number };
export type VoteField = { field: Field; onAir: { value: string; label: string }; values: VoteValue[] };
// The closed vote's options (#486) with their live counts (a style counts for its genre); null: the open vote.
export type VoteOptionCount = VoteOption & { votes: number };
// What the block's vote decided at its close (#515): the music that comes next and the counts it was decided on, kept
// for the scene until the next block starts (the tally itself starts over at the close). Labels and counts only.
// `kept` (#605): whether the next block keeps the music on air (genre, style and vibe); `next`: that music in words
// ("Pop tranqui"), so a close with no votes that hands the music to the schedule says what comes next.
export type VoteResult = { value: string; label: string; n: number | null; options: VoteOptionCount[] | null; fields: VoteField[]; kept: boolean; next: string };
export type VoteMessage = {
  type: "vote";
  fields: VoteField[];
  endsAt: number;
  closesAt: number;
  options: VoteOptionCount[] | null;
  result: VoteResult | null;
  decidedAt: number | null;
};

const ON_AIR_ESTELITA: Record<string, string> = {
  sitting: "sentada", watching_sea: "mirando el mar", trotting: "paseando", chasing_foam: "corriendo", sleeping: "durmiendo", playing_with_friend: "jugando",
};

function valueLabel(field: Field, value: string): string {
  if (field === "music.genre") {
    const { genre, style } = splitGenre(value);
    return genres.get(genre, style)?.name || value;
  }
  return label(field, value);
}

function onAir(field: Field, music: Music, scene: Scene): { value: string; label: string } {
  if (field === "music.genre") {
    const value = genreValue(music.genre, music.style);
    return { value, label: valueLabel(field, value) };
  }
  if (field === "music.vibe") return { value: music.vibe, label: label(field, music.vibe) };
  if (field === "music.bpm") return { value: String(music.bpm), label: `${music.bpm} bpm` };
  if (field === "scene.waves") return { value: String(scene.waves), label: `olas ${Math.round(scene.waves * 100)} %` };
  return { value: scene.estelita, label: ON_AIR_ESTELITA[scene.estelita] || scene.estelita };
}

// Counts and labels per parameter next to what is on air: no handle, no text.
export function voteMessage(
  t: BlockTally,
  now: { music: Music; scene: Scene },
  block: { endsAt: number; closesAt: number },
  options: readonly VoteOption[] | null = null,
  closed: { result: VoteResult; decidedAt: number } | null = null,
): VoteMessage {
  const counts = t.counts();
  const fields = VOTE_FIELDS.map((field) => {
    const list = counts[field] || [];
    const all = list.reduce((n, c) => n + c.votes, 0);
    const values = list.slice(0, VALUES_SHOWN).map((c) => ({ value: c.value, label: valueLabel(field, c.value), votes: c.votes, share: Math.round((100 * c.votes) / all) / 100 }));
    return { field, onAir: onAir(field, now.music, now.scene), values };
  });
  const genre = counts["music.genre"] || [];
  const withVotes = options && options.map((o) => ({ n: o.n, value: o.value, label: o.label, votes: genre.filter((c) => splitGenre(c.value).genre === o.value).reduce((n, c) => n + c.votes, 0) }));
  return { type: "vote", fields, endsAt: block.endsAt, closesAt: block.closesAt, options: withVotes, result: closed?.result ?? null, decidedAt: closed?.decidedAt ?? null };
}

// The close's result (#515): the decided music (its genre and style) with the music's final counts, the options' when
// the vote offered them; `n` is the decided genre's option number, null when it is none of them; `kept` and `next`
// (#605) whether the music on air stays, and the next music in words.
export function voteResult(t: BlockTally, decided: Music, now: { music: Music; scene: Scene }, options: readonly VoteOption[] | null = null): VoteResult {
  const m = voteMessage(t, now, { endsAt: 0, closesAt: 0 }, options);
  const value = genreValue(decided.genre, decided.style);
  const option = options?.find((o) => o.value === decided.genre) ?? null;
  const kept = value === genreValue(now.music.genre, now.music.style) && decided.vibe === now.music.vibe;
  return {
    value,
    label: option ? option.label : valueLabel("music.genre", value),
    n: option ? option.n : null,
    options: m.options,
    fields: m.fields.filter((f) => f.field.startsWith("music.")),
    kept,
    next: stripMessages.playingLabel(decided) || valueLabel("music.genre", value),
  };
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
