// The control center's settings: what can change while the radio runs, without a restart. They live in a
// JSON file (FM_DATA_DIR/settings.json, on the data volume that controller/paths.ts names), are validated on every
// change, and every change is announced so the controller and the control page apply it at once.
import { VOTE_MODES, type VoteMode } from "./vote-options.ts";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { SCREEN_LIMITS, screenMessageDefaults, shortenScreenMessages, validateScreenMessages, withBuiltIns, withHowto, withoutRetired, type ScreenMessages, type ShortenedText } from "./screen-messages.ts";
import { ENGINE_DEFAULTS, validateEngineSettings, type EngineSettings } from "./engine-settings.ts";
import { AUDIO_DEFAULTS, AUDIO_KEYS, audioErrors, type AudioQuality } from "./audio-quality.ts";
import sceneAutopilot from "../scene/autopilot.js";
import sceneGenres from "../scene/genres.js";
import { ADMIN_MUSIC_DEFAULTS, ADMIN_MUSIC_KEYS, validateMusicSettings, type AdminMusicSettings, type RepertoireSettings } from "./music-settings.ts";

// The autopilot's table (#529, scene/autopilot.js): music slots by Argentina time and the waves per time of day.
export type AutopilotSlot = { from: string; to: string; genres: string[]; vibe: "chill" | "upbeat" | "night" };
export type AutopilotTable = { slots: AutopilotSlot[]; waves: { dawn: number; day: number; dusk: number; night: number } };
export const AUTOPILOT_DEFAULTS: AutopilotTable = sceneAutopilot.DEFAULT_TABLE;

