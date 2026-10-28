// The round's decision by counting, not by asking: every request the pre-classifier (controller/understand.ts)
// reads clearly is one vote per author for one value of one parameter. Per parameter the most voted value wins
// when it is more than one vote ahead (a closer race is a tie the chat breaks with two commands); at most 2
// changes a round, the most voted first; bpm moves 8 and waves 0.3 at most; a new genre or vibe holds for a few
// minutes unless a clear majority asks again. Claude only resolves what the classifier couldn't read and writes
// the texts (prompts/round.md); a template reply covers a slow or failed brain. Takes well under 50 ms.
// The sky, the hour and the rain are always real: time_of_day stays "auto" (requests for it are counted as
// "real_time", for the reply) and the waves stay within what the weather allows (scene/weather-model.js).
import genres from "../scene/genres.js";
import weatherModel from "../scene/weather-model.js";
import type { Request } from "./audience.ts";
import type { Interaction } from "./validation.ts";
import { fromName } from "./names.ts";
import { styleFor } from "./artists.ts";
import { artistById, understand, type Understanding } from "./understand.ts";
import { BPM_STEP_MAX, WAVES_STEP_MAX, type Decision, type Group, type Music, type Scene } from "./validation.ts";

export const CLEAR_CONFIDENCE = 0.8; // below it, an item goes to the brain to be resolved
export const CHANGES_MAX = 2;
export const GROUPS_MAX = 10;
export const HOLD_MINUTES = 3; // a new genre or vibe stays at least this long…
export const HOLD_SHARE = 0.6; // …unless this share of the votes for that parameter asks for another one
export const HOLD_RATIO = 2; // …with at least twice the votes of the current one

export type Field = "music.genre" | "music.vibe" | "music.bpm" | "scene.waves" | "scene.estelita" | "scene.time_of_day";
export const FIELDS: Field[] = ["music.genre", "music.vibe", "music.bpm", "scene.waves", "scene.estelita", "scene.time_of_day"];
const OPPOSITE: Partial<Record<Field, [string, string]>> = { "music.bpm": ["up", "down"], "scene.waves": ["up", "down"] };
// The chat's two commands to break a tie (help text and replies use them).
const TIE_COMMANDS: Partial<Record<Field, [string, string]>> = { "music.bpm": ["!rapido", "!lento"], "scene.waves": ["!masolas", "!menosolas"] };

const LABELS: Record<Field, Record<string, string>> = {
  "music.genre": { lofi: "lofi", bossa: "bossa nova", cumbia: "cumbia", reggae: "reggae", electronic: "electrónica", jazz: "jazz" },
  "music.vibe": { chill: "tranqui", upbeat: "arriba", night: "de noche" },
  "music.bpm": { up: "más rápido", down: "más lento" },
  "scene.waves": { up: "más olas", down: "menos olas" },
  "scene.estelita": { sitting: "que se siente", watching_sea: "que mire el mar", trotting: "que pasee", chasing_foam: "que corra", sleeping: "que duerma" },
  "scene.time_of_day": { auto: "la hora real", day: "de día", dusk: "atardecer", night: "de noche" },
};
export const label = (field: Field, value: string) => LABELS[field][value] || value;

// What one author asks for, read by the classifier (or resolved by the brain).
// `artist`: the profile (id) the request named ("algo tipo Calamaro"); only the composer reads its style.
export type Ask = { author: string; text: string; values: Partial<Record<Field, string>>; visit?: Understanding["visit"]; artist?: string };

export function readAsk(m: { author: string; text: string }): { ask: Ask; u: Understanding } {
  const u = understand(m.text);
  const values: Partial<Record<Field, string>> = {};
  for (const [k, v] of Object.entries(u.music || {})) values[`music.${k}` as Field] = String(v);
  for (const [k, v] of Object.entries(u.scene || {})) values[`scene.${k}` as Field] = String(v);
  return { ask: { author: m.author, text: m.text, values, ...(u.visit && { visit: u.visit }), ...(u.artist && { artist: u.artist }) }, u };
}

// `artists`: of a genre's votes, how many named each artist profile (id → votes).
export type Count = { value: string; votes: number; text: string; authors: string[]; artists?: Record<string, number> }; // a few authors, for the reply
export type Tally = Partial<Record<Field, Count[]>>;

export function tally(asks: Ask[]): Tally {
  const out: Tally = {};
  for (const a of asks) {
    for (const [field, value] of Object.entries(a.values) as [Field, string][]) {
      const list = (out[field] ||= []);
      let c = list.find((x) => x.value === value);
      if (c) {
        c.votes++;
        if (c.authors.length < 3) c.authors.push(a.author);
      } else list.push((c = { value, votes: 1, text: a.text.slice(0, 60), authors: [a.author] }));
      if (field === "music.genre" && a.artist) (c.artists ||= {})[a.artist] = (c.artists[a.artist] || 0) + 1;
    }
  }
  for (const list of Object.values(out)) list!.sort((a, b) => b.votes - a.votes);
  return out;
}

