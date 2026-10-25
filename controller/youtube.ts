// The YouTube live chat (docs/SPEC.md 4.4): reads the active broadcast's chat and posts the bot's replies with
// the YouTube Data API v3. OAuth refresh token → access token; liveBroadcasts.list finds the liveChatId;
// liveChatMessages.list follows nextPageToken and honors pollingIntervalMillis; liveChatMessages.insert replies.
//
// Quota: list costs 5 units, insert 20 and liveBroadcasts.list 1, out of 10,000 a day by default, reset at
// midnight Pacific. The replies of the day are reserved first and polling is paced so the rest of the day's
// list calls fit: with the default quota that is about one poll every 3.6 minutes (enough for 3-minute rounds);
// a quota increase from Google makes it follow YouTube's own pollingIntervalMillis.
import { EventEmitter } from "node:events";
import type { ChatMessage, ChatSink, ChatSource } from "./chat.ts";

export const COSTS = { broadcasts: 1, list: 5, insert: 20 } as const;
export const QUOTA_PER_DAY = 10_000;
const API_BASE = "https://www.googleapis.com/youtube/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const BOT_NAME = "DiluxOne FM";
const REPLY_MAX = 200;
const DAY_MS = 86_400_000;

export type YouTubeState = "starting" | "waiting-broadcast" | "live" | "quota-exhausted" | "auth-error" | "error" | "stopped";
export type YouTubeStatus = {
  state: YouTubeState;
  liveChatId: string | null;
  quota: { day: string; used: number; perDay: number };
  nextPollAt: number | null;
  lastError: string | null;
  received: number;
  replies: number;
};

export type YouTubeOptions = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  apiBase?: string; // FM_YOUTUBE_API_BASE
  tokenUrl?: string; // FM_YOUTUBE_TOKEN_URL
  quotaPerDay?: number; // YT_QUOTA_PER_DAY, when Google grants more
  replyReserve?: number | (() => number); // replies a day to keep quota for (the control center's repliesPerDay)
  backoffMs?: number;
  maxBackoffMs?: number;
  idlePollMs?: number; // how often to look for a broadcast when none is live
  pageSize?: number; // maxResults, 200 to 2000
  now?: () => number;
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