export type ScheduleWindow = { days: number[]; from: string; to: string }; // Argentina time; 0 is Sunday
export type Settings = {
  version: 1;
  brain: {
    enabled: boolean; // the master switch: off means no claude -p calls at all
    schedule: { enabled: boolean; windows: ScheduleWindow[] };
    override: { on: boolean; until: number } | null; // "on until 23:00" or "off until tomorrow 10:00"
  };
  // The bot's replies a day (the old round timing keys are retired: blocks and passes took their place).
  rounds: { repliesPerDay: number };
  // The music runs in blocks of blockMinutes; the chat's vote for the next one closes closeMinutes before the end,
  // and Claude speaks once a pass, every passMinutes (controller/block.ts).
  blocks: { blockMinutes: number; passMinutes: number; closeMinutes: number };
  onScreen: { greetings: boolean; kind: boolean; dedications: boolean };
  // The messages rotating in the bottom strip (controller/screen-messages.ts): the AI disclosure, the tips, the nap note, custom ones.
  screenMessages: ScreenMessages;
  // blockedSince: when each blocked author (lowercased) was blocked or last renewed, in ms. A block lasts
  // BLOCK_DAYS: the daily job drops older ones (expireBlocked), as handles are kept 30 days at most (YouTube API data rules).
  // blockedChannels: the viewers blocked by their stable id (YouTube's channelId), whatever name they write with;
  // blockedChannelsSince dates them the same way (ids as they are: they are case-sensitive). The names in
  // blockedAuthors are the older way and keep working until removed; new blocks are only ever added by channel.
  moderation: {
    blockedAuthors: string[];
    blockedSince: Record<string, number>;
    blockedChannels: string[];
    blockedChannelsSince: Record<string, number>;
    blockedWords: string[];
  };
  // How long the records are kept (controller/storage.ts prunes once a day).
  retention: { roundsDays: number; securityDays: number; auditDays: number };
  // "Lo entendió mal": cases an admin marks in Registros, with the chat text (no author). Opt-in, kept `days` at
  // most 30 (YouTube API data rules), exported to the golden dataset (tests/understanding/).
  review: { enabled: boolean; days: number };
  // The SQLite file: a warning (event + shown on the home tab) over warnMb, and how many daily backups to keep.
  storage: { warnMb: number; backupsKept: number };
  // Claude's budget in USD (0 = none): alerts at 80% and 100%, and Claude off at either one (`stopAtMonthly`, the one stop flag, on by default).
  budget: { dailyUsd: number; monthlyUsd: number; stopAtMonthly: boolean };
  // The music's creative controls and the composer model, tuned in Administración (controller/music-settings.ts).
  music: AdminMusicSettings;
  // What the music's graph costs the browser's audio thread (controller/audio-quality.ts, #428): applied live.
  audio: AudioQuality;
  // The library of recorded tracks (controller/library.ts, #485): a block whose bucket has at least minApproved approved
  // tracks plays them, none twice within the block or repeatHours, crossfading crossfadeSeconds; applied live.
  library: { minApproved: number; repeatHours: number; crossfadeSeconds: number };
  // The block's music vote (#486): "closed" offers three numbered options among the genres the library plays (open
  // with fewer than 3), "open" takes any genre of the catalog; applied from the next vote that opens.
  vote: { mode: VoteMode };
  // What the scene plays on its own while Claude is off or failing (#529, scene/autopilot.js): applied live, sent to the scene.
  autopilot: AutopilotTable;
  // Claude's "Ajustes finos" (#529): the classifier's confidence under which a message goes to Claude, Claude's wait
  // per pass, the failures in a row before the autopilot and the least a new genre or vibe holds. Read on each pass.
  tuning: { clearConfidence: number; brainTimeoutSeconds: number; failuresToAutopilot: number; holdMinutes: number };
  // The volumes (#529), in dB over the mix as it always was: the music (composed and library tracks) and the
  // effects (barks, thunder). Sent to the scene, ramped; applied live.
  mix: { musicDb: number; effectsDb: number };
  // Infra: the month's real figures when entered; otherwise an estimate from hours on air × rates.
  infra: {
    monthly: { month: string; vmUsd: number; egressUsd: number; diskIpUsd: number }[];
    rates: { vmPerHour: number; egressGbPerHour: number; egressPerGb: number; diskIpPerMonth: number };
  };
  // The engine chosen by hand in development (Laboratorio), kept across restarts. null: the environment's choice.
  // Production never reads it: its engine is fixed by FM_BRAIN_ENGINE (controller/control.ts).
  engine: EngineSettings | null;
};
export type SettingsPatch = {
  brain?: Partial<Omit<Settings["brain"], "schedule">> & { schedule?: Partial<Settings["brain"]["schedule"]> };
  rounds?: Partial<Settings["rounds"]>;
  blocks?: Partial<Settings["blocks"]>;
  onScreen?: Partial<Settings["onScreen"]>;
  screenMessages?: ScreenMessages;
  moderation?: Partial<Settings["moderation"]>;
  retention?: Partial<Settings["retention"]>;
  review?: Partial<Settings["review"]>;
  storage?: Partial<Settings["storage"]>;
  budget?: Partial<Settings["budget"]>;
  music?: Partial<Omit<Settings["music"], "repertoire">> & { repertoire?: Partial<RepertoireSettings> };
  engine?: EngineSettings | null;
  audio?: Partial<AudioQuality>;
  library?: Partial<Settings["library"]>;
  vote?: Partial<Settings["vote"]>;
  autopilot?: AutopilotTable;
  tuning?: Partial<Settings["tuning"]>;
  mix?: Partial<Settings["mix"]>;
  infra?: { monthly?: Settings["infra"]["monthly"]; rates?: Partial<Settings["infra"]["rates"]> };
};

export const RANGES = { repliesPerDay: [0, 2000] } as const;
export const BLOCK_RANGES = { blockMinutes: [10, 120], passMinutes: [1, 30], closeMinutes: [1, 119] } as const;
// Days. Security events hold YouTube users' handles and text: 30 days at most (YouTube API data rules); rounds,
// stats and the audit hold no YouTube user data.
export const RETENTION_RANGES = { roundsDays: [7, 3650], securityDays: [1, 30], auditDays: [7, 3650] } as const;
export const REVIEW_DAYS = [1, 30] as const;
// A backup keeps the last 30 − backupsKept days of security events (controller/storage.ts), so at most 29 copies.
export const LIBRARY_RANGES = { minApproved: [1, 100], repeatHours: [0, 72], crossfadeSeconds: [0, 15] } as const;
// Ajustes finos (#529): [min, max, whole]; their defaults are the constants they replace (decide.ts CLEAR_CONFIDENCE and
// HOLD_MINUTES, round.ts BRAIN_TIMEOUT_MS, autopilot.ts FAILURES_TO_AUTOPILOT).
export const TUNING_RANGES = { clearConfidence: [0.5, 0.95, false], brainTimeoutSeconds: [5, 60, true], failuresToAutopilot: [1, 10, true], holdMinutes: [0, 30, true] } as const;
// The volumes (#529): at most +6 dB, so the limiter and the soft clipper keep the peaks under −1 dBFS.
export const MIX_RANGES = { musicDb: [-24, 6], effectsDb: [-24, 6] } as const;
export const STORAGE_RANGES = { warnMb: [50, 100_000], backupsKept: [1, 29] } as const;
const WINDOWS_MAX = 14;
const BLOCKED_MAX = 500;
const WORD_MAX = 60;
const AUTHOR_MAX = 60;
const CHANNEL_MAX = 64;
export const BLOCK_DAYS = 30;