export type Tie = { field: Field; values: [string, string]; commands?: [string, string] };
export type Held = { field: Field; current: string; asked: string; votes: number };
export type Change = { field: Field; from: string | number; to: string | number; value: string; votes: number; authors: string[] };
export type RealTime = { asked: string; votes: number };
// Asked to take her out while it rains: she stays dry under the umbrella, and the reply says why.
export type Sheltered = { asked: string; votes: number };
// `style`: the artist profile (id) the new genre was asked as, for the composer only: never in the decision.
export type Outcome = { decision: Decision; changes: Change[]; ties: Tie[]; held: Held[]; realTime: RealTime[]; sheltered: Sheltered[]; style?: string };

// The profile that accounts for more than half of the votes for the winning genre, if one does and it plays as
// that genre.
function styleOf(c: Count, genre: string): string | undefined {
  const [best] = Object.entries(c.artists || {}).sort((a, b) => b[1] - a[1]);
  return best && best[1] > c.votes / 2 && artistById(best[0])?.genre === genre && styleFor(best[0], genre) ? best[0] : undefined;
}

// The bpm inside the style's tempo range, which is inside the genre's (the genre's bound nearest to the profile's
// range when the two don't overlap).
export function inStyle(bpm: number, style: string | undefined, genre: string): number {
  const range = style ? styleFor(style, genre)?.tempo : null;
  return range ? Math.max(range[0], Math.min(range[1], bpm)) : bpm;
}

// What takes her out from under the umbrella.
const OUTDOOR = ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"];
// Any rain, drizzle, snow or storm in the reading.
export function raining(w: Weather | undefined): boolean {
  if (!w) return false;
  const v = weatherModel.visuals(w);
  return v.rain > 0 || v.drizzle || v.snow > 0 || v.storm;
}
// The weather reading the waves are clamped to (real, or simulated in the dev center); none: the chat decides.
export type Weather = { code?: number; wind?: { speed: number } } | null;
export type State = { round: number; scene: Scene; music: Music; screen: string; lastMusicChangeAt?: number; now: number; holdMinutes?: number; weather?: Weather };

const current = (field: Field, s: State): string => {
  const [group, key] = field.split(".") as ["music" | "scene", string];
  return String((s[group] as Record<string, unknown>)[key]);
};

// `fields`: the parameters this decision may change (a pass: the scene; a block's close: the music).
// One step of the waves, to two decimals, never more than WAVES_STEP_MAX from a current value the weather clamped
// to any number of decimals.
function stepWaves(current: number, direction: 1 | -1): number {
  const target = Math.min(1, Math.max(0, current + direction * WAVES_STEP_MAX));
  const rounded = Math.round(target * 100) / 100;
  if (Math.abs(rounded - current) <= WAVES_STEP_MAX + 1e-9) return rounded;
  return (direction > 0 ? Math.floor(target * 100) : Math.ceil(target * 100)) / 100;
}

