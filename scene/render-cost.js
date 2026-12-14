// What the music costs to render (#428): a sheet played through the radio's own graph (scene/music.js buildGraph and
// sheetEngine) into an OfflineAudioContext at an Audio quality (scene/music-timing.js, the defaults unless given),
// timed against its duration. A ratio of 1 is real time: the browser's audio thread would miss every callback and play
// silence while the page believes it plays. tests/music-render-cost.test.cjs holds every genre under a budget, and
// tests/music-render-load.test.cjs the heaviest under load; both run after the parallel unit run, one at a time (#453).
// Needs FM.music, FM.musicTiming, FM.sheet and FM.genres; Tone is given. No DOM, no network: the instruments play
// their synths (the sample bank stays empty), which is how every track starts on air.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const DEMO_SECONDS = 30;

  // The bank with nothing loaded: every voice plays its synth stand-in.
  const SYNTHS_ONLY = Object.freeze({
    load() {},
    pitched: () => null,
    hit: () => null,
    kit: () => null,
    layered: () => null,
    hasLayered: () => false,
    failed: () => 0,
    ready: () => 0,
    total: () => 0,
  });
  const NO_PLAYER = Object.freeze({ hit() {}, note() {} });

  // A genre's (or style's) demo sheet, the way the Listening room makes its demos (simulator/listening.js): the
  // procedural generator at the "upbeat" vibe and the preset's tempo, seed 1, the preset's first instruments.
  function demoSheet(genre, style, seconds = DEMO_SECONDS) {
    const preset = FM.genres.get(genre, style);
    const bpm = preset.vibes.upbeat.bpm;
    const generated = FM.sheet.generate({ genre, ...(style && { style }), vibe: "upbeat", bpm, minutes: seconds / 60, seed: 1 });
    return { sheet: { ...generated, instruments: { comp: preset.instruments.comp[0], lead: preset.instruments.lead[0], bass: preset.instruments.bass[0] } }, bpm };
  }

  // The sample rate the music runs at with `quality` (the Audio quality setting's, its default when none).
  function sampleRate(quality) {
    if (FM.musicTiming && FM.musicTiming.quality) return FM.musicTiming.quality(quality).sampleRate;
    return (FM.musicTiming && FM.musicTiming.CONTEXT_OPTIONS.sampleRate) || 44100;
  }

  // Renders `sheet` for `seconds` offline and resolves { ratio, renderSeconds, seconds, sampleRate, peak }: the
  // time the audio's render took on `now` (ms) over the audio time it made.
  // The clock a render is timed on (ms): the process's CPU time where there is one (Node: every thread, the audio
  // engine's and its worklets' included, as the browser runs the whole graph on its one audio thread, and none of
  // another process's load), else the wall clock.
  function cpuClock() {
    if (typeof process === "object" && process && typeof process.cpuUsage === "function") {
      const { user, system } = process.cpuUsage();
      return (user + system) / 1000;
    }
    return performance.now();
  }

  // The transport's ticks of an OfflineContext, as Tone's own _renderClock runs them, but yielding to the event loop
  // (a macrotask) whenever a slice has run `sliceMs` on the wall clock: in the kiosk's probe frame the ticks run on
  // the live page's main thread, and a loop that never yields would freeze the frames, the timers and the music's
  // step callbacks for the whole render (#428). Without `sliceMs` it never yields, like Tone's `_renderClock(false)`.
  // `wait`: how it yields (a zero setTimeout). Resolves the longest slice it ran (ms).
  async function renderClock(context, { sliceMs, clock = () => performance.now(), wait = () => new Promise((r) => setTimeout(r, 0)) } = {}) {
    const step = 128 / context.sampleRate;
    let longest = 0;
    let start = clock();
    while (context._duration - context._currentTime >= 0) {
      context.emit("tick");
      context._currentTime += step;
      if (sliceMs > 0 && clock() - start >= sliceMs) {
        longest = Math.max(longest, clock() - start);
        await wait();
        start = clock();
      }
    }
    return Math.max(longest, clock() - start);
  }

  // `quality`: the Audio quality to render at (its rate and the graph's costs); `rate` and `cost` override each.
  // `sliceMs`: the ticks yield to the event loop after this long (the probe on the live page; see renderClock).
  async function measure(Tone, sheet, { bpm, seconds = DEMO_SECONDS, vibe = "upbeat", quality, rate = sampleRate(quality), now = cpuClock, cost, sliceMs, wait } = {}) {
    cost = cost || (FM.musicTiming && FM.musicTiming.graphCost ? FM.musicTiming.graphCost(quality) : undefined);
    // Not Tone.Offline: it puts the previous context back while it renders, and the engine builds voices inside its
    // step callbacks, which would land on that other context.
    const previous = Tone.getContext();
    // In the probe, the setup's steps yield to the event loop between them too (the graph and the engine are each one
    // synchronous build).
    const pause = sliceMs > 0 ? wait || (() => new Promise((r) => setTimeout(r, 0))) : () => undefined;
    let started;
    let buffer;
    try {
      const context = new Tone.OfflineContext(2, seconds, rate);
      // The live context's lookAhead (Tone's offline one has none): the steps are scheduled as far ahead as on air.
      context.lookAhead = (FM.musicTiming && FM.musicTiming.CONTEXT_OPTIONS.lookAhead) || 0.1;
      Tone.setContext(context);
      const graph = FM.music.buildGraph(Tone, cost);
      await pause();
      const transport = Tone.getTransport();
      transport.bpm.value = bpm || 100;
      transport.start(0);
      const engine = FM.music.sheetEngine(Tone, sheet, { bus: graph.bus, reverbIn: graph.reverbIn, delayIn: graph.delay, bank: SYNTHS_ONLY, player: NO_PLAYER, vibe, seed: 1, cost });
      engine.fadeIn(0.05);
      await pause();
      // Tone's own render (OfflineContext.render), in its two steps, and only the second is timed: the transport's
      // ticks are the engine's JavaScript (its step callbacks build and schedule the voices), which the page runs on
      // its main thread, ahead of the notes; the audio rendered after is the audio thread's work, what falls behind.
      await context.workletsAreReady();
      await renderClock(context, { sliceMs, ...(wait && { wait }) });
      started = now();
      buffer = await context.rawContext.startRendering();
    } finally {
      Tone.setContext(previous);
    }
    const renderSeconds = (now() - started) / 1000;
    let peak = 0;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) for (const v of buffer.getChannelData(ch)) if (Math.abs(v) > peak) peak = Math.abs(v);
    return { ratio: renderSeconds / seconds, renderSeconds, seconds, sampleRate: buffer.sampleRate, peak };
  }

  const mod = { DEMO_SECONDS, SYNTHS_ONLY, demoSheet, sampleRate, cpuClock, renderClock, measure };
  FM.renderCost = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;
})(typeof self !== "undefined" ? self : this);
