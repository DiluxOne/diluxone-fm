// A round (docs/SPEC.md 4.4 and 6): gather the chat, split the greetings, filter, ask the brain,
// validate, apply to the scene and reply once.
import type { ScreenMessage } from "./screen-messages.ts";
import { EventEmitter } from "node:events";
import clock from "../scene/clock.js";
import genres from "../scene/genres.js";
import weatherModel from "../scene/weather-model.js";
import { autopilotState, BrainHealth, type Mode } from "./autopilot.ts";
import type { Brain, BrainResult } from "./brain.ts";
import type { ChatMessage } from "./chat.ts";
import { requestKey, summarize, type Request } from "./audience.ts";
import { fromName } from "./names.ts";
import { CLEAR_CONFIDENCE, decide, describe, label, type Field, type Tally, inStyle, readAsk, tally, templateReply, uncoveredOf, unclear, visitsOf, visitsResolved, withResolved, type BrainAnswer, type Change, type Held, type State, type Tie, type Uncovered } from "./decide.ts";
import { asksSomething, understand } from "./understand.ts";
import { BlockTally, MUSIC_FIELDS, SCENE_FIELDS, voteMessage, type VoteMessage } from "./block.ts";
import { filterMessages, isGreeting, SECURITY_REASONS, STRIKE_REASONS, type Dropped, type DropReason } from "./filter.ts";
import type { Usage } from "./usage.ts";
import { requestersOf, tierFor, VisitPlanner, type SceneVisit, type Tier, type VisitLine } from "./interactions.ts";
import {
  INTERACTION_KINDS,
  sanitizeName,
  validateDecision,
  replyProblem,
  type ReplyProblem,
  validateInteractions,
  validateOnScreen,
  type Decision,
  type Interaction,
  type InteractionKind,
  type Music,
  type OnScreenItem,
  type Scene,
  type ValidationContext,
} from "./validation.ts";

export const ROUNDS_PER_HOUR = 20;
export const STRIKES_TO_BLOCK = 3; // messages wanting to hurt Estelita, per author and Argentina day
const GREETINGS_KEPT = 10;
const PENDING_KEPT = 5;
export const BRAIN_TIMEOUT_MS = 20_000;
const READINGS_MAX = 100;

export type Reading = { author: string; text: string; reading: string[]; confidence: number; brain?: string[] };

// Each message with the classifier's reading and, when its item went to the brain, what the brain resolved.
function readingsOf(accepted: ChatMessage[], items: (Request & { id: number })[], resolved: NonNullable<BrainAnswer["resolved"]>): Reading[] {
  return accepted.slice(0, READINGS_MAX).map((m) => {
    const u = understand(m.text);
    const item = items.find((i) => i.text === m.text || i.sample_authors.includes(m.author));
    const r = item && resolved.find((x) => x.id === item.id);
    const brain = r && Object.entries(r).filter(([k]) => k !== "id").map(([k, v]) => `${k}=${v}`);
    return { author: m.author, text: m.text, reading: u.hints, confidence: u.confidence, ...(brain && { brain }) };
  });
} // past it, the round's decision stands with the template reply

// What the scene shows: "off" is Claude switched off on purpose (the scene runs on its own, quietly);
// "autopilot" is Claude failing (the scene shows the siesta note).
export type SceneStatus = Mode | "off";

export type SceneMessage =
  | { type: "round"; round: number; scene: Scene; music: Music; screen: string }
  | { type: "greetings"; items: { author: string; text: string }[] }
  | { type: "messages"; items: ScreenMessage[] }
  | { type: "track"; title: string; number: number }
  | { type: "status"; mode: SceneStatus }
  | { type: "next_pass"; seconds: number }
  | { type: "block"; endsAt: number; closesAt: number }
  | VoteMessage
  | { type: "track_sheet"; number: number; sheet: unknown }
  | WeatherMessage
  | ({ type: "interaction" } & SceneVisit)
  | { type: "hello"; mode: "development" | "production" };

export type RoundReport = {
  at: number;
  kind?: "pass"; // a pass of the block (controller/block.ts); none: a whole round (simulations, the eval)
  round?: number;
  skipped?: "no-requests" | "hourly-cap" | "brain-off" | "running";
  accepted: ChatMessage[];
  dropped: Dropped[];
  greetings: ChatMessage[];
  greetingsShown?: number;
  shown?: OnScreenItem[];
  interactions?: Interaction[];
  visits?: { tier: Tier; requesters: number; planned: SceneVisit[] };
  struck?: string[];
  input?: unknown;
  decision?: Decision;
  errors?: string[];
  rejected?: boolean; // the brain answered and validation turned the answer down (a security event)
  usageLimit?: boolean; // the plan's usage limit (a security event)
  brainMs?: number;
  usage?: Usage;
  normalized?: string[]; // what the api engine trimmed to the schema's limits, and a replaced reply
  replyDropped?: ReplyProblem; // Claude's reply was promotion or quoted a viewer: the template went out instead
  withheld?: string[]; // fields left out of a good decision (a chat reply that named an artist)
  decideMs?: number; // the counting part of the round (controller/decide.ts)
  decided?: { changes: Change[]; ties: Tie[]; held: Held[]; waited: boolean };
  fallback?: boolean; // the brain failed, was late or wrote something invalid: the template reply went out
  uncovered?: Uncovered[]; // requests for artists, songs or styles we don't have (the brain says what they were)
  // What each message was read as, by the pre-classifier and (for the items it got) the brain. Chat text: it lives
  // in memory for the control center's "Lo entendió mal" and is never stored with the round.
  readings?: Reading[];
  mode: SceneStatus;
};