export const DEFAULTS: Settings = Object.freeze({
  version: 1,
  brain: {
    enabled: true,
    schedule: { enabled: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] },
    override: null,
  },
  rounds: { repliesPerDay: 300 },
  blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 },
  onScreen: { greetings: true, kind: true, dedications: false },
  screenMessages: screenMessageDefaults(),
  moderation: { blockedAuthors: [], blockedSince: {}, blockedChannels: [], blockedChannelsSince: {}, blockedWords: [] },
  retention: { roundsDays: 365, securityDays: 30, auditDays: 365 },
  review: { enabled: false, days: 30 },
  storage: { warnMb: 1500, backupsKept: 14 },
  budget: { dailyUsd: 2, monthlyUsd: 30, stopAtMonthly: true },
  music: { ...ADMIN_MUSIC_DEFAULTS },
  audio: { ...AUDIO_DEFAULTS },
  library: { minApproved: 6, repeatHours: 3, crossfadeSeconds: 4 },
  vote: { mode: "closed" },
  autopilot: AUTOPILOT_DEFAULTS,
  tuning: { clearConfidence: 0.8, brainTimeoutSeconds: 20, failuresToAutopilot: 3, holdMinutes: 3 },
  mix: { musicDb: 0, effectsDb: 0 },
  // Standard_D2pls_v5 ≈ US$ 49.64 / 730 h; 3 Mbps video + 128 kbps audio ≈ 1.4 GB/h; egress US$ 0.08/GB; disk and IP ≈ US$ 6/month.
  infra: { monthly: [], rates: { vmPerHour: 0.068, egressGbPerHour: 1.4, egressPerGb: 0.08, diskIpPerMonth: 6 } },
  engine: null,
}) as Settings;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
// Only the known keys of a section (an old file's retired keys are left behind).
const pick = <T extends object>(v: T, keys: string[]): Partial<T> => Object.fromEntries(Object.entries(v || {}).filter(([k]) => keys.includes(k))) as Partial<T>;

