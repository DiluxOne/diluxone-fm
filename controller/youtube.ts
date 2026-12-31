// The YouTube live chat (docs/SPEC.md 4.4): reads the active broadcast's chat and posts the bot's replies with
// the YouTube Data API v3. OAuth refresh token → access token; liveBroadcasts.list finds the liveChatId (cached in
// the data directory, looked up again only when the chat ends); liveChatMessages.insert replies.
//
// The chat id (issue #395): the live video's videos.list liveStreamingDetails.activeLiveChatId, the chat viewers
// write in; the broadcast's snippet.liveChatId only when the video has none (on 2026-12-06 it named a chat nobody
// wrote in). The cached id is checked against the video's active one at start and every chatCheckMs (3 h, one
// videos.list call on a timer of its own, so it runs while the stream is open too) and replaced when they differ.
// A silence watchdog on the same timer: live, with viewers, and nothing received for silentWarnMs (2 h by default,
// settings.youtube.silentWarnHours, read on every check), it
// re-resolves the chat id once (until a message arrives) and warns, counts only, in the log and status().chatWarning.
//
// Reading: liveChatMessages.streamList, the server-streaming gRPC call YouTube recommends for live chat
// (controller/stream_list.proto from the official guide). The connection stays open while YouTube pushes new
// messages; when it closes, it resumes from the last nextPageToken. If the stream keeps failing, or its spend
// would eat the day's reply reserve, liveChatMessages.list polling (following nextPageToken, honoring
// pollingIntervalMillis, paced by the budget) takes over for a while.
//
// Quota (docs/SPEC.md 4.4, issue #357), counted as Google charges it: liveBroadcasts.list 1, videos.list 1, liveChatMessages.list
// 5, insert 20, each streamList connection 5 plus 5 for each response it pushes, a call refused with 401 charged
// too (and its retry again), a quotaExceeded answer not charged. Out of 10,000 a day by default, reset at
// midnight in Los Angeles. The replies still possible before the reset (one a pass, up to the day's cap, issue #513)
// are reserved first; the stream is used while it fits after them, and polling is paced so the rest of the day's
// list calls fit.
//
// The day's shares (issue #513, Administración > Chat): a margin (1,000 units) nobody spends, the messages' share
// (3,000 units) only the replies spend, and reading (every other call) the rest. Reading never spends the messages'
// share or the margin, and the replies never spend reading's share or the margin: reading at its limit slows down
// (and stops until the reset when it is spent), the replies at theirs stop while reading goes on. Reading paces from
// the settings by how the chat is (an open vote with recent messages 20 s, a quiet chat 90 s, 0 viewers 5 min, never
// faster than YouTube's pollingIntervalMillis), and once the stream has run long enough to be measured, it reads with
// whichever of the stream and the list costs less at that pace, measured on the units the stream really spent.
//
// The broadcast recovery (issue #412): on 2026-12-10 YouTube ended the broadcast while fm-stream kept pushing to the
// same key, and nothing made a new one. While the client waits for a broadcast (recoverAfterMs after the wait began,
// then every recoverCheckMs, backing off while there is nothing to do), the check timer looks at the live key's
// stream (liveStreams.list): when it is pushing and the channel has an ended broadcast, a new one is created from it
// (title, description, category, privacy and settings, auto-start on, auto-stop off), bound to that stream, and, if
// auto-start has not fired after autoStartWaitMs, the stream is reconnected through restartStream (the music
// watchdog's trigger file; the client never signals fm-stream). At most one an hour (recreateMinIntervalMs), kept in
// the cache file; never bound to the test key's stream. Every creation and refusal is a `high` security event, with
// ids only; the keys, the title and the description never reach a log, an event, the status or the cache.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import { BOT_NAME, REPLY_MAX, type ChatMessage, type ChatSink, type ChatSource, hasBotPrefix, withBotPrefix } from "./chat.ts";
import { REPLIES_PER_DAY } from "./reply.ts";

// Google's cost per call. streamResponse: what each response a streamList connection pushes is charged (the same
// as a list page); the one place to correct if Google documents another figure.
// The broadcast recovery's (issue #412): liveStreams.list 1, liveBroadcasts.insert, bind and videos.update 50 each
// (transition 50 too, though the recovery does not call it).
export const COSTS = { broadcasts: 1, videos: 1, list: 5, insert: 20, stream: 5, streamResponse: 5, liveStreams: 1, broadcastInsert: 50, bind: 50, videoUpdate: 50, transition: 50 } as const;
// The stream's spend rate is measured over at least this long, so its first page does not look like a flood.
const STREAM_RATE_MIN_MS = 10 * 60_000;
export const QUOTA_PER_DAY = 10_000;
// A pass's length when the controller gives none (the settings' blocks.passMinutes, 5 by default): the bot replies
// at most once a pass, so the reply reserve counts the passes left until the reset (issue #513).
export const PASS_MS = 5 * 60_000;
// The day's shares (issue #513): the margin nobody spends and the replies' share, in units; reading gets the rest.
export type QuotaShares = { marginUnits: number; messagesUnits: number };
export const QUOTA_SHARES: QuotaShares = Object.freeze({ marginUnits: 1_000, messagesUnits: 3_000 });
// How often reading looks at the chat by how it is (issue #513): an open vote with recent messages (the vote is always
// open: waves and Estelita each pass, the music most of the block), a quiet chat, nobody watching.
export type ChatPaces = { activeMs: number; quietMs: number; emptyMs: number };
export const CHAT_PACES: ChatPaces = Object.freeze({ activeMs: 20_000, quietMs: 90_000, emptyMs: 300_000 });
export type ChatPace = "active" | "quiet" | "empty";
const API_BASE = "https://www.googleapis.com/youtube/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GRPC_TARGET = "youtube.googleapis.com:443";
const PROTO = path.join(import.meta.dirname, "stream_list.proto");
const DAY_MS = 86_400_000;
const CACHE_MAX_MS = 30 * DAY_MS;
const SAVE_EVERY_MS = 30_000; // the day's count is written at most this often (and on stop)

export type YouTubeState = "starting" | "waiting-broadcast" | "live" | "quota-exhausted" | "auth-error" | "error" | "stopped";
export type YouTubeStatus = {
  state: YouTubeState;
  transport: "stream" | "list"; // how it is reading right now
  reading: ChatReading; // how it is reading, how often and why, for Administración > Inicio (issue #513)
  liveChatId: string | null;
  // resetAt: the next midnight in Los Angeles (ms); exhaustedUntil: while YouTube refuses for quota, when to resume.
  quota: QuotaSnapshot;
  nextPollAt: number | null;
  lastError: string | null;
  received: number;
  replies: number;
  chatWarning: ChatWarning | null; // a long silence with viewers (issue #395); null otherwise
  broadcastRecovery: BroadcastRecovery | null; // the last broadcast recreated or refused (issue #412); null otherwise
};

// How the chat is read (issue #513), counts and enums only: on the stream (everyMs null), or by list every everyMs
// (the last delay the budget, the pace or YouTube's interval chose; null before the first list call), and why: the
// stream did not fit reading's share, it kept failing, the list costs less at this pace, or FM_YOUTUBE_TRANSPORT=list.
// pace: how the chat is (recent messages, quiet, nobody watching), which sets the list's pace.
export type ChatReading = { transport: "stream" | "list"; everyMs: number | null; reason: "quota" | "stream-failing" | "cheaper" | "configured" | null; pace: ChatPace };

// The day's spend by share (issue #513), for Administración > Inicio: units only.
export type QuotaSplit = { margin: number; messages: { limit: number; used: number }; reading: { limit: number; used: number } };
export type QuotaSnapshot = { day: string; used: number; perDay: number; resetAt: number; exhaustedUntil: number | null; shares: QuotaSplit };

// Ids only: never a stream key, a title or a description.
export type BroadcastRecovery = { at: number; outcome: "created" | "refused" | "failed"; previousId: string; newId: string | null; restarted: boolean };
// What the client records as a security event (controller/store/events.ts recordSecurityEvent).
export type RecoveryEvent = { type: "broadcast_recreated" | "broadcast_recreate_refused" | "broadcast_channel_refused"; severity: "high"; details: Record<string, unknown> };

// Counts only: never chat text, authors or viewers' channels.
export type ChatWarning = { at: number; silentMinutes: number; viewers: number; replaced: boolean };

const SILENT_WARN_MS = 2 * 3600_000; // the default silence before a warning (settings.youtube.silentWarnHours)
// A reading call refused before it is made: reading's share of the day is spent (issue #513).
const READING_SPENT = "readingShareSpent";
const READING_RECHECK_MS = 60_000; // how often a chat that spent reading's share looks at the share again
const WATCHDOG_MS = 15 * 60_000; // how often the silence watchdog looks (no API call unless it acts)
const RECOVER_IDLE_MAX_MS = 30 * 60_000; // the recovery's checks back off up to this while there is nothing to do

// What Administración > Al aire > YouTube sets (#597), read at every check: the recovery's times, the privacy of a
// recreated broadcast ("copy" keeps the previous one's) and the channel a broadcast must belong to ("" for any).
export type BroadcastPrivacy = "copy" | "public" | "unlisted" | "private";
export type YouTubeLive = { quotaPerDay?: number | null; recoverAfterMs?: number; recoverCheckMs?: number; recoverIdleMaxMs?: number; recreateMinIntervalMs?: number; privacy?: BroadcastPrivacy; channelId?: string; streamKey?: "live" | "test" };

