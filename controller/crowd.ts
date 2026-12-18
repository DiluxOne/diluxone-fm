// The dev center's audience emulator: posts fake viewers' messages into the simulated chat following the
// settings of simulator/traffic.js. "once" spreads one message per viewer over a few seconds; "stream" posts
// perMinute messages for `minutes` (0 = until stopped).
import traffic from "../simulator/traffic.js";

const TICK_MS = 250;
const ONCE_PER_SECOND = 200; // how fast a "once" batch lands
const ONCE_MAX_MS = 10_000;

type Post = (author: string, text: string) => void;
type Message = { author: string; text: string };
// seq rises on every start, send, stop and clear (#543): the page draws only stats newer than what it shows, so a
// slow response cannot put back an older count.
export type CrowdStats = { running: boolean; sent: number; authors: number; perMinute: number; startedAt: number | null; config: unknown; seq: number };

// Whether the dev server's once-a-second push sends these stats (#543): every second while a run goes on, and once
// for any change since the last push, so a batch that starts and ends between two pushes still sends its final count.
export function crowdPushDue(stats: CrowdStats, lastPushedSeq: number | null): boolean {
  return stats.running || stats.seq !== lastPushedSeq;
}

export class CrowdEmulator {
  #post: Post;
  #now: () => number;
  #manual: boolean;
  #timer: ReturnType<typeof setInterval> | undefined;
  #config: any = null;
  #gen: any = null;
  #queue: Message[] = [];
  #startedAt: number | null = null;
  #sent = 0;
  #authors = new Set<string>();
  #recent: number[] = [];
  #running = false;
  #seq: number;

  constructor(post: Post, options: { now?: () => number; manual?: boolean } = {}) {
    this.#post = post;
    this.#now = options.now || Date.now;
    this.#manual = Boolean(options.manual);
    // From the clock, so an emulator started again (the dev server restarted) still counts above what a page drew.
    this.#seq = this.#now();
  }

  start(config: unknown, seed?: number): CrowdStats {
    this.stop();
    const c = traffic.sanitize(config);
    this.#config = c;
    this.#gen = traffic.create(seed ?? this.#now());
    this.#queue = c.mode === "once" ? this.#gen.batch(c, c.viewers) : [];
    this.#startedAt = this.#now();
    this.#sent = 0;
    this.#authors.clear();
    this.#recent = [];
    this.#running = true;
    this.#seq++;
    if (!this.#manual) this.#timer = setInterval(() => this.tick(), TICK_MS);
    return this.stats();
  }

  stop(): void {
    this.#seq++;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#running = false;
  }

  // Stops and forgets the last run, for a new stream.
  clear(): void {
    this.stop();
    this.#config = null;
    this.#gen = null;
    this.#queue = [];
    this.#startedAt = null;
    this.#sent = 0;
    this.#authors.clear();
    this.#recent = [];
    this.#seq++;
  }

  tick(): void {
    if (!this.#running || this.#startedAt === null) return;
    const c = this.#config;
    const elapsed = this.#now() - this.#startedAt;

    if (c.mode === "once") {
      const spread = Math.min(ONCE_MAX_MS, Math.max(1000, (this.#queue.length / ONCE_PER_SECOND) * 1000));
      const due = Math.ceil(Math.min(1, elapsed / spread) * this.#queue.length);
      while (this.#sent < due) this.#send(this.#queue[this.#sent]);
      if (this.#sent >= this.#queue.length) this.stop();
      return;
    }

    const limit = c.minutes > 0 ? c.minutes * 60_000 : Infinity;
    const due = Math.floor((Math.min(elapsed, limit) * c.perMinute) / 60_000);
    while (this.#sent < due) this.#send(this.#gen.message(c));
    if (elapsed >= limit) this.stop();
  }

  stats(): CrowdStats {
    const now = this.#now();
    this.#recent = this.#recent.filter((at) => now - at < 60_000);
    return {
      running: this.#running,
      sent: this.#sent,
      authors: this.#authors.size,
      perMinute: this.#recent.length,
      startedAt: this.#startedAt,
      config: this.#config,
      seq: this.#seq,
    };
  }

  #send(m: Message): void {
    this.#sent++;
    this.#seq++;
    this.#authors.add(m.author);
    this.#recent.push(this.#now());
    this.#post(m.author, m.text);
  }
}