// Applies a partial change: each section merges key by key; arrays and the override are replaced whole.
export function mergeSettings(base: Settings, patch: SettingsPatch = {}): Settings {
  const out = clone(base);
  const p = patch || {};
  if (p.brain) {
    const { schedule, ...brain } = p.brain;
    Object.assign(out.brain, brain);
    if (schedule) Object.assign(out.brain.schedule, schedule);
  }
  if (p.rounds) Object.assign(out.rounds, pick(p.rounds, Object.keys(RANGES)));
  if (p.blocks) Object.assign(out.blocks, pick(p.blocks, Object.keys(BLOCK_RANGES)));
  if (p.onScreen) Object.assign(out.onScreen, p.onScreen);
  if (p.screenMessages) out.screenMessages = p.screenMessages; // the list is replaced whole
  if (p.moderation) {
    // The dates merge name by name (channel by channel), so a renewal sends only the one it renews.
    const { blockedSince, blockedChannelsSince, ...moderation } = p.moderation;
    Object.assign(out.moderation, moderation);
    if (blockedSince) out.moderation.blockedSince = { ...out.moderation.blockedSince, ...blockedSince };
    if (blockedChannelsSince) out.moderation.blockedChannelsSince = { ...out.moderation.blockedChannelsSince, ...blockedChannelsSince };
  }
  if (p.retention) Object.assign(out.retention, p.retention);
  if (p.review) Object.assign(out.review, p.review);
  if (p.storage) Object.assign(out.storage, p.storage);
  if (p.budget) Object.assign(out.budget, p.budget);
  if (p.music) {
    // The repertoire merges key by key, so a change sends only what it changes; anything else is replaced (and checked).
    const { repertoire, ...music } = p.music;
    Object.assign(out.music, music);
    if (repertoire && typeof repertoire === "object" && !Array.isArray(repertoire)) out.music.repertoire = { ...out.music.repertoire, ...repertoire };
    else if (repertoire !== undefined) out.music.repertoire = repertoire as RepertoireSettings;
  }
  if (p.audio) Object.assign(out.audio, pick(p.audio, [...AUDIO_KEYS]));
  if (p.library) Object.assign(out.library, pick(p.library, Object.keys(LIBRARY_RANGES)));
  if (p.vote) Object.assign(out.vote, pick(p.vote, ["mode"]));
  if (p.autopilot !== undefined) out.autopilot = p.autopilot; // replaced whole, and checked whole
  if (p.tuning) Object.assign(out.tuning, p.tuning); // an unknown key stays, for validateSettings to refuse
  if (p.mix) Object.assign(out.mix, p.mix);
  if (p.infra?.monthly) out.infra.monthly = p.infra.monthly;
  if (p.infra?.rates) Object.assign(out.infra.rates, p.infra.rates);
  if (p.engine !== undefined) out.engine = p.engine;
  return clone(out);
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isInt = (v: unknown, [min, max]: readonly number[]) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isBool = (v: unknown) => typeof v === "boolean";
const isWordList = (v: unknown, max: number) =>
  Array.isArray(v) && v.length <= BLOCKED_MAX && v.every((w) => typeof w === "string" && w.trim().length > 0 && w.length <= max);
// A channel id as YouTube sends it (UC + 22 characters) or the simulator's emulated one: no spaces around, no control characters.
const isChannel = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= CHANNEL_MAX && v.trim() === v && !/\p{Cc}/u.test(v);
const isDates = (v: unknown, keyMax: number) =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length <= BLOCKED_MAX &&
  Object.entries(v as object).every(([key, at]) => key.length <= keyMax && typeof at === "number" && Number.isFinite(at) && at >= 0);

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONEY_MAX = 100_000;
const isMoney = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MONEY_MAX;

// The music section: an object with exactly the admin keys, each checked by the music module's own ranges and choices.
function musicErrors(music: unknown): string[] {
  if (!music || typeof music !== "object" || Array.isArray(music)) return ["music: an object"];
  const errors = Object.keys(music).filter((k) => !(ADMIN_MUSIC_KEYS as readonly string[]).includes(k)).map((k) => `music.${k}: not a setting`);
  for (const key of ADMIN_MUSIC_KEYS) if ((music as Record<string, unknown>)[key] === undefined) errors.push(`music.${key}: missing`);
  const check = validateMusicSettings(music);
  if (!check.ok) errors.push(...check.errors.map((e) => `music.${e}`));
  return errors;
}

// A section of numbers, each in its range ([min, max] or [min, max, whole]); nothing coerced, no other key.
function rangeErrors(section: string, value: unknown, ranges: Record<string, readonly [number, number] | readonly [number, number, boolean]>): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [`${section}: an object`];
  const v = value as Record<string, unknown>;
  const errors = Object.keys(v).filter((k) => !Object.hasOwn(ranges, k)).map((k) => `${section}.${k}: not a setting`);
  for (const [key, [min, max, whole]] of Object.entries(ranges)) {
    const n = v[key];
    const ok = typeof n === "number" && Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n));
    if (!ok) errors.push(`${section}.${key}: ${whole ? "an integer" : "a number"} from ${min} to ${max}`);
  }
  return errors;
}