// What the control center decides, read at every round (settings change live).
export type RoundPolicy = {
  brainOn: boolean;
  onScreen: { greetings: boolean; kind: boolean; dedications: boolean };
  blockedAuthors: string[];
  blockedWords: string[];
};
const OPEN_POLICY: RoundPolicy = { brainOn: true, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedWords: [] };

export type RoundDeps = {
  brain: Brain;
  broadcast: (message: SceneMessage) => void;
  reply: (text: string) => unknown;
  now?: () => number;
  maxPerHour?: number;
  blocked?: ReadonlySet<string>;
  // When a composer owns the tracks: called when a round changes the genre or the vibe, with the brain's
  // suggested title as a hint. Without it the runner announces the brain's track_title itself.
  // `style`: the artist profile (id) the new music was asked as, for the composer only.
  onMusic?: (change: { music: Music; previous: Music; titleHint?: string; style?: string }) => void;
  policy?: () => RoundPolicy;
  // Each item sent to the brain carries the pre-classifier's reading (default on; the eval turns it off to compare).
  hints?: boolean;
  holdMinutes?: number; // a new genre or vibe holds at least this long (decide.ts HOLD_MINUTES)
  brainTimeoutMs?: number;
  // Adds an author to the control center's blocked list (after STRIKES_TO_BLOCK harmful messages in a day).
  block?: (author: string) => void;
  // Every dropped message that is a security event (SECURITY_REASONS), once: the author and an excerpt of at
  // most SECURITY_EXCERPT_MAX characters. Where it is kept (and pruned after 30 days) is the store's business.
  recordSecurityEvent?: (event: SecurityEvent) => void;
  // The current weather reading (real, or simulated in the dev center): the sky and the time of day are always
  // real, and the waves stay within what this weather allows (decide.ts).
  weather?: () => WeatherMessage | null;
};

// The weather the controller sends the scene (controller/weather.ts, validated by scene/weather-model.js).
export type WeatherMessage = {
  type: "weather";
  temperature: number;
  description: string;
  code?: number;
  cloud?: number;
  precipitation?: { rain: number; showers: number; snow: number };
  wind?: { speed: number; direction: number; gusts?: number };
  visibility?: number;
  isDay?: boolean;
  sunrise?: string;
  sunset?: string;
  moon?: number;
  forced?: boolean;
};

export type SecurityEvent = { at: number; reason: DropReason; author: string; excerpt: string };
export const SECURITY_EXCERPT_MAX = 200;


// A pass decides the scene; the hour is real, but asking for another one still gets its reply.
const PASS_FIELDS: readonly Field[] = [...SCENE_FIELDS, "scene.time_of_day"];
const RESOLVED: [keyof NonNullable<BrainAnswer["resolved"]>[number], Field][] = [["genre", "music.genre"], ["vibe", "music.vibe"], ["bpm", "music.bpm"], ["waves", "scene.waves"], ["estelita", "scene.estelita"]];
const pick = (t: Tally, field: Field): Tally => (t[field] ? { [field]: t[field] } : {});

// How the block's music vote is going, for the brain: the values asked with their votes, and what plays now.
function blockVote(t: Tally, music: Music) {
  return Object.fromEntries(MUSIC_FIELDS.filter((f) => t[f]?.length).map((f) => [f, { now: f === "music.bpm" ? music.bpm : music[f.slice(6) as "genre" | "vibe"], asked: t[f]!.slice(0, 4).map((c) => ({ what: label(f, c.value), votes: c.votes })) }]));
}

// The screen line without Claude: what the chat asks for most, or the line that was already there.
export function describeAsks(t: Tally, fallback: string): string {
  const best = [...MUSIC_FIELDS, ...SCENE_FIELDS].flatMap((f) => (t[f]?.length ? [{ f, c: t[f]![0] }] : [])).sort((a, b) => b.c.votes - a.c.votes)[0];
  if (!best) return fallback;
  return `El chat pide ${label(best.f, best.c.value)} (${best.c.votes} ${best.c.votes === 1 ? "voto" : "votos"})`;
}

