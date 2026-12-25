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
import { fillReply, OPEN_OPTIONS_LINE, OPTIONS_VARIANTS, REPLY_DEFAULTS, type ReplyTexts } from "./reply-texts.ts";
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
// What the count decides. Estelita's state is not voted (#619): her line starts what the chat asks of her
// (controller/estelita-line.ts); "scene.estelita" stays a Field for what the classifier and the brain read.
export const FIELDS: Field[] = ["music.genre", "music.vibe", "music.bpm", "scene.waves", "scene.time_of_day"];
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
// A genre vote's value: the genre, or "genre/style" for one of its styles other than its first ("cumbia/villera";
// a bare "cumbia" is clásica, the first). An unknown style is the genre alone.
export function genreValue(genre: string, style?: string): string {
  const s = genres.styleOf(genre, style);
  return s && s !== genres.STYLES[genre]?.[0] ? `${genre}/${s}` : genre;
}
export function splitGenre(value: string): { genre: string; style?: string } {
  const [genre, style] = value.split("/");
  const s = genres.styleOf(genre, style);
  return s && s !== genres.STYLES[genre]?.[0] ? { genre, style: s } : { genre };
}

export const label = (field: Field, value: string) => {
  if (field === "music.genre" && value.includes("/")) {
    const { genre, style } = splitGenre(value);
    return (style && genres.get(genre, style)?.name) || LABELS[field][genre] || genre;
  }
  return LABELS[field][value] || value;
};

// What one author asks for, read by the classifier (or resolved by the brain).
// `artist`: the profile (id) the request named ("algo tipo Calamaro"); only the composer reads its style.
// `channel`: the author's stable id, the key of the one-vote rule (`author` is only shown).
export type Ask = { author: string; channel?: string; text: string; values: Partial<Record<Field, string>>; visit?: Understanding["visit"]; artist?: string };

