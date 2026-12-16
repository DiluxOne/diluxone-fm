// The public feed (#331): what the radio already computes, pushed to its public site (radio.pablodiloreto.com,
// site/ingest.mjs) so technical viewers see live how it works, without one extra token. It only listens: the
// controller hands it the vote it sends the scene, each pass report, the security events, the block and track,
// the spend, Claude's status, the weather, the day's totals and the beach log's lines (#332), and it builds new, small
// objects from them.
//
// Every message is `{v: 1, type, at, seq, data}` and is checked against schema/public-feed.schema.json, an
// allow-list (closed objects, enums and catalog patterns, no free text) before it is queued: chat text, authors,
// handles, channel ids, the bot's reply, what Claude received and security excerpts never leave the radio. A message
// that fails is dropped and counted (`dropped.invalid`); the log says its type and the failed keyword only.
//
// The transport never touches the radio's timing: messages wait in a bounded queue (200, the oldest dropped first)
// and go out in batches every flushMs as one HTTPS POST of `{v: 1, messages}`, with `Authorization: Bearer <token>`,
// `X-FM-Timestamp` (ms) and `X-FM-Signature: sha256=<hex HMAC-SHA256(token, timestamp + "." + body)>`. The fetch is
// fire-and-forget with a 5 s timeout; a failure backs off 1 s, 2 s, 4 s … up to 60 s, messages older than 2 minutes
// are dropped, and the first send after a failure carries a fresh `state` snapshot, so the site catches up alone.
// Every call is wrapped: an exception inside the feed is counted, never thrown to a pass, a block or the socket.
import { createHmac } from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/public-feed.schema.json" with { type: "json" };
import genres from "../scene/genres.js";
import weatherModel from "../scene/weather-model.js";
import sceneClock from "../scene/clock.js";
import { label as catalogLabel, splitGenre, type Field } from "./decide.ts";
import { requestLabel, type DayStats } from "./usage.ts";
import { impersonatesBot } from "./validation.ts";
import type { BrainStatus } from "./settings.ts";

export const FEED_VERSION = 1;
export const QUEUE_MAX = 200;
export const BATCH_MAX = 50;
export const FLUSH_MS = 2_000;
export const SEND_TIMEOUT_MS = 5_000;
export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
export const STALE_MS = 120_000;
export const PASSES_KEPT = 10;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type FeedType = "vote" | "pass" | "block" | "blocked" | "spend" | "brain" | "weather" | "daily" | "state" | "beach";
export type FeedMessage = { v: 1; type: FeedType; at: number; seq: number; data: Record<string, unknown> };
export type Kinds = { link: number; injection: number; impersonation: number; abuse: number };
export type FeedCounters = { sent: number; failed: number; batches: number; queued: number; errors: number; dropped: { invalid: number; overflow: number; stale: number; refused: number }; retryMs: number };

type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; ok?: boolean; headers?: { get(name: string): string | null } }>;

export type PublicFeedOptions = {
  url: string; // FM_SITE_INGEST_URL: the site's /ingest, fixed by the environment
  token: string; // FM_PUBLIC_FEED_TOKEN: the Bearer token and the HMAC key
  fetch?: Fetch;
  clock?: Clock;
  log?: (line: string) => void;
  flushMs?: number;
  queueMax?: number;
  seqStart?: number; // the first seq; by default the boot time in µs, so a restart keeps it growing
};

const REAL_CLOCK: Clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

const ajv = new Ajv2020({ allErrors: false });
ajv.addSchema(schema);
const checkMessage = ajv.getSchema(`${schema.$id}#/$defs/message`)!;
const checkBody = ajv.getSchema(schema.$id)!;

// The signature the site checks (site/ingest.mjs): HMAC-SHA256 over the timestamp, a dot and the exact body.
export function sign(token: string, timestamp: string, body: string): string {
  return "sha256=" + createHmac("sha256", token).update(`${timestamp}.${body}`).digest("hex");
}