export class RoundRunner extends EventEmitter {
  scene: Scene = { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" };
  music: Music = { genre: "bossa", vibe: "chill", bpm: genres.get("bossa").vibes.chill.bpm };
  track = { number: 1, title: "Estelita persigue la espuma" };

  #deps: RoundDeps;
  #now: () => number;
  #health = new BrainHealth();
  #queue: ChatMessage[] = [];
  #round = 0;
  #roundsAt: number[] = [];
  #pending: string[] = [];
  #greetings: { author: string; text: string }[] = [];
  #visits = new VisitPlanner();
  #strikes = new Map<string, { day: string; count: number }>();
  #last: Extract<SceneMessage, { type: "round" }> | null = null;
  #running = false;
  #announced: SceneStatus = "normal"; // what a fresh scene assumes
  #musicChangedAt: number | undefined;
  // The live vote (controller/block.ts): the block's music fields and the pass's scene fields.
  tally = new BlockTally();
  #passes = 0;
  #voteOpen = true; // the block's music vote, until it closes
  #blockStarted = false;

  constructor(deps: RoundDeps) {
    super();
    this.#deps = deps;
    this.#now = deps.now || Date.now;
  }

  // Whether a round has decided the music yet (until then the scene plays the autopilot's choice).
  get decided(): boolean {
    return this.#last !== null || this.#blockStarted;
  }

  // A new track from the composer.
  setTrack(title: string): { number: number; title: string } {
    this.track = { number: this.track.number + 1, title };
    return this.track;
  }

  get mode(): Mode {
    return this.#health.mode;
  }

  #policy(): RoundPolicy {
    return this.#deps.policy ? this.#deps.policy() : OPEN_POLICY;
  }

  // What the scene should show: Claude off on purpose, failing, or deciding.
  get status(): SceneStatus {
    return this.#policy().brainOn ? this.mode : "off";
  }

