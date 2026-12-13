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

  // Whether the music's audio context is behind (#428): its clock, against the page's, over a sliding window. A
  // context that cannot render in real time either slows its clock or stops it while it still says "running", and
  // the page goes on scheduling notes that never sound. `sample({ contextTime, now, running, late })` every so often
  // (contextTime in seconds, now in ms, late the late notes in the last minute) says { behind, ratio }: behind when
  // the clock ran under `ratioMin` of real time for `holdMs`, stood still for `frozenMs` while running, or the late
  // notes rose past the stream's tolerance; ratio is how fast the clock ran over the window (0 to 2, two decimals,
  // null until it has a second of samples). A suspended context is not behind: it is not running.
  function behindMeter({ windowMs = 10000, ratioMin = 0.9, holdMs = 5000, frozenMs = 2000, lateMax = LATE_NOTES_MAX_PER_MINUTE } = {}) {
    let samples = [];
    let lowSince = null;
    let movedAt = null;
    let lastTime = null;
    let lastLate = 0;
    function reset() {
      samples = [];
      lowSince = null;
      movedAt = null;
      lastTime = null;
      lastLate = 0;
    }
    return {
      reset,
      sample({ contextTime, now, running, late = 0 }) {
        if (!running || !Number.isFinite(contextTime) || !Number.isFinite(now)) {
          reset();
          return { behind: false, ratio: null };
        }
        if (lastTime === null || contextTime !== lastTime) movedAt = now;
        lastTime = contextTime;
        samples.push({ c: contextTime, t: now });
        while (samples.length > 2 && now - samples[1].t >= windowMs) samples.shift();
        const first = samples[0];
        const span = now - first.t;
        const ratio = span >= 1000 ? Math.round(Math.min(2, Math.max(0, (contextTime - first.c) / (span / 1000))) * 100) / 100 : null;
        if (ratio !== null && ratio < ratioMin) lowSince ??= now;
        else lowSince = null;
        const rising = Number.isFinite(late) && late > lateMax && late > lastLate;
        if (Number.isFinite(late)) lastLate = late;
        const frozen = now - movedAt >= frozenMs;
        const slow = lowSince !== null && now - lowSince >= holdMs;
        return { behind: frozen || slow || rising, ratio };
      },
    };
  }

  const mod = { CONTEXT_OPTIONS, LATE_NOTES_MAX_PER_MINUTE, FRAME_BUDGET_MS, lateCounter, frameBudget, behindMeter };
  FM.musicTiming = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;
})(typeof self !== "undefined" ? self : this);
