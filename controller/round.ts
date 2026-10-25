// A round (docs/SPEC.md 4.4 and 6): gather the chat, split the greetings, filter, ask the brain,
// validate, apply to the scene and reply once.
import { EventEmitter } from "node:events";
import clock from "../scene/clock.js";
import { autopilotState, BrainHealth, type Mode } from "./autopilot.ts";
import type { Brain } from "./brain.ts";
import type { ChatMessage } from "./chat.ts";
import { summarize } from "./audience.ts";
import { filterMessages, isGreeting, type Dropped } from "./filter.ts";
import { validateDecision, type Decision, type Music, type Scene } from "./validation.ts";

export const ROUNDS_PER_HOUR = 20;
const GREETINGS_KEPT = 10;
const PENDING_KEPT = 5;

export type SceneMessage =
  | { type: "round"; round: number; scene: Scene; music: Music; screen: string }
  | { type: "greetings"; items: { author: string; text: string }[] }
  | { type: "track"; title: string; number: number }
  | { type: "status"; mode: Mode }
  | { type: "next_round"; seconds: number }
  | { type: "track_sheet"; number: number; sheet: unknown }
  | { type: "weather"; temperature: number; description: string };

export type RoundReport = {
  at: number;
  round?: number;
  skipped?: "no-requests" | "hourly-cap";
  accepted: ChatMessage[];
  dropped: Dropped[];
  greetings: ChatMessage[];
  input?: unknown;
  decision?: Decision;
  errors?: string[];
  brainMs?: number;
  mode: Mode;
};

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
};

export class RoundRunner extends EventEmitter {
  scene: Scene = { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" };
  music: Music = { genre: "bossa", vibe: "chill", bpm: 84 };
  track = { number: 1, title: "Estelita persigue la espuma" };

  #deps: RoundDeps;
  #now: () => number;
  #health = new BrainHealth();
  #queue: ChatMessage[] = [];
  #round = 0;
  #roundsAt: number[] = [];
  #pending: string[] = [];
  #greetings: { author: string; text: string }[] = [];
  #last: Extract<SceneMessage, { type: "round" }> | null = null;
  #running = false;

  constructor(deps: RoundDeps) {
    super();
    this.#deps = deps;
    this.#now = deps.now || Date.now;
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

  receive(message: ChatMessage): void {
    this.#queue.push(message);
  }

  // What a scene that just connected needs to show the current state.
  snapshot(): SceneMessage[] {
    const out: SceneMessage[] = [
      { type: "status", mode: this.mode },
      { type: "track", title: this.track.title, number: this.track.number },
    ];
    if (this.#last && this.mode === "normal") out.push(this.#last);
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
    const blocked = this.#deps.blocked;

    // Greetings never vote: they go straight to the scene's greetings queue.
    const greet = filterMessages(batch.filter((m) => isGreeting(m.text)), blocked);
    const requests = filterMessages(batch.filter((m) => !isGreeting(m.text)), blocked);
    const accepted = requests.accepted;
    const dropped = [...greet.dropped, ...requests.dropped];
    if (greet.accepted.length) {
      this.#greetings = [...this.#greetings, ...greet.accepted.map((m) => ({ author: m.author, text: m.text }))].slice(-GREETINGS_KEPT);
      this.#deps.broadcast({ type: "greetings", items: this.#greetings });
    }
    const base = { accepted, dropped, greetings: greet.accepted };

    if (!accepted.length) return this.#report({ ...base, skipped: "no-requests" });
    this.#roundsAt = this.#roundsAt.filter((t) => now - t < 3600_000);
    if (this.#roundsAt.length >= (this.#deps.maxPerHour ?? ROUNDS_PER_HOUR)) return this.#report({ ...base, skipped: "hourly-cap" });
    this.#roundsAt.push(now);

    if (this.mode === "autopilot") ({ scene: this.scene, music: this.music } = autopilotState(now));
    const round = ++this.#round;
    const summary = summarize(accepted);
    const input = {
      round,
      argentina_time: clock.hhmm(new Date(now)),
      current_state: { scene: this.scene, music: this.music, current_track: this.track.title },
      pending_requests: this.#pending,
      audience: { ...summary.audience, messages: batch.length - greet.accepted.length - greet.dropped.length },
      messages: summary.messages,
    };

    const result = await this.#deps.brain(input);
    if (!result.ok) return this.#fail({ ...base, round, input, brainMs: result.durationMs }, [result.error], result.usageLimit);

    const check = validateDecision(result.decision, { round, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) });
    if (!check.ok) return this.#fail({ ...base, round, input, brainMs: result.durationMs }, check.errors, false);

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
    if (decision.chat_reply) await this.#deps.reply(decision.chat_reply);
    const mode = this.#health.success();
    if (mode) this.#deps.broadcast({ type: "status", mode });

    return this.#report({ ...base, round, input, decision, brainMs: result.durationMs });
  }

  #fail(report: Omit<RoundReport, "at" | "mode">, errors: string[], usageLimit: boolean): RoundReport {
    const mode = this.#health.failure(usageLimit);
    if (mode) this.#deps.broadcast({ type: "status", mode });
    return this.#report({ ...report, errors });
  }

  #report(report: Omit<RoundReport, "at" | "mode">): RoundReport {
    const full = { ...report, at: this.#now(), mode: this.mode };
    this.emit("report", full);
    return full;
  }
}