export function validateSettings(s: any): { ok: true; settings: Settings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!s || typeof s !== "object") return { ok: false, errors: ["settings: not an object"] };
  if (s.version !== 1) errors.push("version: must be 1");

  const b = s.brain || {};
  if (!isBool(b.enabled)) errors.push("brain.enabled: true or false");
  if (!b.schedule || !isBool(b.schedule.enabled)) errors.push("brain.schedule.enabled: true or false");
  const windows = b.schedule?.windows;
  if (!Array.isArray(windows) || windows.length > WINDOWS_MAX) errors.push(`brain.schedule.windows: up to ${WINDOWS_MAX}`);
  else
    windows.forEach((w: any, i: number) => {
      const days = w?.days;
      if (!Array.isArray(days) || !days.length || new Set(days).size !== days.length || !days.every((d: unknown) => isInt(d, [0, 6]))) {
        errors.push(`brain.schedule.windows[${i}].days: one or more of 0 (Sunday) to 6`);
      }
      if (!TIME.test(w?.from)) errors.push(`brain.schedule.windows[${i}].from: HH:MM from 00:00 to 23:59`);
      if (!(TIME.test(w?.to) || w?.to === "24:00")) errors.push(`brain.schedule.windows[${i}].to: HH:MM, or 24:00`);
    });
  const o = b.override;
  if (o !== null && !(o && isBool(o.on) && Number.isFinite(o.until))) errors.push("brain.override: null, or { on, until }");

  const r = s.rounds || {};
  for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
    if (!isInt(r[key], RANGES[key])) errors.push(`rounds.${key}: an integer from ${RANGES[key][0]} to ${RANGES[key][1]}`);
  }
  const blocks = s.blocks || {};
  for (const key of Object.keys(BLOCK_RANGES) as (keyof typeof BLOCK_RANGES)[]) {
    if (!isInt(blocks[key], BLOCK_RANGES[key])) errors.push(`blocks.${key}: whole minutes from ${BLOCK_RANGES[key][0]} to ${BLOCK_RANGES[key][1]}`);
  }
  if (isInt(blocks.blockMinutes, BLOCK_RANGES.blockMinutes)) {
    if (isInt(blocks.passMinutes, BLOCK_RANGES.passMinutes) && blocks.passMinutes > blocks.blockMinutes) errors.push("blocks.passMinutes: not more than blocks.blockMinutes");
    if (isInt(blocks.closeMinutes, BLOCK_RANGES.closeMinutes) && blocks.closeMinutes >= blocks.blockMinutes) errors.push("blocks.closeMinutes: less than blocks.blockMinutes");
  }
  const screen = s.onScreen || {};
  for (const key of ["greetings", "kind", "dedications"]) if (!isBool(screen[key])) errors.push(`onScreen.${key}: true or false`);
  errors.push(...validateScreenMessages(s.screenMessages));
  const m = s.moderation || {};
  if (!isWordList(m.blockedAuthors, AUTHOR_MAX)) errors.push(`moderation.blockedAuthors: up to ${BLOCKED_MAX} names`);
  if (!isDates(m.blockedSince, AUTHOR_MAX)) errors.push(`moderation.blockedSince: a date in ms for each blocked name`);
  const channels = m.blockedChannels;
  if (!Array.isArray(channels) || channels.length > BLOCKED_MAX || !channels.every(isChannel)) errors.push(`moderation.blockedChannels: up to ${BLOCKED_MAX} channel ids`);
  if (!isDates(m.blockedChannelsSince, CHANNEL_MAX)) errors.push(`moderation.blockedChannelsSince: a date in ms for each blocked channel`);
  if (!isWordList(m.blockedWords, WORD_MAX)) errors.push(`moderation.blockedWords: up to ${BLOCKED_MAX} words of ${WORD_MAX} characters`);
  const keep = s.retention || {};
  for (const key of Object.keys(RETENTION_RANGES) as (keyof typeof RETENTION_RANGES)[]) {
    const [min, max] = RETENTION_RANGES[key];
    if (!isInt(keep[key], RETENTION_RANGES[key])) errors.push(`retention.${key}: whole days from ${min} to ${max}`);
  }
  const review = s.review || {};
  if (!isBool(review.enabled)) errors.push("review.enabled: true or false");
  if (!isInt(review.days, REVIEW_DAYS)) errors.push(`review.days: whole days from ${REVIEW_DAYS[0]} to ${REVIEW_DAYS[1]}`);
  const budget = s.budget || {};
  for (const key of ["dailyUsd", "monthlyUsd"]) if (!isMoney(budget[key])) errors.push(`budget.${key}: USD from 0 (no budget) to ${MONEY_MAX}`);
  if (!isBool(budget.stopAtMonthly)) errors.push("budget.stopAtMonthly: true or false");
  errors.push(...musicErrors(s.music));
  errors.push(...audioErrors(s.audio));
  const library = s.library || {};
  for (const key of Object.keys(LIBRARY_RANGES) as (keyof typeof LIBRARY_RANGES)[]) {
    if (!isInt(library[key], LIBRARY_RANGES[key])) errors.push(`library.${key}: an integer from ${LIBRARY_RANGES[key][0]} to ${LIBRARY_RANGES[key][1]}`);
  }
  if (!VOTE_MODES.includes(s.vote?.mode)) errors.push(`vote.mode: ${VOTE_MODES.join(" or ")}`);
  // The autopilot plays a genre's own preset: only the enabled genres, never a style.
  errors.push(...sceneAutopilot.tableErrors(s.autopilot, sceneGenres.ORDER));
  errors.push(...rangeErrors("tuning", s.tuning, TUNING_RANGES));
  errors.push(...rangeErrors("mix", s.mix, MIX_RANGES));
  const infra = s.infra || {};
  if (!Array.isArray(infra.monthly) || infra.monthly.length > 120) errors.push("infra.monthly: up to 120 months");
  else
    infra.monthly.forEach((m: any, i: number) => {
      if (!MONTH.test(m?.month)) errors.push(`infra.monthly[${i}].month: YYYY-MM`);
      for (const key of ["vmUsd", "egressUsd", "diskIpUsd"]) if (!isMoney(m?.[key])) errors.push(`infra.monthly[${i}].${key}: USD from 0 to ${MONEY_MAX}`);
    });
  for (const key of ["vmPerHour", "egressGbPerHour", "egressPerGb", "diskIpPerMonth"]) {
    if (!isMoney(infra.rates?.[key])) errors.push(`infra.rates.${key}: a number from 0 to ${MONEY_MAX}`);
  }
  const db = s.storage || {};
  for (const key of Object.keys(STORAGE_RANGES) as (keyof typeof STORAGE_RANGES)[]) {
    if (!isInt(db[key], STORAGE_RANGES[key])) errors.push(`storage.${key}: an integer from ${STORAGE_RANGES[key][0]} to ${STORAGE_RANGES[key][1]}`);
  }

  if (s.engine !== null && s.engine !== undefined) {
    const e = validateEngineSettings(s.engine, ENGINE_DEFAULTS, "development");
    if (!e.ok) errors.push(...e.errors.map((m) => `engine: ${m}`));
  }

  return errors.length ? { ok: false, errors } : { ok: true, settings: s as Settings };
}

