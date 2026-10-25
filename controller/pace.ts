// How often rounds run (docs/SPEC.md 4.4): the interval follows the chat. Traffic is the distinct requesters per
// minute over the last two minutes, greetings left out. Busier chat means shorter rounds at once; a quieter one
// lengthens them only after three rounds in a row ask for it. A sudden crowd brings the round forward, never sooner
// than the minimum. When Claude's budget runs tight the interval goes back to the default. Pure, with the time
// passed in, so the tests run on a fake clock.
import { isGreeting } from "./filter.ts";

export type PaceSettings = { roundSeconds: number; minSeconds: number; adaptive: boolean; earlyRound: boolean; maxPerHour: number | null };
export type PaceState = { seconds: number; reason: string; perMinute: number; stretched: boolean };
type Options = { budgetTight?: boolean };

const WINDOW_MS = 120_000; // the traffic window
const EARLY_WINDOW_MS = 30_000;
const EARLY_REQUESTERS = 20;
const LONGER_AFTER = 3; // rounds in a row that must ask for a longer interval
// Requesters per minute → seconds, busiest first; under the last threshold, the default.
const STEPS: [perMinute: number, seconds: number | "min"][] = [
  [30, "min"],
  [15, 90],
  [5, 120],
];

export function targetSeconds(perMinute: number, s: PaceSettings): number {
  if (!s.adaptive) return s.roundSeconds;
  const step = STEPS.find(([threshold]) => perMinute >= threshold);
  const seconds = !step ? s.roundSeconds : step[1] === "min" ? s.minSeconds : step[1];
  return Math.min(s.roundSeconds, Math.max(s.minSeconds, seconds));
}

// As many rounds an hour as the shortest interval allows, unless a lower cap was set by hand.
export function hourlyCap(s: PaceSettings): number {
  const derived = Math.floor(3600 / (s.adaptive ? s.minSeconds : s.roundSeconds));
  return s.maxPerHour === null ? derived : Math.min(s.maxPerHour, derived);
}

export class Pace {
  #arrivals: { author: string; at: number }[] = [];
  #seconds: number | null = null;
  #longer = 0;
  #default: number | null = null;

  // A chat message as it arrives.
  seen(message: { author: string; text: string }, at: number): void {
    if (isGreeting(message.text)) return;
    this.#arrivals = this.#arrivals.filter((a) => at - a.at < WINDOW_MS);
    this.#arrivals.push({ author: message.author.toLowerCase(), at });
  }

  perMinute(now: number): number {
    return this.#distinct(now - WINDOW_MS, now) / (WINDOW_MS / 60_000);
  }

  // The interval until the next round, decided after each round (and whenever the settings change).
  next(s: PaceSettings, now: number, o: Options = {}): PaceState {
    const perMinute = this.perMinute(now);
    const people = `${Math.round(perMinute)} personas pidiendo por minuto`;
    if (!s.adaptive) {
      this.#seconds = s.roundSeconds;
      return { seconds: s.roundSeconds, reason: `cada ${s.roundSeconds} s · fijo`, perMinute, stretched: false };
    }
    if (o.budgetTight) {
      this.#seconds = s.roundSeconds;
      this.#longer = 0;
      return { seconds: s.roundSeconds, reason: `cada ${s.roundSeconds} s · presupuesto de Claude al 80% · ${people}`, perMinute, stretched: true };
    }
    // A new default from the settings applies at once; the wait is only for a quieter chat.
    if (s.roundSeconds !== this.#default) {
      this.#default = s.roundSeconds;
      this.#seconds = null;
      this.#longer = 0;
    }
    const target = targetSeconds(perMinute, s);
    // The current interval, kept inside the settings when they change.
    const current = Math.min(s.roundSeconds, Math.max(s.minSeconds, this.#seconds ?? s.roundSeconds));
    if (target < current) {
      this.#seconds = target;
      this.#longer = 0;
    } else if (target > current) {
      this.#longer += 1;
      this.#seconds = this.#longer >= LONGER_AFTER ? target : current;
      if (this.#seconds === target) this.#longer = 0;
    } else {
      this.#seconds = current;
      this.#longer = 0;
    }
    return { seconds: this.#seconds, reason: `cada ${this.#seconds} s · ${people}`, perMinute, stretched: false };
  }

  // When a sudden crowd (20 or more new requesters within 30 s) should bring the round forward: now, or the
  // minimum after the last round. Null when there is no crowd.
  earlyAt(s: PaceSettings, lastRoundAt: number, now: number, o: Options = {}): number | null {
    if (!s.earlyRound || o.budgetTight) return null;
    if (this.#distinct(Math.max(now - EARLY_WINDOW_MS, lastRoundAt + 1), now) < EARLY_REQUESTERS) return null;
    return Math.max(now, lastRoundAt + s.minSeconds * 1000);
  }

  // Requesters in [from, to].
  #distinct(from: number, to: number): number {
    return new Set(this.#arrivals.filter((a) => a.at >= from && a.at <= to).map((a) => a.author)).size;
  }
}
