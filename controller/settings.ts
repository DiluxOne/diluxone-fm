// The control center's settings: what can change while the radio runs, without a restart. They live in a
// JSON file (FM_DATA_DIR/settings.json; /var/lib/diluxone/settings.json on the VM), are validated on every
// change, and every change is announced so the controller and the control page apply it at once.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { screenMessageDefaults, validateScreenMessages, type ScreenMessages } from "./screen-messages.ts";
import { ENGINE_DEFAULTS, validateEngineSettings, type EngineSettings } from "./engine-settings.ts";

export type ScheduleWindow = { days: number[]; from: string; to: string }; // Argentina time; 0 is Sunday
export type Settings = {
  version: 1;
  brain: {
    enabled: boolean; // the master switch: off means no claude -p calls at all
    schedule: { enabled: boolean; windows: ScheduleWindow[] };
    override: { on: boolean; until: number } | null; // "on until 23:00" or "off until tomorrow 10:00"
  };
  // The bot's replies (at most one per pass) and its daily cap.
  rounds: { repliesPerDay: number };
  // Minutes (controller/block.ts): a block's length, how often Claude reads the chat (a pass) and how long before
  // the block's end its music vote closes. A new block length applies from the next block, a new pass interval
  // from the next pass.
  blocks: { blockMinutes: number; passMinutes: number; closeMinutes: number };
  onScreen: { greetings: boolean; kind: boolean; dedications: boolean };
  // The messages rotating in the bottom strip (controller/screen-messages.ts): the AI disclosure, the tips, the nap note, custom ones.
  screenMessages: ScreenMessages;
  moderation: { blockedAuthors: string[]; blockedWords: string[] };
  // How long the records are kept (controller/storage.ts prunes once a day).
  retention: { roundsDays: number; securityDays: number; auditDays: number };
  // "Lo entendió mal": cases an admin marks in Registros, with the chat text (no author). Opt-in, kept `days` at
  // most 30 (YouTube API data rules), exported to the golden dataset (tests/understanding/).
  review: { enabled: boolean; days: number };
  // The SQLite file: a warning (event + shown on the home tab) over warnMb, and how many daily backups to keep.
  storage: { warnMb: number; backupsKept: number };
  // Claude's budget in USD (0 = none): alerts at 80% and 100%, and optionally Claude off at the monthly one.
  budget: { dailyUsd: number; monthlyUsd: number; stopAtMonthly: boolean };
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
  engine?: EngineSettings | null;
  infra?: { monthly?: Settings["infra"]["monthly"]; rates?: Partial<Settings["infra"]["rates"]> };
};

export const RANGES = {
  repliesPerDay: [0, 2000],
} as const;
// Minutes. Besides these: the pass is not longer than the block, and the vote closes before the block starts.
export const BLOCK_RANGES = { blockMinutes: [10, 120], passMinutes: [1, 30], closeMinutes: [1, 119] } as const;
// Days. Security events hold YouTube users' handles and text: 30 days at most (YouTube API data rules); rounds,
// stats and the audit hold no YouTube user data.
export const RETENTION_RANGES = { roundsDays: [7, 3650], securityDays: [1, 30], auditDays: [7, 3650] } as const;
export const REVIEW_DAYS = [1, 30] as const;
export const STORAGE_RANGES = { warnMb: [50, 100_000], backupsKept: [1, 90] } as const;
const WINDOWS_MAX = 14;
const BLOCKED_MAX = 500;
const WORD_MAX = 60;
const AUTHOR_MAX = 60;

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
  moderation: { blockedAuthors: [], blockedWords: [] },
  retention: { roundsDays: 365, securityDays: 30, auditDays: 365 },
  review: { enabled: false, days: 30 },
  storage: { warnMb: 1500, backupsKept: 14 },
  budget: { dailyUsd: 0, monthlyUsd: 30, stopAtMonthly: false },
  // Standard_D2pls_v5 ≈ US$ 49.64 / 730 h; 3 Mbps video + 128 kbps audio ≈ 1.4 GB/h; egress US$ 0.08/GB; disk and IP ≈ US$ 6/month.
  infra: { monthly: [], rates: { vmPerHour: 0.068, egressGbPerHour: 1.4, egressPerGb: 0.08, diskIpPerMonth: 6 } },
  engine: null,
}) as Settings;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// Only the keys a section has: an older file's retired ones (the round pace) are left out.
function assignKnown<T extends object>(target: T, patch: object): void {
  for (const [key, value] of Object.entries(patch)) if (Object.hasOwn(target, key)) (target as Record<string, unknown>)[key] = value;
}