const DAY_MS = 86_400_000;

// ---- blocked authors expire --------------------------------------------------------------------------

// Every blocked author (and channel) gets a date: now when it has none (just added, or saved before the dates),
// never later than now (a renewal cannot block for longer); one no longer blocked loses its date.
// Own keys only, and written as own keys: a name like "constructor" or "__proto__" is a name, not Object.prototype.
function stampDates(list: string[], before: Record<string, number>, key: (v: string) => string, now: number): Record<string, number> {
  const dates = (Array.isArray(list) ? list : []).map((v): [string, number] => {
    const k = key(v);
    const at = Object.hasOwn(before, k) ? before[k] : undefined;
    // Anything but a number is left for validateSettings to reject.
    return [k, at === undefined ? now : typeof at === "number" ? Math.min(at, now) : at];
  });
  return Object.fromEntries(dates);
}
const nameKey = (name: string) => name.toLowerCase();
const channelKey = (id: string) => id;

export function stampBlocked(settings: Settings, now: number): Settings {
  const out = clone(settings);
  const m = out.moderation;
  m.blockedSince = stampDates(m.blockedAuthors, settings.moderation.blockedSince || {}, nameKey, now);
  m.blockedChannelsSince = stampDates(m.blockedChannels, settings.moderation.blockedChannelsSince || {}, channelKey, now);
  return out;
}

