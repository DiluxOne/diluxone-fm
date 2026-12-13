// The music's timing (#370): the options Tone's context is made with, so the notes are scheduled far enough ahead
// that a busy main thread (the scene's drawing, a garbage collection) does not make them late. Pure, no DOM, no
// clock: loaded before music.js in the page and required as it is in Node.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // "playback" asks the browser for a larger output buffer (steady over snappy); the lookAhead is how far ahead
  // Tone schedules each note, so the main thread may be busy for up to that long without a note being late. Tone
  // sets the lookAhead after it builds the context, so music.js sets it again on the context. The music runs at
  // 24 kHz (#428): its bus is low-passed at 10 kHz, under the 12 kHz this rate carries, and the stream is AAC at
  // 128 kbps; at 44.1 kHz the graph cost the audio thread nearly twice as much, enough on a loaded machine for it
  // to miss every callback and play silence (tests/music-render-cost.test.js holds the cost under its budget).
  const CONTEXT_OPTIONS = Object.freeze({ latencyHint: "playback", lookAhead: 0.3, sampleRate: 24000 });

  // Late notes a minute the stream tolerates (tests/music-timing.test.js holds a busy scene under it).
  const LATE_NOTES_MAX_PER_MINUTE = 2;
  // What a frame may cost before the next ones skip the effects: about 20 ms of the 33 ms a frame has at 30 fps.
  const FRAME_BUDGET_MS = 20;
  const MAX_KEPT = 10000; // a counter never grows without bound, however late everything is

  // A rolling one-minute count of late notes. `noteAt(time, now)`: a step scheduled for audio time `time` whose
  // callback runs at audio time `now` (Tone.immediate(), the clock with no lookAhead) is late when `now` has passed
  // it. `perMinute(now)`: the late ones in the minute before `now` (the last `now` it saw, when none is given).
  function lateCounter({ windowSeconds = 60 } = {}) {
    let times = [];
    let last = 0;
    function prune(now) {
      if (times.length && times[0] <= now - windowSeconds) times = times.filter((t) => t > now - windowSeconds);
    }
    return {
      noteAt(time, now) {
        if (!Number.isFinite(time) || !Number.isFinite(now)) return false;
        last = Math.max(last, now);
        if (!(now > time)) return false;
        times.push(now);
        if (times.length > MAX_KEPT) times = times.slice(-MAX_KEPT);
        return true;
      },
      perMinute(now) {
        const at = Number.isFinite(now) ? now : last;
        prune(at);
        return times.filter((t) => t <= at).length;
      },
    };
  }

  // The drawing's frame budget: after a frame that cost more than `budgetMs`, `lean()` is true (the scene skips its
  // non-essential effects) until `hold` frames in a row have come in under it, so the drawing does not flip
  // between full and lean on every frame.
  function frameBudget({ budgetMs = FRAME_BUDGET_MS, hold = 30 } = {}) {
    let under = hold;
    return {
      budgetMs,
      frame(costMs) {
        if (!Number.isFinite(costMs)) return;
        under = costMs > budgetMs ? 0 : Math.min(hold, under + 1);
      },
      lean: () => under < hold,
    };
  }

  const mod = { CONTEXT_OPTIONS, LATE_NOTES_MAX_PER_MINUTE, FRAME_BUDGET_MS, lateCounter, frameBudget };
  FM.musicTiming = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;
})(typeof self !== "undefined" ? self : this);