// Whether a message passes the allow-list; the reason is the failed keyword and where, never the value.
export function checkFeedMessage(message: unknown): { ok: true } | { ok: false; reason: string } {
  if (checkMessage(message)) return { ok: true };
  const e = checkMessage.errors?.[0];
  return { ok: false, reason: e ? `${e.keyword} at ${e.instancePath || "/"}` : "invalid" };
}
export function checkFeedBody(body: unknown): boolean {
  return Boolean(checkBody(body));
}

const emptyKinds = (): Kinds => ({ link: 0, injection: 0, impersonation: 0, abuse: 0 });
const addKinds = (a: Kinds, b: Kinds): Kinds => ({ link: a.link + b.link, injection: a.injection + b.injection, impersonation: a.impersonation + b.impersonation, abuse: a.abuse + b.abuse });
const anyKind = (k: Kinds) => k.link + k.injection + k.impersonation + k.abuse > 0;
const int = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
const usd = (n: unknown) => Math.round(Math.max(0, num(n)) * 1e6) / 1e6;
const len = (a: unknown) => (Array.isArray(a) ? a.length : 0);

// A drop reason (controller/filter.ts) in the public kinds; the rest (empty, repeat, blocked, screen) are not attacks.
export function publicKind(reason: string): keyof Kinds | null {
  if (reason === "link") return "link";
  if (reason === "manipulation") return "injection";
  if (reason === "abuse" || reason === "harm" || reason === "sexual") return "abuse";
  return null;
}

// ---- reducers: each builds a new object from catalog values and counts ---------------------------------------

type VoteIn = { fields: { field: string; onAir: { value: string; label: string }; values: { value: string; label: string; votes: number }[] }[]; options?: { n: number; value: string; label: string; votes: number }[] | null };
export function voteData(vote: VoteIn) {
  return {
    // The closed vote's options (#486): number, catalog value, label (lower case, as the catalog writes it) and count.
    options: vote.options ? vote.options.map((o) => ({ n: int(o.n), value: String(o.value), label: String(o.label).toLowerCase(), count: int(o.votes) })) : null,
    fields: vote.fields.map((f) => ({
      field: f.field,
      onAir: { value: String(f.onAir.value), label: String(f.onAir.label) },
      values: f.values.map((v) => ({ value: String(v.value), label: String(v.label), count: int(v.votes) })),
    })),
  };
}

type Msg = { author?: string };
type PassIn = {
  round?: number;
  skipped?: string;
  capped?: boolean;
  fallback?: boolean;
  accepted: Msg[];
  dropped: { message: Msg; reason: string }[];
  greetings: Msg[];
  overflow?: number;
  input?: unknown;
  decision?: { scene: { waves: number; estelita: string }; music: { genre: string; style?: string; vibe: string; bpm: number } };
  decided?: { changes: { field: string; value: string; votes: number }[] };
  brainMs?: number;
  usage?: { inputTokens?: number; cacheReadTokens?: number; cacheCreationTokens?: number; outputTokens?: number; costUsd?: number };
};
export function passData(r: PassIn) {
  const accepted = len(r.accepted);
  const called = r.brainMs !== undefined;
  // What the classifier left unread went to Claude (or would have, past the hourly cap): its items' authors.
  const unread = (r.input as { messages?: { authors?: number }[] } | undefined)?.messages;
  const toClaude = called && Array.isArray(unread) ? Math.min(accepted, unread.reduce((n, m) => n + Math.max(1, int(m?.authors)), 0)) : 0;
  const u = r.usage;
  const d = r.decision;
  return {
    pass: typeof r.round === "number" ? int(r.round) : null,
    skipped: r.skipped ?? null,
    messages: accepted + len(r.dropped) + len(r.greetings) + int(r.overflow),
    accepted,
    dropped: len(r.dropped),
    greetings: len(r.greetings),
    byCode: accepted - toClaude,
    toClaude,
    called,
    capped: Boolean(r.capped),
    fallback: Boolean(r.fallback),
    changes: (r.decided?.changes || []).slice(0, 5).map((c) => ({ field: c.field, value: String(c.value), label: catalogLabel(c.field as Field, String(c.value)), votes: int(c.votes) })),
    decision: d
      ? { waves: Math.round(num(d.scene.waves) * 100) / 100, estelita: d.scene.estelita, genre: d.music.genre, style: d.music.style ?? null, vibe: d.music.vibe, bpm: int(d.music.bpm) }
      : null,
    brainMs: called ? Math.round(num(r.brainMs)) : 0,
    tokens: { input: u ? int(u.inputTokens) + int(u.cacheReadTokens) + int(u.cacheCreationTokens) : 0, output: u ? int(u.outputTokens) : 0 },
    costUsd: u ? usd(u.costUsd) : 0,
  };
}

