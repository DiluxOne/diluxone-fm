// The YouTube live chat (docs/SPEC.md 4.4): reads the active broadcast's chat and posts the bot's replies with
// the YouTube Data API v3. OAuth refresh token → access token; liveBroadcasts.list finds the liveChatId (cached in
// the data directory, looked up again only when the chat ends); liveChatMessages.insert replies.
//
// The chat id (issue #395): the live video's videos.list liveStreamingDetails.activeLiveChatId, the chat viewers
// write in; the broadcast's snippet.liveChatId only when the video has none (on 2026-12-06 it named a chat nobody
// wrote in). The cached id is checked against the video's active one at start and every chatCheckMs (3 h, one
// videos.list call on a timer of its own, so it runs while the stream is open too) and replaced when they differ.
// A silence watchdog on the same timer: live, with viewers, and nothing received for silentWarnMs (2 h), it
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
  quota: { day: string; used: number; perDay: number; resetAt: number; exhaustedUntil: number | null };
  nextPollAt: number | null;
  lastError: string | null;
  received: number;
  replies: number;
  chatWarning: ChatWarning | null; // a long silence with viewers (issue #395); null otherwise
  broadcastRecovery: BroadcastRecovery | null; // the last broadcast recreated or refused (issue #412); null otherwise
};

// How the chat is read (issue #513), counts and enums only: on the stream (everyMs null), or by list every everyMs
// (the last delay the budget or YouTube's interval chose; null before the first list call), and why: the stream did
// not fit the quota, it kept failing, or FM_YOUTUBE_TRANSPORT=list.
export type ChatReading = { transport: "stream" | "list"; everyMs: number | null; reason: "quota" | "stream-failing" | "configured" | null };

// Ids only: never a stream key, a title or a description.
export type BroadcastRecovery = { at: number; outcome: "created" | "refused" | "failed"; previousId: string; newId: string | null; restarted: boolean };
// What the client records as a security event (controller/store/events.ts recordSecurityEvent).
export type RecoveryEvent = { type: "broadcast_recreated" | "broadcast_recreate_refused"; severity: "high"; details: Record<string, unknown> };

// Counts only: never chat text, authors or viewers' channels.
export type ChatWarning = { at: number; silentMinutes: number; viewers: number; replaced: boolean };

const WATCHDOG_MS = 15 * 60_000; // how often the silence watchdog looks (no API call unless it acts)
const RECOVER_IDLE_MAX_MS = 30 * 60_000; // the recovery's checks back off up to this while there is nothing to do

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
  backoffMs?: number;
  maxBackoffMs?: number;
  idlePollMs?: number; // the first wait before looking for a broadcast again when none is live; it doubles
  idleMaxMs?: number; // up to this
  streamRetryMs?: number; // after the stream fails 3 times in a row, list polling for this long
  streamRecheckMs?: number; // after the stream did not fit the quota, list polling this long before it is checked again
  resetMarginMs?: number; // after quotaExceeded, how long past Google's reset to resume
  pageSize?: number; // maxResults, 200 to 2000
  chatCheckMs?: number; // how often the chat id is checked against the video's active one (videos.list, 1 unit)
  silentWarnMs?: number; // live with viewers and nothing received this long: re-resolve the chat id once and warn
  // The broadcast recovery (issue #412). Without a live key (or with the test key equal to it) it never runs.
  streamKey?: string; // YT_STREAM_KEY: the stream a new broadcast is bound to (compared in memory, never logged)
  testStreamKey?: string; // YT_TEST_STREAM_KEY: never bound
  restartStream?: () => void; // reconnects fm-stream when auto-start does not fire (the browser-restart trigger file)
  recordSecurityEvent?: (event: RecoveryEvent) => void;
  recoverAfterMs?: number; // how long the wait for a broadcast lasts before the recovery looks
  recoverCheckMs?: number; // how often it looks then (backing off to 30 min while there is nothing to do)
  autoStartWaitMs?: number; // after the bind, how long auto-start has before the stream is reconnected
  recreateMinIntervalMs?: number; // at most one broadcast created this often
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
export type QuotaState = { day: string; used: number; replies: number; exhaustedUntil: number | null };

export class QuotaBudget {
  #perDay: number;
  #now: () => number;
  #day = "";
  #used = 0;
  #replies = 0;
  #exhaustedUntil: number | null = null; // YouTube answered quotaExceeded: no calls until then
  #streamUsed = 0; // what the stream spent today, and since when
  #streamSince = 0;

  constructor(perDay = QUOTA_PER_DAY, now: () => number = Date.now) {
    this.#perDay = perDay;
    this.#now = now;
  }

