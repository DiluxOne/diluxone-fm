// A round (docs/SPEC.md 4.4 and 6): gather the chat, split the greetings, filter, ask the brain,
// validate, apply to the scene and reply once.
import { EventEmitter } from "node:events";
import clock from "../scene/clock.js";
import genres from "../scene/genres.js";
import { autopilotState, BrainHealth, type Mode } from "./autopilot.ts";
import type { Brain } from "./brain.ts";
import type { ChatMessage } from "./chat.ts";
import { summarize } from "./audience.ts";
import { filterMessages, isGreeting, SECURITY_REASONS, STRIKE_REASONS, type Dropped, type DropReason } from "./filter.ts";
import type { Usage } from "./usage.ts";
import { requestersOf, tierFor, VisitPlanner, type SceneVisit, type Tier, type VisitLine } from "./interactions.ts";
import {
  INTERACTION_KINDS,
  sanitizeName,
  validateDecision,
  validateInteractions,
  validateOnScreen,
  type Decision,
  type Interaction,
  type InteractionKind,
  type Music,
  type OnScreenItem,
  type Scene,
  replyProblem,
  type ReplyProblem,
} from "./validation.ts";

export const ROUNDS_PER_HOUR = 20;
export const STRIKES_TO_BLOCK = 3; // messages wanting to hurt Estelita, per author and Argentina day
const GREETINGS_KEPT = 10;
const PENDING_KEPT = 5;

// What the scene shows: "off" is Claude switched off on purpose (the scene runs on its own, quietly);
// "autopilot" is Claude failing (the scene shows the siesta note).
export type SceneStatus = Mode | "off";

export type SceneMessage =
  | { type: "round"; round: number; scene: Scene; music: Music; screen: string }
  | { type: "greetings"; items: { author: string; text: string }[] }
  | { type: "track"; title: string; number: number }
  | { type: "status"; mode: SceneStatus }
  | { type: "next_round"; seconds: number }
  | { type: "track_sheet"; number: number; sheet: unknown }
  | { type: "weather"; temperature: number; description: string }
  | ({ type: "interaction" } & SceneVisit)
  | { type: "hello"; mode: "development" | "production" };

export type RoundReport = {
  at: number;
  round?: number;
  skipped?: "no-requests" | "hourly-cap" | "brain-off";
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
  normalized?: string[]; // what the api engine trimmed to the schema's limits, and a dropped reply
  replyDropped?: ReplyProblem; // the reply was promotion or quoted a viewer: not posted, the round stands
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
  onMusic?: (change: { music: Music; previous: Music; titleHint?: string }) => void;
  policy?: () => RoundPolicy;
  // Adds an author to the control center's blocked list (after STRIKES_TO_BLOCK harmful messages in a day).
  block?: (author: string) => void;
  // Every dropped message that is a security event (SECURITY_REASONS), once: the author and an excerpt of at
  // most SECURITY_EXCERPT_MAX characters. Where it is kept (and pruned after 30 days) is the store's business.
  recordSecurityEvent?: (event: SecurityEvent) => void;
};