// What a pass's drops that are not security events add to the attacks: links, and authors named like the radio.
export function passKinds(r: PassIn): Kinds {
  const k = emptyKinds();
  for (const d of r.dropped || []) {
    if (d.reason === "link") k.link++;
    else if (d.reason === "screen" && impersonatesBot(String(d.message?.author ?? ""))) k.impersonation++;
  }
  return k;
}

export type BlockIn = { number: number; music: { genre: string; style?: string; vibe: string; bpm: number }; composedBy?: "claude" | "generator" | "repertoire" | "library" | null; track?: number | null };
export function blockData(b: BlockIn) {
  return {
    number: int(b.number),
    genre: b.music.genre,
    style: b.music.style && b.music.style !== genres.STYLES[b.music.genre]?.[0] ? b.music.style : null,
    vibe: b.music.vibe,
    bpm: int(b.music.bpm),
    composedBy: b.composedBy ?? null,
    track: typeof b.track === "number" ? int(b.track) : null,
  };
}

export type SpendIn = { todayUsd: number; monthUsd: number; dailyCapUsd: number; monthlyCapUsd: number };
export const spendData = (s: SpendIn) => ({ todayUsd: usd(s.todayUsd), monthUsd: usd(s.monthUsd), dailyCapUsd: usd(s.dailyCapUsd), monthlyCapUsd: usd(s.monthlyCapUsd) });

// Claude on, off (by hand, by schedule or by the budget) or on autopilot (failing). Never the until time.
export function brainData(status: BrainStatus, runner: string) {
  if (!status.on) return { status: "off", reason: status.reason === "schedule" ? "schedule" : status.reason === "budget" ? "budget" : "manual" };
  if (runner === "autopilot") return { status: "autopilot", reason: "failure" };
  return { status: "on", reason: null };
}

type WeatherIn = { temperature: number; description: string; precipitation?: { rain?: number; showers?: number; snow?: number }; sunrise?: string; sunset?: string };
export function weatherData(w: WeatherIn, now: number) {
  const p = w.precipitation;
  const sun = w.sunrise && w.sunset ? { sunrise: w.sunrise, sunset: w.sunset } : undefined;
  return {
    temperature: Math.round(num(w.temperature) * 10) / 10,
    description: w.description,
    precipitation: p ? Math.round((num(p.rain) + num(p.showers) + num(p.snow)) * 10) / 10 : 0,
    timeOfDay: weatherModel.periodAt(sceneClock.argentinaHour(sceneClock.now(now)), sun),
  };
}

// The day's totals, catalog only: the summary's request labels are kept only when they are a catalog genre or vibe
// (a free label may name an artist).
const GENRE_BY_LABEL = new Map<string, string>();
const VIBE_BY_LABEL = new Map<string, string>();
for (const id of genres.ORDER) {
  for (const l of [id, genres.get(id).name, catalogLabel("music.genre", id)]) GENRE_BY_LABEL.set(requestLabel(l, []) || id, id);
  for (const s of genres.STYLES[id] || []) GENRE_BY_LABEL.set(requestLabel(genres.get(id, s).name, []) || id, s === genres.STYLES[id][0] ? id : `${id}/${s}`);
}
for (const v of ["chill", "upbeat", "night"]) VIBE_BY_LABEL.set(requestLabel(catalogLabel("music.vibe", v), []) || v, v);

