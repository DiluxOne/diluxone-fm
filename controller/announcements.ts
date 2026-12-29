// The bot's vote announcements in the live chat (#518, docs/SPEC.md 4.4): when a vote opens (its options and when it
// closes), reminders while it is open (the live counts) and the result when it closes (the winner, its votes and when
// it starts). All in code, never a Claude call: each kind is one Rioplatense template from the settings, filled only
// with catalog labels, numbers and Argentina times through fixed placeholders. They go out through the same path as
// the pass replies (controller/round.ts `announce`: the bot's prefix, the daily cap, the YouTube sink) and share the
// bot's limits: no announcement within passMinutes of the last bot message (except the result and the opening right
// after it), and when the day's room is short the result goes first, then the opening, then the reminders.
import { BOT_PREFIX, REPLY_MAX } from "./chat.ts";
import { screenTextProblem } from "./validation.ts";
import type { Timers, VoteOptionCount } from "./block.ts";

export type AnnouncementKind = "opening" | "reminder" | "result";
export const ANNOUNCEMENT_KINDS: readonly AnnouncementKind[] = ["opening", "reminder", "result"];
// quota: the day's room; post: the chat refused or failed the post; spacing, text, off: the announcer's own checks.
export type SkipReason = "quota" | "post" | "spacing" | "text" | "off";
export const SKIP_REASONS: readonly SkipReason[] = ["quota", "post", "spacing", "text", "off"];

export type AnnouncementSettings = {
  opening: { enabled: boolean; text: string };
  // everyMinutes: a reminder that often while the vote is open (0: never); lastCallMinutes: one more that long before
  // the close (0: none).
  reminder: { enabled: boolean; everyMinutes: number; lastCallMinutes: number; text: string };
  // tieText: when the most voted genres tie, what plays.
  result: { enabled: boolean; text: string; tieText: string };
};

export const ANNOUNCEMENT_DEFAULTS: AnnouncementSettings = Object.freeze({
  opening: { enabled: true, text: "Arrancó la votación: escribí {opciones}. Cierra en {cierra} min" },
  reminder: { enabled: true, everyMinutes: 10, lastCallMinutes: 5, text: "Faltan {faltan} min: {conteo}. Escribí el número" },
  result: { enabled: true, text: "Ganó {genero} con {votos} votos: empieza a las {hora}", tieText: "Empate en {votos} votos: sigue {genero}, empieza a las {hora}" },
}) as AnnouncementSettings;

// everyMinutes: 0 (never) or from its minimum, so the reminders never crowd the chat; lastCallMinutes: 0 (none) or up to an hour.
export const ANNOUNCEMENT_RANGES = { everyMinutes: [5, 120], lastCallMinutes: [0, 60] } as const;
export const TEMPLATE_MAX = 160;

// The placeholders each template may use, and the longest value each can take (for the length check).
type TemplateKey = "opening.text" | "reminder.text" | "result.text" | "result.tieText";
export const PLACEHOLDERS: Record<TemplateKey, readonly string[]> = {
  "opening.text": ["opciones", "cierra"],
  "reminder.text": ["opciones", "conteo", "faltan"],
  "result.text": ["genero", "votos", "hora"],
  "result.tieText": ["genero", "votos", "hora"],
};
const LONGEST: Record<string, number> = { opciones: 60, conteo: 60, genero: 30, votos: 4, hora: 5, cierra: 3, faltan: 3 };
const PLACEHOLDER = /\{([^{}\s]*)\}/g;

// A template filled with its values: an unknown placeholder stays as it is (validation never lets one through).
export function fillAnnouncement(template: string, values: Record<string, string | number>): string {
  return template.replace(PLACEHOLDER, (whole, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : whole));
}

// The problems of the settings' announcements section, each with its reason; [] when it is good.
export function validateAnnouncements(a: any): string[] {
  if (!a || typeof a !== "object" || Array.isArray(a)) return ["announcements: an object"];
  const errors: string[] = [];
  for (const kind of ANNOUNCEMENT_KINDS) {
    const k = a[kind];
    if (!k || typeof k !== "object" || Array.isArray(k)) {
      errors.push(`announcements.${kind}: an object`);
      continue;
    }
    if (typeof k.enabled !== "boolean") errors.push(`announcements.${kind}.enabled: true or false`);
  }
  const r = a.reminder;
  if (r && typeof r === "object") {
    const [min, max] = ANNOUNCEMENT_RANGES.everyMinutes;
    if (!(r.everyMinutes === 0 || (Number.isInteger(r.everyMinutes) && r.everyMinutes >= min && r.everyMinutes <= max))) errors.push(`announcements.reminder.everyMinutes: 0 (never) or whole minutes from ${min} to ${max}`);
    const [cmin, cmax] = ANNOUNCEMENT_RANGES.lastCallMinutes;
    if (!(Number.isInteger(r.lastCallMinutes) && r.lastCallMinutes >= cmin && r.lastCallMinutes <= cmax)) errors.push(`announcements.reminder.lastCallMinutes: 0 (none) or whole minutes up to ${cmax}`);
  }
  for (const key of Object.keys(PLACEHOLDERS) as TemplateKey[]) {
    const [kind, field] = key.split(".");
    if (!a[kind] || typeof a[kind] !== "object") continue;
    const problem = templateProblem(a[kind][field], PLACEHOLDERS[key]);
    if (problem) errors.push(`announcements.${key}: ${problem}`);
  }
  return errors;
}

