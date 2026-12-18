// When the scene's frame can be read (#543). A loaded runner may reload the scene while a spec reads it (its music
// watchdog's last step, scene/main.js `reloadPage`), or while a `POST /api/reset` goes out. So every navigation of
// the scene's frame starts a new epoch, and the scene is ready in an epoch once the controller's `hello` came over a
// WebSocket that frame opened. A read waits for that, never a fixed time, and a read that a navigation cuts waits
// for the next epoch's `hello` and reads again, until the deadline. Pure: Playwright's Page and Frame fit the shapes
// below, and tests/e2e-scene-ready.test.mts drives it with fakes.

export type FrameLike = { evaluate(fn: any, arg?: any): Promise<any> };
export type SocketLike = { on(event: "framesent" | "framereceived", cb: (frame: { payload: string | Buffer }) => void): unknown };
export type PageLike = {
  on(event: "framenavigated", cb: (frame: any) => void): unknown;
  on(event: "websocket", cb: (ws: SocketLike) => void): unknown;
};
// A point in the scene's traffic: the epoch and the count of messages seen so far.
export type Mark = { epoch: number; seq: number };

const parse = (payload: string | Buffer): any => {
  if (typeof payload !== "string") return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null; // not JSON: not a message
  }
};

// The errors a navigation gives a read in flight: the read is retried in the next epoch, any other error is thrown.
export const NAVIGATION_ERROR = /Execution context was destroyed|Frame was detached|frame got detached/i;

export class SceneTracker {
  epoch = 0;
  frame: FrameLike | null = null;
  // What the scene sent and received, parsed, reloads included (e2e/helpers/lab.ts sceneSent/sceneReceived).
  readonly sent: any[] = [];
  readonly received: any[] = [];
  #seq = 0;
  #hello: Mark | null = null; // the last hello, in the epoch of its socket
  #state: Mark | null = null; // the last scene_state after a hello
  #reset: Mark | null = null; // the last dev reset the scene received
  #waiters = new Set<() => void>();

  #isScene: (frame: any) => boolean;

  // isScene: whether a navigated frame is the scene's (the #lab-scene iframe, or a scene page's main frame).
  constructor(isScene: (frame: any) => boolean) {
    this.#isScene = isScene;
  }

  // Wires a page's events: navigations of the scene's frame, and the WebSockets it opens.
  watch(page: PageLike): this {
    page.on("framenavigated", (frame) => {
      if (this.#isScene(frame)) this.navigated(frame);
    });
    page.on("websocket", (ws) => this.socket(ws));
    return this;
  }

  navigated(frame: FrameLike): void {
    this.frame = frame;
    this.epoch++;
    this.#changed();
  }

  // A socket belongs to the epoch it was opened in: a frame from an older document never makes a new one ready.
  socket(ws: SocketLike): void {
    const epoch = this.epoch;
    ws.on("framesent", (f) => this.message("sent", parse(f.payload), epoch));
    ws.on("framereceived", (f) => this.message("received", parse(f.payload), epoch));
  }

  message(direction: "sent" | "received", m: any, epoch = this.epoch): void {
    if (!m || typeof m !== "object") return;
    (direction === "sent" ? this.sent : this.received).push(m);
    const at = { epoch, seq: ++this.#seq };
    if (direction === "received" && m.type === "hello") this.#hello = at;
    else if (direction === "received" && m.type === "dev" && m.command === "reset") this.#reset = at;
    else if (direction === "sent" && m.type === "scene_state" && this.#hello && this.#hello.epoch === epoch) this.#state = at;
    this.#changed();
  }

  // The scene's current document said hello: it is connected and reads what the controller sends.
  ready(): boolean {
    return this.frame !== null && this.#hello !== null && this.#hello.epoch === this.epoch;
  }

  mark(): Mark {
    return { epoch: this.epoch, seq: this.#seq };
  }

  // The scene took a reset posted after `since`: on the same document, its reset frame then a scene_state; or a new
  // document (it reloaded meanwhile) that said hello and reported its state, fresh from the controller.
  resetAcknowledged(since: Mark): boolean {
    const e = this.epoch;
    const state = this.#state;
    if (!this.ready() || !state || state.epoch !== e) return false;
    const reset = this.#reset;
    const resetHere = reset !== null && reset.epoch === e && reset.seq > since.seq;
    if (resetHere) return state.seq > reset!.seq;
    return e > since.epoch && state.seq > this.#hello!.seq;
  }

  // Resolves once `done()` holds, checked on every event, or rejects at the deadline with `what`.
  until(done: () => boolean, deadline: number, what: string): Promise<void> {
    if (done()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (!done()) return;
        clearTimeout(timer);
        this.#waiters.delete(check);
        resolve();
      };
      const timer = setTimeout(() => {
        this.#waiters.delete(check);
        reject(new Error(`scene: ${what} did not happen in time (epoch ${this.epoch}, ready ${this.ready()})`));
      }, Math.max(0, deadline - Date.now()));
      this.#waiters.add(check);
    });
  }

  // The scene's frame, once its current document said hello.
  async readyFrame(timeoutMs: number): Promise<FrameLike> {
    await this.until(() => this.ready(), Date.now() + timeoutMs, "hello");
    return this.frame!;
  }

  // Evaluates in the scene's ready frame. A navigation that cuts the read waits for the next epoch's hello, then the
  // read runs again there; any other error is the read's own and is thrown.
  async evaluate<R>(fn: any, arg: any, timeoutMs: number): Promise<R> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await this.until(() => this.ready(), deadline, "hello");
      const epoch = this.epoch;
      try {
        return await this.frame!.evaluate(fn, arg);
      } catch (err) {
        if (!NAVIGATION_ERROR.test(String((err as Error)?.message ?? err))) throw err;
        await this.until(() => this.epoch > epoch && this.ready(), deadline, "hello after a reload");
      }
    }
  }

  // Runs `post` (the reset's request) and resolves once the scene acknowledged it.
  async reset(post: () => Promise<unknown>, timeoutMs: number): Promise<void> {
    const since = this.mark();
    await post();
    await this.until(() => this.resetAcknowledged(since), Date.now() + timeoutMs, "the reset's acknowledgement");
  }

  // Runs a step whose effect lives on the scene's current document (a visit walking in, a state it holds). When the
  // scene reloads during the step (its watchdog's last step, at most once every 10 minutes), the new document lost
  // it: the step runs again once that document said hello, at most `reloads` times. A step that fails with no
  // reload fails as it is.
  async step<R>(run: () => Promise<R>, timeoutMs: number, reloads = 2): Promise<R> {
    for (let left = reloads; ; left--) {
      await this.until(() => this.ready(), Date.now() + timeoutMs, "hello");
      const epoch = this.epoch;
      try {
        const result = await run();
        if (this.epoch === epoch || left <= 0) return result;
      } catch (err) {
        if (this.epoch === epoch || left <= 0) throw err;
      }
    }
  }

  #changed(): void {
    for (const check of [...this.#waiters]) check();
  }
}