// The daily job: drops every author and channel blocked (or last renewed) more than BLOCK_DAYS ago. Pure.
export function expireBlocked(settings: Settings, now: number): Settings {
  const out = stampBlocked(settings, now);
  const m = out.moderation;
  m.blockedAuthors = m.blockedAuthors.filter((name) => now - m.blockedSince[nameKey(name)] <= BLOCK_DAYS * DAY_MS);
  m.blockedChannels = m.blockedChannels.filter((id) => now - m.blockedChannelsSince[channelKey(id)] <= BLOCK_DAYS * DAY_MS);
  return stampBlocked(out, now);
}

// ---- Claude on or off right now ----------------------------------------------------------------------

export type BrainStatus = { on: boolean; reason: "manual" | "override" | "schedule" | "always" | "budget"; until?: number };

const AR_OFFSET_MS = 3 * 3_600_000; // Argentina is UTC−3, no daylight saving
const minutes = (hhmm: string) => (hhmm === "24:00" ? 1440 : Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

// Whether a minute of the Argentina week falls inside a window. A window whose end is not after its start
// crosses midnight and belongs to the day it starts on.
function inWindow(w: ScheduleWindow, day: number, minute: number): boolean {
  const from = minutes(w.from);
  const to = minutes(w.to);
  if (from < to) return w.days.includes(day) && minute >= from && minute < to;
  return (w.days.includes(day) && minute >= from) || (w.days.includes((day + 6) % 7) && minute < to);
}

function scheduledOn(settings: Settings, now: number): boolean {
  const local = new Date(now - AR_OFFSET_MS);
  const day = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return settings.brain.schedule.windows.some((w) => inWindow(w, day, minute));
}

export function brainStatus(settings: Settings, now: number): BrainStatus {
  const b = settings.brain;
  if (!b.enabled) return { on: false, reason: "manual" };
  if (b.override && now < b.override.until) return { on: b.override.on, reason: "override", until: b.override.until };
  if (!b.schedule.enabled) return { on: true, reason: "always" };
  const on = scheduledOn(settings, now);
  // The next minute when the schedule flips, looking a week ahead.
  const start = Math.floor(now / 60_000) * 60_000;
  for (let t = start + 60_000; t <= start + 7 * DAY_MS + 60_000; t += 60_000) {
    if (scheduledOn(settings, t) !== on) return { on, reason: "schedule", until: t };
  }
  return { on, reason: "schedule" };
}

// ---- the target: the VM (the default) or the home trial ----------------------------------------------

// Where the radio runs, from FM_TARGET (infra/provision.sh --home installs FM_TARGET=home for fm-round). Anything
// but unset, "vm" or "home" is a mistake: it throws, and the control center refuses to start with the reason.
export type Target = "vm" | "home";
export function targetFromEnv(env: Record<string, string | undefined>): Target {
  const value = env.FM_TARGET;
  if (value === undefined || value === "" || value === "vm") return "vm";
  if (value === "home") return "home";
  throw new RangeError(`FM_TARGET: "vm" (the default) or "home", not ${JSON.stringify(value).slice(0, 40)}`);
}

// The home target pays no VM, egress, disk or IP: its default infra rates are 0. The VM keeps DEFAULTS.
const ZERO_RATES: Settings["infra"]["rates"] = { vmPerHour: 0, egressGbPerHour: 0, egressPerGb: 0, diskIpPerMonth: 0 };
export function targetDefaults(env: Record<string, string | undefined>): SettingsPatch {
  return targetFromEnv(env) === "home" ? { infra: { rates: { ...ZERO_RATES } } } : {};
}

const sameRates = (a: Settings["infra"]["rates"], b: Settings["infra"]["rates"]) =>
  (Object.keys(ZERO_RATES) as (keyof Settings["infra"]["rates"])[]).every((k) => a[k] === b[k]);

// ---- the store -----------------------------------------------------------------------------------------

export type SettingsStoreOptions = { file?: string; defaults?: SettingsPatch; target?: Target; log?: (line: string) => void; now?: () => number };

// Settings from before backups were capped at 29 copies: more is brought down to 29.
function olderStorage<T extends SettingsPatch | undefined>(patch: T): T {
  const kept = patch?.storage?.backupsKept;
  const max = STORAGE_RANGES.backupsKept[1];
  return typeof kept === "number" && kept > max ? { ...patch, storage: { ...patch!.storage, backupsKept: max } } : patch;
}

export class SettingsStore extends EventEmitter {
  #file: string | undefined;
  #current: Settings;
  #now: () => number;
  #shortened: ShortenedText[] = [];

  constructor(options: SettingsStoreOptions = {}) {
    super();
    this.#file = options.file;
    this.#now = options.now || Date.now;
    const defaults = stampBlocked(mergeSettings(DEFAULTS, options.defaults), this.#now());
    this.#current = defaults;
    if (this.#file && fs.existsSync(this.#file)) {
      try {
        // A file from before blocks still loads: its retired round keys are left behind, the defaults fill in.
        const saved = olderStorage(JSON.parse(fs.readFileSync(this.#file, "utf8")));
        const merged = mergeSettings(defaults, saved);
        // On the home target, rates exactly the VM's built-in defaults were never entered (the whole object is
        // saved on any change): they become the home's zeros. Any other figure is the admin's and stays.
        const reset = options.target === "home" && sameRates(merged.infra.rates, DEFAULTS.infra.rates);
        if (reset) merged.infra.rates = { ...ZERO_RATES };
        // A strip text saved under an older, longer limit is shortened rather than losing the whole file (#373).
        // A message of a kind the strip no longer has (#437: the weather) is dropped, never the whole file.
        const retired = withoutRetired(merged.screenMessages);
        const short = shortenScreenMessages(retired.value);
        // A built-in message added since the file was saved comes from the defaults.
        const built = withBuiltIns(short.value);
        // A how-to line still holding its old default gets the new one (#486); an admin's text stays.
        const howto = withHowto(built.value);
        merged.screenMessages = howto.value;
        // A Piloto automático table that no longer fits the catalog (a genre taken out since) goes back to the
        // default rather than losing the whole file (#529).
        const pilotReset = sceneAutopilot.tableErrors(merged.autopilot, sceneGenres.ORDER).length > 0;
        if (pilotReset) merged.autopilot = clone(AUTOPILOT_DEFAULTS);
        const check = validateSettings(stampBlocked(merged, this.#now()));
        if (check.ok) {
          this.#current = check.settings;
          // Authors saved without a date start their days now, and keep that date across restarts.
          const dated = (x: Settings) => JSON.stringify([x.moderation.blockedSince, x.moderation.blockedChannelsSince]);
          if (reset) options.log?.("settings: home target, default VM rates reset to 0");
          this.#shortened = short.shortened;
          if (short.shortened.length) options.log?.(`settings: ${short.shortened.length} screen message text(s) shortened to ${SCREEN_LIMITS.textMax} characters`);
          if (retired.dropped.length) options.log?.(`settings: screen message(s) dropped: ${retired.dropped.join(", ")}`);
          if (built.added.length) options.log?.(`settings: screen message(s) added: ${built.added.join(", ")}`);
          if (howto.replaced) options.log?.(`settings: ${howto.replaced} how-to text(s) moved to the new default`);
          if (pilotReset) options.log?.("settings: the autopilot table no longer fit the catalog, back to its default");
          if (pilotReset || reset || short.shortened.length || retired.dropped.length || built.added.length || howto.replaced || dated(check.settings) !== dated(merged)) this.#save();
        } else options.log?.(`settings: ${this.#file} ignored (${check.errors.join("; ")})`);
      } catch (err) {
        options.log?.(`settings: ${this.#file} ignored (${(err as Error).message})`);
      }
    }
  }

  get(): Settings {
    return clone(this.#current);
  }

  // What loading changed on its own, for the settings audit (controller/control.ts writes it once storage is open).
  loadAudit(): { actor: string; action: string; target: string; details: ShortenedText }[] {
    return this.#shortened.map((details) => ({ actor: "system", action: "settings.shorten", target: "screenMessages", details: { ...details } }));
  }

  // Throws with every reason when the result would be invalid; nothing changes then.
  update(patch: SettingsPatch): Settings {
    const check = validateSettings(stampBlocked(mergeSettings(this.#current, patch), this.#now()));
    if (!check.ok) throw new RangeError(check.errors.join("; "));
    this.#current = check.settings;
    this.#save();
    this.emit("change", this.get());
    return this.get();
  }

  #save(): void {
    if (!this.#file) return;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const tmp = `${this.#file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.#current, null, 2)}\n`);
    fs.renameSync(tmp, this.#file);
  }
}
