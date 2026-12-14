// The music's timing (#370): the options Tone's context is made with, so the notes are scheduled far enough ahead
// that a busy main thread (the scene's drawing, a garbage collection) does not make them late. Pure, no DOM, no
// clock: loaded before music.js in the page and required as it is in Node.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // "playback" asks the browser for a larger output buffer (steady over snappy); the lookAhead is how far ahead
  // Tone schedules each note, so the main thread may be busy for up to that long without a note being late. Tone
  // sets the lookAhead after it builds the context, so music.js sets it again on the context. The sample rate is
  // the Audio quality setting's (below); this one is its default.
  const CONTEXT_OPTIONS = Object.freeze({ latencyHint: "playback", lookAhead: 0.3, sampleRate: 44100 });

  // The Audio quality setting (#428, Administración, settings.json `audio`): what the music's graph costs the
  // browser's audio thread. A graph that costs real time is silence on air while the page believes it plays, so an
  // admin may trade a little sound for room on a loaded machine; the defaults are the sound as it always was.
  // sampleRate: the music context's (the bus is low-passed at 10 kHz, so 24 kHz still carries it); reverb: the
  // room's convolver, "room" (2.4 s) or "short" (1.2 s, about half the cost); oversample: the guitar amps'
  // distortion; shaperPoints: the master's wave shapers' tables; plucked: the plucked strings' stand-ins until their
  // samples load, Tone's comb filter ("comb", an AudioWorklet that runs every block) or native synths ("synth");
  // maxPolyphony: the most voices any polyphonic synth keeps (16 is none lower than each synth's own).
  const QUALITY_CHOICES = Object.freeze({
    sampleRate: Object.freeze([24000, 32000, 44100, 48000]),
    reverb: Object.freeze(["room", "short"]),
    oversample: Object.freeze(["4x", "2x", "none"]),
    shaperPoints: Object.freeze([2048, 1024]),
    plucked: Object.freeze(["comb", "synth"]),
  });
  const POLYPHONY_RANGE = Object.freeze([6, 16]);
  const QUALITY_DEFAULTS = Object.freeze({ sampleRate: 44100, reverb: "room", oversample: "4x", shaperPoints: 2048, plucked: "comb", maxPolyphony: 16 });
  // Every choice at its cheapest: what tests/music-render-cost.test.cjs holds under its budget.
  const QUALITY_LIGHTEST = Object.freeze({ sampleRate: 24000, reverb: "short", oversample: "none", shaperPoints: 1024, plucked: "synth", maxPolyphony: 6 });
  const QUALITY_KEYS = Object.freeze(Object.keys(QUALITY_DEFAULTS));

  // What is wrong with a quality (a whole one, every key): [] when it is valid. The controller checks with this.
  function qualityErrors(q) {
    if (!q || typeof q !== "object" || Array.isArray(q)) return ["audio: an object"];
    const errors = Object.keys(q).filter((k) => !QUALITY_KEYS.includes(k)).map((k) => `audio.${k}: not a setting`);
    for (const [key, allowed] of Object.entries(QUALITY_CHOICES)) {
      if (!allowed.includes(q[key])) errors.push(`audio.${key}: one of ${allowed.join(", ")}`);
    }
    const [min, max] = POLYPHONY_RANGE;
    if (!(Number.isInteger(q.maxPolyphony) && q.maxPolyphony >= min && q.maxPolyphony <= max)) errors.push(`audio.maxPolyphony: an integer from ${min} to ${max}`);
    return errors;
  }

  // A quality the page can always use: each valid choice kept, anything else at its default.
  function quality(raw) {
    const out = { ...QUALITY_DEFAULTS };
    if (!raw || typeof raw !== "object") return out;
    for (const key of QUALITY_KEYS) {
      const one = { ...QUALITY_DEFAULTS, [key]: raw[key] };
      if (raw[key] !== undefined && qualityErrors(one).length === 0) out[key] = raw[key];
    }
    return out;
  }

  // The graph's costs for a quality (scene/music.js buildGraph and sheetEngine).
  function graphCost(raw) {
    const q = quality(raw);
    return Object.freeze({ roomSeconds: q.reverb === "short" ? 1.2 : 2.4, shaperPoints: q.shaperPoints, oversample: q.oversample, plucked: q.plucked, maxPolyphony: q.maxPolyphony });
  }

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
    // The times are on one audio context's clock: a rebuilt context starts its own near 0, so `reset()` forgets
    // the old one's (left in, they would all land in one minute once the new clock reached them, hours later), and
    // a time that goes back does the same, should a new clock come without a reset.
    function reset() {
      times = [];
      last = 0;
    }
    function rewound(now) {
      if (now < last) reset();
    }
    return {
      reset,
      noteAt(time, now) {
        if (!Number.isFinite(time) || !Number.isFinite(now)) return false;
        rewound(now);
        last = Math.max(last, now);
        if (!(now > time)) return false;
        times.push(now);
        if (times.length > MAX_KEPT) times = times.slice(-MAX_KEPT);
        return true;
      },
      perMinute(now) {
        if (Number.isFinite(now)) rewound(now);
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
    // The late-note count is per minute: after a reset the first sample only takes it as the baseline, so a count that stays where it was never reads as rising (a rebuild would trigger the next).
    let lastLate = null;
    function reset() {
      samples = [];
      lowSince = null;
      movedAt = null;
      lastTime = null;
      lastLate = null;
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
        const rising = Number.isFinite(late) && lastLate !== null && late > lateMax && late > lastLate;
        if (Number.isFinite(late)) lastLate = late;
        const frozen = now - movedAt >= frozenMs;
        const slow = lowSince !== null && now - lowSince >= holdMs;
        return { behind: frozen || slow || rising, ratio };
      },
    };
  }

  const mod = { CONTEXT_OPTIONS, QUALITY_CHOICES, POLYPHONY_RANGE, QUALITY_DEFAULTS, QUALITY_LIGHTEST, QUALITY_KEYS, qualityErrors, quality, graphCost, LATE_NOTES_MAX_PER_MINUTE, FRAME_BUDGET_MS, lateCounter, frameBudget, behindMeter };
  FM.musicTiming = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;
})(typeof self !== "undefined" ? self : this);