export function dailyData(day: Pick<DayStats, "date" | "rounds" | "requests" | "genreMinutes" | "filteredBy" | "inputTokens" | "cacheReadTokens" | "cacheCreationTokens" | "outputTokens" | "costUsd">, impersonation = 0) {
  const genresAsked: Record<string, number> = {};
  const vibesAsked: Record<string, number> = {};
  for (const [label, n] of Object.entries(day.requests || {})) {
    const g = GENRE_BY_LABEL.get(label);
    const v = VIBE_BY_LABEL.get(label);
    if (g) genresAsked[g] = (genresAsked[g] || 0) + int(n);
    else if (v) vibesAsked[v] = (vibesAsked[v] || 0) + int(n);
  }
  const minutes: Record<string, number> = {};
  for (const [g, n] of Object.entries(day.genreMinutes || {})) if (genres.ORDER.includes(splitGenre(g).genre)) minutes[g] = int(n);
  const f = (day.filteredBy || {}) as Record<string, number>;
  return {
    date: day.date,
    passes: int(day.rounds),
    genres: genresAsked,
    vibes: vibesAsked,
    genreMinutes: minutes,
    blocked: { link: int(f.link), injection: int(f.manipulation), impersonation: int(impersonation), abuse: int(f.abuse) + int(f.harm) + int(f.sexual) },
    tokens: { input: int(day.inputTokens) + int(day.cacheReadTokens) + int(day.cacheCreationTokens), output: int(day.outputTokens) },
    costUsd: usd(day.costUsd),
  };
}

// ---- the feed ------------------------------------------------------------------------------------------------

export type PublicFeed = ReturnType<typeof createPublicFeed>;

