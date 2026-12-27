// Estelita's line (#619): what the chat clearly asks of her starts as soon as the radio reads it, one thing at a
// time, in order of arrival. A place is a state of hers (running, trotting, watching the sea, sitting, sleeping) or a
// visit, with the viewers (channels, voterKey) who asked for it and when the first one did. Pure: the clock comes
// in as `now`, nothing is written anywhere, and the channels live only in memory.
// - The same request from several people is one place, at the position of the first who asked.
// - A viewer has one place at most: a new request replaces theirs in its position.
// - At most LINE_MAX places; a full line takes nobody new. What waited more than WAIT_MAX_MS is dropped.
// - A state holds STATE_HOLD_MS before the next in line starts; a visit plays to its end (the caller says `busy`).
//   With nobody waiting, the last state stays.
import type { SceneVisit } from "./interactions.ts";

export const LINE_MAX = 5;
export const STATE_HOLD_MS = 45_000;
export const WAIT_MAX_MS = 180_000;
// More visits than this waiting unstarted: the rest go to the pass's planner (a group, or a greeting to everyone).
export const LINE_VISITS_MAX = 2;
// The states the chat may ask of her (scene/catalog.js ESTELITA, without the friend's play, which is a visit).
export const LINE_STATES = ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping"];

export type LineRequest = { kind: "state"; state: string } | { kind: "visit"; visit: SceneVisit };
type Place = { key: string; request: LineRequest; channels: string[]; at: number };

// What makes two requests the same place: a state by its value, a visit by its kind and who walks in.
function keyOf(r: LineRequest): string {
  if (r.kind === "state") return `state:${r.state}`;
  const v = r.visit;
  return `visit:${v.kind}:${"name" in v ? v.name : ""}`;
}

export type Offered = "added" | "joined" | "replaced" | "full";

export class EstelitaLine {
  #places: Place[] = [];
  #stateAt: number | null = null; // when the line last started a state
  #stateKey: string | null = null; // and which

  // A viewer's request. "joined": the same request was already waiting (or it is theirs); "replaced": their place now
  // holds this one; "full": not taken.
  offer(channel: string, request: LineRequest, now: number): Offered {
    this.#expire(now);
    const key = keyOf(request);
    // The state she is doing now, asked again while it holds: nothing to add.
    if (key === this.#stateKey && this.#stateAt !== null && now - this.#stateAt < STATE_HOLD_MS) return "joined";
    const same = this.#places.find((p) => p.key === key);
    const mine = this.#places.findIndex((p) => p.channels.includes(channel));
    if (same) {
      if (!same.channels.includes(channel)) {
        if (mine >= 0) this.#leave(mine, channel);
        same.channels.push(channel);
      }
      return "joined";
    }
    if (mine >= 0 && this.#places[mine].channels.length === 1) {
      this.#places[mine] = { ...this.#places[mine], key, request, channels: [channel] };
      return "replaced";
    }
    if (this.#places.length >= LINE_MAX) return "full";
    if (mine >= 0) this.#leave(mine, channel);
    this.#places.push({ key, request, channels: [channel], at: now });
    return "added";
  }

  // The head of the line when it may start now: never while `busy` (a visit on the beach), nor before the state the
  // line started last has held STATE_HOLD_MS. `held`: what must wait for now (a state pinned by hand, a storm): it
  // keeps its place, and the first one after it that may start does.
  next(now: number, busy = false, held: (r: LineRequest) => boolean = () => false): LineRequest | null {
    this.#expire(now);
    if (busy) return null;
    if (this.#stateAt !== null && now - this.#stateAt < STATE_HOLD_MS) return null;
    const at = this.#places.findIndex((p) => !held(p.request));
    if (at < 0) return null;
    const [place] = this.#places.splice(at, 1);
    if (place.request.kind === "state") {
      this.#stateAt = now;
      this.#stateKey = place.key;
    }
    return place.request;
  }

  // What waits, in order (catalog values and the visitors' checked names only).
  waiting(now: number): LineRequest[] {
    this.#expire(now);
    return this.#places.map((p) => p.request);
  }

  // How many visits wait unstarted.
  visitsWaiting(now: number): number {
    return this.waiting(now).filter((r) => r.kind === "visit").length;
  }

  // Whether a viewer has a place waiting.
  has(channel: string): boolean {
    return this.#places.some((p) => p.channels.includes(channel));
  }

  #leave(index: number, channel: string): void {
    const place = this.#places[index];
    place.channels = place.channels.filter((c) => c !== channel);
    if (!place.channels.length) this.#places.splice(index, 1);
  }

  #expire(now: number): void {
    this.#places = this.#places.filter((p) => now - p.at <= WAIT_MAX_MS);
  }
}