export type YouTubeOptions = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  apiBase?: string; // FM_YOUTUBE_API_BASE
  tokenUrl?: string; // FM_YOUTUBE_TOKEN_URL
  transport?: "stream" | "list"; // FM_YOUTUBE_TRANSPORT: streamList (default), or list polling only
  grpcTarget?: string; // FM_YOUTUBE_GRPC_TARGET
  grpcInsecure?: boolean; // plaintext gRPC, only for the fake YouTube in tests
  cacheFile?: string; // where the liveChatId is kept across restarts (FM_DATA_DIR/youtube-chat.json)
  quotaPerDay?: number; // YT_QUOTA_PER_DAY, when Google grants more
  replyReserve?: number | (() => number); // replies a day to keep quota for (the control center's repliesPerDay)
  passMs?: number | (() => number); // a pass's length (the settings' passMinutes): at most one reply each (#513)
  quotaShares?: QuotaShares | (() => QuotaShares); // the margin and the messages' share (the settings' youtube, #513)
  paces?: ChatPaces | (() => ChatPaces); // reading's pace by how the chat is (the settings' youtube, #513)
  backoffMs?: number;
  maxBackoffMs?: number;
  idlePollMs?: number; // the first wait before looking for a broadcast again when none is live; it doubles
  idleMaxMs?: number; // up to this
  streamRetryMs?: number; // after the stream fails 3 times in a row, list polling for this long
  streamRecheckMs?: number; // after the stream did not fit the quota, list polling this long before it is checked again
  resetMarginMs?: number; // after quotaExceeded, how long past Google's reset to resume
  pageSize?: number; // maxResults, 200 to 2000
  chatCheckMs?: number; // how often the chat id is checked against the video's active one (videos.list, 1 unit)
  silentWarnMs?: number | (() => number); // live with viewers and nothing received this long: re-resolve the chat id once and warn (a function: read on every check, #531)
  // The broadcast recovery (issue #412). Without a live key (or with the test key equal to it) it never runs.
  streamKey?: string; // YT_STREAM_KEY: the stream a new broadcast is bound to (compared in memory, never logged)
  testStreamKey?: string; // YT_TEST_STREAM_KEY: never bound
  restartStream?: () => void; // reconnects fm-stream when auto-start does not fire (the browser-restart trigger file)
  recordSecurityEvent?: (event: RecoveryEvent) => void;
  recoverAfterMs?: number; // how long the wait for a broadcast lasts before the recovery looks
  recoverCheckMs?: number; // how often it looks then (backing off to 30 min while there is nothing to do)
  autoStartWaitMs?: number; // after the bind, how long auto-start has before the stream is reconnected
  recreateMinIntervalMs?: number; // at most one broadcast created this often
  recoverIdleMaxMs?: number; // the ceiling of the recovery's backoff while there is nothing to do
  live?: () => YouTubeLive; // the admin's values (#597), read at every check; each one missing falls back to the option above
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown; // the client's timers, setTimeout unless a test drives them
  clearTimer?: (timer: unknown) => void; // clearTimeout unless a test drives them
  log?: (line: string) => void;
};

// ---- quota -----------------------------------------------------------------------------------------------

const PACIFIC = "America/Los_Angeles";

export function pacificDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

export function msUntilPacificMidnight(ms: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
  const elapsed = (Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000 + (ms % 1000);
  return DAY_MS - elapsed;
}

// The day's count as kept in the cache file across restarts.
// messagesUsed: what the replies spent (issue #513); a count saved before it takes the replies × an insert.
export type QuotaState = { day: string; used: number; replies: number; messagesUsed?: number; exhaustedUntil: number | null };

// A share as given, or its default when it is not a whole number of units from 0 up.
const units = (v: unknown, fallback: number) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fallback);