export function createPublicFeed(opts: PublicFeedOptions) {
  const clock = opts.clock ?? REAL_CLOCK;
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init));
  const log = opts.log ?? ((line: string) => console.log(line));
  const flushMs = opts.flushMs ?? FLUSH_MS;
  const queueMax = opts.queueMax ?? QUEUE_MAX;
  let seq = opts.seqStart ?? Date.now() * 1000;
  const counters: FeedCounters = { sent: 0, failed: 0, batches: 0, queued: 0, errors: 0, dropped: { invalid: 0, overflow: 0, stale: 0, refused: 0 }, retryMs: 0 };
  let queue: FeedMessage[] = [];
  let inflight = false;
  let failures = 0;
  let nextTryAt = 0;
  let needState = false;
  let closed = false;
  let timer: unknown = null;

  // The last of each, for the state snapshot.
  const last: { vote: unknown; block: unknown; spend: unknown; brain: unknown; weather: unknown; daily: unknown } = { vote: null, block: null, spend: null, brain: null, weather: null, daily: null };
  let passes: { at: number; pass: unknown }[] = [];
  let pendingKinds = emptyKinds();
  let blockedHours: { hour: number; kinds: Kinds }[] = [];
  let impersonationToday = { date: "", n: 0 };

  const guard =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A): void => {
      try {
        if (!closed) fn(...args);
      } catch (err) {
        counters.errors++;
        log(JSON.stringify({ public_feed: "error", where: fn.name || "call", error: (err as Error)?.name || "Error" }));
      }
    };

  function make(type: string, data: unknown): FeedMessage {
    return { v: FEED_VERSION, type: type as FeedType, at: clock.now(), seq: ++seq, data: data as Record<string, unknown> };
  }

  // Into the queue when it passes the allow-list; otherwise dropped and counted.
  function enqueue(type: string, data: unknown): boolean {
    const message = make(type, data);
    const check = checkFeedMessage(message);
    if (!check.ok) {
      counters.dropped.invalid++;
      log(JSON.stringify({ public_feed: "invalid", type: /^[a-z]{1,10}$/.test(type) ? type : "unknown", reason: check.reason }));
      return false;
    }
    queue.push(message);
    while (queue.length > queueMax) {
      queue.shift();
      counters.dropped.overflow++;
    }
    counters.queued = queue.length;
    return true;
  }

  function blocked24h(now: number): Kinds {
    const from = Math.floor((now - DAY_MS) / HOUR_MS);
    blockedHours = blockedHours.filter((b) => b.hour > from);
    return blockedHours.reduce((k, b) => addKinds(k, b.kinds), emptyKinds());
  }
  function addBlocked(kinds: Kinds, now: number) {
    const hour = Math.floor(now / HOUR_MS);
    const slot = blockedHours.find((b) => b.hour === hour);
    if (slot) slot.kinds = addKinds(slot.kinds, kinds);
    else blockedHours.push({ hour, kinds });
    const date = new Date(now - 3 * HOUR_MS).toISOString().slice(0, 10);
    if (impersonationToday.date !== date) impersonationToday = { date, n: 0 };
    impersonationToday.n += kinds.impersonation;
  }

  function stateData() {
    return { vote: last.vote, passes: passes.slice(-PASSES_KEPT), block: last.block, blocked24h: blocked24h(clock.now()), spend: last.spend, brain: last.brain, weather: last.weather, daily: last.daily };
  }

  function schedule() {
    if (closed) return;
    timer = clock.setTimeout(() => {
      timer = null;
      flush();
      schedule();
    }, flushMs);
  }

  function flush() {
    const now = clock.now();
    if (inflight || now < nextTryAt) return;
    // Messages older than STALE_MS are of no use to the site: the next state snapshot says the same.
    const fresh = queue.filter((m) => now - m.at <= STALE_MS);
    if (fresh.length !== queue.length) {
      counters.dropped.stale += queue.length - fresh.length;
      queue = fresh;
    }
    if (!queue.length && !needState) return;
    const batch = queue.splice(0, BATCH_MAX);
    counters.queued = queue.length;
    // After a failure the batch carries a fresh snapshot first, so a site that was down catches up on its own.
    const withState = needState ? [make("state", stateData()), ...batch] : batch;
    const body = JSON.stringify({ v: FEED_VERSION, messages: withState });
    if (!checkFeedBody(JSON.parse(body))) {
      counters.dropped.invalid += withState.length;
      needState = false;
      return;
    }
    const timestamp = String(now);
    const controller = new AbortController();
    const abort = clock.setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    inflight = true;
    let p: Promise<{ status: number; headers?: { get(name: string): string | null } }>;
    try {
      p = doFetch(opts.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.token}`, "X-FM-Timestamp": timestamp, "X-FM-Signature": sign(opts.token, timestamp, body) },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      p = Promise.reject(err);
    }
    // A hanging fetch is cut by the timeout even when it ignores the signal.
    const timeout = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true }));
    Promise.race([p, timeout])
      .then((res) => {
        const status = res.status;
        if (status >= 200 && status < 300) return done(true, withState.length, batch, 0);
        // The site refused the batch itself (bad, too large, replayed): sending it again would not help.
        if ([400, 409, 413, 415, 422].includes(status)) {
          counters.dropped.refused += withState.length;
          return done(true, 0, batch, status);
        }
        const retryAfter = Number(res.headers?.get?.("retry-after"));
        return done(false, 0, batch, status, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0);
      })
      .catch(() => done(false, 0, batch, 0))
      .finally(() => clock.clearTimeout(abort));
  }

  function done(ok: boolean, sent: number, batch: FeedMessage[], status: number, retryAfterMs = 0) {
    inflight = false;
    if (ok) {
      counters.sent += sent;
      if (sent) counters.batches++;
      if (failures) log(JSON.stringify({ public_feed: "resumed", after: failures }));
      failures = 0;
      nextTryAt = 0;
      counters.retryMs = 0;
      needState = false;
      return;
    }
    counters.failed++;
    failures++;
    // The batch goes back in front, within the bound (the oldest are dropped first).
    queue = [...batch, ...queue];
    while (queue.length > queueMax) {
      queue.shift();
      counters.dropped.overflow++;
    }
    counters.queued = queue.length;
    const delay = Math.min(BACKOFF_MAX_MS, Math.max(retryAfterMs, BACKOFF_MIN_MS * 2 ** (failures - 1)));
    counters.retryMs = delay;
    nextTryAt = clock.now() + delay;
    needState = true;
    if (failures === 1 || failures % 10 === 0) log(JSON.stringify({ public_feed: "failed", status: status || null, failures, retry_ms: delay }));
  }

  schedule();

  return {
    // A hand-built message, checked like the rest (the tests' way in).
    push: (type: string, data: unknown): boolean => {
      try {
        return !closed && enqueue(type, data);
      } catch {
        counters.errors++;
        return false;
      }
    },
    vote: guard(function vote(v: VoteIn) {
      last.vote = voteData(v);
      enqueue("vote", last.vote);
    }),
    // A security event: only its reason, as a public kind; it goes out with the pass that follows.
    security: guard(function security(event: { reason: string }) {
      const kind = publicKind(event.reason);
      if (kind && kind !== "link") pendingKinds[kind]++;
    }),
    pass: guard(function pass(report: PassIn & { at?: number }) {
      const data = passData(report);
      const kinds = addKinds(pendingKinds, passKinds(report));
      pendingKinds = emptyKinds();
      const now = clock.now();
      passes = [...passes, { at: now, pass: data }].slice(-PASSES_KEPT);
      enqueue("pass", data);
      if (anyKind(kinds)) {
        addBlocked(kinds, now);
        enqueue("blocked", { kinds });
      }
    }),
    block: guard(function block(b: BlockIn) {
      last.block = blockData(b);
      enqueue("block", last.block);
    }),
    spend: guard(function spend(s: SpendIn) {
      last.spend = spendData(s);
      enqueue("spend", last.spend);
    }),
    brain: guard(function brain(status: BrainStatus, runner: string) {
      const next = brainData(status, runner);
      if (JSON.stringify(next) === JSON.stringify(last.brain)) return;
      last.brain = next;
      enqueue("brain", next);
    }),
    weather: guard(function weather(w: WeatherIn) {
      last.weather = weatherData(w, clock.now());
      enqueue("weather", last.weather);
    }),
    daily: guard(function daily(day: Parameters<typeof dailyData>[0]) {
      last.daily = dailyData(day, impersonationToday.date === day.date ? impersonationToday.n : 0);
      enqueue("daily", last.daily);
    }),
    // A beach-log line (#332): its kind and its template line, nothing else; the schema's enums refuse any other text.
    beach: guard(function beach(line: { kind: string; text: string }) {
      enqueue("beach", { kind: line.kind, text: line.text });
    }),
    state: guard(function state() {
      enqueue("state", stateData());
    }),
    counters: (): FeedCounters => ({ ...counters, dropped: { ...counters.dropped } }),
    close() {
      closed = true;
      if (timer) clock.clearTimeout(timer);
    },
  };
}

// FM_SITE_INGEST_URL and FM_PUBLIC_FEED_TOKEN: the feed is on only with both, and in production only over https.
export function publicFeedConfig(env: Record<string, string | undefined>, mode: string): { url: string; token: string } | null {
  const url = (env.FM_SITE_INGEST_URL || "").trim();
  const token = (env.FM_PUBLIC_FEED_TOKEN || "").trim();
  if (!url || !token) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("FM_SITE_INGEST_URL is not a URL");
  }
  if (parsed.protocol !== "https:" && !(mode === "development" && parsed.protocol === "http:")) throw new Error("FM_SITE_INGEST_URL must be https");
  if (token.length < 32) throw new Error("FM_PUBLIC_FEED_TOKEN is shorter than 32 characters");
  return { url: parsed.toString(), token };
}