export function decide(t: Tally, s: State, fields: readonly Field[] = FIELDS): Outcome {
  const ties: Tie[] = [];
  const held: Held[] = [];
  const realTime: RealTime[] = [];
  const sheltered: Sheltered[] = [];
  const wet = raining(s.weather);
  const winners: Count[] = [];
  const winnerField = new Map<Count, Field>();
  const holding = s.lastMusicChangeAt !== undefined && s.now - s.lastMusicChangeAt < (s.holdMinutes ?? HOLD_MINUTES) * 60_000;
  for (const field of fields) {
    const list = t[field];
    if (!list?.length) continue;
    const [first, second] = list;
    if (field === "scene.time_of_day") {
      if (first.value !== "auto") realTime.push({ asked: first.value, votes: first.votes });
      continue;
    }
    // bpm and waves are directions: "more" against "less" is a race; a genre against another genre too.
    if (second && first.votes - second.votes <= 1) {
      if (OPPOSITE[field] || field.startsWith("music.") || first.votes === second.votes) {
        ties.push({ field, values: [first.value, second.value], ...(TIE_COMMANDS[field] && { commands: TIE_COMMANDS[field] }) });
        continue;
      }
    }
    const isDirection = field === "music.bpm" || field === "scene.waves";
    if (!isDirection && first.value === current(field, s)) continue; // already so
    if (holding && (field === "music.genre" || field === "music.vibe")) {
      const all = list.reduce((n, c) => n + c.votes, 0);
      const keep = list.find((c) => c.value === current(field, s))?.votes || 0;
      if (first.votes < HOLD_SHARE * all || first.votes < HOLD_RATIO * Math.max(1, keep)) {
        held.push({ field, current: current(field, s), asked: first.value, votes: first.votes });
        continue;
      }
    }
    winners.push(first);
    winnerField.set(first, field);
  }
  const applied = winners.sort((a, b) => b.votes - a.votes).slice(0, CHANGES_MAX);

  const music = { ...s.music };
  const scene = { ...s.scene };
  const changes: Change[] = [];
  for (const w of applied) {
    const field = winnerField.get(w)!;
    const from = field.startsWith("music.") ? (music as any)[field.slice(6)] : (scene as any)[field.slice(6)];
    if (field === "music.genre") music.genre = w.value;
    if (field === "music.vibe") music.vibe = w.value;
    if (field === "music.bpm") music.bpm += w.value === "up" ? BPM_STEP_MAX : -BPM_STEP_MAX;
    if (field === "scene.waves") scene.waves = weatherModel.clampWaves(stepWaves(scene.waves, w.value === "up" ? 1 : -1), s.weather ?? null);
    if (field === "scene.estelita") {
      if (wet && OUTDOOR.includes(w.value)) {
        sheltered.push({ asked: w.value, votes: w.votes });
        continue;
      }
      scene.estelita = w.value;
    }
    const settled = genres.settle(music, s.music);
    music.bpm = settled.bpm;
    const to = field.startsWith("music.") ? (music as any)[field.slice(6)] : (scene as any)[field.slice(6)];
    if (to !== from) changes.push({ field, from, to, value: w.value, votes: w.votes, authors: w.authors });
  }
  // A new genre asked as an artist's style lands inside that style's tempo.
  const genreWon = changes.some((c) => c.field === "music.genre") ? applied.find((w) => winnerField.get(w) === "music.genre") : undefined;
  const style = genreWon && styleOf(genreWon, music.genre);
  if (style) music.bpm = inStyle(music.bpm, style, music.genre);
  // Real time and real weather, whatever was asked: a storm brings big waves even if nobody asked.
  scene.time_of_day = "auto";
  scene.waves = weatherModel.clampWaves(scene.waves, s.weather ?? null);
  const groups: Group[] = FIELDS.flatMap((field) => (t[field] || []).map((c) => ({ field, c })))
    .sort((a, b) => b.c.votes - a.c.votes)
    .slice(0, GROUPS_MAX)
    .map(({ field, c }) => ({ request: label(field, c.value), votes: c.votes, applied: applied.includes(c) }));
  return { decision: { round: s.round, groups, scene, music, screen: s.screen, chat_reply: null }, changes, ties, held, realTime, sheltered, ...(style && { style }) };
}

// The visits the classifier read, one per author: kind, the name they gave (or their handle) and their look.
// Who walks in follows the name ("soy Sofía": a woman) unless they said it themselves ("una señora").
export function visitsOf(asks: Ask[], rnd: () => number = Math.random): Interaction[] {
  return asks
    .filter((a) => a.visit)
    .map((a) => {
      const name = a.visit!.name || a.author.replace(/^@/, "");
      const look = { ...fromName(name, rnd), ...a.visit!.look } as Interaction["look"];
      return { kind: a.visit!.kind, author: a.author, name, look };
    });
}

// Items the brain should look at: what the classifier couldn't read clearly (it may be a request, a question,
// a kind message for the screen).
export function unclear(items: Request[]): Request[] {
  return items.filter((m) => (m.confidence ?? 0) < CLEAR_CONFIDENCE || (m.reading || []).some((r) => r === "chatter" || r === "question"));
}

// ---- what the brain adds (schema/brain.schema.json) ----------------------------------------------------

export type Item = Request & { id: number };
type Resolution = { id: number; genre?: string; vibe?: string; bpm?: string; waves?: string; estelita?: string; time_of_day?: string; visit?: Interaction["kind"]; name?: string; uncovered?: string; asked?: string };
export type BrainAnswer = { resolved?: Resolution[]; screen: string; chat_reply: string | null; track_title?: string; on_screen?: Decision["on_screen"] };
export type Uncovered = { kind: string; name: string; mapped_to: string | null; votes: number; example: string };

const RESOLVED_FIELDS: [keyof Resolution, Field][] = [["genre", "music.genre"], ["vibe", "music.vibe"], ["bpm", "music.bpm"], ["waves", "scene.waves"], ["estelita", "scene.estelita"], ["time_of_day", "scene.time_of_day"]];