// One template's problem, or null: text on one line, only its kind's placeholders, within the chat's limit once
// filled at its longest with the bot's prefix, and nothing the screen line would refuse (a link, an artist, promotion).
export function templateProblem(text: unknown, allowed: readonly string[]): string | null {
  if (typeof text !== "string" || !text.trim()) return "a text";
  if (text.length > TEMPLATE_MAX) return `at most ${TEMPLATE_MAX} characters`;
  if (/[\r\n\u2028\u2029]/.test(text)) return "one line, no line breaks";
  if (/\p{Cc}/u.test(text)) return "no control characters";
  const unknown = [...text.matchAll(PLACEHOLDER)].map((m) => m[1]).filter((p) => !allowed.includes(p));
  if (unknown.length) return `unknown placeholder {${unknown[0]}}; it may use ${allowed.map((p) => `{${p}}`).join(", ")}`;
  const bare = text.replace(PLACEHOLDER, " ");
  if (/[{}]/.test(bare)) return "a brace that is not a placeholder";
  const longest = text.replace(PLACEHOLDER, (_, p: string) => "x".repeat(LONGEST[p] ?? 0));
  if ([...BOT_PREFIX].length + [...longest].length > REPLY_MAX) return `too long for the chat once filled (${REPLY_MAX} characters with the bot's name)`;
  const problem = screenTextProblem(bare);
  if (problem) return problem;
  return null;
}

// ---- the values -------------------------------------------------------------------------------------------

const MINUTE_MS = 60_000;
export const minutesLeft = (until: number, now: number) => Math.max(0, Math.round((until - now) / MINUTE_MS));
// An Argentina time of day, "00:38".
export const argentinaClock = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(11, 16);

