// Viewers' visits to Estelita (greet, play, treat, pet), accepted by the brain and played on the beach one
// at a time. Accepted visits that have not played yet carry over to the next rounds in a small FIFO queue;
// when it is full the oldest is dropped (nobody was promised a turn by name beyond the next one).
import type { Interaction } from "./validation.ts";

export const QUEUE_MAX = 6;
export const GAP_MS = 30_000; // one visit takes 15–30 s on the beach; the next one waits

export class InteractionQueue {
  #items: Interaction[] = [];
  #lastAuthor: string | null = null;
  #nextAt = 0;
  #current: Interaction | null = null; // the one on the beach until #nextAt

  // The author of the last accepted visit: never the same one twice in a row.
  get lastAuthor(): string | null {
    return this.#lastAuthor;
  }

  // Names waiting for their turn, oldest first (the brain mentions them in its reply).
  get waiting(): string[] {
    return this.#items.map((i) => i.name);
  }

  add(items: Interaction[]): Interaction[] {
    const dropped: Interaction[] = [];
    for (const item of items) {
      this.#items.push(item);
      this.#lastAuthor = item.author;
    }
    while (this.#items.length > QUEUE_MAX) dropped.push(this.#items.shift() as Interaction);
    return dropped;
  }

  // The next visit to play, if the beach is free.
  next(now: number): Interaction | null {
    if (!this.#items.length || now < this.#nextAt) return null;
    this.#nextAt = now + GAP_MS;
    this.#current = this.#items.shift() as Interaction;
    return this.#current;
  }

  // Who is on the beach now (for GAP_MS after it started) and who waits; names and kinds only.
  snapshot(now: number): { now: { kind: string; name: string } | null; waiting: { kind: string; name: string }[] } {
    const current = this.#current && now < this.#nextAt ? { kind: this.#current.kind, name: this.#current.name } : null;
    return { now: current, waiting: this.#items.map((i) => ({ kind: i.kind, name: i.name })) };
  }
}