// The count with the brain's resolutions added: each resolved item brings the votes of everyone who sent it.
// Only items that were sent to it count, and only once.
export function withResolved(t: Tally, items: Item[], resolved: Resolution[]): Tally {
  const out: Tally = Object.fromEntries(Object.entries(t).map(([f, list]) => [f, list!.map((c) => ({ ...c, authors: [...c.authors] }))]));
  const seen = new Set<number>();
  for (const r of resolved) {
    const item = items.find((i) => i.id === r.id);
    if (!item || seen.has(r.id)) continue;
    seen.add(r.id);
    for (const [key, field] of RESOLVED_FIELDS) {
      const value = r[key];
      if (typeof value !== "string") continue;
      const list = (out[field] ||= []);
      const c = list.find((x) => x.value === value);
      if (c) c.votes += item.authors;
      else list.push({ value, votes: item.authors, text: item.text.slice(0, 60), authors: item.sample_authors.slice(0, 3) });
    }
  }
  for (const list of Object.values(out)) list!.sort((a, b) => b.votes - a.votes);
  return out;
}

// Visits the brain read in its items: one per sample author (validation checks them like any other).
export function visitsResolved(items: Item[], resolved: Resolution[]): Interaction[] {
  return resolved.flatMap((r) => {
    const item = items.find((i) => i.id === r.id);
    if (!item || !r.visit) return [];
    return item.sample_authors.map((author) => {
      const name = r.name || author.replace(/^@/, "");
      return { kind: r.visit!, author, name, look: fromName(name) };
    });
  });
}

// What was asked for that we don't have, with what it got instead. No authors: only the name and the count.
export function uncoveredOf(items: Item[], resolved: Resolution[]): Uncovered[] {
  return resolved.flatMap((r) => {
    const item = items.find((i) => i.id === r.id);
    if (!item || !r.uncovered || !r.asked) return [];
    return [{ kind: r.uncovered, name: r.asked.slice(0, 60), mapped_to: r.genre ?? null, votes: item.authors, example: item.text }];
  });
}

// The outcome as the brain reads it: what changes, holds and ties, in words, and the visits.
export function describe(o: Outcome, visits: { tier: string; names: string[] } & Record<string, unknown>) {
  return {
    changes: o.changes.map((c) => ({ what: label(c.field, c.value), field: c.field, from: c.from, to: c.to, votes: c.votes, authors: c.authors })),
    held: o.held.map((h) => ({ field: h.field, stays: label(h.field, h.current), asked: label(h.field, h.asked), votes: h.votes })),
    ties: o.ties.map((t) => ({ field: t.field, between: t.values.map((v) => label(t.field, v)), ...(t.commands && { commands: t.commands }) })),
    ...(o.realTime.length && { real_time: o.realTime.map((r) => ({ asked: label("scene.time_of_day", r.asked), votes: r.votes })) }),
    ...(o.sheltered.length && { sheltered: o.sheltered.map((r) => ({ asked: label("scene.estelita", r.asked), votes: r.votes })) }),
    visits,
  };
}

// ---- the reply when the brain is slow or fails -----------------------------------------------------------

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// A short Rioplatense reply from the outcome alone: what changed, what holds, the ties, the visits.
export const WHAT_TO_ASK = "Podés pedir música (rock, cumbia, reggae, jazz, lofi…) o que Estelita corra, duerma o mire el mar. ¡Y más o menos olas!";

export function templateReply(o: Outcome, visits: { names: string[]; tier: string }, audience: number, asked = false): string | null {
  const parts: string[] = asked ? [WHAT_TO_ASK] : [];
  if (o.changes.length) {
    const what = o.changes.map((c) => label(c.field, c.value));
    parts.push(audience > 30 ? `¡Ganó ${what.join(" y ")} con ${o.changes[0].votes} votos!` : `¡Va ${what.join(" y ")}!`);
  }
  for (const h of o.held) parts.push(`${cap(label(h.field, h.current))} sigue un rato más; si siguen pidiendo ${label(h.field, h.asked)}, entra en la próxima.`);
  for (const tie of o.ties) {
    const [a, b] = tie.values.map((v) => label(tie.field, v));
    parts.push(tie.commands ? `Empate entre ${a} y ${b}: escribí ${tie.commands[0]} o ${tie.commands[1]}.` : `Empate entre ${a} y ${b}: ¡desempaten!`);
  }
  if (o.realTime.length) parts.push("Acá el cielo y la hora son los de verdad: es Mar de Ajó en vivo 🌊");
  if (o.sheltered.length) parts.push("Con esta lluvia Estelita no sale de abajo de la sombrilla ☔ Cuando pare, sale.");
  if (visits.tier === "crowd") parts.push("¡Son un montón! Estelita los saluda a todos desde la orilla.");
  else if (visits.names.length) parts.push(`¡${visits.names.slice(0, 3).join(", ")} pasa${visits.names.length > 1 ? "n" : ""} a saludar a Estelita!`);
  let text = "";
  for (const p of parts) if ((text ? `${text} ${p}` : p).length <= 200) text = text ? `${text} ${p}` : p;
  return text || null;
}