export class QuotaBudget {
  #perDayOf: () => number;
  // The day's units, read on every use: the quota an admin saved applies at once (#597).
  get #perDay(): number {
    const v = this.#perDayOf();
    return Number.isFinite(v) && v > 0 ? v : QUOTA_PER_DAY;
  }
  #now: () => number;
  #day = "";
  #used = 0;
  #replies = 0;
  #exhaustedUntil: number | null = null; // YouTube answered quotaExceeded: no calls until then
  #streamUsed = 0; // what the stream spent today, and since when
  #streamSince = 0;
  #messagesUsed = 0; // what the replies spent today (issue #513); reading is the rest of #used
  #streamActiveMs = 0; // how long the stream was open today, and since when it is open now (null: closed)
  #streamOpenAt: number | null = null;
  #shares: () => QuotaShares;

  constructor(perDay: number | (() => number) = QUOTA_PER_DAY, now: () => number = Date.now, shares: () => QuotaShares = () => QUOTA_SHARES) {
    this.#perDayOf = typeof perDay === "function" ? perDay : () => perDay;
    this.#now = now;
    this.#shares = shares;
  }

  // The day's split in units: the margin and the messages' share as set (never more than the day holds), reading the rest.
  limits(): { margin: number; messages: number; reading: number } {
    const given = this.#shares() || QUOTA_SHARES;
    const margin = Math.min(this.#perDay, units(given.marginUnits, QUOTA_SHARES.marginUnits));
    const messages = Math.min(this.#perDay - margin, units(given.messagesUnits, QUOTA_SHARES.messagesUnits));
    return { margin, messages, reading: this.#perDay - margin - messages };
  }

  // What reading may still spend today: never the messages' share or the margin.
  readingLeft(): number {
    this.#roll();
    return Math.max(0, this.limits().reading - (this.#used - this.#messagesUsed));
  }

  // What the replies may still spend today: never reading's share or the margin.
  messagesLeft(): number {
    this.#roll();
    const left = Math.min(this.limits().messages - this.#messagesUsed, this.remaining() - this.limits().margin);
    return Math.max(0, left);
  }

  // The posts the messages' share still pays for today, and in a whole day (#518: the bot's daily room).
  posts(): { left: number; perDay: number } {
    return { left: Math.floor(this.messagesLeft() / COSTS.insert), perDay: Math.floor(this.limits().messages / COSTS.insert) };
  }

  // Whether one more reply fits the messages' share.
  canReply(): boolean {
    return this.messagesLeft() >= COSTS.insert;
  }

  #roll() {
    const day = pacificDay(this.#now());
    if (day !== this.#day) {
      this.#day = day;
      this.#used = 0;
      this.#replies = 0;
      this.#streamUsed = 0;
      this.#streamSince = 0;
      this.#messagesUsed = 0;
      this.#streamActiveMs = 0;
      if (this.#streamOpenAt !== null) this.#streamOpenAt = this.#now();
    }
    if (this.#exhaustedUntil !== null && this.#now() >= this.#exhaustedUntil) this.#exhaustedUntil = null;
  }

  // YouTube answered quotaExceeded: the day is over for the radio until `until`.
  exhaust(until: number): void {
    this.#roll();
    this.#exhaustedUntil = until;
  }

  exhaustedUntil(): number | null {
    this.#roll();
    return this.#exhaustedUntil;
  }

  // share: whose units these are; a reply's insert is the messages' (refused or not), anything else reading's.
  spend(units: number, reply = false, stream = false, share: "reading" | "messages" = reply ? "messages" : "reading"): void {
    this.#roll();
    this.#used += units;
    if (share === "messages") this.#messagesUsed += units;
    if (reply) this.#replies++;
    if (stream) {
      if (!this.#streamSince) this.#streamSince = this.#now();
      this.#streamUsed += units;
    }
  }

  // The units kept for the replies that can still happen before Google's reset (issue #513): at most one a pass,
  // so the passes left until the reset (a partial one counts), never more than the cap less the replies sent today.
  replyReserveUnits(replyReserve: number, passMs: number = PASS_MS): number {
    this.#roll();
    const capLeft = Math.max(0, replyReserve - this.#replies);
    const pass = Number.isFinite(passMs) && passMs > 0 ? passMs : PASS_MS;
    const passesLeft = Math.ceil(msUntilPacificMidnight(this.#now()) / pass);
    return Math.min(capLeft, passesLeft) * COSTS.insert;
  }

  // What reading may spend until the reset: its share's rest, and never what the margin and the replies still
  // possible (up to the messages' share) need, so a count restored from before the split stays safe too.
  readingFree(replyReserve: number, passMs: number = PASS_MS): number {
    this.#roll();
    const replies = Math.min(Math.max(0, this.limits().messages - this.#messagesUsed), this.replyReserveUnits(replyReserve, passMs));
    return Math.max(0, Math.min(this.readingLeft(), this.remaining() - this.limits().margin - replies));
  }

  // The stream's open time, so its cost is measured on the time it really ran (issue #513).
  streamOpened(): void {
    this.#roll();
    if (this.#streamOpenAt === null) this.#streamOpenAt = this.#now();
  }

  streamClosed(): void {
    this.#roll();
    if (this.#streamOpenAt === null) return;
    this.#streamActiveMs += Math.max(0, this.#now() - this.#streamOpenAt);
    this.#streamOpenAt = null;
  }

  // Whether the stream costs no more than a list call every paceMs, on what it really spent while open today. Until it
  // has run STREAM_RATE_MIN_MS it is not measured yet, and counts as the cheaper.
  streamCheaper(paceMs: number): boolean {
    this.#roll();
    const active = this.#streamActiveMs + (this.#streamOpenAt === null ? 0 : Math.max(0, this.#now() - this.#streamOpenAt));
    if (active < STREAM_RATE_MIN_MS || !(paceMs > 0)) return true;
    return this.#streamUsed / active <= COSTS.list / paceMs;
  }

  // Whether the stream, at the rate it spent today, still fits reading's share until the reset.
  streamFits(replyReserve: number, passMs: number = PASS_MS): boolean {
    this.#roll();
    const free = this.readingFree(replyReserve, passMs);
    if (free < COSTS.stream + COSTS.streamResponse) return false;
    if (!this.#streamSince) return true;
    const elapsed = Math.max(STREAM_RATE_MIN_MS, this.#now() - this.#streamSince);
    return (this.#streamUsed / elapsed) * msUntilPacificMidnight(this.#now()) <= free;
  }

  // Whether one more list call fits in reading's share, after the margin and the replies still possible (the close's
  // read, #587, is a reading call like any other, #513).
  listFits(replyReserve: number, passMs: number = PASS_MS): boolean {
    return this.readingFree(replyReserve, passMs) >= COSTS.list;
  }

  remaining(): number {
    this.#roll();
    return Math.max(0, this.#perDay - this.#used);
  }

  snapshot(): QuotaSnapshot {
    this.#roll();
    const now = this.#now();
    const limits = this.limits();
    const shares = { margin: limits.margin, messages: { limit: limits.messages, used: this.#messagesUsed }, reading: { limit: limits.reading, used: this.#used - this.#messagesUsed } };
    return { day: this.#day, used: this.#used, perDay: this.#perDay, resetAt: now + msUntilPacificMidnight(now), exhaustedUntil: this.#exhaustedUntil, shares };
  }

  state(): QuotaState {
    this.#roll();
    return { day: this.#day, used: this.#used, replies: this.#replies, messagesUsed: this.#messagesUsed, exhaustedUntil: this.#exhaustedUntil };
  }

  // A count saved by an earlier run: it goes on only on the same Pacific day.
  restore(saved: Partial<QuotaState> | null | undefined): void {
    this.#roll();
    if (!saved || saved.day !== this.#day) return;
    const used = Number(saved.used);
    const replies = Number(saved.replies);
    if (Number.isFinite(used) && used > this.#used) this.#used = used;
    if (Number.isFinite(replies) && replies > this.#replies) this.#replies = replies;
    // The replies' units: as saved, or (a count from before the split) the replies × an insert; never more than the day's.
    const messages = saved.messagesUsed != null && Number.isFinite(Number(saved.messagesUsed)) ? Number(saved.messagesUsed) : this.#replies * COSTS.insert;
    if (messages > this.#messagesUsed) this.#messagesUsed = Math.min(messages, this.#used);
    const until = Number(saved.exhaustedUntil);
    if (saved.exhaustedUntil != null && Number.isFinite(until) && until > this.#now()) this.#exhaustedUntil = until;
  }

  // How long to wait before the next list call: never faster than YouTube asks or the chat's pace, and within
  // reading's share. The chat's pace holds while reading has units to spare over the rest of the day at the quiet
  // pace (quietMs, issue #513): a vote's burst spends that spare, a quiet chat keeps it, nobody watching adds to it.
  // Without the spare (or with no quiet pace) the day's remaining list calls are spread until the reset.
  pollDelay(pollingIntervalMs: number, replyReserve: number, passMs: number = PASS_MS, paceMs = 0, quietMs = 0): number {
    const forLists = this.readingFree(replyReserve, passMs);
    const untilReset = msUntilPacificMidnight(this.#now());
    const calls = Math.floor(forLists / COSTS.list);
    if (calls < 1) return untilReset;
    const pace = Math.max(pollingIntervalMs, paceMs > 0 ? paceMs : 0);
    if (quietMs > 0 && forLists - COSTS.list >= Math.ceil(untilReset / quietMs) * COSTS.list) return pace;
    return Math.max(pace, Math.ceil(untilReset / calls));
  }
}

// ---- the chat --------------------------------------------------------------------------------------------

export type ResolvedOptions = Required<Omit<YouTubeOptions, "replyReserve" | "silentWarnMs" | "passMs" | "quotaShares" | "paces" | "cacheFile">> & { replyReserve: () => number; silentWarnMs: () => number; passMs: () => number; quotaShares: () => QuotaShares; paces: () => ChatPaces; cacheFile: string | null };

class ApiError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string, message: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

// The gRPC client for liveChatMessages.streamList, loaded once and only when the stream is used.
let streamService: any = null;
function streamClient(target: string, insecure: boolean): any {
  if (!streamService) {
    const definition = protoLoader.loadSync(PROTO, { keepCase: false, longs: String, enums: String, defaults: false, oneofs: true });
    streamService = (grpc.loadPackageDefinition(definition) as any).youtube.api.v3.V3DataLiveChatMessageService;
  }
  return new streamService(target, insecure ? grpc.credentials.createInsecure() : grpc.credentials.createSsl());
}

// The options over their defaults. An option whose value is `undefined` (an unset override) keeps its default,
// never replaces it: the real install has no FM_YOUTUBE_* overrides (issue #337).
export function resolveYouTubeOptions(options: YouTubeOptions): ResolvedOptions {
  const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as YouTubeOptions;
  const reserve = given.replyReserve ?? REPLIES_PER_DAY;
  const silent = given.silentWarnMs ?? SILENT_WARN_MS;
  const pass = given.passMs ?? PASS_MS;
  const shares = given.quotaShares ?? QUOTA_SHARES;
  const paces = given.paces ?? CHAT_PACES;
  return {
    apiBase: API_BASE,
    tokenUrl: TOKEN_URL,
    transport: "stream",
    grpcTarget: GRPC_TARGET,
    grpcInsecure: false,
    quotaPerDay: QUOTA_PER_DAY,
    backoffMs: 2000,
    maxBackoffMs: 300_000,
    idlePollMs: 60_000,
    idleMaxMs: 30 * 60_000,
    streamRetryMs: 30 * 60_000,
    streamRecheckMs: 15 * 60_000,
    resetMarginMs: 60_000,
    pageSize: 500,
    chatCheckMs: 3 * 3600_000,
    silentWarnMs: SILENT_WARN_MS,
    streamKey: "",
    testStreamKey: "",
    restartStream: () => {},
    recordSecurityEvent: () => {},
    recoverAfterMs: 6 * 60_000,
    recoverCheckMs: 2 * 60_000,
    autoStartWaitMs: 2 * 60_000,
    recreateMinIntervalMs: 3600_000,
    recoverIdleMaxMs: RECOVER_IDLE_MAX_MS,
    live: () => ({}),
    now: Date.now,
    setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimer: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    log: (line: string) => console.log(line),
    ...given,
    cacheFile: given.cacheFile ?? null,
    replyReserve: typeof reserve === "function" ? reserve : () => reserve,
    silentWarnMs: typeof silent === "function" ? silent : () => silent,
    passMs: typeof pass === "function" ? pass : () => pass,
    quotaShares: typeof shares === "function" ? shares : () => shares,
    paces: typeof paces === "function" ? paces : () => paces,
  } as ResolvedOptions;
}

// The client's options from the service environment: the three credentials (null unless all are set) and only
// the overrides that are set (non-empty), so an unset FM_YOUTUBE_* never reaches the client as `undefined`.
export function youTubeOptionsFromEnv(env: Record<string, string | undefined>): YouTubeOptions | null {
  if (!env.YT_CLIENT_ID || !env.YT_CLIENT_SECRET || !env.YT_REFRESH_TOKEN) return null;
  const options: YouTubeOptions = {
    clientId: env.YT_CLIENT_ID,
    clientSecret: env.YT_CLIENT_SECRET,
    refreshToken: env.YT_REFRESH_TOKEN,
    transport: env.FM_YOUTUBE_TRANSPORT === "list" ? "list" : "stream",
    grpcInsecure: env.FM_YOUTUBE_GRPC_INSECURE === "1", // only for the fake YouTube in the E2E suite
  };
  if (env.FM_YOUTUBE_API_BASE) options.apiBase = env.FM_YOUTUBE_API_BASE;
  if (env.FM_YOUTUBE_TOKEN_URL) options.tokenUrl = env.FM_YOUTUBE_TOKEN_URL;
  if (env.FM_YOUTUBE_GRPC_TARGET) options.grpcTarget = env.FM_YOUTUBE_GRPC_TARGET;
  if (env.YT_QUOTA_PER_DAY) options.quotaPerDay = Number(env.YT_QUOTA_PER_DAY);
  // The broadcast recovery's keys (issue #412), from secrets.env like the stream's own.
  if (env.YT_STREAM_KEY) options.streamKey = env.YT_STREAM_KEY;
  if (env.YT_TEST_STREAM_KEY) options.testStreamKey = env.YT_TEST_STREAM_KEY;
  return options;
}

// Message types that carry something a viewer wrote (REST camelCase, gRPC enum names).
const TEXT_TYPES = new Set(["textMessageEvent", "superChatEvent", "TEXT_MESSAGE_EVENT", "SUPER_CHAT_EVENT"]);

export class YouTubeChat extends EventEmitter implements ChatSource, ChatSink {
  #o: ResolvedOptions;
  #quota: QuotaBudget;
  #onMessage: ((message: ChatMessage) => void) | null = null;
  #token: { value: string; expiresAt: number } | null = null;
  // id: the chat read and replied to; videoId: the broadcast's video, whose active chat id it must match;
  // fallback: the id is the broadcast's snippet.liveChatId because the video named none (kept while it names none).
  #chat: { id: string; botChannel: string; videoId: string; fallback?: boolean } | null = null;

  // The broadcast's own channel (snippet.channelId): the bot's replies carry it, and the control center tells them
  // apart by it, never by the name.
  get botChannel(): string {
    return this.#chat?.botChannel || "";
  }
  #pageToken: string | null = null;
  #primed = false;
  #timer: unknown;
  #backoff = 0;
  #idle = 0; // consecutive looks for a broadcast that found none
  #client: any = null;
  #call: any = null;
  #streamFailures = 0;
  #listUntil = 0; // while the stream is unavailable, list polling until then
  #listReason: "quota" | "stream-failing" | "cheaper" | null = null; // why list polling took over from the stream
  #listEveryMs: number | null = null; // the last list delay chosen
  #status: YouTubeStatus;
  #savedAt = 0; // when the cache file was last written
  #checkTimer: unknown = null; // the chat id check, apart from the read tick
  #nextCheckAt = 0; // when the chat id is next checked against the video's active one
  #checking = false;
  #lastReceivedAt = 0; // the last message delivered, or when the current chat id was set
  #lastMessageAt = 0; // the last viewer's message delivered: recent ones make the chat's pace "active" (#513)
  #viewers: number | null = null; // the video's concurrent viewers at the last videos.list; null before one
  #viewersAt = 0;
  #silenceActed = false; // the watchdog re-resolved for this silence: not again until a message arrives
  // The broadcast recovery (issue #412).
  #waitingSince: number | null = null; // since when the client waits for a broadcast
  // The recovery's next look, computed from the admin's times at every check (#597): after a look with nothing to do
  // ("idle", its count), after a failure ("failed") or after a creation or a refusal (the cap); none at first.
  #recoverPlan: { kind: "none" } | { kind: "idle"; at: number; n: number } | { kind: "failed"; at: number } | { kind: "cap" } = { kind: "none" };
  #recoverIdle = 0; // consecutive looks with nothing to do
  #recoverReason = ""; // the last "nothing to do" reason logged, so it is logged once
  #recovering = false;
  #recreatedAt: number | null = null; // the last creation (kept in the cache file)
  #refusedFor: string | null = null; // the ended broadcast already handled (created from, or refused): one event each
  #autoStartTimer: unknown = null;
  #reading: Promise<number> | null = null; // the list read in flight, shared by the tick and the close's read
  #finding: Promise<void> | null = null; // the broadcast lookup in flight, shared by overlapping ticks

  // Its messages carry YouTube's publishedAt: the vote counts them by when they were written (#587).
  readonly publishedTimes = true;

  constructor(options: YouTubeOptions) {
    super();
    this.#o = resolveYouTubeOptions(options);
    // The quota per day: the admin's saved one (#597), else YT_QUOTA_PER_DAY, else Google's default.
    this.#quota = new QuotaBudget(() => this.#live().quotaPerDay ?? this.#o.quotaPerDay, this.#o.now, this.#o.quotaShares);
    this.#status = { state: "stopped", transport: this.#o.transport, reading: { transport: this.#o.transport, everyMs: null, reason: null, pace: "quiet" }, liveChatId: null, quota: this.#quota.snapshot(), nextPollAt: null, lastError: null, received: 0, replies: 0, chatWarning: null, broadcastRecovery: null };
  }

  status(): YouTubeStatus {
    return { ...this.#status, reading: this.#readingStatus(), quota: this.#quota.snapshot() };
  }

  #readingStatus(): ChatReading {
    const pace = this.#pace().pace;
    if (this.#status.transport === "stream") return { transport: "stream", everyMs: null, reason: null, pace };
    const reason = this.#o.transport === "list" ? "configured" : this.#listReason;
    return { transport: "list", everyMs: this.#listEveryMs, reason, pace };
  }

  // How the chat is (issue #513): a viewer's message within the last pass is "active" (the vote is always open),
  // else nobody watching at the last videos.list is "empty", else "quiet"; and the list's pace for it.
  #pace(): { pace: ChatPace; ms: number } {
    const paces = this.#o.paces() || CHAT_PACES;
    const ms = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
    const recent = this.#lastMessageAt > 0 && this.#o.now() - this.#lastMessageAt < this.#o.passMs();
    if (recent) return { pace: "active", ms: ms(paces.activeMs) };
    if (this.#viewers === 0) return { pace: "empty", ms: ms(paces.emptyMs) };
    return { pace: "quiet", ms: ms(paces.quietMs) };
  }

  start(onMessage: (message: ChatMessage) => void): void {
    this.#onMessage = onMessage;
    this.#loadCache();
    // A restart while YouTube refuses for quota waits for the reset without spending a call.
    const until = this.#quota.exhaustedUntil();
    if (until !== null) {
      this.#set("quota-exhausted", { lastError: "quotaExceeded" });
      return this.#schedule(until - this.#o.now());
    }
    this.#set("starting");
    this.#schedule(0);
  }

  stop(): void {
    this.#o.clearTimer(this.#timer);
    this.#o.clearTimer(this.#checkTimer);
    this.#checkTimer = null;
    this.#o.clearTimer(this.#autoStartTimer);
    this.#autoStartTimer = null;
    if (this.#onMessage) this.#saveCache(true);
    this.#onMessage = null;
    this.#closeStream();
    this.#client?.close();
    this.#client = null;
    this.#set("stopped", { nextPollAt: null });
  }

  // The posts the messages' share still pays for (none while YouTube refuses for quota), for the bot's daily room.
  room(): { left: number; perDay: number } {
    const posts = this.#quota.posts();
    return this.#quota.exhaustedUntil() !== null ? { ...posts, left: 0 } : posts;
  }

  // One reply per round (the controller's limiter caps the day). Skipped, never queued, when there is no live
  // chat or no quota left for it.
  // false when the reply was not posted: the round then shows no "La radio le respondió al chat" (#443).
  async send(text: string): Promise<boolean> {
    const message = withBotPrefix(text, REPLY_MAX);
    if (!this.#chat) return this.#skip("youtube: reply skipped, no live chat");
    if (this.#quota.exhaustedUntil() !== null) return this.#skip("youtube: reply skipped, quota exhausted until the reset");
    if (this.#quota.remaining() < COSTS.insert) return this.#skip("youtube: reply skipped, no quota left today");
    if (!this.#quota.canReply()) return this.#skip("youtube: reply skipped, the messages' share is spent today");
    const chat = this.#chat;
    const body = { snippet: { liveChatId: chat.id, type: "textMessageEvent", textMessageDetails: { messageText: message } } };
    try {
      const item = await this.#api("POST", "/liveChat/messages?part=snippet", COSTS.insert, body, true);
      this.#status.replies++;
      this.emit("reply", { id: item.id || `yt-reply-${Date.now()}`, author: BOT_NAME, channel: chat.botChannel, text: message, at: this.#o.now() });
      return true;
    } catch (err) {
      this.#o.log(`youtube: reply failed: ${(err as Error).message}`);
      if (err instanceof ApiError && err.reason === "quotaExceeded") this.#quotaExhausted();
      return false;
    }
  }

  // The close's fresh read (#587): with the stream open, what it pushed is already delivered (the next turn of the
  // event loop, no call); otherwise one liveChatMessages.list read, the one in flight when a tick is reading. No chat,
  // no quota or an error: it resolves all the same, and the close goes on with what it has.
  async readNow(): Promise<void> {
    if (!this.#onMessage || !this.#chat) return;
    if (this.#call) return new Promise<void>((resolve) => setImmediate(resolve));
    if (this.#quota.exhaustedUntil() !== null || !this.#quota.listFits(this.#o.replyReserve(), this.#o.passMs())) return;
    try {
      await this.#read();
    } catch (err) {
      this.#o.log(`youtube: the close's read failed: ${(err as Error).message}`);
      if (err instanceof ApiError && err.reason === "quotaExceeded") this.#quotaExhausted();
    }
  }

  // One list read at a time: a second asker shares the one in flight.
  #read(): Promise<number> {
    this.#reading ||= this.#poll().finally(() => (this.#reading = null));
    return this.#reading;
  }

  #skip(line: string): false {
    this.#o.log(line);
    return false;
  }

  #set(state: YouTubeState, extra: Partial<YouTubeStatus> = {}) {
    const changed = state !== this.#status.state || (extra.transport && extra.transport !== this.#status.transport);
    this.#status = { ...this.#status, state, ...extra };
    if (state === "live") {
      this.#waitingSince = null;
      this.#recoverPlan = { kind: "none" };
      this.#recoverIdle = 0;
      this.#recoverReason = "";
    } else if (state === "waiting-broadcast" && this.#waitingSince === null) {
      this.#waitingSince = this.#o.now();
      // The check timer may be armed for much later: it is armed again so the recovery looks in time.
      if (this.#onMessage && this.#recoveryOn() && this.#quota.exhaustedUntil() === null) this.#armCheck();
    }
    if (changed) {
      this.#o.log(`youtube: ${state} (${this.#status.transport})${this.#status.lastError && state !== "live" ? ` ${this.#status.lastError}` : ""}`);
      this.emit("status", this.status());
    }
  }

  #schedule(ms: number) {
    this.#o.clearTimer(this.#timer);
    if (!this.#onMessage) return;
    this.#status.nextPollAt = this.#o.now() + ms;
    this.#timer = this.#o.setTimer(() => void this.#tick(), ms);
  }

  // Reads with the stream when it can, with list polling when it cannot (or when told to).
  #useStream(): boolean {
    if (this.#o.transport !== "stream" || this.#o.now() < this.#listUntil) return false;
    if (!this.#quota.streamFits(this.#o.replyReserve(), this.#o.passMs())) {
      this.#streamTooCostly();
      return false;
    }
    if (this.#quota.streamCheaper(this.#pace().ms)) return true;
    this.#listCheaper();
    return false;
  }

  // The list at the chat's pace costs less than what the stream really spent (issue #513): list polling at that pace;
  // every tick looks again, so the stream comes back as soon as the pace makes it the cheaper.
  #listCheaper() {
    this.#closeStream();
    if (this.#status.transport === "list" && this.#listReason === "cheaper") return;
    this.#listReason = "cheaper";
    this.#listEveryMs = null;
    this.#status.transport = "list";
    this.#o.log(`youtube: the list costs less than the stream at this pace (${this.#pace().pace}); list polling`);
  }

  // The stream would eat the reply reserve: paced list polling for streamRecheckMs (never past Google's reset), then
  // the next tick checks again; the reserve shrinks as passes go by, so the stream comes back once it fits (#513).
  #streamTooCostly() {
    this.#closeStream();
    const now = this.#o.now();
    const recheck = Math.min(this.#o.streamRecheckMs, msUntilPacificMidnight(now));
    this.#listUntil = now + recheck;
    this.#listReason = "quota";
    this.#listEveryMs = null; // the last list's interval is not this one's: none until its first poll
    this.#status.transport = "list";
    this.#o.log(`youtube: the stream would not fit reading's share; list polling for ${Math.round(recheck / 60_000)} min, then the stream if it fits`);
  }

  async #tick() {
    try {
      if (this.#checkTimer === null) this.#armCheck();
      // A chat id from the cache is checked before it is read (and every chatCheckMs after, by the check timer).
      if (this.#chat && this.#o.now() >= this.#nextCheckAt) await this.#checkChat();
      if (!this.#chat) await this.#findBroadcast();
      if (!this.#chat) {
        // Nobody live: look again less and less often (liveBroadcasts.list is never looped).
        const wait = Math.min(this.#o.idleMaxMs, this.#o.idlePollMs * 2 ** this.#idle);
        this.#idle++;
        return this.#schedule(wait);
      }
      this.#idle = 0;
      if (this.#useStream()) return await this.#openStream();
      this.#status.transport = "list";
      const wait = await this.#read();
      this.#backoff = 0;
      // Polling is the fallback: once its time is up, the next tick tries the stream again (the list chosen as the
      // cheaper has no time: its own wait, and the next tick looks again).
      const left = this.#listUntil - this.#o.now();
      this.#schedule(this.#o.transport === "stream" && left > 0 ? Math.min(wait, left) : wait);
    } catch (err) {
      this.#handle(err as Error);
    }
  }

  #handle(err: Error) {
    const message = err.message;
    if (err instanceof ApiError && err.reason === "quotaExceeded") return this.#quotaExhausted();
    if (err instanceof ApiError && err.reason === READING_SPENT) return this.#readingSpent();
    if (err instanceof ApiError && (err.reason === "liveChatEnded" || err.reason === "liveChatNotFound" || err.reason === "liveChatDisabled")) {
      this.#forgetChat();
      this.#set("waiting-broadcast", { lastError: message });
      return this.#schedule(0);
    }
    if (err instanceof ApiError && err.reason === "invalid_grant") {
      this.#set("auth-error", { lastError: message });
      return this.#schedule(this.#o.maxBackoffMs);
    }
    this.#backoff = Math.min(this.#o.maxBackoffMs, this.#backoff ? this.#backoff * 2 : this.#o.backoffMs);
    this.#set("error", { lastError: message });
    this.#schedule(this.#backoff);
  }

  #spend(units: number, reply = false, stream = false, share: "reading" | "messages" = reply ? "messages" : "reading") {
    this.#quota.spend(units, reply, stream, share);
    this.#saveCache();
  }

  // Reading's share is spent (issue #513): no reading call until Google's reset, the replies still go out of theirs.
  // The share is read live, so the tick looks again every READING_RECHECK_MS: a share an admin raised meanwhile reads
  // at once, and one still spent makes no call (#api refuses it before any request) and waits again.
  #readingSpent() {
    this.#closeStream();
    const wait = Math.min(msUntilPacificMidnight(this.#o.now()) + this.#o.resetMarginMs, READING_RECHECK_MS);
    // Saved once, when the share runs out: a recheck that finds it still spent changed nothing to save.
    const already = this.#status.state === "quota-exhausted" && this.#status.lastError === READING_SPENT;
    if (!already) this.#saveCache(true);
    this.#set("quota-exhausted", { lastError: READING_SPENT });
    this.#schedule(wait);
  }

  // Until YouTube resets the quota (midnight in Los Angeles), plus a margin; then the next tick resumes reading.
  #quotaExhausted() {
    this.#closeStream();
    // No chat id check while YouTube refuses: the first read tick after the reset arms it again.
    this.#o.clearTimer(this.#checkTimer);
    this.#checkTimer = null;
    const wait = msUntilPacificMidnight(this.#o.now()) + this.#o.resetMarginMs;
    this.#quota.exhaust(this.#o.now() + wait);
    this.#saveCache(true);
    this.#set("quota-exhausted", { lastError: "quotaExceeded" });
    this.#schedule(wait);
  }

  // ---- the live chat id and the day's count, cached across restarts --------------------------------------

  #loadCache() {
    if (!this.#o.cacheFile) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.#o.cacheFile, "utf8"));
      // API data is kept at most 30 days: an older cache is dropped and the broadcast looked up again.
      if (!(this.#o.now() - Date.parse(saved.savedAt) < CACHE_MAX_MS)) {
        fs.rmSync(this.#o.cacheFile, { force: true });
        return;
      }
      this.#quota.restore(saved.quota);
      const recovery = saved.recovery || {};
      const at = Number(recovery.recreatedAt);
      if (recovery.recreatedAt != null && Number.isFinite(at) && at <= this.#o.now()) this.#recreatedAt = at;
      if (typeof recovery.refusedFor === "string" && recovery.refusedFor) this.#refusedFor = recovery.refusedFor;
      // A cache with no video id (written before issue #395) may hold the broadcast's stale id: looked up again.
      if (!this.#chat && typeof saved.liveChatId === "string" && saved.liveChatId && typeof saved.videoId === "string" && saved.videoId) {
        this.#chat = { id: saved.liveChatId, botChannel: String(saved.botChannel || ""), videoId: saved.videoId };
        this.#nextCheckAt = 0; // checked against the video's active id before it is read
        this.#lastReceivedAt = this.#o.now();
        this.#status.liveChatId = saved.liveChatId;
      }
    } catch {
      // No cache, or a broken one: look the broadcast up.
    }
  }

  // The chat id (when there is one) and the day's count; the count at most every SAVE_EVERY_MS unless forced.
  #saveCache(force = false) {
    if (!this.#o.cacheFile) return;
    const now = this.#o.now();
    if (!force && now - this.#savedAt < SAVE_EVERY_MS) return;
    this.#savedAt = now;
    const chat = this.#chat ? { liveChatId: this.#chat.id, botChannel: this.#chat.botChannel, videoId: this.#chat.videoId } : {};
    try {
      fs.mkdirSync(path.dirname(this.#o.cacheFile), { recursive: true });
      // The recovery's cap (issue #412): ids and a time only.
      const recovery = this.#recreatedAt !== null || this.#refusedFor ? { recovery: { recreatedAt: this.#recreatedAt, refusedFor: this.#refusedFor } } : {};
      fs.writeFileSync(this.#o.cacheFile, `${JSON.stringify({ ...chat, savedAt: new Date(now).toISOString(), quota: this.#quota.state(), ...recovery })}\n`);
    } catch (err) {
      this.#o.log(`youtube: cache not written: ${(err as Error).message}`);
    }
  }

  // Drops the chat id, never the day's count.
  #forgetChat() {
    this.#closeStream();
    const had = this.#chat;
    this.#chat = null;
    this.#pageToken = null;
    this.#primed = false;
    this.#status.liveChatId = null;
    if (had) this.#saveCache(true);
  }

  // One lookup at a time (liveBroadcasts.list, 100 units): a tick that finds the chat gone while another tick's
  // lookup is out (the check forgot it during a read) waits for that one instead of running its own.
  #findBroadcast(): Promise<void> {
    this.#finding ||= this.#lookUpBroadcast().finally(() => (this.#finding = null));
    return this.#finding;
  }

  async #lookUpBroadcast() {
    const out = await this.#api("GET", "/liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=5", COSTS.broadcasts);
    const found = (out.items || []).find((b: any) => b?.snippet?.liveChatId);
    // The channel guard (#597): with a channel set, a broadcast of another one is refused, its chat never read.
    const channel = this.#live().channelId;
    const live = found && channel && found.snippet?.channelId !== channel ? this.#wrongChannel(found, "lookup") : found;
    if (!live) {
      this.#set("waiting-broadcast", { lastError: null });
      return;
    }
    // The broadcast's id is its video's: the chat viewers write in is that video's active one.
    const videoId = String(live.id || "");
    const video = videoId ? await this.#videoOrNull(videoId) : null;
    this.#forgetChat();
    const active = video?.activeLiveChatId;
    this.#setChat(active || live.snippet.liveChatId, live.snippet.channelId || "", videoId, !active);
  }

  // At the lookup, a failing videos.list leaves the broadcast's chat id (the checks correct it later) rather than
  // aborting the lookup; quotaExceeded still stops everything.
  async #videoOrNull(videoId: string) {
    try {
      return await this.#video(videoId);
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") throw err;
      this.#o.log(`youtube: videos.list failed at the lookup, using the broadcast's chat id: ${(err as Error).message}`);
      return null;
    }
  }

  #setChat(id: string, botChannel: string, videoId: string, fallback = false) {
    this.#chat = { id, botChannel, videoId, ...(fallback ? { fallback: true } : {}) };
    this.#status.liveChatId = id;
    this.#nextCheckAt = this.#o.now() + this.#o.chatCheckMs;
    this.#lastReceivedAt = this.#o.now();
    this.#saveCache(true);
  }

  // ---- the chat id check: against the video's active chat id ---------------------------------------------

  #armCheck() {
    this.#o.clearTimer(this.#checkTimer);
    this.#checkTimer = null;
    if (!this.#onMessage) return;
    const now = this.#o.now();
    const due = this.#chat ? Math.max(0, this.#nextCheckAt - now) : this.#o.chatCheckMs;
    const watchdog = Math.min(WATCHDOG_MS, this.#o.silentWarnMs());
    this.#checkTimer = this.#o.setTimer(() => void this.#onCheck(), Math.min(this.#o.chatCheckMs, watchdog, due, this.#recoverDue()));
  }

  async #onCheck() {
    this.#checkTimer = null;
    if (!this.#onMessage) return;
    try {
      await this.#recover();
      // A replaced id is read at once: the read tick closes nothing, #forgetChat already closed the stream.
      // One videos.list call a tick at most: a check the watchdog already made (it moves #nextCheckAt) serves the
      // chat id and the viewers too, even when its answer had no viewers figure.
      const checkedAt = this.#nextCheckAt;
      if (await this.#watchdog()) this.#schedule(0);
      else if (this.#nextCheckAt === checkedAt && this.#chat && (this.#o.now() >= this.#nextCheckAt || this.#viewersDue()) && (await this.#checkChat())?.replaced) this.#schedule(0);
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") return this.#quotaExhausted();
      // The next check (or the read tick, which handles its own errors) tries again.
      this.#o.log(`youtube: chat id check failed: ${(err as Error).message}`);
    } finally {
      if (this.#onMessage && this.#checkTimer === null && this.#quota.exhaustedUntil() === null) this.#armCheck();
    }
  }

  // The chat's pace needs to know whether anybody watches (issue #513): live, no viewer's message within the last pass
  // and the viewers last read WATCHDOG_MS ago or more, one videos.list call (1 unit, reading's) looks again.
  #viewersDue(): boolean {
    if (this.#status.state !== "live" || !this.#chat) return false;
    const now = this.#o.now();
    if (this.#lastMessageAt > 0 && now - this.#lastMessageAt < this.#o.passMs()) return false;
    return now - this.#viewersAt >= WATCHDOG_MS;
  }

  // Live, and nothing received for silentWarnMs: one videos.list call. With viewers, that answer re-resolves the
  // chat id (once until a message arrives) and sets the warning. Returns whether the chat id was replaced.
  async #watchdog(): Promise<boolean> {
    if (this.#status.state !== "live" || !this.#chat || this.#silenceActed) return false;
    const silent = this.#o.now() - this.#lastReceivedAt;
    if (silent < this.#o.silentWarnMs()) return false;
    const result = await this.#checkChat();
    // Nobody watching: a quiet chat is no warning; look again later. A chat id the check replaced is still read at once.
    if (!result || result.viewers <= 0) return result?.replaced ?? false;
    this.#silenceActed = true;
    const warning: ChatWarning = { at: this.#o.now(), silentMinutes: Math.round(silent / 60_000), viewers: result.viewers, replaced: result.replaced };
    this.#status.chatWarning = warning;
    this.#o.log(`youtube: no chat messages for ${warning.silentMinutes} min with ${warning.viewers} viewers; chat id re-resolved (${warning.replaced ? "replaced" : "unchanged"})`);
    this.emit("status", this.status());
    return result.replaced;
  }

  // One videos.list call on the cached video: when its active chat id differs, it replaces the cached one; when
  // the video is gone or has no live details, the chat id is dropped for the read tick to look it up. Skipped (null), with no call,
  // while the quota is exhausted, nothing is cached or another check is running.
  async #checkChat(): Promise<{ replaced: boolean; viewers: number } | null> {
    const chat = this.#chat;
    if (!chat || this.#checking || this.#quota.exhaustedUntil() !== null || this.#quota.readingLeft() < COSTS.videos) return null;
    this.#checking = true;
    this.#nextCheckAt = this.#o.now() + this.#o.chatCheckMs;
    try {
      const video = await this.#video(chat.videoId);
      if (this.#chat !== chat) return null; // the chat changed meanwhile (it ended, or was looked up again)
      // The video still live but naming no active chat, while the id is already the broadcast's: kept, not looked up
      // again on every check (an ended chat is found by the read itself).
      if (video && !video.activeLiveChatId && chat.fallback) return { replaced: false, viewers: video.viewers };
      if (!video?.activeLiveChatId) {
        // The read tick looks the broadcast up again, with its own error handling and backoff.
        this.#forgetChat();
        this.#o.log("youtube: the video has no active chat; looking the broadcast up again");
        return { replaced: true, viewers: video?.viewers ?? 0 };
      }
      if (video.activeLiveChatId === chat.id) return { replaced: false, viewers: video.viewers };
      this.#forgetChat();
      this.#setChat(video.activeLiveChatId, chat.botChannel, chat.videoId);
      this.#o.log("youtube: chat id replaced by the video's active one");
      return { replaced: true, viewers: video.viewers };
    } finally {
      this.#checking = false;
    }
  }

  // ---- the broadcast recovery (issue #412) ----------------------------------------------------------------

  // Only with a live key that is not the test key's, and only while fm-stream pushes to it: with the test key chosen in
  // Administración > Al aire > Transmisión (#597) a broadcast bound to the live key's stream would never get data.
  #recoveryOn(): boolean {
    return Boolean(this.#o.streamKey) && this.#o.streamKey !== this.#o.testStreamKey && this.#live().streamKey !== "test";
  }

  // The admin's values (#597) at this moment, each one falling back to the client's option.
  #live(): Required<YouTubeLive> {
    let given: YouTubeLive = {};
    try {
      given = this.#o.live() || {};
    } catch {}
    const ms = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
    return {
      quotaPerDay: typeof given.quotaPerDay === "number" && Number.isInteger(given.quotaPerDay) && given.quotaPerDay > 0 ? given.quotaPerDay : null,
      recoverAfterMs: ms(given.recoverAfterMs, this.#o.recoverAfterMs),
      recoverCheckMs: ms(given.recoverCheckMs, this.#o.recoverCheckMs),
      recoverIdleMaxMs: ms(given.recoverIdleMaxMs, this.#o.recoverIdleMaxMs),
      recreateMinIntervalMs: ms(given.recreateMinIntervalMs, this.#o.recreateMinIntervalMs),
      privacy: given.privacy && ["copy", "public", "unlisted", "private"].includes(given.privacy) ? given.privacy : "copy",
      channelId: typeof given.channelId === "string" ? given.channelId : "",
      streamKey: given.streamKey === "test" ? "test" : "live",
    };
  }

  // When the recovery looks next, from the admin's times now: a change applies to a recovery already waiting.
  #recoverNextAt(): number {
    const live = this.#live();
    const plan = this.#recoverPlan;
    if (plan.kind === "idle") return plan.at + Math.min(live.recoverIdleMaxMs, live.recoverCheckMs * 2 ** plan.n);
    if (plan.kind === "failed") return plan.at + live.recoverCheckMs;
    if (plan.kind === "cap") return this.#recreatedAt === null ? 0 : this.#recreatedAt + live.recreateMinIntervalMs;
    return 0;
  }

  // How long until the recovery's next look, for the check timer; Infinity when it has nothing to do.
  #recoverDue(): number {
    if (!this.#recoveryOn() || this.#status.state !== "waiting-broadcast" || this.#waitingSince === null) return Infinity;
    return Math.max(0, Math.max(this.#waitingSince + this.#live().recoverAfterMs, this.#recoverNextAt()) - this.#o.now());
  }

  // The admin saved new YouTube values (#597): the check timer is armed again, so a recovery waiting looks at its new time.
  liveChanged(): void {
    if (this.#onMessage && this.#quota.exhaustedUntil() === null) this.#armCheck();
  }

  // Nothing to do this time: look again later and later, and log the reason once.
  #recoverLater(reason: string) {
    this.#recoverPlan = { kind: "idle", at: this.#o.now(), n: this.#recoverIdle };
    this.#recoverIdle++;
    if (reason !== this.#recoverReason) this.#o.log(`youtube: broadcast recovery: nothing to do (${reason})`);
    this.#recoverReason = reason;
  }

  // One look: the live key's stream, then the newest ended broadcast; a new one when the stream pushes and the cap allows.
  async #recover(): Promise<void> {
    if (this.#recovering || this.#recoverDue() > 0 || this.#quota.exhaustedUntil() !== null) return;
    this.#recovering = true;
    try {
      const streams = await this.#api("GET", "/liveStreams?part=id,cdn,status&mine=true&maxResults=50", COSTS.liveStreams);
      const named = (key: string) => (streams.items || []).find((s: any) => key && s?.cdn?.ingestionInfo?.streamName === key);
      const stream = named(this.#o.streamKey);
      const testStream = named(this.#o.testStreamKey);
      if (!stream?.id) return this.#recoverLater("the live key's stream was not found");
      if (testStream && testStream.id === stream.id) return this.#recoverLater("the live key's stream is the test key's");
      const pushing = stream.status?.streamStatus === "active" && stream.status?.healthStatus?.status !== "noData";
      if (!pushing) return this.#recoverLater("the stream is not pushing");
      const out = await this.#api("GET", "/liveBroadcasts?part=snippet,status,contentDetails&broadcastStatus=completed&broadcastType=all&maxResults=5", COSTS.broadcasts);
      const ended = (b: any) => Date.parse(b?.snippet?.actualEndTime) || 0;
      const previous = (out.items || []).filter((b: any) => b?.id).sort((a: any, b: any) => ended(b) - ended(a))[0];
      if (!previous) return this.#recoverLater("no previous broadcast");
      // An active broadcast found meanwhile ends the recovery: the read tick takes its chat.
      if (this.#status.state !== "waiting-broadcast") return;
      const now = this.#o.now();
      // The channel guard (#597): a broadcast of another channel is never recreated from.
      const channel = this.#live().channelId;
      if (channel && previous.snippet?.channelId !== channel) return this.#wrongChannel(previous, "recover");
      if (this.#recreatedAt !== null && now - this.#recreatedAt < this.#live().recreateMinIntervalMs) return this.#refuse(String(previous.id), now - this.#recreatedAt);
      const need = COSTS.videos + COSTS.broadcastInsert + COSTS.bind + COSTS.videoUpdate + COSTS.broadcasts;
      if (this.#quota.readingLeft() < need) return this.#recoverLater("not enough quota left today");
      if (!previous.snippet?.title || !previous.status?.privacyStatus) return this.#recoverLater("the previous broadcast has no title or privacy");
      await this.#recreate(previous, String(stream.id));
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") throw err;
      this.#recoverPlan = { kind: "failed", at: this.#o.now() };
      this.#o.log(`youtube: broadcast recovery failed: ${(err as Error).message}`);
    } finally {
      this.#recovering = false;
    }
  }

  // A broadcast of a channel other than the one set (#597): refused, one `high` event per broadcast with ids only.
  #wrongChannelSeen = new Set<string>();
  #wrongChannel(broadcast: any, where: "lookup" | "recover"): null {
    const broadcastId = String(broadcast?.id || "").slice(0, 64);
    if (where === "recover") this.#recoverLater("the previous broadcast belongs to another channel");
    if (this.#wrongChannelSeen.has(broadcastId)) return null;
    this.#wrongChannelSeen.add(broadcastId);
    const channelId = typeof broadcast?.snippet?.channelId === "string" ? broadcast.snippet.channelId.slice(0, 64) : null;
    this.#o.recordSecurityEvent({ type: "broadcast_channel_refused", severity: "high", details: { broadcastId, channelId, expectedChannelId: this.#live().channelId, where } });
    this.#o.log(`youtube: broadcast ${broadcastId} refused: not the channel set in Administración`);
    return null;
  }

  // A creation due within the hour after the last one: no API write, one event for this ended broadcast, and the
  // next look once the hour is over.
  #refuse(previousId: string, sinceLast: number) {
    this.#recoverPlan = { kind: "cap" };
    if (this.#refusedFor === previousId) return;
    this.#refusedFor = previousId;
    this.#saveCache(true);
    const minutes = Math.floor(sinceLast / 60_000);
    const limit = Math.round(this.#live().recreateMinIntervalMs / 60_000);
    this.#o.recordSecurityEvent({ type: "broadcast_recreate_refused", severity: "high", details: { previousId, minutesSinceLast: minutes, limitMinutes: limit, reason: `a broadcast was created ${minutes} min ago; at most one every ${limit} min` } });
    this.#status.broadcastRecovery = { at: this.#o.now(), outcome: "refused", previousId, newId: null, restarted: false };
    this.#o.log(`youtube: broadcast ${previousId} ended; not recreated, one was created ${minutes} min ago`);
    this.emit("status", this.status());
  }

  // insert, bind, videos.update; then auto-start is given autoStartWaitMs before the stream is reconnected.
  async #recreate(previous: any, streamId: string) {
    const previousId = String(previous.id);
    const video = await this.#api("GET", `/videos?${new URLSearchParams({ part: "snippet", id: previousId })}`, COSTS.videos);
    const categoryId = (video.items || []).find((v: any) => v?.id === previousId)?.snippet?.categoryId;
    // The previous settings, without what YouTube writes itself; auto-start on, auto-stop off.
    const { boundStreamId: _bound, boundStreamLastUpdateTimeMs: _updated, ...details } = previous.contentDetails || {};
    if (details.monitorStream) {
      const { embedHtml: _embed, ...monitor } = details.monitorStream;
      details.monitorStream = monitor;
    }
    const title = String(previous.snippet.title);
    const description = String(previous.snippet.description ?? "");
    // The previous broadcast's privacy, unless the admin chose one for recreated broadcasts (#597).
    const privacy = this.#live().privacy;
    const status: Record<string, unknown> = { privacyStatus: privacy === "copy" ? previous.status.privacyStatus : privacy };
    if (typeof previous.status.selfDeclaredMadeForKids === "boolean") status.selfDeclaredMadeForKids = previous.status.selfDeclaredMadeForKids;
    const body = { snippet: { title, description, scheduledStartTime: new Date(this.#o.now()).toISOString() }, status, contentDetails: { ...details, enableAutoStart: true, enableAutoStop: false } };
    const created = await this.#api("POST", "/liveBroadcasts?part=snippet,status,contentDetails", COSTS.broadcastInsert, body);
    const newId = String(created.id || "");
    // From here the attempt counts against the cap, so a half-made broadcast is not repeated within the hour.
    this.#recreatedAt = this.#o.now();
    this.#refusedFor = previousId;
    this.#recoverPlan = { kind: "cap" };
    this.#saveCache(true);
    try {
      if (!newId) throw new Error("liveBroadcasts.insert answered no id");
      await this.#api("POST", `/liveBroadcasts/bind?${new URLSearchParams({ id: newId, part: "id,contentDetails", streamId })}`, COSTS.bind);
      if (categoryId) await this.#api("PUT", "/videos?part=snippet", COSTS.videoUpdate, { id: newId, snippet: { title, description, categoryId } });
      else this.#o.log(`youtube: broadcast ${newId} keeps YouTube's default category: ${previousId} named none`);
    } catch (err) {
      // A half-made broadcast is a creation too: its event, and Inicio says it failed.
      this.#o.recordSecurityEvent({ type: "broadcast_recreated", severity: "high", details: { previousId, newId: newId || null, restarted: false, failed: true } });
      this.#status.broadcastRecovery = { at: this.#o.now(), outcome: "failed", previousId, newId: newId || null, restarted: false };
      this.emit("status", this.status());
      throw err;
    }
    this.#status.broadcastRecovery = { at: this.#o.now(), outcome: "created", previousId, newId, restarted: false };
    this.#o.log(`youtube: broadcast ${previousId} ended with the stream pushing; created ${newId} and bound it to the live stream`);
    this.emit("status", this.status());
    this.#o.clearTimer(this.#autoStartTimer);
    this.#autoStartTimer = this.#o.setTimer(() => void this.#confirmLive(previousId, newId), this.#o.autoStartWaitMs);
  }

  // Auto-start fired, or the stream is reconnected (the music watchdog's trigger file). A failing look reconnects
  // too: a few seconds of music are cheaper than the radio off YouTube.
  async #confirmLive(previousId: string, newId: string) {
    this.#autoStartTimer = null;
    if (!this.#onMessage) return;
    let restarted = false;
    try {
      const out = await this.#api("GET", `/liveBroadcasts?${new URLSearchParams({ part: "status", id: newId })}`, COSTS.broadcasts);
      const life = (out.items || []).find((b: any) => b?.id === newId)?.status?.lifeCycleStatus;
      restarted = life !== "live" && life !== "liveStarting";
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") return this.#quotaExhausted();
      this.#o.log(`youtube: broadcast ${newId} not looked at: ${(err as Error).message}`);
      restarted = true;
    }
    if (restarted) {
      this.#o.log(`youtube: broadcast ${newId} did not start on its own; reconnecting the stream`);
      this.#o.restartStream();
    }
    this.#o.recordSecurityEvent({ type: "broadcast_recreated", severity: "high", details: { previousId, newId, restarted } });
    if (this.#status.broadcastRecovery?.newId === newId) this.#status.broadcastRecovery = { ...this.#status.broadcastRecovery, restarted };
    this.emit("status", this.status());
    // The lookup finds the new broadcast's chat: at once when it is live, after the reconnection otherwise.
    if (!this.#chat) {
      this.#idle = 0;
      this.#schedule(restarted ? this.#o.idlePollMs : 0);
    }
  }

  // videos.list liveStreamingDetails: the video's active chat id (null when it has none) and its viewers; null
  // when the video is not found.
  async #video(videoId: string): Promise<{ activeLiveChatId: string | null; viewers: number } | null> {
    const query = new URLSearchParams({ part: "liveStreamingDetails", id: videoId });
    const out = await this.#api("GET", `/videos?${query}`, COSTS.videos);
    const item = (out.items || []).find((v: any) => v?.id === videoId) || (out.items || [])[0];
    if (!item) return null;
    const details = item.liveStreamingDetails || {};
    const viewers = Number(details.concurrentViewers);
    const active = details.activeLiveChatId;
    const watching = Number.isFinite(viewers) && viewers > 0 ? viewers : 0;
    // The chat's pace (#513) knows nobody watches only when YouTube says so: an absent figure is not 0 viewers.
    if (details.concurrentViewers != null) {
      this.#viewers = watching;
      this.#viewersAt = this.#o.now();
    }
    return { activeLiveChatId: typeof active === "string" && active ? active : null, viewers: watching };
  }

  // ---- reading: liveChatMessages.streamList ----------------------------------------------------------------

  async #openStream() {
    const chat = this.#chat!;
    const token = await this.#accessToken();
    if (this.#quota.remaining() < COSTS.stream) return this.#quotaExhausted();
    if (this.#quota.readingLeft() < COSTS.stream) return this.#readingSpent();
    this.#spend(COSTS.stream, false, true);
    this.#quota.streamOpened();
    this.#client ||= streamClient(this.#o.grpcTarget, this.#o.grpcInsecure);
    const metadata = new grpc.Metadata();
    metadata.set("authorization", `Bearer ${token}`);
    const request: Record<string, unknown> = { liveChatId: chat.id, part: ["id", "snippet", "authorDetails"] };
    if (this.#pageToken) request.pageToken = this.#pageToken;
    const call = this.#client.StreamList(request, metadata);
    this.#call = call;
    const opened = this.#o.now();
    let answered = false;

    call.on("data", (out: any) => {
      if (call !== this.#call) return;
      this.#spend(COSTS.streamResponse, false, true);
      answered = true;
      this.#streamFailures = 0;
      this.#backoff = 0;
      if (out.offlineAt) {
        this.#forgetChat();
        this.#set("waiting-broadcast", { lastError: `the chat went offline at ${out.offlineAt}` });
        return this.#schedule(0);
      }
      if (out.nextPageToken) this.#pageToken = out.nextPageToken;
      // The first page of a fresh stream is what was said before the radio started listening: it never votes.
      if (this.#primed) for (const item of out.items || []) this.#deliver(item, chat);
      this.#primed = true;
      this.#set("live", { lastError: null, transport: "stream" });
      if (!this.#quota.streamFits(this.#o.replyReserve(), this.#o.passMs())) {
        this.#streamTooCostly();
        this.#schedule(0);
      } else if (!this.#quota.streamCheaper(this.#pace().ms)) {
        this.#listCheaper();
        this.#schedule(0);
      }
    });
    call.on("error", (err: any) => {
      if (call !== this.#call) return;
      this.#call = null;
      this.#quota.streamClosed();
      if (err.code === grpc.status.CANCELLED) return;
      void this.#streamError(err, answered);
    });
    call.on("end", () => {
      if (call !== this.#call) return;
      this.#call = null;
      this.#quota.streamClosed();
      // The server closed it: resume from the last nextPageToken. A stream that closes at once is retried
      // with backoff, so a misbehaving server cannot spend the quota in a loop.
      const quick = !answered || this.#o.now() - opened < 10_000;
      if (quick) this.#backoff = Math.min(this.#o.maxBackoffMs, this.#backoff ? this.#backoff * 2 : this.#o.backoffMs);
      this.#schedule(quick ? this.#backoff : 1000);
    });
  }

  async #streamError(err: { code: number; details?: string }, answered: boolean) {
    const details = err.details || `gRPC status ${err.code}`;
    if (err.code === grpc.status.UNAUTHENTICATED || err.code === grpc.status.PERMISSION_DENIED) {
      try {
        await this.#accessToken(true);
        return this.#schedule(0);
      } catch (e) {
        return this.#handle(e as Error);
      }
    }
    if (err.code === grpc.status.FAILED_PRECONDITION || err.code === grpc.status.NOT_FOUND) {
      return this.#handle(new ApiError(403, err.code === grpc.status.NOT_FOUND ? "liveChatNotFound" : "liveChatEnded", details));
    }
    if (err.code === grpc.status.RESOURCE_EXHAUSTED && /quota/i.test(details)) {
      if (!answered) this.#quota.spend(-COSTS.stream, false, true); // a refused open is not charged
      return this.#quotaExhausted();
    }
    // Unavailable, unimplemented, too fast… after three in a row, list polling for a while.
    this.#streamFailures++;
    if (this.#streamFailures >= 3) {
      this.#streamFailures = 0;
      this.#listUntil = this.#o.now() + this.#o.streamRetryMs;
      this.#listReason = "stream-failing";
      this.#listEveryMs = null;
      this.#status.transport = "list";
      this.#o.log(`youtube: streamList keeps failing (${details}); list polling for ${Math.round(this.#o.streamRetryMs / 60_000)} min`);
      return this.#schedule(0);
    }
    this.#handle(new Error(`streamList: ${details}`));
  }

  #closeStream() {
    const call = this.#call;
    this.#call = null;
    call?.cancel();
    this.#quota.streamClosed();
  }

  // ---- reading, fallback: liveChatMessages.list ------------------------------------------------------------

  // One list call (and the next pages right away when a page came full). Returns how long to wait.
  async #poll(): Promise<number> {
    const chat = this.#chat!;
    for (;;) {
      const query = new URLSearchParams({ liveChatId: chat.id, part: "snippet,authorDetails", maxResults: String(this.#o.pageSize) });
      if (this.#pageToken) query.set("pageToken", this.#pageToken);
      const out = await this.#api("GET", `/liveChat/messages?${query}`, COSTS.list);
      if (this.#chat !== chat) return 0; // the chat id was replaced meanwhile: read the new one at once
      if (out.offlineAt) throw new ApiError(403, "liveChatEnded", `the chat went offline at ${out.offlineAt}`);
      this.#pageToken = out.nextPageToken || this.#pageToken;
      const items: any[] = out.items || [];
      // The first page is what was said before the radio started listening: it never votes.
      if (this.#primed) for (const item of items) this.#deliver(item, chat);
      this.#primed = true;
      this.#set("live", { lastError: null, transport: "list" });
      const pageFull = items.length >= this.#o.pageSize && this.#quota.remaining() >= COSTS.list;
      if (!pageFull) {
        const pace = this.#pace();
        const quiet = Number((this.#o.paces() || CHAT_PACES).quietMs);
        this.#listEveryMs = this.#quota.pollDelay(Number(out.pollingIntervalMillis) || 0, this.#o.replyReserve(), this.#o.passMs(), pace.ms, Number.isFinite(quiet) && quiet > 0 ? quiet : 0);
        return this.#listEveryMs;
      }
    }
  }

  #deliver(item: any, chat: { botChannel: string }) {
    const s = item?.snippet || {};
    const author = item?.authorDetails || {};
    if (!TEXT_TYPES.has(s.type)) return;
    const text = s.textMessageDetails?.messageText ?? s.superChatDetails?.userComment ?? s.displayMessage;
    if (typeof text !== "string" || !text.trim()) return;
    // The radio's own channel: a line with the prefix is the bot's echo and is dropped; one without is the owner
    // typing, listed in the control center but never passed on, so it never votes, reaches the brain or the screen.
    const own = Boolean(author.channelId) && author.channelId === chat.botChannel;
    if (own && hasBotPrefix(text)) return;
    const at = Date.parse(s.publishedAt) || this.#o.now();
    const message: ChatMessage = { id: String(item.id), author: String(author.displayName || "viewer").slice(0, 60), channel: String(author.channelId || "").slice(0, 64), text, at };
    this.#status.received++;
    this.#lastReceivedAt = this.#o.now();
    if (!own) this.#lastMessageAt = this.#o.now();
    if (this.#silenceActed || this.#status.chatWarning) {
      this.#silenceActed = false;
      this.#status.chatWarning = null;
      this.emit("status", this.status());
    }
    this.emit("message", message);
    if (!own) this.#onMessage?.(message);
  }

  async #accessToken(force = false): Promise<string> {
    if (!force && this.#token && this.#token.expiresAt - 60_000 > this.#o.now()) return this.#token.value;
    const res = await fetch(this.#o.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.#o.clientId, client_secret: this.#o.clientSecret, refresh_token: this.#o.refreshToken, grant_type: "refresh_token" }),
    });
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok || !out.access_token) throw new ApiError(res.status, out.error || "token_error", `token refresh failed: ${out.error || res.status}`);
    this.#token = { value: out.access_token, expiresAt: this.#o.now() + Number(out.expires_in || 3600) * 1000 };
    return this.#token.value;
  }

  async #api(method: string, path: string, cost: number, body?: unknown, reply = false, retried = false): Promise<any> {
    if (!reply && this.#quota.readingLeft() < cost) throw new ApiError(0, READING_SPENT, `${method} ${path.split("?")[0]}: reading's share of the day is spent`);
    const token = await this.#accessToken();
    const res = await fetch(`${this.#o.apiBase}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out: any = await res.json().catch(() => ({}));
    const reason = res.ok ? "" : out?.error?.errors?.[0]?.reason || out?.error?.status || String(res.status);
    // Google charges every call it answers, a refused one (401) too, but not a quotaExceeded answer. A reply's insert
    // is the messages' share's, refused or not; every other call is reading's, and never spends past it (#513).
    if (reason !== "quotaExceeded") this.#spend(cost, reply && res.ok, false, reply ? "messages" : "reading");
    if (res.ok) return out;
    if (res.status === 401 && !retried) {
      await this.#accessToken(true);
      return this.#api(method, path, cost, body, reply, true);
    }
    throw new ApiError(res.status, reason, `${method} ${path.split("?")[0]}: ${res.status} ${reason}`);
  }
}