  #roll() {
    const day = pacificDay(this.#now());
    if (day !== this.#day) {
      this.#day = day;
      this.#used = 0;
      this.#replies = 0;
      this.#streamUsed = 0;
      this.#streamSince = 0;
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

  spend(units: number, reply = false, stream = false): void {
    this.#roll();
    this.#used += units;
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

  // Whether the stream, at the rate it spent today, still fits until the reset after the replies still to come.
  streamFits(replyReserve: number, passMs: number = PASS_MS): boolean {
    this.#roll();
    const free = this.remaining() - this.replyReserveUnits(replyReserve, passMs);
    if (free < COSTS.stream + COSTS.streamResponse) return false;
    if (!this.#streamSince) return true;
    const elapsed = Math.max(STREAM_RATE_MIN_MS, this.#now() - this.#streamSince);
    return (this.#streamUsed / elapsed) * msUntilPacificMidnight(this.#now()) <= free;
  }

  remaining(): number {
    this.#roll();
    return Math.max(0, this.#perDay - this.#used);
  }

  snapshot() {
    this.#roll();
    const now = this.#now();
    return { day: this.#day, used: this.#used, perDay: this.#perDay, resetAt: now + msUntilPacificMidnight(now), exhaustedUntil: this.#exhaustedUntil };
  }

  state(): QuotaState {
    this.#roll();
    return { day: this.#day, used: this.#used, replies: this.#replies, exhaustedUntil: this.#exhaustedUntil };
  }

  // A count saved by an earlier run: it goes on only on the same Pacific day.
  restore(saved: Partial<QuotaState> | null | undefined): void {
    this.#roll();
    if (!saved || saved.day !== this.#day) return;
    const used = Number(saved.used);
    const replies = Number(saved.replies);
    if (Number.isFinite(used) && used > this.#used) this.#used = used;
    if (Number.isFinite(replies) && replies > this.#replies) this.#replies = replies;
    const until = Number(saved.exhaustedUntil);
    if (saved.exhaustedUntil != null && Number.isFinite(until) && until > this.#now()) this.#exhaustedUntil = until;
  }

  // How long to wait before the next list call: never faster than YouTube asks, and slow enough that the
  // day's remaining list calls fit after the replies still to come.
  pollDelay(pollingIntervalMs: number, replyReserve: number, passMs: number = PASS_MS): number {
    const reserve = this.replyReserveUnits(replyReserve, passMs);
    const forLists = this.remaining() - reserve;
    const untilReset = msUntilPacificMidnight(this.#now());
    const calls = Math.floor(forLists / COSTS.list);
    if (calls < 1) return untilReset;
    return Math.max(pollingIntervalMs, Math.ceil(untilReset / calls));
  }
}

// ---- the chat --------------------------------------------------------------------------------------------

export type ResolvedOptions = Required<Omit<YouTubeOptions, "replyReserve" | "passMs" | "cacheFile">> & { replyReserve: () => number; passMs: () => number; cacheFile: string | null };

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
  const pass = given.passMs ?? PASS_MS;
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
    silentWarnMs: 2 * 3600_000,
    streamKey: "",
    testStreamKey: "",
    restartStream: () => {},
    recordSecurityEvent: () => {},
    recoverAfterMs: 6 * 60_000,
    recoverCheckMs: 2 * 60_000,
    autoStartWaitMs: 2 * 60_000,
    recreateMinIntervalMs: 3600_000,
    now: Date.now,
    setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimer: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    log: (line: string) => console.log(line),
    ...given,
    cacheFile: given.cacheFile ?? null,
    replyReserve: typeof reserve === "function" ? reserve : () => reserve,
    passMs: typeof pass === "function" ? pass : () => pass,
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
  #listReason: "quota" | "stream-failing" | null = null; // why list polling took over from the stream
  #listEveryMs: number | null = null; // the last list delay chosen
  #status: YouTubeStatus;
  #savedAt = 0; // when the cache file was last written
  #checkTimer: unknown = null; // the chat id check, apart from the read tick
  #nextCheckAt = 0; // when the chat id is next checked against the video's active one
  #checking = false;
  #lastReceivedAt = 0; // the last message delivered, or when the current chat id was set
  #silenceActed = false; // the watchdog re-resolved for this silence: not again until a message arrives
  // The broadcast recovery (issue #412).
  #waitingSince: number | null = null; // since when the client waits for a broadcast
  #recoverNextAt = 0; // the recovery's next look
  #recoverIdle = 0; // consecutive looks with nothing to do
  #recoverReason = ""; // the last "nothing to do" reason logged, so it is logged once
  #recovering = false;
  #recreatedAt: number | null = null; // the last creation (kept in the cache file)
  #refusedFor: string | null = null; // the ended broadcast already handled (created from, or refused): one event each
  #autoStartTimer: unknown = null;

  constructor(options: YouTubeOptions) {
    super();
    this.#o = resolveYouTubeOptions(options);
    this.#quota = new QuotaBudget(this.#o.quotaPerDay, this.#o.now);
    this.#status = { state: "stopped", transport: this.#o.transport, reading: { transport: this.#o.transport, everyMs: null, reason: null }, liveChatId: null, quota: this.#quota.snapshot(), nextPollAt: null, lastError: null, received: 0, replies: 0, chatWarning: null, broadcastRecovery: null };
  }

  status(): YouTubeStatus {
    return { ...this.#status, reading: this.#reading(), quota: this.#quota.snapshot() };
  }

  #reading(): ChatReading {
    if (this.#status.transport === "stream") return { transport: "stream", everyMs: null, reason: null };
    const reason = this.#o.transport === "list" ? "configured" : this.#listReason;
    return { transport: "list", everyMs: this.#listEveryMs, reason };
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

  // One reply per round (the controller's limiter caps the day). Skipped, never queued, when there is no live
  // chat or no quota left for it.
  // false when the reply was not posted: the round then shows no "La radio le respondió al chat" (#443).
  async send(text: string): Promise<boolean> {
    const message = withBotPrefix(text, REPLY_MAX);
    if (!this.#chat) return this.#skip("youtube: reply skipped, no live chat");
    if (this.#quota.exhaustedUntil() !== null) return this.#skip("youtube: reply skipped, quota exhausted until the reset");
    if (this.#quota.remaining() < COSTS.insert) return this.#skip("youtube: reply skipped, no quota left today");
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

  #skip(line: string): false {
    this.#o.log(line);
    return false;
  }

  #set(state: YouTubeState, extra: Partial<YouTubeStatus> = {}) {
    const changed = state !== this.#status.state || (extra.transport && extra.transport !== this.#status.transport);
    this.#status = { ...this.#status, state, ...extra };
    if (state === "live") {
      this.#waitingSince = null;
      this.#recoverNextAt = 0;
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
    if (this.#quota.streamFits(this.#o.replyReserve(), this.#o.passMs())) return true;
    this.#streamTooCostly();
    return false;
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
    this.#o.log(`youtube: the stream would eat the reply reserve; list polling for ${Math.round(recheck / 60_000)} min, then the stream if it fits`);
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
      const wait = await this.#poll();
      this.#backoff = 0;
      // Polling is the fallback: once its time is up, the next tick tries the stream again.
      this.#schedule(this.#o.transport === "stream" ? Math.min(wait, Math.max(0, this.#listUntil - this.#o.now())) : wait);
    } catch (err) {
      this.#handle(err as Error);
    }
  }

  #handle(err: Error) {
    const message = err.message;
    if (err instanceof ApiError && err.reason === "quotaExceeded") return this.#quotaExhausted();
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

  #spend(units: number, reply = false, stream = false) {
    this.#quota.spend(units, reply, stream);
    this.#saveCache();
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

  async #findBroadcast() {
    const out = await this.#api("GET", "/liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=5", COSTS.broadcasts);
    const live = (out.items || []).find((b: any) => b?.snippet?.liveChatId);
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
    const watchdog = Math.min(WATCHDOG_MS, this.#o.silentWarnMs);
    this.#checkTimer = this.#o.setTimer(() => void this.#onCheck(), Math.min(this.#o.chatCheckMs, watchdog, due, this.#recoverDue()));
  }

  async #onCheck() {
    this.#checkTimer = null;
    if (!this.#onMessage) return;
    try {
      await this.#recover();
      // A replaced id is read at once: the read tick closes nothing, #forgetChat already closed the stream.
      if (await this.#watchdog()) this.#schedule(0);
      else if (this.#chat && this.#o.now() >= this.#nextCheckAt && (await this.#checkChat())?.replaced) this.#schedule(0);
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") return this.#quotaExhausted();
      // The next check (or the read tick, which handles its own errors) tries again.
      this.#o.log(`youtube: chat id check failed: ${(err as Error).message}`);
    } finally {
      if (this.#onMessage && this.#checkTimer === null && this.#quota.exhaustedUntil() === null) this.#armCheck();
    }
  }

  // Live, and nothing received for silentWarnMs: one videos.list call. With viewers, that answer re-resolves the
  // chat id (once until a message arrives) and sets the warning. Returns whether the chat id was replaced.
  async #watchdog(): Promise<boolean> {
    if (this.#status.state !== "live" || !this.#chat || this.#silenceActed) return false;
    const silent = this.#o.now() - this.#lastReceivedAt;
    if (silent < this.#o.silentWarnMs) return false;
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
    if (!chat || this.#checking || this.#quota.exhaustedUntil() !== null) return null;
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

  // Only with a live key that is not the test key's.
  #recoveryOn(): boolean {
    return Boolean(this.#o.streamKey) && this.#o.streamKey !== this.#o.testStreamKey;
  }

  // How long until the recovery's next look, for the check timer; Infinity when it has nothing to do.
  #recoverDue(): number {
    if (!this.#recoveryOn() || this.#status.state !== "waiting-broadcast" || this.#waitingSince === null) return Infinity;
    return Math.max(0, Math.max(this.#waitingSince + this.#o.recoverAfterMs, this.#recoverNextAt) - this.#o.now());
  }

  // Nothing to do this time: look again later and later, and log the reason once.
  #recoverLater(reason: string) {
    this.#recoverNextAt = this.#o.now() + Math.min(RECOVER_IDLE_MAX_MS, this.#o.recoverCheckMs * 2 ** this.#recoverIdle);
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
      if (this.#recreatedAt !== null && now - this.#recreatedAt < this.#o.recreateMinIntervalMs) return this.#refuse(String(previous.id), now - this.#recreatedAt);
      const need = COSTS.videos + COSTS.broadcastInsert + COSTS.bind + COSTS.videoUpdate + COSTS.broadcasts;
      if (this.#quota.remaining() < need) return this.#recoverLater("not enough quota left today");
      if (!previous.snippet?.title || !previous.status?.privacyStatus) return this.#recoverLater("the previous broadcast has no title or privacy");
      await this.#recreate(previous, String(stream.id));
    } catch (err) {
      if (err instanceof ApiError && err.reason === "quotaExceeded") throw err;
      this.#recoverNextAt = this.#o.now() + this.#o.recoverCheckMs;
      this.#o.log(`youtube: broadcast recovery failed: ${(err as Error).message}`);
    } finally {
      this.#recovering = false;
    }
  }

  // A creation due within the hour after the last one: no API write, one event for this ended broadcast, and the
  // next look once the hour is over.
  #refuse(previousId: string, sinceLast: number) {
    this.#recoverNextAt = this.#recreatedAt! + this.#o.recreateMinIntervalMs;
    if (this.#refusedFor === previousId) return;
    this.#refusedFor = previousId;
    this.#saveCache(true);
    const minutes = Math.floor(sinceLast / 60_000);
    const limit = Math.round(this.#o.recreateMinIntervalMs / 60_000);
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
    const status: Record<string, unknown> = { privacyStatus: previous.status.privacyStatus };
    if (typeof previous.status.selfDeclaredMadeForKids === "boolean") status.selfDeclaredMadeForKids = previous.status.selfDeclaredMadeForKids;
    const body = { snippet: { title, description, scheduledStartTime: new Date(this.#o.now()).toISOString() }, status, contentDetails: { ...details, enableAutoStart: true, enableAutoStop: false } };
    const created = await this.#api("POST", "/liveBroadcasts?part=snippet,status,contentDetails", COSTS.broadcastInsert, body);
    const newId = String(created.id || "");
    // From here the attempt counts against the cap, so a half-made broadcast is not repeated within the hour.
    this.#recreatedAt = this.#o.now();
    this.#refusedFor = previousId;
    this.#recoverNextAt = this.#recreatedAt + this.#o.recreateMinIntervalMs;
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
    return { activeLiveChatId: typeof active === "string" && active ? active : null, viewers: Number.isFinite(viewers) && viewers > 0 ? viewers : 0 };
  }

  // ---- reading: liveChatMessages.streamList ----------------------------------------------------------------

  async #openStream() {
    const chat = this.#chat!;
    const token = await this.#accessToken();
    if (this.#quota.remaining() < COSTS.stream) return this.#quotaExhausted();
    this.#spend(COSTS.stream, false, true);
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
      }
    });
    call.on("error", (err: any) => {
      if (call !== this.#call) return;
      this.#call = null;
      if (err.code === grpc.status.CANCELLED) return;
      void this.#streamError(err, answered);
    });
    call.on("end", () => {
      if (call !== this.#call) return;
      this.#call = null;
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
        this.#listEveryMs = this.#quota.pollDelay(Number(out.pollingIntervalMillis) || 0, this.#o.replyReserve(), this.#o.passMs());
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
    const token = await this.#accessToken();
    const res = await fetch(`${this.#o.apiBase}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out: any = await res.json().catch(() => ({}));
    const reason = res.ok ? "" : out?.error?.errors?.[0]?.reason || out?.error?.status || String(res.status);
    // Google charges every call it answers, a refused one (401) too, but not a quotaExceeded answer.
    if (reason !== "quotaExceeded") this.#spend(cost, reply && res.ok);
    if (res.ok) return out;
    if (res.status === 401 && !retried) {
      await this.#accessToken(true);
      return this.#api(method, path, cost, body, reply, true);
    }
    throw new ApiError(res.status, reason, `${method} ${path.split("?")[0]}: ${res.status} ${reason}`);
  }
}