  // Tells the scene when Claude was switched on or off (by hand, by schedule or by an override).
  refreshStatus(): void {
    const status = this.status;
    if (status === this.#announced) return;
    this.#announced = status;
    this.#deps.broadcast({ type: "status", mode: status });
    this.emit("status", status);
  }

  // A message as it arrives: queued for the next pass, and counted at once (no AI) when the filter lets it
  // through, one vote per author per parameter, the latest winning (controller/block.ts).
  receive(message: ChatMessage): void {
    this.#queue.push(message);
    if (isGreeting(message.text) && !asksSomething(message.text)) return;
    const policy = this.#policy();
    const blocked = new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]);
    const [ok] = filterMessages([message], blocked, policy.blockedWords).accepted;
    if (!ok) return;
    const { ask } = readAsk(ok);
    if (this.tally.add(ok.author, this.#counted(ask.values), ok.text, ask.artist)) this.emit("vote");
  }

  // Once the block's vote closes, music requests wait for the next block's vote.
  #counted(values: Partial<Record<Field, string>>): Partial<Record<Field, string>> {
    if (this.#voteOpen) return values;
    return Object.fromEntries(Object.entries(values).filter(([f]) => !f.startsWith("music."))) as Partial<Record<Field, string>>;
  }

  // The live count per parameter next to what is on air, for the scene's bars.
  vote(block: { endsAt: number; closesAt: number; open: boolean }): VoteMessage {
    return voteMessage(this.tally.tally(), { scene: this.scene, music: this.music }, block);
  }

  // What a scene that just connected needs to show the current state.
  snapshot(): SceneMessage[] {
    const out: SceneMessage[] = [
      { type: "status", mode: this.status },
      { type: "track", title: this.track.title, number: this.track.number },
    ];
    if (this.#last && this.status === "normal") out.push(this.#last);
    if (this.#greetings.length) out.push({ type: "greetings", items: this.#greetings });
    return out;
  }

  async runRound(): Promise<RoundReport> {
    // Rounds never overlap: one that is still waiting for the brain keeps the next one out (its messages wait).
    if (this.#running) return this.#report({ accepted: [], dropped: [], greetings: [], skipped: "running" });
    this.#running = true;
    try {
      return await this.#run();
    } finally {
      this.#running = false;
    }
  }

  // A pass (every passMinutes): Claude resolves only what the classifier could not read since the last pass and
  // writes the texts; the waves and Estelita change by the pass's count. The music waits for the block's close.
  async runPass(): Promise<RoundReport> {
    if (this.#running) return this.#report({ kind: "pass", accepted: [], dropped: [], greetings: [], skipped: "running" });
    this.#running = true;
    try {
      return await this.#pass();
    } finally {
      this.#running = false;
    }
  }

  async #pass(): Promise<RoundReport> {
    const now = this.#now();
    const policy = this.#policy();
    const { accepted, requests, base: intake } = this.#intake(this.#queue.splice(0), now, policy);
    const base = { kind: "pass" as const, ...intake };
    if (!accepted.length) {
      this.tally.clear(SCENE_FIELDS);
      this.emit("vote");
      return this.#report({ ...base, skipped: "no-requests" });
    }
    if (this.mode === "autopilot") this.scene = autopilotState(now).scene;
    const pass = ++this.#passes;
    const weatherNow = this.#deps.weather ? this.#deps.weather() : null;

    const started = performance.now();
    const asks = accepted.map((m) => readAsk(m).ask);
    const summary = summarize(accepted, this.#deps.hints !== false);
    const items = summary.messages.map((m, id) => ({ id, ...m }));
    // Only what the classifier could not read (and the questions), deduplicated and capped by summarize().
    const toBrain = unclear(items);
    const asksQuestion = items.some((m) => m.reading?.includes("question"));
    const start: State = { round: pass, scene: this.scene, music: this.music, screen: this.#last?.screen ?? "", now, weather: weatherNow };
    // The scene's votes since the last pass (one per author), and the requests for another hour, for the reply.
    const sceneCount = (): Tally => ({ ...this.tally.tally(SCENE_FIELDS), ...pick(tally(asks), "scene.time_of_day") });
    let outcome = decide(sceneCount(), start, PASS_FIELDS);
    const picks = visitsOf(asks);
    const decideMs = Math.round((performance.now() - started) * 10) / 10;
    const requesters = requestersOf(accepted);
    const visitors = new Set([...requesters.filter((r) => r.kind !== "play_friend").map((r) => r.author.toLowerCase()), ...picks.filter((p) => p.kind !== "play_friend").map((p) => p.author.toLowerCase())]).size;
    const tier = tierFor(visitors);
    const input = {
      pass,
      argentina_time: clock.hhmm(clock.now(now)),
      current_state: {
        scene: this.scene,
        music: this.music,
        current_track: this.track.title,
        real_time: true,
        period: weatherModel.periodAt(clock.argentinaHour(clock.now(now)), weatherNow),
        ...(weatherNow && { weather: { description: weatherNow.description, temperature: weatherNow.temperature } }),
      },
      audience: { ...summary.audience, messages: accepted.length + requests.dropped.length },
      decided: { ...describe(outcome, { tier, requesters: visitors, names: picks.map((p) => p.name), ...this.visits() }), block_vote: blockVote(this.tally.tally(MUSIC_FIELDS), this.music) },
      messages: toBrain.map(({ id, text, authors, sample_authors, reading }) => ({ id, text, authors, sample_authors, ...(reading && { reading }) })),
      on_screen: [policy.onScreen.kind && "kind", policy.onScreen.dedications && "dedication"].filter(Boolean),
    };

    // Claude off: no call and no reply (the scene runs on its own); the count still moves the waves and Estelita.
    if (!policy.brainOn) {
      this.scene = outcome.decision.scene;
      this.tally.clear(SCENE_FIELDS);
      this.emit("vote");
      return this.#report({ ...base, round: pass, decideMs, skipped: "brain-off" });
    }
    // No call when there is nothing to resolve: the counting and the template go on.
    const result = toBrain.length ? await this.#ask(input) : null;
    const spent = { round: pass, input, decideMs, ...(result && { brainMs: result.durationMs }), ...(result?.usage && { usage: result.usage }), ...(result?.ok && result.normalized && { normalized: result.normalized }) };
    const errors: string[] = [];
    let texts: Pick<Decision, "screen" | "chat_reply" | "on_screen"> | null = null;
    let resolved: Interaction[] = [];
    let uncovered: Uncovered[] = [];
    let brainResolved: BrainAnswer["resolved"] = [];
    if (result?.ok) {
      const brain = result.decision as BrainAnswer;
      brainResolved = brain.resolved || [];
      // Each resolution counts for everyone who sent that item, one vote per author, like any other.
      for (const r of brainResolved) {
        const item = items.find((i) => i.id === r.id);
        if (!item || !toBrain.some((i) => i === item)) continue;
        const values = Object.fromEntries(RESOLVED.flatMap(([k, f]) => (typeof r[k] === "string" ? [[f, r[k]]] : []))) as Partial<Record<Field, string>>;
        for (const m of accepted) if (requestKey(m.text) === requestKey(item.text)) this.tally.add(m.author, this.#counted(values), m.text);
      }
      if (brainResolved.length) {
        outcome = decide(sceneCount(), start, PASS_FIELDS);
        this.emit("vote");
      }
      resolved = visitsResolved(items, brainResolved);
      uncovered = uncoveredOf(items, brainResolved);
      texts = { screen: brain.screen, chat_reply: brain.chat_reply, ...(brain.on_screen && { on_screen: brain.on_screen }) };
    } else if (result) errors.push(result.error);

    const visitNames = [...picks, ...resolved].map((p) => p.name);
    const context: ValidationContext = { round: pass, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) };
    const template = { screen: describeAsks(this.tally.tally(), this.#last?.screen ?? ""), chat_reply: templateReply(outcome, { tier, names: visitNames }, summary.audience.authors, asksQuestion) };
    let rejected = false;
    let check = validateDecision({ ...outcome.decision, ...(texts || template) }, context);
    if (!check.ok && texts) {
      errors.push(...check.errors);
      rejected = true;
      check = validateDecision({ ...outcome.decision, ...template }, context);
    }
    if (!check.ok) return this.#fail({ ...base, ...spent, rejected: true }, [...errors, ...check.errors], false);
    const decision = check.decision;
    const withheldReply = Boolean(check.withheld?.includes("chat_reply"));
    if (withheldReply) decision.chat_reply = template.chat_reply;
    const replyDropped = texts && !withheldReply && decision.chat_reply ? replyProblem(decision.chat_reply, accepted.map((m) => m.text)) : null;
    if (replyDropped) decision.chat_reply = template.chat_reply;
    if (!decision.chat_reply && asksQuestion) decision.chat_reply = template.chat_reply;

    // The waves and Estelita by count; the music stays as it is until the block ends.
    decision.music = this.music;
    this.scene = decision.scene;
    this.#last = { type: "round", round: pass, scene: this.scene, music: this.music, screen: decision.screen };
    this.#deps.broadcast(this.#last);
    this.tally.clear(SCENE_FIELDS);
    this.emit("vote");
    const onScreen = validateOnScreen(decision.on_screen, accepted, { kind: policy.onScreen.kind, dedication: policy.onScreen.dedications });
    if (onScreen.kept.length) this.#showOnScreen(onScreen.kept);
    const visits = validateInteractions([...picks, ...resolved.filter((r) => !picks.some((p) => p.author.toLowerCase() === r.author.toLowerCase()))], accepted.map((m) => m.author));
    const planned = this.#visits.plan(requesters, tier, visits.kept);
    if (planned.length || this.#visits.refused) this.emit("visits", { queued: planned.length, dropped: this.#visits.refused, line: this.visits() });
    this.playInteraction();
    // At most one reply per pass; the limiter keeps the daily cap and the near-duplicate rule.
    if (decision.chat_reply) await this.#deps.reply(decision.chat_reply);
    if (result?.ok && !rejected) this.#health.success();
    else if (result) this.#health.failure(!result.ok && result.usageLimit);
    this.refreshStatus();

    return this.#report({
      ...base,
      ...spent,
      decision,
      decided: { changes: outcome.changes, ties: outcome.ties, held: outcome.held, waited: false },
      ...(check.withheld && { withheld: check.withheld }),
      ...(errors.length && { errors }),
      ...(rejected && { rejected }),
      ...(result && !result.ok && result.usageLimit && { usageLimit: true }),
      ...((result && !texts) || rejected || withheldReply || replyDropped ? { fallback: true } : {}),
      ...(replyDropped && { replyDropped, normalized: [...(spent.normalized || []), `chat_reply dropped (${replyDropped})`] }),
      ...(uncovered.length && { uncovered }),
      readings: readingsOf(accepted, items, brainResolved),
      shown: onScreen.kept,
      interactions: visits.kept,
      visits: { tier, requesters: visitors, planned },
    });
  }

  // The block's vote closes: the next block's music by count with today's rules (ties, the hold rule, bpm ±8).
  // Music requests that come in from now on wait for the next block's vote.
  closeVote(): { music: Music; style?: string; changes: Change[]; ties: Tie[]; held: Held[] } {
    const now = this.#now();
    const start: State = { round: Math.max(1, this.#passes), scene: this.scene, music: this.music, screen: "", now, holdMinutes: this.#deps.holdMinutes, ...(this.#musicChangedAt !== undefined && { lastMusicChangeAt: this.#musicChangedAt }) };
    const outcome = decide(this.tally.tally(MUSIC_FIELDS), start, MUSIC_FIELDS);
    this.tally.clear(MUSIC_FIELDS);
    this.#voteOpen = false;
    this.emit("vote");
    return { music: outcome.decision.music, ...(outcome.style && { style: outcome.style }), changes: outcome.changes, ties: outcome.ties, held: outcome.held };
  }

  // A block starts with its music (decided at the last close, or the hour's for the first one); its vote opens.
  startBlock(music: Music): void {
    // The first block's music is the hour's, not a change the chat made: no hold starts with it.
    const first = !this.#blockStarted;
    if (!first && (music.genre !== this.music.genre || music.vibe !== this.music.vibe)) this.#musicChangedAt = this.#now();
    this.music = { ...music };
    this.#voteOpen = true;
    this.#blockStarted = true;
    // The scene's own autopilot already plays the hour's music: the first block sends no round before a pass.
    if (first && !this.#passes) {
      this.emit("vote");
      return;
    }
    this.#last = { type: "round", round: Math.max(1, this.#passes), scene: this.scene, music: this.music, screen: this.#last?.screen ?? "" };
    this.#deps.broadcast(this.#last);
    this.emit("vote");
  }

  get voteOpen(): boolean {
    return this.#voteOpen;
  }

  async #run(): Promise<RoundReport> {
    const now = this.#now();
    const batch = this.#queue.splice(0);
    const policy = this.#policy();
    const { accepted, requests, base } = this.#intake(batch, now, policy);

    if (!accepted.length) return this.#report({ ...base, skipped: "no-requests" });
    // Claude off (by hand or by schedule): no call at all; the scene keeps going on its own.
    if (!policy.brainOn) return this.#report({ ...base, skipped: "brain-off" });
    this.#roundsAt = this.#roundsAt.filter((t) => now - t < 3600_000);
    if (this.#roundsAt.length >= (this.#deps.maxPerHour ?? ROUNDS_PER_HOUR)) return this.#report({ ...base, skipped: "hourly-cap" });
    this.#roundsAt.push(now);

    if (this.mode === "autopilot") ({ scene: this.scene, music: this.music } = autopilotState(now));
    const round = ++this.#round;
    const weatherNow = this.#deps.weather ? this.#deps.weather() : null;

    // The decision, by counting (controller/decide.ts).
    const started = performance.now();
    const asks = accepted.map((m) => readAsk(m).ask);
    const summary = summarize(accepted, this.#deps.hints !== false);
    const items = summary.messages.map((m, id) => ({ id, ...m }));
    const toBrain = unclear(items);
    const asksQuestion = items.some((m) => m.reading?.includes("question"));
    // The state the round started from: the brain's resolutions are counted against it too.
    const start: State = { round, scene: this.scene, music: this.music, screen: this.#last?.screen ?? "", now, holdMinutes: this.#deps.holdMinutes, weather: weatherNow, ...(this.#musicChangedAt !== undefined && { lastMusicChangeAt: this.#musicChangedAt }) };
    const context: ValidationContext = { round, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) };
    const counted = tally(asks);
    let outcome = decide(counted, start);
    const picks = visitsOf(asks);
    const decideMs = Math.round((performance.now() - started) * 10) / 10;

    // How many different people asked to visit her decides what happens on the beach.
    const requesters = requestersOf(accepted);
    // Bringing a dog friend is its own thing: it never makes a group or a crowd.
    const visitors = new Set([...requesters.filter((r) => r.kind !== "play_friend").map((r) => r.author.toLowerCase()), ...picks.filter((p) => p.kind !== "play_friend").map((p) => p.author.toLowerCase())]).size;
    const tier = tierFor(visitors);
    const input = {
      round,
      // The radio's hour (the dev center's clock when it simulates one) and the period the scene shows for it.
      argentina_time: clock.hhmm(clock.now(now)),
      current_state: {
        scene: this.scene,
        music: this.music,
        current_track: this.track.title,
        // The sky, the hour and the rain are real (Mar de Ajó, now): the chat cannot change them.
        real_time: true,
        period: weatherModel.periodAt(clock.argentinaHour(clock.now(now)), weatherNow),
        ...(weatherNow && { weather: { description: weatherNow.description, temperature: weatherNow.temperature } }),
      },
      audience: { ...summary.audience, messages: accepted.length + requests.dropped.length },
      decided: describe(outcome, { tier, requesters: visitors, names: picks.map((p) => p.name), ...this.visits() }),
      messages: toBrain.map(({ id, text, authors, sample_authors, reading }) => ({ id, text, authors, sample_authors, ...(reading && { reading }) })),
      // Which viewer messages the brain may pick for the screen; none means it should not pick any.
      on_screen: [policy.onScreen.kind && "kind", policy.onScreen.dedications && "dedication"].filter(Boolean),
    };

    // Clear requests go on air now; what the classifier couldn't read waits for the brain (or its timeout).
    const waits = toBrain.some((m) => (m.confidence ?? 0) < CLEAR_CONFIDENCE);
    if (!waits) this.#apply(outcome.decision, outcome.style);
    const result = await this.#ask(input);
    const spent = { round, input, brainMs: result.durationMs, decideMs, ...(result.usage && { usage: result.usage }), ...(result.ok && result.normalized && { normalized: result.normalized }) };
    const errors: string[] = [];
    let texts: Pick<Decision, "screen" | "chat_reply" | "track_title" | "on_screen"> | null = null;
    let resolved: Interaction[] = [];
    let uncovered: Uncovered[] = [];
    let brainResolved: BrainAnswer["resolved"] = [];
    let rejected = false;
    if (result.ok) {
      const brain = result.decision as BrainAnswer;
      if (brain.resolved?.length) outcome = decide(withResolved(counted, items, brain.resolved), start);
      resolved = visitsResolved(items, brain.resolved || []);
      uncovered = uncoveredOf(items, brain.resolved || []);
      brainResolved = brain.resolved || [];
      texts = { screen: brain.screen, chat_reply: brain.chat_reply, ...(brain.track_title && { track_title: brain.track_title }), ...(brain.on_screen && { on_screen: brain.on_screen }) };
    } else errors.push(result.error);

    // The brain's texts go through the same checks as ever; a bad one is replaced by the template reply.
    const visitNames = [...picks, ...resolved].map((p) => p.name);
    if (outcome.style) context.style = outcome.style;
    const template = { screen: this.#last?.screen ?? "", chat_reply: templateReply(outcome, { tier, names: visitNames }, summary.audience.authors, asksQuestion) };
    let check = validateDecision({ ...outcome.decision, ...(texts || template) }, context);
    if (!check.ok && texts) {
      errors.push(...check.errors);
      rejected = true;
      check = validateDecision({ ...outcome.decision, ...template }, context);
    }
    if (!check.ok) return this.#fail({ ...base, ...spent, rejected: true }, [...errors, ...check.errors], false);
    const decision = check.decision;
    // Validation starts a new genre at its typical bpm: one asked as an artist's style keeps that style's tempo.
    decision.music.bpm = inStyle(decision.music.bpm, outcome.style, decision.music.genre);
    // A reply that named an artist goes out as the template instead.
    const withheldReply = Boolean(check.withheld?.includes("chat_reply"));
    if (withheldReply) decision.chat_reply = template.chat_reply;
    // A reply that would read as spam in YouTube's chat (promotion, a call to subscribe, a viewer's message quoted
    // verbatim) is dropped the same way: the template goes out, the rest of the round stands (a normalization).
    const replyDropped = texts && !withheldReply && decision.chat_reply ? replyProblem(decision.chat_reply, accepted.map((m) => m.text)) : null;
    if (replyDropped) decision.chat_reply = template.chat_reply;
    // Questions always get an answer (AGENTS.md), even when the brain left the reply empty or is down.
    if (!decision.chat_reply && asksQuestion) decision.chat_reply = template.chat_reply;
    // Waiting, or the brain read something that changes what already went on air ("bossita para la tarde").
    const changed = JSON.stringify([decision.scene, decision.music]) !== JSON.stringify([this.scene, this.music]);
    if (waits || changed) this.#apply(decision, outcome.style);
    else if (decision.screen !== this.#last?.screen && this.#last) {
      this.#last = { ...this.#last, screen: decision.screen };
      this.#deps.broadcast(this.#last);
    }
    if (decision.track_title && !this.#deps.onMusic && decision.track_title !== this.track.title && (outcome.changes.some((c) => c.field === "music.genre" || c.field === "music.vibe"))) {
      this.track = { number: this.track.number + 1, title: decision.track_title };
      this.#deps.broadcast({ type: "track", ...this.track });
    }
    const onScreen = validateOnScreen(decision.on_screen, accepted, { kind: policy.onScreen.kind, dedication: policy.onScreen.dedications });
    if (onScreen.kept.length) this.#showOnScreen(onScreen.kept);
    const visits = validateInteractions([...picks, ...resolved.filter((r) => !picks.some((p) => p.author.toLowerCase() === r.author.toLowerCase()))], accepted.map((m) => m.author));
    const planned = this.#visits.plan(requesters, tier, visits.kept);
    if (planned.length || this.#visits.refused) this.emit("visits", { queued: planned.length, dropped: this.#visits.refused, line: this.visits() });
    this.playInteraction();
    if (decision.chat_reply) await this.#deps.reply(decision.chat_reply);
    if (result.ok && !rejected) this.#health.success();
    else this.#health.failure(!result.ok && result.usageLimit);
    this.refreshStatus();

    return this.#report({
      ...base,
      ...spent,
      decision,
      decided: { changes: outcome.changes, ties: outcome.ties, held: outcome.held, waited: waits },
      ...(check.withheld && { withheld: check.withheld }),
      ...(errors.length && { errors }),
      ...(rejected && { rejected }),
      ...(!result.ok && result.usageLimit && { usageLimit: true }),
      ...(!texts || rejected || withheldReply || replyDropped ? { fallback: true } : {}),
      ...(replyDropped && { replyDropped, normalized: [...(spent.normalized || []), `chat_reply dropped (${replyDropped})`] }),
      ...(uncovered.length && { uncovered }),
      readings: readingsOf(accepted, items, brainResolved),
      shown: onScreen.kept,
      interactions: visits.kept,
      visits: { tier, requesters: visitors, planned },
    });
  }

  // What came in since the last round or pass: greetings to the screen, the filter, strikes and security events.
  #intake(batch: ChatMessage[], now: number, policy: RoundPolicy) {
    const blocked = new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]);

    // Greetings never vote: they go straight to the scene's on-screen queue, when the control center allows it.
    // One that also asks for something ("saludos desde Córdoba! pongan cumbia") is a request too.
    const greeting = batch.filter((m) => isGreeting(m.text));
    const greet = filterMessages(greeting, blocked, policy.blockedWords);
    const requests = filterMessages(batch.filter((m) => !greeting.includes(m) || asksSomething(m.text)), blocked, policy.blockedWords);
    const accepted = requests.accepted;
    const dropped = [...greet.dropped, ...requests.dropped.filter((d) => !greeting.includes(d.message))];
    const struck = this.#strike(dropped, now);
    for (const d of dropped) {
      if (!SECURITY_REASONS.has(d.reason)) continue;
      this.#deps.recordSecurityEvent?.({ at: now, reason: d.reason, author: d.message.author, excerpt: d.message.text.slice(0, SECURITY_EXCERPT_MAX) });
    }
    const greetingsShown = policy.onScreen.greetings ? greet.accepted.length : 0;
    if (greetingsShown) this.#showOnScreen(greet.accepted);
    const base = { accepted, dropped, greetings: greet.accepted, greetingsShown, ...(struck.length && { struck }) };

    return { accepted, requests, base };
  }

  // The brain, with a time limit: past it the round goes on with the template reply.
  async #ask(input: unknown): Promise<BrainResult> {
    const limit = this.#deps.brainTimeoutMs ?? BRAIN_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<BrainResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: `no answer in ${limit} ms`, usageLimit: false, durationMs: limit }), limit);
    });
    try {
      return await Promise.race([this.#deps.brain(input), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  // Sends the next waiting visit to the scene when the beach is free (the controller calls it every few seconds).
  playInteraction(): void {
    const next = this.#visits.next(this.#now());
    if (!next) return;
    this.#deps.broadcast({ type: "interaction", ...next });
    this.emit("visits", { done: 1, line: this.visits() });
  }

  // Dev center: a visit by hand, into the same line as the chat's.
  addVisit(kind: InteractionKind, name: string): Interaction | null {
    const clean = sanitizeName(name);
    if (!INTERACTION_KINDS.includes(kind) || !clean) return null;
    const visit = { kind, name: clean, author: "@dev-center" };
    // Who walks in follows the name, as for the chat's visits.
    const queued = this.#visits.enqueue(kind === "play_friend" ? { kind, name: clean } : { kind, name: clean, look: fromName(clean) });
    this.emit("visits", { queued: queued ? 1 : 0, dropped: queued ? 0 : 1, line: this.visits() });
    this.playInteraction();
    return queued ? visit : null;
  }

  // The visit line, for the control page and the brain: who is on the beach now, who waits (names only) and how
  // many more can still join.
  visits(): VisitLine {
    return this.#visits.snapshot(this.#now());
  }

  // One strike per message that wants to hurt Estelita, insults or threatens people, or is sexual; the third in an
  // Argentina day blocks the author.
  // Returns the authors blocked now.
  #strike(dropped: Dropped[], now: number): string[] {
    const day = new Date(now - 3 * 3600_000).toISOString().slice(0, 10);
    const blocked: string[] = [];
    for (const d of dropped) {
      if (!STRIKE_REASONS.has(d.reason)) continue;
      const key = d.message.author.toLowerCase();
      const s = this.#strikes.get(key);
      const count = s && s.day === day ? s.count + 1 : 1;
      this.#strikes.set(key, { day, count });
      if (count === STRIKES_TO_BLOCK) {
        blocked.push(d.message.author);
        this.#deps.block?.(d.message.author);
      }
    }
    return blocked;
  }

  // Greetings and the brain's picks share the scene's small on-screen queue.
  #showOnScreen(items: { author: string; text: string }[]): void {
    this.#greetings = [...this.#greetings, ...items.map((m) => ({ author: m.author, text: m.text }))].slice(-GREETINGS_KEPT);
    this.#deps.broadcast({ type: "greetings", items: this.#greetings });
  }

  // The decision's scene and music go on air (and a new track when the genre or the vibe changed).
  #apply(decision: Decision, style?: string): void {
    const previous = this.music;
    this.scene = decision.scene;
    this.music = decision.music;
    this.#pending = decision.groups.filter((g) => !g.applied).map((g) => g.request).slice(0, PENDING_KEPT);
    this.#last = { type: "round", round: decision.round, scene: decision.scene, music: decision.music, screen: decision.screen };
    this.#deps.broadcast(this.#last);
    if (previous.genre !== decision.music.genre || previous.vibe !== decision.music.vibe) {
      this.#musicChangedAt = this.#now();
      this.#deps.onMusic?.({ music: decision.music, previous, titleHint: decision.track_title, ...(style && { style }) });
    }
  }

  #fail(report: Omit<RoundReport, "at" | "mode">, errors: string[], usageLimit: boolean): RoundReport {
    this.#health.failure(usageLimit);
    this.refreshStatus();
    return this.#report({ ...report, errors });
  }

  #report(report: Omit<RoundReport, "at" | "mode">): RoundReport {
    const full = { ...report, at: this.#now(), mode: this.status };
    this.emit("report", full);
    return full;
  }
}
