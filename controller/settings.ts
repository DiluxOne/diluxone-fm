// The control center's settings: what can change while the radio runs, without a restart. They live in a
// JSON file (FM_DATA_DIR/settings.json, on the data volume that controller/paths.ts names), are validated on every
// change, and every change is announced so the controller and the control page apply it at once.
import { VOTE_MODES, type VoteMode } from "./vote-options.ts";
import { ANNOUNCEMENT_DEFAULTS, ANNOUNCEMENT_KINDS, validateAnnouncements, type AnnouncementSettings } from "./announcements.ts";
import { EventEmitter } from "node:events";
import type { Db } from "./store/db.ts";
import type { BroadcastPrivacy, YouTubeLive } from "./youtube.ts";
import { SettingsRepo } from "./store/settings-repo.ts";
import fs from "node:fs";
import path from "node:path";
import { SCREEN_LIMITS, screenMessageDefaults, shortenScreenMessages, validateScreenMessages, withBuiltIns, withHowto, withPanel, withoutRetired, type ScreenMessages, type ShortenedText } from "./screen-messages.ts";
import { ENGINE_DEFAULTS, validateEngineSettings, type EngineSettings } from "./engine-settings.ts";
import { holidayBannerDefaults, holidayBannerErrors, type HolidayBanner } from "./holiday-banner.ts";
import { AUDIO_DEFAULTS, AUDIO_KEYS, audioErrors, type AudioQuality } from "./audio-quality.ts";
import sceneAutopilot from "../scene/autopilot.js";
import sceneGenres from "../scene/genres.js";
import { REPLY_DEFAULTS, REPLY_KEYS, replyTextErrors, retiredReplies, withCurrentReplies, type ReplyTexts } from "./reply-texts.ts";
import { ADMIN_MUSIC_DEFAULTS, ADMIN_MUSIC_KEYS, validateMusicSettings, type AdminMusicSettings, type RepertoireSettings } from "./music-settings.ts";