export function readAsk(m: { author: string; channel?: string; text: string }): { ask: Ask; u: Understanding } {
  const u = understand(m.text);
  const values: Partial<Record<Field, string>> = {};
  for (const [k, v] of Object.entries(u.music || {})) if (k !== "style") values[`music.${k}` as Field] = String(v);
  if (u.music?.genre) values["music.genre"] = genreValue(u.music.genre, u.music.style); // the style counts under its genre
  for (const [k, v] of Object.entries(u.scene || {})) values[`scene.${k}` as Field] = String(v);
  return { ask: { author: m.author, ...(m.channel && { channel: m.channel }), text: m.text, values, ...(u.visit && { visit: u.visit }), ...(u.artist && { artist: u.artist }) }, u };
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
// Asked to take her out (or to visit her, `asked: "visit"`) in a storm: she stays under the umbrella, and the
// reply says why (#618).
export type Sheltered = { asked: string; votes: number };
// `style`: the artist profile (id) the new genre was asked as, for the composer only: never in the decision.
// `line` (#619): what Estelita's line started since the last pass and what still waits, for the reply.
export type Outcome = { decision: Decision; changes: Change[]; ties: Tie[]; held: Held[]; realTime: RealTime[]; sheltered: Sheltered[]; style?: string; line?: LineSummary };
// One request of Estelita's line: a state of hers, or a visit with the visitor's checked name.
export type LineItem = { state: string } | { visit: string; name: string };
export type LineSummary = { done: LineItem[]; waiting: LineItem[] };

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
export const OUTDOOR = ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"];
// Any rain, drizzle, snow or storm in the reading.
export function raining(w: Weather | undefined): boolean {
  if (!w) return false;
  const v = weatherModel.visuals(w);
  return v.rain > 0 || v.drizzle || v.snow > 0 || v.storm;
}
// Thunder and lightning in the reading: the one weather that keeps her under the umbrella (#618).
export function stormy(w: Weather | undefined): boolean {
  return Boolean(w && weatherModel.visuals(w).storm);
}
// In a storm a visit waits under the umbrella too (#618): the pass's visits join `sheltered` (asked "visit"), so
// the reply says the storm keeps her in instead of announcing a visit that will not come yet.
export function stormKeepsVisits(o: Outcome, visits: number, w: Weather | undefined): Outcome {
  if (!visits || !stormy(w) || o.sheltered.some((r) => r.asked === "visit")) return o;
  return { ...o, sheltered: [...o.sheltered, { asked: "visit", votes: visits }] };
}
// The weather reading the waves are clamped to (real, or simulated in the dev center); none: the chat decides.
export type Weather = { code?: number; wind?: { speed: number } } | null;
export type State = { round: number; scene: Scene; music: Music; screen: string; lastMusicChangeAt?: number; now: number; holdMinutes?: number; weather?: Weather };

const current = (field: Field, s: State): string => {
  if (field === "music.genre") return genreValue(s.music.genre, s.music.style);
  const [group, key] = field.split(".") as ["music" | "scene", string];
  return String((s[group] as Record<string, unknown>)[key]);
};

// A genre's votes added up over its styles ("cumbia/villera" and "cumbia" both count for cumbia), the most voted
// first (the earlier one first on a tie, as the list came).
function byGenre(list: Count[]): Count[] {
  const out: Count[] = [];
  for (const c of list) {
    const { genre } = splitGenre(c.value);
    let g = out.find((x) => x.value === genre);
    if (!g) out.push((g = { value: genre, votes: 0, text: c.text, authors: [] }));
    g.votes += c.votes;
    for (const a of c.authors) if (g.authors.length < 3) g.authors.push(a);
    for (const [artist, n] of Object.entries(c.artists || {})) (g.artists ||= {})[artist] = (g.artists[artist] || 0) + n;
  }
  return out.sort((a, b) => b.votes - a.votes);
}

// The style the winning genre plays: the most voted among its votes; a tie keeps the one on air, else the
// genre's first (a bare "cumbia": clásica). The count keeps the genre's total.
function withStyle(styled: Count[], won: Count, s: State): Count {
  const own = styled.filter((c) => splitGenre(c.value).genre === won.value);
  const top = Math.max(...own.map((c) => c.votes));
  const tied = own.filter((c) => c.votes === top).map((c) => c.value);
  const onAir = genreValue(s.music.genre, s.music.style);
  const value = tied.length === 1 ? tied[0] : tied.includes(onAir) ? onAir : won.value;
  return { ...won, value };
}

// `group`: only the music's fields (a block's close) or only the scene's (a pass); all of them when left out.
export function decide(t: Tally, s: State, group?: "music" | "scene"): Outcome {
  const fields = group ? FIELDS.filter((f) => f.startsWith(`${group}.`)) : FIELDS;
  const ties: Tie[] = [];
  const held: Held[] = [];
  const realTime: RealTime[] = [];
  const sheltered: Sheltered[] = [];
  const winners: Count[] = [];
  const winnerField = new Map<Count, Field>();
  const holding = s.lastMusicChangeAt !== undefined && s.now - s.lastMusicChangeAt < (s.holdMinutes ?? HOLD_MINUTES) * 60_000;
  for (const field of fields) {
    const styled = field === "music.genre" ? t[field] : undefined;
    const list = styled ? byGenre(styled) : t[field];
    if (!list?.length) continue;
    const [genreFirst, second] = list;
    const first = styled ? withStyle(styled, genreFirst, s) : genreFirst;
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
    if (!isDirection && first.value === current(field, s)) continue;
    if (holding && (field === "music.genre" || field === "music.vibe")) {
      const all = list.reduce((n, c) => n + c.votes, 0);
      // Against the music on air: its genre's votes, or for another style of the same genre, that style's.
      const sameGenre = styled && splitGenre(first.value).genre === s.music.genre;
      const keep = (sameGenre ? styled.find((c) => c.value === current(field, s)) : list.find((c) => c.value === (styled ? s.music.genre : current(field, s))))?.votes || 0;
      // A style is weighed by its own votes, as a share of its genre's: `first.votes` is the whole genre's total,
      // the style on air included.
      const asked = sameGenre ? styled.find((c) => c.value === first.value)?.votes || 0 : first.votes;
      if (asked < HOLD_SHARE * (sameGenre ? first.votes : all) || asked < HOLD_RATIO * Math.max(1, keep)) {
        held.push({ field, current: current(field, s), asked: first.value, votes: asked });
        continue;
      }
    }
    winners.push(first);
    winnerField.set(first, field);
  }
  const applied = winners.sort((a, b) => b.votes - a.votes).slice(0, CHANGES_MAX);

  const music: Music = { ...s.music };
  const scene = { ...s.scene };
  const changes: Change[] = [];
  for (const w of applied) {
    const field = winnerField.get(w)!;
    const now = () => (field === "music.genre" ? genreValue(music.genre, music.style) : field.startsWith("music.") ? (music as any)[field.slice(6)] : (scene as any)[field.slice(6)]);
    const from = now();
    if (field === "music.genre") {
      const { genre, style } = splitGenre(w.value);
      music.genre = genre;
      if (style) music.style = style;
      else delete music.style;
    }
    if (field === "music.vibe") music.vibe = w.value;
    if (field === "music.bpm") music.bpm += w.value === "up" ? BPM_STEP_MAX : -BPM_STEP_MAX;
    if (field === "scene.waves") scene.waves = weatherModel.clampWaves(Math.round(Math.min(1, Math.max(0, scene.waves + (w.value === "up" ? WAVES_STEP_MAX : -WAVES_STEP_MAX))) * 100) / 100, s.weather ?? null);
    const settled = genres.settle(music, s.music);
    music.bpm = settled.bpm;
    const to = now();
    if (to !== from) changes.push({ field, from, to, value: w.value, votes: w.votes, authors: w.authors });
  }
  // A new genre asked as an artist's style lands inside that style's tempo.
  const genreWon = changes.some((c) => c.field === "music.genre") ? applied.find((w) => winnerField.get(w) === "music.genre") : undefined;
  const style = genreWon && styleOf(genreWon, music.genre);
  if (style) music.bpm = inStyle(music.bpm, style, music.genre);
  // Real time and real weather, whatever was asked: a storm brings big waves even if nobody asked.
  scene.time_of_day = "auto";
  scene.waves = weatherModel.clampWaves(scene.waves, s.weather ?? null);
  const groups: Group[] = fields.flatMap((field) => (t[field] || []).map((c) => ({ field, c })))
    .sort((a, b) => b.c.votes - a.c.votes)
    .slice(0, GROUPS_MAX)
    .map(({ field, c }) => ({ request: label(field, c.value), votes: c.votes, applied: applied.some((a) => winnerField.get(a) === field && a.value === c.value) }));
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
      return { kind: a.visit!.kind, author: a.author, ...(a.channel && { channel: a.channel }), name, look };
    });
}