export class QuotaBudget {
  #perDay: number;
  #now: () => number;
  #day = "";
  #used = 0;
  #replies = 0;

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
    }
  }

  spend(units: number, reply = false): void {
    this.#roll();
    this.#used += units;
    if (reply) this.#replies++;
  }

  remaining(): number {
    this.#roll();
    return Math.max(0, this.#perDay - this.#used);
  }

  snapshot() {
    this.#roll();
    return { day: this.#day, used: this.#used, perDay: this.#perDay };
  }

  // How long to wait before the next list call: never faster than YouTube asks, and slow enough that the
  // day's remaining list calls fit after the replies still to come.
  pollDelay(pollingIntervalMs: number, replyReserve: number): number {
    const reserve = Math.max(0, replyReserve - this.#replies) * COSTS.insert;
    const forLists = this.remaining() - reserve;
    const untilReset = msUntilPacificMidnight(this.#now());
    const calls = Math.floor(forLists / COSTS.list);
    if (calls < 1) return untilReset;
    return Math.max(pollingIntervalMs, Math.ceil(untilReset / calls));
  }
}

// ---- the chat --------------------------------------------------------------------------------------------

type ResolvedOptions = Required<Omit<YouTubeOptions, "replyReserve">> & { replyReserve: () => number };

class ApiError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string, message: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

export class YouTubeChat extends EventEmitter implements ChatSource, ChatSink {
  #o: ResolvedOptions;
  #quota: QuotaBudget;
  #onMessage: ((message: ChatMessage) => void) | null = null;
  #token: { value: string; expiresAt: number } | null = null;
  #chat: { id: string; botChannel: string } | null = null;
  #pageToken: string | null = null;
  #primed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #backoff = 0;
  #status: YouTubeStatus;

  constructor(options: YouTubeOptions) {
    super();
    const reserve = options.replyReserve ?? 400;
    this.#o = {
      apiBase: API_BASE,
      tokenUrl: TOKEN_URL,
      quotaPerDay: QUOTA_PER_DAY,
      backoffMs: 2000,
      maxBackoffMs: 300_000,
      idlePollMs: 300_000,
      pageSize: 500,
      now: Date.now,
      log: (line: string) => console.log(line),
      ...options,
      replyReserve: typeof reserve === "function" ? reserve : () => reserve,
    } as ResolvedOptions;
    this.#quota = new QuotaBudget(this.#o.quotaPerDay, this.#o.now);
    this.#status = { state: "stopped", liveChatId: null, quota: this.#quota.snapshot(), nextPollAt: null, lastError: null, received: 0, replies: 0 };
  }

  status(): YouTubeStatus {
    return { ...this.#status, quota: this.#quota.snapshot() };
  }

  start(onMessage: (message: ChatMessage) => void): void {
    this.#onMessage = onMessage;
    this.#set("starting");
    this.#schedule(0);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#onMessage = null;
    this.#set("stopped", { nextPollAt: null });
  }

  // One reply per round (the controller's limiter caps the day). Skipped, never queued, when there is no live
  // chat or no quota left for it.
  async send(text: string): Promise<void> {
    const message = text.slice(0, REPLY_MAX);
    if (!this.#chat) return this.#o.log("youtube: reply skipped, no live chat");
    if (this.#quota.remaining() < COSTS.insert) return this.#o.log("youtube: reply skipped, no quota left today");
    const chat = this.#chat;
    const body = { snippet: { liveChatId: chat.id, type: "textMessageEvent", textMessageDetails: { messageText: message } } };
    try {
      const item = await this.#api("POST", "/liveChat/messages?part=snippet", COSTS.insert, body, true);
      this.#status.replies++;
      this.emit("reply", { id: item.id || `yt-reply-${Date.now()}`, author: BOT_NAME, text: message, at: this.#o.now() });
    } catch (err) {
      this.#o.log(`youtube: reply failed: ${(err as Error).message}`);
      if (err instanceof ApiError && err.reason === "quotaExceeded") this.#quotaExhausted();
    }
  }

  #set(state: YouTubeState, extra: Partial<YouTubeStatus> = {}) {
    const changed = state !== this.#status.state;
    this.#status = { ...this.#status, state, ...extra };
    if (changed) {
      this.#o.log(`youtube: ${state}${this.#status.lastError && state !== "live" ? ` (${this.#status.lastError})` : ""}`);
      this.emit("status", this.status());
    }
  }

  #schedule(ms: number) {
    clearTimeout(this.#timer);
    if (!this.#onMessage) return;
    this.#status.nextPollAt = this.#o.now() + ms;
    this.#timer = setTimeout(() => void this.#tick(), ms);
  }

  async #tick() {
    try {
      if (!this.#chat) await this.#findBroadcast();
      if (!this.#chat) return this.#schedule(this.#o.idlePollMs);
      const wait = await this.#poll();
      this.#backoff = 0;
      this.#schedule(wait);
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
      return this.#schedule(this.#o.idlePollMs);
    }
    if (err instanceof ApiError && err.reason === "invalid_grant") {
      this.#set("auth-error", { lastError: message });
      return this.#schedule(this.#o.maxBackoffMs);
    }
    this.#backoff = Math.min(this.#o.maxBackoffMs, this.#backoff ? this.#backoff * 2 : this.#o.backoffMs);
    this.#set("error", { lastError: message });
    this.#schedule(this.#backoff);
  }

  #quotaExhausted() {
    this.#set("quota-exhausted", { lastError: "quotaExceeded" });
    // Until YouTube resets the quota (midnight Pacific), plus a minute.
    this.#schedule(msUntilPacificMidnight(this.#o.now()) + 60_000);
  }

  #forgetChat() {
    this.#chat = null;
    this.#pageToken = null;
    this.#primed = false;
    this.#status.liveChatId = null;
  }

  async #findBroadcast() {
    const out = await this.#api("GET", "/liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=5", COSTS.broadcasts);
    const live = (out.items || []).find((b: any) => b?.snippet?.liveChatId);
    if (!live) {
      this.#set("waiting-broadcast", { lastError: null });
      return;
    }
    this.#forgetChat();
    this.#chat = { id: live.snippet.liveChatId, botChannel: live.snippet.channelId || "" };
    this.#status.liveChatId = this.#chat.id;
  }

  // One list call (and the next pages right away when a page came full). Returns how long to wait.
  async #poll(): Promise<number> {
    const chat = this.#chat!;
    for (;;) {
      const query = new URLSearchParams({ liveChatId: chat.id, part: "snippet,authorDetails", maxResults: String(this.#o.pageSize) });
      if (this.#pageToken) query.set("pageToken", this.#pageToken);
      const out = await this.#api("GET", `/liveChat/messages?${query}`, COSTS.list);
      if (out.offlineAt) throw new ApiError(403, "liveChatEnded", `the chat went offline at ${out.offlineAt}`);
      this.#pageToken = out.nextPageToken || this.#pageToken;
      const items: any[] = out.items || [];
      // The first page is what was said before the radio started listening: it never votes.
      if (this.#primed) for (const item of items) this.#deliver(item, chat);
      this.#primed = true;
      this.#set("live", { lastError: null });
      const pageFull = items.length >= this.#o.pageSize && this.#quota.remaining() >= COSTS.list;
      if (!pageFull) return this.#quota.pollDelay(Number(out.pollingIntervalMillis) || 0, this.#o.replyReserve());
    }
  }

  #deliver(item: any, chat: { botChannel: string }) {
    const s = item?.snippet || {};
    const author = item?.authorDetails || {};
    if (author.channelId && author.channelId === chat.botChannel) return; // its own replies
    if (s.type !== "textMessageEvent" && s.type !== "superChatEvent") return;
    const text = s.textMessageDetails?.messageText ?? s.superChatDetails?.userComment ?? s.displayMessage;
    if (typeof text !== "string" || !text.trim()) return;
    const at = Date.parse(s.publishedAt) || this.#o.now();
    const message: ChatMessage = { id: String(item.id), author: String(author.displayName || "viewer").slice(0, 60), text, at };
    this.#status.received++;
    this.emit("message", message);
    this.#onMessage?.(message);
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
    this.#quota.spend(cost, reply);
    const res = await fetch(`${this.#o.apiBase}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out: any = await res.json().catch(() => ({}));
    if (res.ok) return out;
    const reason = out?.error?.errors?.[0]?.reason || out?.error?.status || String(res.status);
    if (res.status === 401 && !retried) {
      await this.#accessToken(true);
      return this.#api(method, path, cost, body, reply, true);
    }
    throw new ApiError(res.status, reason, `${method} ${path.split("?")[0]}: ${res.status} ${reason}`);
  }
}