export type SecurityEvent = { at: number; reason: DropReason; author: string; excerpt: string };
export const SECURITY_EXCERPT_MAX = 200;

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

  constructor(deps: RoundDeps) {
    super();
    this.#deps = deps;
    this.#now = deps.now || Date.now;
  }

  // Whether a round has decided the music yet (until then the scene plays the autopilot's choice).
  get decided(): boolean {
    return this.#last !== null;
  }

  // A new track from the composer.
  setTrack(title: string): { number: number; title: string } {
    this.track = { number: this.track.number + 1, title };
    return this.track;
  }

  // Dev center: change the hourly cap while running.
  setMaxPerHour(n: number): void {
    this.#deps.maxPerHour = n;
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

  receive(message: ChatMessage): void {
    this.#queue.push(message);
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
    if (this.#running) return this.#report({ accepted: [], dropped: [], greetings: [], skipped: "no-requests" });
    this.#running = true;
    try {
      return await this.#run();
    } finally {
      this.#running = false;
    }
  }

  async #run(): Promise<RoundReport> {
    const now = this.#now();
    const batch = this.#queue.splice(0);
    const policy = this.#policy();
    const blocked = new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]);

    // Greetings never vote: they go straight to the scene's on-screen queue, when the control center allows it.
    const greet = filterMessages(batch.filter((m) => isGreeting(m.text)), blocked, policy.blockedWords);
    const requests = filterMessages(batch.filter((m) => !isGreeting(m.text)), blocked, policy.blockedWords);
    const accepted = requests.accepted;
    const dropped = [...greet.dropped, ...requests.dropped];
    const struck = this.#strike(dropped, now);
    for (const d of dropped) {
      if (!SECURITY_REASONS.has(d.reason)) continue;
      this.#deps.recordSecurityEvent?.({ at: now, reason: d.reason, author: d.message.author, excerpt: d.message.text.slice(0, SECURITY_EXCERPT_MAX) });
    }
    const greetingsShown = policy.onScreen.greetings ? greet.accepted.length : 0;
    if (greetingsShown) this.#showOnScreen(greet.accepted);
    const base = { accepted, dropped, greetings: greet.accepted, greetingsShown, ...(struck.length && { struck }) };

    if (!accepted.length) return this.#report({ ...base, skipped: "no-requests" });
    // Claude off (by hand or by schedule): no call at all; the scene keeps going on its own.
    if (!policy.brainOn) return this.#report({ ...base, skipped: "brain-off" });
    this.#roundsAt = this.#roundsAt.filter((t) => now - t < 3600_000);
    if (this.#roundsAt.length >= (this.#deps.maxPerHour ?? ROUNDS_PER_HOUR)) return this.#report({ ...base, skipped: "hourly-cap" });
    this.#roundsAt.push(now);

    if (this.mode === "autopilot") ({ scene: this.scene, music: this.music } = autopilotState(now));
    const round = ++this.#round;
    const summary = summarize(accepted);
    // How many different people asked to visit her decides what happens on the beach (the brain fills names).
    const requesters = requestersOf(accepted);
    // Bringing a dog friend is its own thing: it never makes a group or a crowd.
    const visitors = requesters.filter((r) => r.kind !== "play_friend").length;
    const tier = tierFor(visitors);
    const input = {
      round,
      argentina_time: clock.hhmm(new Date(now)),
      current_state: { scene: this.scene, music: this.music, current_track: this.track.title },
      pending_requests: this.#pending,
      audience: { ...summary.audience, messages: batch.length - greet.accepted.length - greet.dropped.length },
      messages: summary.messages,
      // Which viewer messages the brain may pick for the screen; none means it should not pick any.
      on_screen: [policy.onScreen.kind && "kind", policy.onScreen.dedications && "dedication"].filter(Boolean),
      // Visits to Estelita: what this round's number of requesters makes happen, who is on the beach now, who
      // waits, how many more can join, and who had the last turn (never twice in a row).
      visits: { tier, requesters: visitors, ...this.visits(), last_author: this.#visits.lastAuthor },
    };

    const result = await this.#deps.brain(input);
    const spent = { round, input, brainMs: result.durationMs, ...(result.usage && { usage: result.usage }), ...(result.ok && result.normalized && { normalized: result.normalized }) };
    if (!result.ok) return this.#fail({ ...base, ...spent, ...(result.usageLimit && { usageLimit: true }) }, [result.error], result.usageLimit);

    const check = validateDecision(result.decision, { round, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) });
    if (!check.ok) return this.#fail({ ...base, ...spent, rejected: true }, check.errors, false);

    const decision = check.decision;
    const previous = this.music;
    this.scene = decision.scene;
    this.music = decision.music;
    this.#pending = decision.groups.filter((g) => !g.applied).map((g) => g.request).slice(0, PENDING_KEPT);
    this.#last = { type: "round", round, scene: decision.scene, music: decision.music, screen: decision.screen };
    this.#deps.broadcast(this.#last);
    if (this.#deps.onMusic) {
      if (previous.genre !== decision.music.genre || previous.vibe !== decision.music.vibe) {
        this.#deps.onMusic({ music: decision.music, previous, titleHint: decision.track_title });
      }
    } else if (decision.track_title && decision.track_title !== this.track.title) {
      this.track = { number: this.track.number + 1, title: decision.track_title };
      this.#deps.broadcast({ type: "track", ...this.track });
    }
    const onScreen = validateOnScreen(decision.on_screen, accepted, { kind: policy.onScreen.kind, dedication: policy.onScreen.dedications });
    if (onScreen.kept.length) this.#showOnScreen(onScreen.kept);
    const visits = validateInteractions(decision.interactions, accepted.map((m) => m.author));
    const planned = this.#visits.plan(requesters, tier, visits.kept);
    if (planned.length || this.#visits.refused) this.emit("visits", { queued: planned.length, dropped: this.#visits.refused, line: this.visits() });
    this.playInteraction();
    // A reply that would look like spam is dropped alone (a normalization, counted and recorded).
    const replyDropped = decision.chat_reply ? replyProblem(decision.chat_reply, accepted.map((m) => m.text)) : null;
    if (!replyDropped && decision.chat_reply) await this.#deps.reply(decision.chat_reply);
    const replyNote = replyDropped ? { replyDropped, normalized: [...(spent.normalized || []), `chat_reply dropped (${replyDropped})`] } : {};
    this.#health.success();
    this.refreshStatus();

    return this.#report({ ...base, ...spent, ...replyNote, decision, shown: onScreen.kept, interactions: visits.kept, visits: { tier, requesters: visitors, planned } });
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
    const queued = this.#visits.enqueue({ kind, name: clean });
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