// Items the brain should look at: what the classifier couldn't read clearly (it may be a request, a question,
// a kind message for the screen).
export function unclear(items: Request[]): Request[] {
  return items.filter((m) => (m.confidence ?? 0) < CLEAR_CONFIDENCE || (m.reading || []).some((r) => r === "chatter" || r === "question"));
}

// ---- what the brain adds (schema/brain.schema.json) ----------------------------------------------------

export type Item = Request & { id: number };
// `style`: of the genre, one of its styles ("villera"); it counts under the genre (genreValue).
export type Resolution = { id: number; genre?: string; style?: string; vibe?: string; bpm?: string; waves?: string; estelita?: string; time_of_day?: string; visit?: Interaction["kind"]; name?: string; greeting?: "estelita" | "radio"; uncovered?: string; asked?: string };
export type BrainAnswer = { resolved?: Resolution[]; screen: string; chat_reply: string | null; track_title?: string; on_screen?: Decision["on_screen"] };
export type Uncovered = { kind: string; name: string; mapped_to: string | null; votes: number; example: string };

export const RESOLVED_FIELDS: [keyof Resolution, Field][] = [["genre", "music.genre"], ["vibe", "music.vibe"], ["bpm", "music.bpm"], ["waves", "scene.waves"], ["estelita", "scene.estelita"], ["time_of_day", "scene.time_of_day"]];