const joinOr = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} o ${items.at(-1)}` : items[0] || "");

// What the vote offers: the closed vote's numbered options ("1 Cumbia, 2 Rock o 3 Pop"), or in the open vote the
// most voted genres so far, or a few of the catalog's when nobody voted yet.
export type VoteNow = { options: VoteOptionCount[] | null; genres: { label: string; votes: number }[]; examples: string[] };
const OPEN_SHOWN = 3;
// Whether the vote has anything to choose: the open vote always, the closed one only with two options or more
// (with one, the panel stays hidden and the band carries no vote line, so the chat is not invited either).
export const choosable = (v: VoteNow) => v.options === null || v.options.length > 1;
export function optionsText(v: VoteNow): string {
  if (v.options) return joinOr(v.options.map((o) => `${o.n} ${o.label}`));
  const asked = v.genres.slice(0, OPEN_SHOWN).map((g) => g.label);
  return `un género, como ${joinOr(asked.length ? asked : v.examples.slice(0, OPEN_SHOWN))}`;
}

// The live count: "1 Cumbia 2 · 2 Rock 0 · 3 Pop 1"; in the open vote the most voted genres, or that nobody voted yet.
export function countText(v: VoteNow): string {
  if (v.options) return v.options.map((o) => `${o.n} ${o.label} ${o.votes}`).join(" · ");
  const asked = v.genres.slice(0, OPEN_SHOWN);
  return asked.length ? asked.map((g) => `${g.label} ${g.votes}`).join(" · ") : "todavía sin votos";
}

// The result of a closed vote: the genre that plays next (its label), its votes, and whether another one had as many.
export type VoteResult = { label: string; votes: number; tie: boolean; startsAt: number };

export function openingText(s: AnnouncementSettings, v: VoteNow, closesAt: number, now: number): string {
  return fillAnnouncement(s.opening.text, { opciones: optionsText(v), cierra: minutesLeft(closesAt, now) });
}
export function reminderText(s: AnnouncementSettings, v: VoteNow, closesAt: number, now: number): string {
  return fillAnnouncement(s.reminder.text, { opciones: optionsText(v), conteo: countText(v), faltan: minutesLeft(closesAt, now) });
}
export function resultText(s: AnnouncementSettings, r: VoteResult): string {
  const template = r.tie ? s.result.tieText : s.result.text;
  // One vote is "1 voto": the word "votos" right after the placeholder loses its "s", in the template's own case.
  const said = r.votes === 1 ? template.replace(/(\{votos\}\s+)(v)otos\b/giu, "$1$2oto") : template;
  return fillAnnouncement(said, { genero: r.label, votos: r.votes, hora: argentinaClock(r.startsAt) });
}

// The result from the closed vote's counts per value ({ "cumbia/villera": 2, pop: 3 }) and the genre decided: a style
// counts for its genre. A tie at the top says the tie, its votes and what plays (a tied genre, or the one on air that
// stays). Null when nobody voted, or when what plays is not what the count says (nothing true to tell).
export function voteResult(genreVotes: Record<string, number>, decided: string, label: string, startsAt: number): VoteResult | null {
  const sums = new Map<string, number>();
  for (const [value, n] of Object.entries(genreVotes || {})) {
    const genre = value.split("/")[0];
    sums.set(genre, (sums.get(genre) || 0) + n);
  }
  const top = Math.max(0, ...sums.values());
  if (!top) return null;
  const leaders = [...sums].filter(([, n]) => n === top).map(([g]) => g);
  if (leaders.length > 1) return { label, votes: top, tie: true, startsAt };
  if (leaders[0] !== decided) return null;
  return { label, votes: top, tie: false, startsAt };
}

// ---- counts, for the pass log and the daily summary (no text) --------------------------------------------------

export type AnnouncementCounts = { sent: Record<AnnouncementKind, number>; skipped: Record<AnnouncementKind, number>; reasons: Record<SkipReason, number> };
export function emptyCounts(): AnnouncementCounts {
  return { sent: { opening: 0, reminder: 0, result: 0 }, skipped: { opening: 0, reminder: 0, result: 0 }, reasons: { quota: 0, post: 0, spacing: 0, text: 0, off: 0 } };
}
// Only the known kinds and reasons, as whole counts: what the records keep of a report's announcements.
export function announcementCounts(c: unknown): AnnouncementCounts {
  const out = emptyCounts();
  const src = (c && typeof c === "object" ? c : {}) as Record<string, Record<string, unknown> | undefined>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  for (const kind of ANNOUNCEMENT_KINDS) {
    out.sent[kind] = n(src.sent?.[kind]);
    out.skipped[kind] = n(src.skipped?.[kind]);
  }
  for (const reason of SKIP_REASONS) out.reasons[reason] = n(src.reasons?.[reason]);
  return out;
}
export const anyCounted = (c: AnnouncementCounts) => [...Object.values(c.sent), ...Object.values(c.skipped)].some((n) => n > 0);

// ---- the announcer: when each one goes ----------------------------------------------------------------------

// What room each kind needs among the day's replies left: the result always keeps its own.
export const ROOM_NEEDED: Record<AnnouncementKind, number> = { result: 1, opening: 2, reminder: 3 };
// The share of the day's messages the openings and reminders leave to the pass replies (and the results): they go
// only while more than this share of the day's room is left, so they never starve the answers (review of #520).
export const REPLIES_RESERVE = 0.5;

export type AnnouncerDeps = {
  timers: Timers;
  settings: () => AnnouncementSettings;
  passMinutes: () => number;
  lastBotAt: () => number; // the last bot message that went out (a reply or an announcement), -Infinity for none
  remaining: () => number; // the bot's messages left today (controller/reply.ts): the cap's or YouTube's share's
  dayCap?: () => number; // the bot's messages in a whole day, the lower of the same two; half is kept for the replies
  vote: () => VoteNow; // the vote now, counts and labels only
  post: (kind: AnnouncementKind, text: string) => unknown; // sends it (controller/round.ts `announce`)
  skip: (kind: AnnouncementKind, reason: SkipReason) => void; // counts one that did not go
  active?: () => boolean; // false while the vote does not choose the music (Claude off, autopilot): no reminder then
};

export class Announcer {
  #deps: AnnouncerDeps;
  #vote: { openedAt: number; closesAt: number } | null = null;
  #timer: unknown = null;
  #due: number[] = []; // the reminders still to go, in order

  constructor(deps: AnnouncerDeps) {
    this.#deps = deps;
  }

  // A vote opens now and closes at closesAt: its opening, then the reminders. `afterResult`: it follows the result
  // at the same close, so the spacing does not hold it back. `announce` false (Claude off or on autopilot): no
  // opening, nothing counted, and the reminders wait for `active`, so they go if Claude comes back during the vote.
  opened(closesAt: number, afterResult = false, announce = true): void {
    const now = this.#deps.timers.now();
    this.#vote = { openedAt: now, closesAt };
    const s = this.#deps.settings();
    // Nothing to choose: no opening and nothing counted; the reminders check it again when due.
    if (announce && !choosable(this.#deps.vote())) return this.reschedule();
    if (announce && !s.opening.enabled) this.#deps.skip("opening", "off");
    else if (announce && this.#room("opening", afterResult)) this.#deps.post("opening", openingText(s, this.#deps.vote(), closesAt, now));
    this.reschedule();
  }

  // The vote closed: its result (null when nobody voted for what plays). The reminders stop. A vote that had nothing
  // to choose (a single option) has no result to tell, and nothing is counted.
  closed(result: VoteResult | null): void {
    this.stop();
    this.#vote = null;
    if (!result || !choosable(this.#deps.vote())) return;
    const s = this.#deps.settings();
    if (!s.result.enabled) return this.#deps.skip("result", "off");
    if (this.#room("result", true)) this.#deps.post("result", resultText(s, result));
  }

  // The reminders' times from the settings now (a change to everyMinutes or lastCallMinutes applies at once).
  reschedule(): void {
    this.#clear();
    const v = this.#vote;
    if (!v) return;
    const now = this.#deps.timers.now();
    const r = this.#deps.settings().reminder;
    const times = new Set<number>();
    if (r.everyMinutes > 0) for (let t = v.openedAt + r.everyMinutes * MINUTE_MS; t < v.closesAt; t += r.everyMinutes * MINUTE_MS) times.add(t);
    if (r.lastCallMinutes > 0) {
      const last = v.closesAt - r.lastCallMinutes * MINUTE_MS;
      if (last > v.openedAt) times.add(last);
    }
    // None in the vote's last minute: a reminder always has whole minutes left to tell.
    this.#due = [...times].filter((t) => t > now && t <= v.closesAt - MINUTE_MS).sort((a, b) => a - b);
    this.#next();
  }

  stop(): void {
    this.#clear();
    this.#due = [];
  }

  #clear(): void {
    if (this.#timer !== null) this.#deps.timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  #next(at = this.#due[0]): void {
    this.#clear();
    if (at === undefined) return;
    this.#timer = this.#deps.timers.setTimeout(() => this.#remind(), Math.max(0, at - this.#deps.timers.now()));
  }

  // A reminder is due: it goes unless it is off, short of room, or too close to the last bot message; then it waits
  // for the gap to end, or is skipped when that is past the next reminder or inside the vote's last minute.
  #remind(): void {
    this.#timer = null;
    const v = this.#vote;
    if (!v) return;
    const now = this.#deps.timers.now();
    while (this.#due.length && this.#due[0] <= now) this.#due.shift();
    if (this.#deps.active && !this.#deps.active()) return this.#next();
    if (!choosable(this.#deps.vote())) return this.#next();
    const s = this.#deps.settings();
    if (!s.reminder.enabled) {
      this.#deps.skip("reminder", "off");
      return this.#next();
    }
    const free = this.#deps.lastBotAt() + this.#deps.passMinutes() * MINUTE_MS;
    if (free > now) {
      // Held back past the next reminder or into the vote's last minute, it is skipped ("Faltan 0 min" says nothing).
      if (free >= (this.#due[0] ?? Infinity) || free > v.closesAt - MINUTE_MS) {
        this.#deps.skip("reminder", "spacing");
        return this.#next();
      }
      return this.#next(free);
    }
    if (this.#room("reminder", false)) this.#deps.post("reminder", reminderText(s, this.#deps.vote(), v.closesAt, now));
    this.#next();
  }

  // Whether a kind may go now: room among the day's replies (the result keeps its own; the opening and the reminders
  // leave the replies' reserve) and, unless exempt, the spacing.
  #room(kind: AnnouncementKind, exempt: boolean): boolean {
    const left = this.#deps.remaining();
    const reserve = kind === "result" ? 0 : Math.floor((this.#deps.dayCap?.() ?? 0) * REPLIES_RESERVE);
    if (left < ROOM_NEEDED[kind] || (reserve > 0 && left <= reserve)) {
      this.#deps.skip(kind, "quota");
      return false;
    }
    if (!exempt && this.#deps.lastBotAt() + this.#deps.passMinutes() * MINUTE_MS > this.#deps.timers.now()) {
      this.#deps.skip(kind, "spacing");
      return false;
    }
    return true;
  }
}