// Applies a partial change: each section merges key by key; arrays and the override are replaced whole.
export function mergeSettings(base: Settings, patch: SettingsPatch = {}): Settings {
  const out = clone(base);
  const p = patch || {};
  if (p.brain) {
    const { schedule, ...brain } = p.brain;
    Object.assign(out.brain, brain);
    if (schedule) Object.assign(out.brain.schedule, schedule);
  }
  if (p.rounds) assignKnown(out.rounds, p.rounds);
  if (p.blocks) assignKnown(out.blocks, p.blocks);
  if (p.onScreen) Object.assign(out.onScreen, p.onScreen);
  if (p.screenMessages) out.screenMessages = p.screenMessages; // the list is replaced whole
  if (p.moderation) Object.assign(out.moderation, p.moderation);
  if (p.retention) Object.assign(out.retention, p.retention);
  if (p.review) Object.assign(out.review, p.review);
  if (p.storage) Object.assign(out.storage, p.storage);
  if (p.budget) Object.assign(out.budget, p.budget);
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

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONEY_MAX = 100_000;
const isMoney = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MONEY_MAX;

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
  const bl = s.blocks || {};
  for (const key of Object.keys(BLOCK_RANGES) as (keyof typeof BLOCK_RANGES)[]) {
    if (!isInt(bl[key], BLOCK_RANGES[key])) errors.push(`blocks.${key}: whole minutes from ${BLOCK_RANGES[key][0]} to ${BLOCK_RANGES[key][1]}`);
  }
  if (isInt(bl.blockMinutes, BLOCK_RANGES.blockMinutes) && isInt(bl.passMinutes, BLOCK_RANGES.passMinutes) && bl.passMinutes > bl.blockMinutes) {
    errors.push("blocks.passMinutes: not more than blocks.blockMinutes");
  }
  if (isInt(bl.blockMinutes, BLOCK_RANGES.blockMinutes) && isInt(bl.closeMinutes, BLOCK_RANGES.closeMinutes) && bl.closeMinutes >= bl.blockMinutes) {
    errors.push("blocks.closeMinutes: less than blocks.blockMinutes");
  }
  const screen = s.onScreen || {};
  for (const key of ["greetings", "kind", "dedications"]) if (!isBool(screen[key])) errors.push(`onScreen.${key}: true or false`);
  errors.push(...validateScreenMessages(s.screenMessages));
  const m = s.moderation || {};
  if (!isWordList(m.blockedAuthors, AUTHOR_MAX)) errors.push(`moderation.blockedAuthors: up to ${BLOCKED_MAX} names`);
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

// ---- Claude on or off right now ----------------------------------------------------------------------

export type BrainStatus = { on: boolean; reason: "manual" | "override" | "schedule" | "always" | "budget"; until?: number };

const DAY_MS = 86_400_000;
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

// ---- the store -----------------------------------------------------------------------------------------

export type SettingsStoreOptions = { file?: string; defaults?: SettingsPatch; log?: (line: string) => void };

export class SettingsStore extends EventEmitter {
  #file: string | undefined;
  #current: Settings;

  constructor(options: SettingsStoreOptions = {}) {
    super();
    this.#file = options.file;
    const defaults = mergeSettings(DEFAULTS, options.defaults);
    this.#current = defaults;
    if (this.#file && fs.existsSync(this.#file)) {
      try {
        // An older file loads too: retired keys are left out and new sections take their defaults.
        const saved = JSON.parse(fs.readFileSync(this.#file, "utf8"));
        const check = validateSettings(mergeSettings(defaults, saved));
        if (check.ok) this.#current = check.settings;
        else options.log?.(`settings: ${this.#file} ignored (${check.errors.join("; ")})`);
      } catch (err) {
        options.log?.(`settings: ${this.#file} ignored (${(err as Error).message})`);
      }
    }
  }

  get(): Settings {
    return clone(this.#current);
  }

  // Throws with every reason when the result would be invalid; nothing changes then.
  update(patch: SettingsPatch): Settings {
    const check = validateSettings(mergeSettings(this.#current, patch));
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