export const LIVELINESS = ["calm", "normal", "lively"] as const;
export type Liveliness = (typeof LIVELINESS)[number];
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
  // The template replies the code writes when Claude writes none, and the win reply's crowd cut-off
  // (controller/reply-texts.ts, #528): applied from the next pass.
  replies: ReplyTexts;
  // blockedSince: when each blocked author (lowercased) was blocked or last renewed, in ms. A block lasts
  // blockDays (BLOCK_DAYS at most): the daily job drops older ones (expireBlocked), as handles are kept 30 days at most (YouTube API data rules).
  // blockedChannels: the viewers blocked by their stable id (YouTube's channelId), whatever name they write with;
  // blockedChannelsSince dates them the same way (ids as they are: they are case-sensitive). The names in
  // blockedAuthors are the older way and keep working until removed; new blocks are only ever added by channel.
  moderation: {
    blockedAuthors: string[];
    blockedSince: Record<string, number>;
    blockedChannels: string[];
    blockedChannelsSince: Record<string, number>;
    blockedWords: string[];
    strikesToBlock: number; // harmful messages in an Argentina day that block the viewer's channel
    blockDays: number; // how long a block lasts, 30 days at most (YouTube API data rules)
  };
  // How long the records are kept (controller/storage.ts prunes once a day).
  retention: { roundsDays: number; securityDays: number; auditDays: number };
  // "Lo entendió mal": cases an admin marks in Registros, with the chat text (no author). Opt-in, kept `days` at
  // most 30 (YouTube API data rules), exported to the golden dataset (tests/understanding/).
  review: { enabled: boolean; days: number };
  // The records' database: a warning (event + shown on the home tab) over warnMb, and how many daily backups to keep.
  storage: { warnMb: number; backupsKept: number };
  // Claude's budget in USD (0 = none): alerts at 80% and 100%, and Claude off at either one (`stopAtMonthly`, the one stop flag, on by default).
  budget: { dailyUsd: number; monthlyUsd: number; stopAtMonthly: boolean };
  // The music's creative controls and the composer model, tuned in Administración (controller/music-settings.ts).
  music: AdminMusicSettings;
  // What the music's graph costs the browser's audio thread (controller/audio-quality.ts, #428): applied live.
  audio: AudioQuality;
  // The library of recorded tracks (controller/library.ts, #485): a block whose bucket has at least minApproved approved
  // tracks plays them, none twice within the block or repeatHours, crossfading crossfadeSeconds; applied live.
  // `source` (#569, "Qué música suena"): "library" plays only approved tracks, whoever chose the music (composed only
  // when no track can be played), "live" composes every track and the library does not play.
  library: { minApproved: number; repeatHours: number; crossfadeSeconds: number; source: LibrarySource };
  // The block's music vote (#486): "closed" offers three numbered options among the genres the library plays (open
  // with fewer than 3), "open" takes any genre of the catalog; applied from the next vote that opens.
  vote: { mode: VoteMode };
  // How lively Estelita is on her own (#556, scene/whims.js): about 3, 6 or 10 moments of her own an hour; applied live.
  estelita: { liveliness: Liveliness };
  // The bot's vote announcements in the chat (#518, controller/announcements.ts): each kind on or off and its template,
  // and how often the reminder goes; read at each announcement, so a change applies to the next one.
  announcements: AnnouncementSettings;
  // What the scene plays on its own while Claude is off or failing (#529, scene/autopilot.js): applied live, sent to the scene.
  autopilot: AutopilotTable;
  // Claude's "Ajustes finos" (#529): the classifier's confidence under which a message goes to Claude, Claude's wait
  // per pass, the failures in a row before the autopilot and the least a new genre or vibe holds. Read on each pass.
  tuning: { clearConfidence: number; brainTimeoutSeconds: number; failuresToAutopilot: number; holdMinutes: number };
  // The volumes (#529), in dB over the mix as it always was: the music (composed and library tracks) and the
  // effects (barks, thunder). Sent to the scene, ramped; applied live.
  mix: { musicDb: number; effectsDb: number };
  // "Estelita y la playa" (#530): how often Estelita changes activity, the beach's life density, the most people at
  // once, and whether friends come on their own with the least minutes between them; sent live to the scene.
  beach: BeachSettings;
  // The holiday banner at the top right (#691, controller/holiday-banner.ts): on or off, its texts, its color and its
  // first and last day (YYYY-MM-DD, Argentina); off until an admin turns it on.
  holidayBanner: HolidayBanner;
  // YouTube's daily quota (controller/youtube.ts, #513): a margin nobody spends and the replies' share, in units of the
  // 10,000 a day (reading gets the rest), and how often reading looks at the chat by how it is: an open vote with recent
  // messages, a quiet chat, nobody watching (never faster than YouTube asks). Applied live.
  // Since #597 also the channel a broadcast must belong to ("" for any), the privacy of a recreated broadcast ("copy"
  // keeps the previous one's), the quota per day (null until an admin saves one: YT_QUOTA_PER_DAY, else 10,000) and the
  // broadcast recovery's times in minutes, read at every check (controller/youtube.ts).
  // Since #531 also silentWarnHours: live with viewers and no message for that long, the chat id is re-resolved once
  // and Inicio warns; read on every check, so a saved value applies live.
  youtube: {
    silentWarnHours: number;
    marginUnits: number; messagesUnits: number; activeSeconds: number; quietSeconds: number; emptySeconds: number;
    channelId: string; privacy: BroadcastPrivacy; quotaPerDay: number | null;
    recoverAfterMin: number; recoverCheckMin: number; recoverIdleMaxMin: number; recreateMinIntervalMin: number;
  };
  // What fm-stream sends (#597, controller/stream-config.ts writes it to FM_RUN_DIR/<station>/stream.json for infra/stream.sh):
  // 720p30 unless an admin picks 1080p30 and confirms it, the bitrates, the keyframe interval and which key is live.
  transmission: Transmission;
  // The music watchdogs' timings (#597, controller/music-health.ts): the grace after a rebuild before the browser
  // restart, the on-air ladder's least interval between steps and how long the air must stay audible to start it over.
  watchdog: { rebuildGraceSec: number; ladderEveryMin: number; recoveredMin: number };
  // Infra: the month's real figures when entered; otherwise an estimate from hours on air × rates.
  infra: {
    monthly: { month: string; vmUsd: number; egressUsd: number; diskIpUsd: number }[];
    rates: { vmPerHour: number; egressGbPerHour: number; egressPerGb: number; diskIpPerMonth: number };
  };
  // The engine chosen by hand in development (Laboratorio), kept across restarts. null: the environment's choice.
  // Production never reads it: its engine is fixed by FM_BRAIN_ENGINE (controller/control.ts).
  engine: EngineSettings | null;
};
export type Resolution = "720p30" | "1080p30";
export type StreamKeyChoice = "live" | "test";
export type Transmission = { resolution: Resolution; confirm1080: boolean; videoKbps: number; audioKbps: number; keyframeSeconds: number; streamKey: StreamKeyChoice };
export type BeachSettings = { estelitaEverySec: number; lifeDensity: number; peopleMax: number; friends: boolean; friendPauseMin: number };
export type SettingsPatch = {
  brain?: Partial<Omit<Settings["brain"], "schedule">> & { schedule?: Partial<Settings["brain"]["schedule"]> };
  rounds?: Partial<Settings["rounds"]>;
  blocks?: Partial<Settings["blocks"]>;
  onScreen?: Partial<Settings["onScreen"]>;
  screenMessages?: Partial<ScreenMessages>;
  replies?: Partial<ReplyTexts>;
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
  estelita?: Partial<Settings["estelita"]>;
  announcements?: { [K in keyof AnnouncementSettings]?: Partial<AnnouncementSettings[K]> };
  autopilot?: AutopilotTable;
  tuning?: Partial<Settings["tuning"]>;
  mix?: Partial<Settings["mix"]>;
  beach?: Partial<BeachSettings>;
  holidayBanner?: Partial<HolidayBanner>;
  youtube?: Partial<Settings["youtube"]>;
  transmission?: Partial<Transmission>;
  watchdog?: Partial<Settings["watchdog"]>;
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
export const SILENT_WARN_HOURS = [0.5, 24] as const;
// Ajustes finos (#529): [min, max, whole]; their defaults are the constants they replace (decide.ts CLEAR_CONFIDENCE and
// HOLD_MINUTES, round.ts BRAIN_TIMEOUT_MS, autopilot.ts FAILURES_TO_AUTOPILOT).
export const TUNING_RANGES = { clearConfidence: [0.5, 0.95, false], brainTimeoutSeconds: [5, 60, true], failuresToAutopilot: [1, 10, true], holdMinutes: [0, 30, true] } as const;
// The volumes (#529): at most +6 dB, so the limiter and the soft clipper keep the peaks under −1 dBFS.
export const MIX_RANGES = { musicDb: [-24, 6], effectsDb: [-24, 6] } as const;
// "Estelita y la playa" (#530): seconds between Estelita's activities, the life density (0 nobody, 1 normal, 2 half the
// calm between two happenings), people at once (walkers and beach groups), and minutes between friends' visits.
// scene/messages.js and scene/life.js keep the same ranges.
export const BEACH_RANGES = { estelitaEverySec: [60, 900], lifeDensity: [0, 2], peopleMax: [1, 4], friendPauseMin: [3, 60] } as const;
export const BEACH_KEYS = ["estelitaEverySec", "lifeDensity", "peopleMax", "friends", "friendPauseMin"] as const;
// Where the music comes from (#569): the library's approved tracks, or composed in real time.
export type LibrarySource = "library" | "live";
export const LIBRARY_SOURCES: readonly LibrarySource[] = ["library", "live"];
// The quota split's units (their sum at most YOUTUBE_SPLIT_MAX, Google's 10,000 a day) and reading's paces in seconds.
export const YOUTUBE_RANGES = { marginUnits: [0, 10_000], messagesUnits: [0, 10_000], activeSeconds: [1, 3600], quietSeconds: [1, 3600], emptySeconds: [1, 3600] } as const;
export const YOUTUBE_SPLIT_MAX = 10_000;
// The broadcast recovery's times in minutes (#597; the defaults are controller/youtube.ts's constants) and the quota per day.
export const YOUTUBE_RECOVERY_RANGES = { recoverAfterMin: [2, 30], recoverCheckMin: [1, 10], recoverIdleMaxMin: [5, 120], recreateMinIntervalMin: [30, 240] } as const;
export const QUOTA_PER_DAY_RANGE = [1_000, 1_000_000] as const;
export const BROADCAST_PRIVACIES: readonly BroadcastPrivacy[] = ["copy", "public", "unlisted", "private"];
// A YouTube channel id: UC and 22 characters.
export const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
// The transmission's bounds (#597): today's 720p30, 3000 kbps, 128 kbps and 2 s are the defaults.
export const RESOLUTIONS: readonly Resolution[] = ["720p30", "1080p30"];
export const STREAM_KEYS: readonly StreamKeyChoice[] = ["live", "test"];
export const TRANSMISSION_RANGES = { videoKbps: [1_500, 6_000], keyframeSeconds: [1, 4] } as const;
export const AUDIO_KBPS = [96, 128, 160, 192] as const;
const TRANSMISSION_KEYS = ["resolution", "confirm1080", "videoKbps", "audioKbps", "keyframeSeconds", "streamKey"];
// The watchdogs' timings (#597): REBUILD_GRACE_MS in seconds, the ladder's interval and its reset in minutes.
export const WATCHDOG_RANGES = { rebuildGraceSec: [15, 180], ladderEveryMin: [5, 60], recoveredMin: [5, 60] } as const;
const YOUTUBE_KEYS = [...Object.keys(YOUTUBE_RANGES), ...Object.keys(YOUTUBE_RECOVERY_RANGES), "channelId", "privacy", "quotaPerDay", "silentWarnHours"];
export const STORAGE_RANGES = { warnMb: [50, 100_000], backupsKept: [1, 29] } as const;
const WINDOWS_MAX = 14;
const BLOCKED_MAX = 500;
const WORD_MAX = 60;
const AUTHOR_MAX = 60;
const CHANNEL_MAX = 64;
export const BLOCK_DAYS = 30; // the default and the most a block lasts
export const MODERATION_RANGES = { strikesToBlock: [1, 10], blockDays: [1, BLOCK_DAYS] } as const;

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
  replies: { ...REPLY_DEFAULTS },
  moderation: { blockedAuthors: [], blockedSince: {}, blockedChannels: [], blockedChannelsSince: {}, blockedWords: [], strikesToBlock: 3, blockDays: BLOCK_DAYS },
  retention: { roundsDays: 365, securityDays: 30, auditDays: 365 },
  review: { enabled: false, days: 30 },
  storage: { warnMb: 1500, backupsKept: 14 },
  budget: { dailyUsd: 2, monthlyUsd: 30, stopAtMonthly: true },
  music: { ...ADMIN_MUSIC_DEFAULTS },
  audio: { ...AUDIO_DEFAULTS },
  library: { minApproved: 6, repeatHours: 3, crossfadeSeconds: 4, source: "library" },
  vote: { mode: "closed" },
  estelita: { liveliness: "normal" },
  announcements: JSON.parse(JSON.stringify(ANNOUNCEMENT_DEFAULTS)),
  autopilot: AUTOPILOT_DEFAULTS,
  tuning: { clearConfidence: 0.8, brainTimeoutSeconds: 20, failuresToAutopilot: 3, holdMinutes: 3 },
  mix: { musicDb: 0, effectsDb: 0 },
  // Today's beach: Estelita's routine step of scene/autopilot.js, scene/life.js's density, people and friends.
  beach: { estelitaEverySec: 150, lifeDensity: 1, peopleMax: 3, friends: true, friendPauseMin: 6 },
  holidayBanner: holidayBannerDefaults(),
  youtube: {
    silentWarnHours: 2,
    marginUnits: 1_000, messagesUnits: 3_000, activeSeconds: 20, quietSeconds: 90, emptySeconds: 300,
    channelId: "", privacy: "copy", quotaPerDay: null,
    recoverAfterMin: 6, recoverCheckMin: 2, recoverIdleMaxMin: 30, recreateMinIntervalMin: 60,
  },
  transmission: { resolution: "720p30", confirm1080: false, videoKbps: 3_000, audioKbps: 128, keyframeSeconds: 2, streamKey: "live" },
  watchdog: { rebuildGraceSec: 45, ladderEveryMin: 15, recoveredMin: 15 },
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
  // The list is replaced whole, and so are the panel's moments and the band's order when the patch has them (#515).
  if (p.screenMessages) out.screenMessages = { ...base.screenMessages, ...p.screenMessages };
  if (p.replies) Object.assign(out.replies, pick(p.replies, [...REPLY_KEYS]));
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
  if (p.library) Object.assign(out.library, pick(p.library, [...Object.keys(LIBRARY_RANGES), "source"]));
  if (p.vote) Object.assign(out.vote, pick(p.vote, ["mode"]));
  if (p.estelita) Object.assign(out.estelita, pick(p.estelita, ["liveliness"]));
  // Each kind merges key by key (a change sends only what it changes); unknown keys are left behind.
  if (p.announcements) {
    for (const kind of ANNOUNCEMENT_KINDS) {
      const part = (p.announcements as Record<string, unknown>)[kind];
      if (part && typeof part === "object" && !Array.isArray(part)) Object.assign(out.announcements[kind], pick(part, Object.keys(DEFAULTS.announcements[kind])));
    }
  }
  if (p.autopilot !== undefined) out.autopilot = p.autopilot; // replaced whole, and checked whole
  if (p.tuning) Object.assign(out.tuning, p.tuning); // an unknown key stays, for validateSettings to refuse
  if (p.mix) Object.assign(out.mix, p.mix);
  if (p.beach) Object.assign(out.beach, pick(p.beach, [...BEACH_KEYS]));
  // Key by key, the texts replaced whole. An unknown key stays and anything that is no object replaces the section, for
  // validateSettings to refuse: a bad value is never a save that changed nothing (#691).
  if (p.holidayBanner !== undefined) {
    const banner = p.holidayBanner;
    out.holidayBanner = banner && typeof banner === "object" && !Array.isArray(banner) ? { ...out.holidayBanner, ...banner } : banner;
  }
  if (p.youtube) Object.assign(out.youtube, pick(p.youtube, YOUTUBE_KEYS));
  if (p.transmission) Object.assign(out.transmission, pick(p.transmission, TRANSMISSION_KEYS));
  if (p.watchdog) Object.assign(out.watchdog, pick(p.watchdog, Object.keys(WATCHDOG_RANGES)));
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
// A channel id as YouTube sends it (UC + 22 characters) or the control center's emulated one: no spaces around, no control characters.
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

// "Estelita y la playa" (#530): every value within its range, the density in steps of 0.25 like Laboratorio's.
export function beachErrors(beach: any): string[] {
  if (!beach || typeof beach !== "object" || Array.isArray(beach)) return ["beach: an object"];
  const errors: string[] = [];
  const [s0, s1] = BEACH_RANGES.estelitaEverySec;
  if (!isInt(beach.estelitaEverySec, BEACH_RANGES.estelitaEverySec)) errors.push(`beach.estelitaEverySec: whole seconds from ${s0} to ${s1}`);
  const [d0, d1] = BEACH_RANGES.lifeDensity;
  const d = beach.lifeDensity;
  if (typeof d !== "number" || !Number.isFinite(d) || d < d0 || d > d1 || !Number.isInteger(d * 4)) errors.push(`beach.lifeDensity: from ${d0} to ${d1}, in steps of 0.25`);
  const [p0, p1] = BEACH_RANGES.peopleMax;
  if (!isInt(beach.peopleMax, BEACH_RANGES.peopleMax)) errors.push(`beach.peopleMax: an integer from ${p0} to ${p1}`);
  if (!isBool(beach.friends)) errors.push("beach.friends: true or false");
  const [f0, f1] = BEACH_RANGES.friendPauseMin;
  if (!isInt(beach.friendPauseMin, BEACH_RANGES.friendPauseMin)) errors.push(`beach.friendPauseMin: whole minutes from ${f0} to ${f1}`);
  for (const key of Object.keys(beach)) if (!(BEACH_KEYS as readonly string[]).includes(key)) errors.push(`beach.${key}: not a setting`);
  return errors;
}

// What Al aire > YouTube sets (#597): the channel guard, the privacy of recreated broadcasts, the quota and the recovery.
function youtubeLiveErrors(yt: any): string[] {
  const errors: string[] = [];
  if (typeof yt.channelId !== "string" || (yt.channelId !== "" && !CHANNEL_ID.test(yt.channelId))) errors.push("youtube.channelId: empty, or a channel id (UC and 22 characters)");
  if (!BROADCAST_PRIVACIES.includes(yt.privacy)) errors.push(`youtube.privacy: ${BROADCAST_PRIVACIES.join(", ")}`);
  if (yt.quotaPerDay !== null && !isInt(yt.quotaPerDay, QUOTA_PER_DAY_RANGE)) errors.push(`youtube.quotaPerDay: null, or whole units from ${QUOTA_PER_DAY_RANGE[0]} to ${QUOTA_PER_DAY_RANGE[1]}`);
  for (const key of Object.keys(YOUTUBE_RECOVERY_RANGES) as (keyof typeof YOUTUBE_RECOVERY_RANGES)[]) {
    const [min, max] = YOUTUBE_RECOVERY_RANGES[key];
    if (!isInt(yt[key], YOUTUBE_RECOVERY_RANGES[key])) errors.push(`youtube.${key}: whole minutes from ${min} to ${max}`);
  }
  return errors;
}

// The transmission (#597): every value within its bounds, and 1080p30 only with its explicit confirmation.
export function transmissionErrors(t: any): string[] {
  if (!t || typeof t !== "object" || Array.isArray(t)) return ["transmission: an object"];
  const errors: string[] = [];
  if (!RESOLUTIONS.includes(t.resolution)) errors.push(`transmission.resolution: ${RESOLUTIONS.join(" or ")}`);
  if (!isBool(t.confirm1080)) errors.push("transmission.confirm1080: true or false");
  else if (t.resolution === "1080p30" && t.confirm1080 !== true) errors.push("transmission.confirm1080: 1080p30 needs its explicit confirmation");
  for (const key of Object.keys(TRANSMISSION_RANGES) as (keyof typeof TRANSMISSION_RANGES)[]) {
    const [min, max] = TRANSMISSION_RANGES[key];
    if (!isInt(t[key], TRANSMISSION_RANGES[key])) errors.push(`transmission.${key}: an integer from ${min} to ${max}`);
  }
  if (!(AUDIO_KBPS as readonly number[]).includes(t.audioKbps)) errors.push(`transmission.audioKbps: ${AUDIO_KBPS.join(", ")}`);
  if (!STREAM_KEYS.includes(t.streamKey)) errors.push(`transmission.streamKey: ${STREAM_KEYS.join(" or ")}`);
  for (const key of Object.keys(t)) if (!TRANSMISSION_KEYS.includes(key)) errors.push(`transmission.${key}: not a setting`);
  return errors;
}

// The YouTube client's live values (#597, controller/youtube.ts `live`) from the settings, in ms.
export function youtubeLive(s: Settings): YouTubeLive {
  const yt = s.youtube;
  return {
    quotaPerDay: yt.quotaPerDay,
    recoverAfterMs: yt.recoverAfterMin * 60_000,
    recoverCheckMs: yt.recoverCheckMin * 60_000,
    recoverIdleMaxMs: yt.recoverIdleMaxMin * 60_000,
    recreateMinIntervalMs: yt.recreateMinIntervalMin * 60_000,
    privacy: yt.privacy,
    channelId: yt.channelId,
    streamKey: s.transmission.streamKey,
  };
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
  if (!isInt(m.strikesToBlock, MODERATION_RANGES.strikesToBlock)) errors.push(`moderation.strikesToBlock: an integer from ${MODERATION_RANGES.strikesToBlock[0]} to ${MODERATION_RANGES.strikesToBlock[1]}`);
  if (!isInt(m.blockDays, MODERATION_RANGES.blockDays)) errors.push(`moderation.blockDays: whole days from ${MODERATION_RANGES.blockDays[0]} to ${MODERATION_RANGES.blockDays[1]} (YouTube API data rules)`);
  errors.push(...replyTextErrors(s.replies));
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
  const hours = s.youtube?.silentWarnHours;
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours < SILENT_WARN_HOURS[0] || hours > SILENT_WARN_HOURS[1]) {
    errors.push(`youtube.silentWarnHours: hours from ${SILENT_WARN_HOURS[0]} to ${SILENT_WARN_HOURS[1]}`);
  }
  if (!LIBRARY_SOURCES.includes(library.source)) errors.push(`library.source: ${LIBRARY_SOURCES.join(" or ")}`);
  if (!VOTE_MODES.includes(s.vote?.mode)) errors.push(`vote.mode: ${VOTE_MODES.join(" or ")}`);
  if (!(LIVELINESS as readonly string[]).includes(s.estelita?.liveliness)) errors.push(`estelita.liveliness: ${LIVELINESS.join(", ")}`);
  errors.push(...validateAnnouncements(s.announcements));
  // The autopilot plays a genre's own preset: only the enabled genres, never a style.
  errors.push(...sceneAutopilot.tableErrors(s.autopilot, sceneGenres.ORDER));
  errors.push(...rangeErrors("tuning", s.tuning, TUNING_RANGES));
  errors.push(...rangeErrors("mix", s.mix, MIX_RANGES));
  errors.push(...beachErrors(s.beach));
  errors.push(...holidayBannerErrors(s.holidayBanner));
  const yt = s.youtube || {};
  for (const key of Object.keys(YOUTUBE_RANGES) as (keyof typeof YOUTUBE_RANGES)[]) {
    const [min, max] = YOUTUBE_RANGES[key];
    if (!isInt(yt[key], YOUTUBE_RANGES[key])) errors.push(`youtube.${key}: ${key.endsWith("Units") ? "whole units" : "whole seconds"} from ${min} to ${max}`);
  }
  if (Number.isInteger(yt.marginUnits) && Number.isInteger(yt.messagesUnits) && yt.marginUnits + yt.messagesUnits > YOUTUBE_SPLIT_MAX) errors.push("youtube: the margin and the messages' share add up to 10,000 units at most");
  errors.push(...youtubeLiveErrors(yt));
  errors.push(...transmissionErrors(s.transmission));
  const wd = s.watchdog || {};
  for (const key of Object.keys(WATCHDOG_RANGES) as (keyof typeof WATCHDOG_RANGES)[]) {
    const [min, max] = WATCHDOG_RANGES[key];
    if (!isInt(wd[key], WATCHDOG_RANGES[key])) errors.push(`watchdog.${key}: whole ${key.endsWith("Sec") ? "seconds" : "minutes"} from ${min} to ${max}`);
  }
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

// The daily job: drops every author and channel blocked (or last renewed) more than moderation.blockDays ago (never
// more than BLOCK_DAYS). Pure.
export function expireBlocked(settings: Settings, now: number): Settings {
  const out = stampBlocked(settings, now);
  const m = out.moderation;
  const days = Math.min(Number.isInteger(m.blockDays) && m.blockDays > 0 ? m.blockDays : BLOCK_DAYS, BLOCK_DAYS);
  m.blockedAuthors = m.blockedAuthors.filter((name) => now - m.blockedSince[nameKey(name)] <= days * DAY_MS);
  m.blockedChannels = m.blockedChannels.filter((id) => now - m.blockedChannelsSince[channelKey(id)] <= days * DAY_MS);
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

// The defaults an admin can restore in Administración (#527): DEFAULTS, the one source, with the target's own (the
// home target's infra rates are 0), without what no card edits back to a factory value (the engine chosen in
// development, the months' real infra figures, moderation's dates). Shown next to each changed setting and filled by
// "Valores de fábrica"; it carries only the code's defaults, no secret and no YouTube user data.
export type FactoryDefaults = Omit<Settings, "engine" | "moderation" | "infra"> & {
  moderation: Omit<Settings["moderation"], "blockedSince" | "blockedChannelsSince">;
  infra: { rates: Settings["infra"]["rates"] };
};
export function factoryDefaults(target: Target = "vm"): FactoryDefaults {
  const { engine: _engine, moderation, infra, ...rest } = clone(DEFAULTS);
  const { blockedSince: _since, blockedChannelsSince: _channelsSince, ...lists } = moderation;
  return { ...rest, moderation: lists, infra: { rates: target === "home" ? { ...ZERO_RATES } : infra.rates } };
}

const sameRates = (a: Settings["infra"]["rates"], b: Settings["infra"]["rates"]) =>
  (Object.keys(ZERO_RATES) as (keyof Settings["infra"]["rates"])[]).every((k) => a[k] === b[k]);

// ---- the store -----------------------------------------------------------------------------------------

// A check of the machine a change needs beyond the document's own validation (#597: a chosen stream key that is not
// loaded here): the reason in the admin's words, or null. Nothing changes when it answers a reason.
export type SettingsCheck = (next: Settings, before: Settings) => string | null;
export type SettingsStoreOptions = { file?: string; defaults?: SettingsPatch; target?: Target; log?: (line: string) => void; now?: () => number; check?: SettingsCheck };
// The records' database (#597): the station's row of station_settings, and the old settings.json imported once.
export type SettingsOpenOptions = Omit<SettingsStoreOptions, "file"> & { db: Db; station: string; legacyFile?: string };
export type WriteOptions = { rev?: number; by?: string };
// A change to the settings, or one worked out from the document it is applied over.
export type PatchOf = SettingsPatch | ((current: Settings) => SettingsPatch);

// What a stale or missing settings revision answers (#597), in the admin's words.
export const STALE_SETTINGS = "Otro administrador guardó cambios. Recargá la página.";

// A save that carries a revision the row has moved past: refused, nothing changed (#597, the API's 409).
export class StaleRevision extends Error {
  readonly rev: number;
  constructor(rev: number) {
    super("settings: stale revision");
    this.name = "StaleRevision";
    this.rev = rev;
  }
}

// Settings from before backups were capped at 29 copies: more is brought down to 29.
function olderStorage<T extends SettingsPatch | undefined>(patch: T): T {
  const kept = patch?.storage?.backupsKept;
  const max = STORAGE_RANGES.backupsKept[1];
  return typeof kept === "number" && kept > max ? { ...patch, storage: { ...patch!.storage, backupsKept: max } } : patch;
}

type Loaded = { settings: Settings; shortened: ShortenedText[]; changed: boolean };

// A saved document (the old file, or the database's row) brought up to today: an older one still loads, its retired
// keys left behind and the defaults filling in. null when it is not valid (the reasons logged).
function loadSaved(raw: unknown, defaults: Settings, options: { target?: Target; now: () => number; log?: (line: string) => void; source: string }): Loaded | null {
  const saved = olderStorage(raw as SettingsPatch & { screenMessages?: unknown; replies?: unknown });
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
  // A list saved before the vote panel's moments and the band's order (#515) gets their defaults (the merge
  // above already filled them in; what the saved file lacked is what gets saved).
  const panel = { value: howto.value, added: withPanel((saved as any)?.screenMessages).added };
  merged.screenMessages = panel.value;
  // A Piloto automático table that no longer fits the catalog (a genre taken out since) goes back to the
  // default rather than losing the whole file (#529).
  const pilotReset = sceneAutopilot.tableErrors(merged.autopilot, sceneGenres.ORDER).length > 0;
  if (pilotReset) merged.autopilot = clone(AUTOPILOT_DEFAULTS);
  // A holiday banner that no longer passes (an artist added to the catalog since) goes back to off the same way (#691).
  const bannerReset = holidayBannerErrors(merged.holidayBanner).length > 0;
  if (bannerReset) merged.holidayBanner = holidayBannerDefaults();
  // A reply still holding its default from before #562 (an order: "Para la próxima: escribí …") gets today's.
  const replies = withCurrentReplies(merged.replies);
  merged.replies = replies.value;
  // A reply text the radio no longer writes (#631: `sheltered`) was left out by the merge: the file loses it.
  const retiredKeys = retiredReplies((saved as any)?.replies);
  const check = validateSettings(stampBlocked(merged, options.now()));
  if (!check.ok) {
    options.log?.(`settings: ${options.source} ignored (${check.errors.join("; ")})`);
    return null;
  }
  const log = options.log;
  // Authors saved without a date start their days now, and keep that date across restarts.
  const dated = (x: Settings) => JSON.stringify([x.moderation.blockedSince, x.moderation.blockedChannelsSince]);
  if (reset) log?.("settings: home target, default VM rates reset to 0");
  if (short.shortened.length) log?.(`settings: ${short.shortened.length} screen message text(s) shortened to ${SCREEN_LIMITS.textMax} characters`);
  if (retired.dropped.length) log?.(`settings: screen message(s) dropped: ${retired.dropped.join(", ")}`);
  if (built.added.length) log?.(`settings: screen message(s) added: ${built.added.join(", ")}`);
  if (howto.replaced) log?.(`settings: ${howto.replaced} how-to text(s) moved to the new default`);
  if (panel.added.length) log?.(`settings: screen messages' ${panel.added.join(" and ")} added from the defaults`);
  if (replies.replaced.length) log?.(`settings: reply text(s) moved to the new default: ${replies.replaced.join(", ")}`);
  if (retiredKeys.length) log?.(`settings: retired reply text dropped: ${retiredKeys.join(", ")}`);
  if (pilotReset) log?.("settings: the autopilot table no longer fit the catalog, back to its default");
  if (bannerReset) log?.("settings: the saved holiday banner is no longer valid, back to off");
  const changed = Boolean(pilotReset || bannerReset || replies.replaced.length || retiredKeys.length || reset || short.shortened.length || retired.dropped.length || built.added.length || howto.replaced || panel.added.length || dated(check.settings) !== dated(merged));
  return { settings: check.settings, shortened: short.shortened, changed };
}

function readFile(file: string, defaults: Settings, options: { target?: Target; now: () => number; log?: (line: string) => void }): Loaded | null {
  if (!fs.existsSync(file)) return null;
  try {
    return loadSaved(JSON.parse(fs.readFileSync(file, "utf8")), defaults, { ...options, source: file });
  } catch (err) {
    options.log?.(`settings: ${file} ignored (${(err as Error).message})`);
    return null;
  }
}

export class SettingsStore extends EventEmitter {
  #file: string | undefined;
  #current: Settings;
  #now: () => number;
  #shortened: ShortenedText[] = [];
  #log: ((line: string) => void) | undefined;
  #check: SettingsCheck | undefined;
  #defaults: Settings;
  // The row's revision (station_settings.version, `rev` in the API): 1 for a store with no database.
  #rev = 1;
  #repo: SettingsRepo | null = null;
  // The database writes, one after another in the order the changes were made.
  #queue: Promise<unknown> = Promise.resolve();
  // Writes queued and not finished yet, and how many times the document was read again from the row (#598): a write
  // made over an older document than the one in memory never goes out.
  #pending = 0;
  #epoch = 0;
  // Where it runs: its factory defaults are the target's (factoryDefaults).
  readonly target: Target;

  // A store over a file (the tests, and controller.ts's in-memory default with no file); the radio opens its
  // settings from the records' database with SettingsStore.open.
  constructor(options: SettingsStoreOptions = {}) {
    super();
    this.target = options.target || "vm";
    this.#file = options.file;
    this.#now = options.now || Date.now;
    this.#log = options.log;
    this.#check = options.check;
    this.#defaults = stampBlocked(mergeSettings(DEFAULTS, options.defaults), this.#now());
    this.#current = this.#defaults;
    if (this.#file) {
      const loaded = readFile(this.#file, this.#defaults, { target: options.target, now: this.#now, log: options.log });
      if (loaded) {
        this.#current = loaded.settings;
        this.#shortened = loaded.shortened;
        if (loaded.changed) this.#save();
      }
    }
  }

  // The station's settings from station_settings (#597). With no row yet, the old settings.json (when there is one)
  // is loaded the way it always was and written once as the station's row by "system", else the defaults; the file is
  // left on disk and never read again after that.
  static async open(options: SettingsOpenOptions): Promise<SettingsStore> {
    const store = new SettingsStore({ defaults: options.defaults, target: options.target, log: options.log, now: options.now, check: options.check });
    const repo = new SettingsRepo(options.db, options.station);
    store.#repo = repo;
    let row = await repo.read();
    if (!row) {
      const loaded = options.legacyFile ? readFile(options.legacyFile, store.#defaults, { target: options.target, now: store.#now, log: options.log }) : null;
      if (loaded) store.#shortened = loaded.shortened;
      const inserted = await repo.insertIfEmpty(loaded ? loaded.settings : store.#defaults, "system", store.#now());
      if (inserted) options.log?.(loaded ? "settings: settings.json imported into the database" : "settings: the defaults written to the database");
      row = await repo.read();
      if (!row) throw new Error("settings: the station's row could not be read back");
    }
    store.#apply(row.data, row.version, false);
    return store;
  }

  // A row's document in memory: brought up to today and written back when loading changed it.
  #apply(data: unknown, version: number, announce: boolean): void {
    const loaded = loadSaved(data, this.#defaults, { target: this.target, now: this.#now, log: this.#log, source: "the database's settings" });
    this.#rev = version;
    if (!loaded) return;
    this.#current = loaded.settings;
    if (loaded.changed && this.#repo) this.#persist("system");
    if (announce) this.emit("change", this.get());
  }

  get(): Settings {
    return clone(this.#current);
  }

  // The row's revision: every settings answer carries it, and an admin's save sends it back.
  rev(): number {
    return this.#rev;
  }

  // What loading changed on its own, for the settings audit (controller/control.ts writes it once storage is open).
  loadAudit(): { actor: string; action: string; target: string; details: ShortenedText }[] {
    return this.#shortened.map((details) => ({ actor: "system", action: "settings.shorten", target: "screenMessages", details: { ...details } }));
  }

  // Throws with every reason when the result would be invalid, and StaleRevision when `rev` is given and is not the
  // current one; nothing changes then. Applies in memory at once (the radio reads it synchronously) and queues the
  // database write; `save` waits for it.
  //
  // `patch` may be a function of the current document: the radio's own changes to a list (an automatic block) are
  // worked out again when they are applied over a document another process saved meanwhile.
  update(patch: PatchOf, options: WriteOptions = {}): Settings {
    return this.#change(patch, options, true);
  }

  #change(patch: PatchOf, options: WriteOptions, again: boolean): Settings {
    if (options.rev !== undefined && options.rev !== this.#rev) throw new StaleRevision(this.#rev);
    const merged = mergeSettings(this.#current, typeof patch === "function" ? patch(this.get()) : patch);
    const check = validateSettings(stampBlocked(merged, this.#now()));
    if (!check.ok) throw new RangeError(check.errors.join("; "));
    const problem = this.#check?.(check.settings, this.#current);
    if (problem) throw new RangeError(problem);
    this.#current = check.settings;
    const by = options.by || "system";
    // Only the radio's own changes get a second try over what another process saved (#598): an admin's is refused.
    this.#last = this.#persist(by, by === "system" && again ? patch : undefined);
    this.emit("change", this.get());
    return this.get();
  }

  #last: Promise<void> = Promise.resolve();

  // An admin's save: update, then wait until the database holds it. When the database refuses it, memory goes back to
  // what the database holds and the error is thrown.
  async save(patch: PatchOf, options: WriteOptions = {}): Promise<Settings> {
    const out = this.update(patch, options);
    await this.#last;
    return out;
  }

  // Waits for every queued database write (the tests, and a clean stop), a second try included.
  async flush(): Promise<void> {
    let seen: Promise<unknown> | null = null;
    while (seen !== this.#queue) {
      seen = this.#queue;
      await seen.catch(() => {});
    }
  }

  // The row read again, after the writes already queued (#598: the admin and the station both write it). A newer
  // revision replaces what is in memory and is announced like any change; true when it did. With a write queued
  // meanwhile it leaves the row to that write, which finds out by itself. Rejects when the database cannot be read.
  refresh(): Promise<boolean> {
    if (!this.#repo) return Promise.resolve(false);
    const repo = this.#repo;
    const read = this.#queue.catch(() => {}).then(async () => {
      const row = await repo.read();
      if (!row || this.#pending > 0 || row.version === this.#rev) return false;
      this.#epoch++;
      this.#apply(row.data, row.version, true);
      return true;
    });
    this.#queue = read;
    read.catch(() => {});
    return read;
  }

  #persist(by: string, again?: PatchOf): Promise<void> {
    if (!this.#repo) {
      this.#save();
      this.#rev++;
      return Promise.resolve();
    }
    const repo = this.#repo;
    const data = clone(this.#current);
    const expected = this.#rev;
    const epoch = this.#epoch;
    this.#rev++;
    this.#pending++;
    const write = this.#queue.catch(() => {}).then(async () => {
      try {
        // Once the document was read again, a write made over the older one would put the old values back.
        if (epoch === this.#epoch) {
          const version = await repo.write(data, expected, by, this.#now());
          if (version !== null) return;
          // Another process saved this station's settings: what the database holds wins.
          this.#log?.("settings: the database moved on; reloaded");
          await this.#reload();
        }
        if (again === undefined) throw new StaleRevision(this.#rev);
        // The radio's own change is applied once more, over what the database holds; its write is queued after this one.
        this.#change(again, { by }, false);
      } catch (err) {
        if (!(err instanceof StaleRevision)) {
          this.#log?.(`settings: database write failed (${(err as Error)?.name || "Error"})`);
          await this.#reload().catch(() => {});
        }
        throw err;
      } finally {
        this.#pending--;
      }
    });
    this.#queue = write;
    write.catch(() => {});
    return write;
  }

  async #reload(): Promise<void> {
    const row = await this.#repo!.read();
    if (!row) return;
    this.#epoch++;
    this.#apply(row.data, row.version, true);
  }

  #save(): void {
    if (!this.#file) return;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const tmp = `${this.#file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.#current, null, 2)}\n`);
    fs.renameSync(tmp, this.#file);
  }
}