// The count with the brain's resolutions added: each resolved item brings the votes of everyone who sent it.
// Only items that were sent to it count, and only once.
// A message the brain read as a greeting votes for nothing (#514): its resolution keeps only the id and the greeting.
export function greetingsVoteNothing(resolved: Resolution[]): Resolution[] {
  return resolved.map((r) => (r.greeting ? { id: r.id, greeting: r.greeting } : r));
}

export function withResolved(t: Tally, items: Item[], resolved: Resolution[]): Tally {
  const out: Tally = Object.fromEntries(Object.entries(t).map(([f, list]) => [f, list!.map((c) => ({ ...c, authors: [...c.authors] }))]));
  const seen = new Set<number>();
  for (const r of resolved) {
    const item = items.find((i) => i.id === r.id);
    if (!item || seen.has(r.id)) continue;
    seen.add(r.id);
    for (const [key, field] of RESOLVED_FIELDS) {
      const value = key === "genre" && typeof r.genre === "string" ? genreValue(r.genre, r.style) : r[key];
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
    ...(o.sheltered.length && { sheltered: o.sheltered.map((r) => ({ asked: r.asked === "visit" ? "visita" : label("scene.estelita", r.asked), votes: r.votes })) }),
    // Estelita's line (#619): catalog values only (a state, or a visit's kind), what she did and what waits.
    ...(o.line?.done.length && { estelita_done: o.line.done.map(lineValue) }),
    ...(o.line?.waiting.length && { estelita_waiting: o.line.waiting.map(lineValue) }),
    visits,
  };
}

// ---- the reply when the brain is slow or fails -----------------------------------------------------------

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const lineValue = (i: LineItem) => ("state" in i ? i.state : `visit:${i.visit}`);
// What she did, said from the catalog (#619): "corrió", "jugó con Ana".
const DID: Record<string, string> = { sitting: "se sentó", watching_sea: "miró el mar", trotting: "paseó", chasing_foam: "corrió", sleeping: "se echó a dormir" };
const DID_VISIT: Record<string, string> = { play: "jugó con {n}", treat: "recibió un premio de {n}", pet: "recibió mimos de {n}", greet: "saludó a {n}", play_friend: "jugó con el perro de {n}" };
const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} y ${list.at(-1)}` : list[0]);
// The reply's clause on Estelita's line: "Estelita ya corrió y jugó con Ana. Después: que se siente." (fixed texts
// over catalog values and checked names; at most 3 of each).
export function lineClause(line: LineSummary | undefined): string {
  if (!line) return "";
  const did = line.done.slice(-3).map((i) => ("state" in i ? DID[i.state] || "" : (DID_VISIT[i.visit] || "").replace("{n}", i.name))).filter(Boolean);
  const waiting = line.waiting.slice(0, 3).map((i) => ("state" in i ? LABELS["scene.estelita"][i.state] || "" : `la visita de ${i.name}`)).filter(Boolean);
  return [did.length ? `Estelita ya ${and(did)}.` : "", waiting.length ? `Después: ${and(waiting)}.` : ""].filter(Boolean).join(" ");
}

// A short Rioplatense reply from the outcome alone: what changed, what holds, the ties, the visits. Its texts are
// settings (controller/reply-texts.ts, #528): `texts` defaults to the ones the radio always wrote.
export const WHAT_TO_ASK = REPLY_DEFAULTS.whatToAsk;

// The closed vote's options in the chat (#486, #562): "¿Qué ponemos después? Puede ser cumbia (1), rock (2) o pop (3):
// decilo como quieras, con el nombre o el número 🎶". While the setting holds its default the line is the `turn`-th
// of OPTIONS_VARIANTS, so replies in a row say it differently; an admin's own text is said every time.
export function optionsLine(options: readonly { n: number; label: string }[], texts: ReplyTexts = REPLY_DEFAULTS, turn = 0): string {
  // An item numbered 0 is a genre the open vote allows (#569): it is named alone, there is no number to write.
  const list = options.map((o) => (o.n ? `${o.label.toLowerCase()} (${o.n})` : o.label.toLowerCase()));
  const numbered = options.some((o) => o.n);
  const k = OPTIONS_VARIANTS.length;
  const text = texts.optionsLine !== REPLY_DEFAULTS.optionsLine ? texts.optionsLine : numbered ? OPTIONS_VARIANTS[((Math.trunc(turn) % k) + k) % k] : OPEN_OPTIONS_LINE;
  return fillReply(text, { opciones: list.length > 1 ? `${list.slice(0, -1).join(", ")} o ${list.at(-1)}` : list[0] });
}
// Whether a reply names every option (its label), so it need not be added.
export function listsOptions(text: string, options: readonly { label: string }[]): boolean {
  const lower = text.toLowerCase();
  return options.every((o) => lower.includes(o.label.toLowerCase()));
}

// `options` (#486): the closed vote's, listed when someone asked what to ask or asked for a genre outside them
// (`outside`: how many), in the `turn`-th variant of the line (#562); without them, today's answer to the question.
// `voted` (#562): the options voted for this pass (their labels), each told that its vote counts.
export function templateReply(o: Outcome, visits: { names: string[]; tier: string }, audience: number, asked = false, options: readonly { n: number; label: string }[] | null = null, outside = 0, texts: ReplyTexts = REPLY_DEFAULTS, turn = 0, voted: readonly string[] = []): string | null {
  const line = options && (asked || outside) ? optionsLine(options, texts, turn) : "";
  const parts: string[] = voted.length ? [fillReply(texts.votedFor, { genero: voted.join(" y ") })] : [];
  // A request outside what the vote counts gets the options, or with none (a library-only genre the radio cannot play
  // now, #575) what can be asked.
  parts.push(...(line ? [asked ? `${line} ${texts.whatElse}` : line] : asked || outside ? [texts.whatToAsk] : []));
  if (o.changes.length) {
    const cambios = o.changes.map((c) => label(c.field, c.value)).join(" y ");
    parts.push(audience >= texts.crowdFrom ? fillReply(texts.winCrowd, { cambios, votos: o.changes[0].votes }) : fillReply(texts.winFew, { cambios }));
  }
  for (const h of o.held) parts.push(cap(fillReply(texts.held, { actual: label(h.field, h.current), pedido: label(h.field, h.asked) })));
  for (const tie of o.ties) {
    const [a, b] = tie.values.map((v) => label(tie.field, v));
    parts.push(tie.commands ? fillReply(texts.tieCommands, { a, b, comando_a: tie.commands[0], comando_b: tie.commands[1] }) : fillReply(texts.tie, { a, b }));
  }
  if (o.realTime.length) parts.push(texts.realTime);
  if (o.sheltered.length) parts.push(texts.sheltered);
  const herLine = lineClause(o.line);
  if (herLine) parts.push(herLine);
  // In a storm the visits wait: the sheltered line answers them (#618).
  if (o.sheltered.some((r) => r.asked === "visit")) {
    // nothing more: the visit comes when the storm passes
  } else if (visits.tier === "crowd") parts.push(texts.visitCrowd);
  else if (visits.names.length) parts.push(fillReply(visits.names.length > 1 ? texts.visitMany : texts.visitOne, { nombres: visits.names.slice(0, 3).join(", ") }));
  let text = "";
  for (const p of parts) if ((text ? `${text} ${p}` : p).length <= 200) text = text ? `${text} ${p}` : p;
  return text || null;
}
