// The loaded render check (#453, first #428's C2): the heaviest genre at the lightest Audio quality, rendered while
// one busy process per core loads the machine, timed on this process's CPU clock (scene/render-cost.js cpuClock,
// `process.cpuUsage`) against a fixed calibration render that does not use the radio's graph. It lives here, used
// only by tests/music-render-load.test.cjs, which the `test` script runs alone after every other test file has
// finished, so its load slows no other file.
"use strict";
const os = require("node:os");
const { spawn } = require("node:child_process");
const { Tone, FM, PRESETS } = require("./web-audio.js");

// The gate is relative (#453, the maintainer's answer): CPU time still moved with a shared runner's contention (31.0%
// against a fixed 30% bound in run 49231835812), so no fixed share of real time decides it. Under one load, in this
// process, the real graph and a fixed calibration render (calibrationRender below: raw Web Audio nodes on the same
// engine, never scene/music.js) are rendered interleaved, the least of TRIES each, and the real one must take under
// RELATIVE_BOUND of the calibration's CPU time. Contention hits both sides alike, and the reference does not move
// with the graph: the real graph sits near 50% of it and a graph twice as costly near 100%. Fixed: neither bound
// moves to get a run through.
const RELATIVE_BOUND = 0.7;
// A loose absolute sanity bound on the real render alone: well under real time even under load.
const SANITY_BUDGET = 0.5;
// The least of a few renders on each side, interleaved so both meet the same moments of the runner.
const TRIES = 3;
// The length of each loaded render (#453, C4: the serial render files must not lengthen the `test` job). Both tests'
// renders share one loaded session (compare's `candidates`), so the load is up once. Shorter renders read the
// sheets' lighter first seconds: at 4 s the real graph fell to about 35% of the calibration and the doubled one to
// 70%, on the bound; at 8 s they sit near 47% and 94%.
const LOADED_SECONDS = 8;
// What the calibration is made of (#475): the kinds of node, in their counts, and the automation calls that the
// heaviest presets' graphs build in a LOADED_SECONDS render at the lightest Audio quality (measured by
// tests/music-render-load.test.cjs's node mix test, which holds the calibration to it). The search's heaviest moves
// among cuarteto, cumbia/pop, rock, chacarera, electronic and cumbia/clásica by a few percent, so this is their
// average. A fixed graph of other kinds (#453's oscillator, filter, envelope and panner voices) ran each kind at its
// own speed on each CPU family: the real graph measured 46% of it on one runner and 19% on another. Made of the same
// kinds in the same shares, the calibration speeds up or slows down with the hardware the way the graph does. Frozen
// here: a costlier radio graph never makes it costlier.
const NODE_INVENTORY = Object.freeze({
  Gain: 1055,
  ConstantSource: 255,
  AudioBufferSource: 91,
  Oscillator: 80,
  BiquadFilter: 37,
  WaveShaper: 8,
  StereoPanner: 6,
  ChannelSplitter: 4,
  DynamicsCompressor: 4,
  Analyser: 2,
  Delay: 2,
  Convolver: 1,
  ChannelMerger: 1,
});
// Their automation per node (4.15 on average, 3.19 to 5.42 among them), in electronic's mix of methods.
const AUTOMATION_INVENTORY = Object.freeze({
  setValueAtTime: 4100,
  cancelScheduledValues: 1010,
  linearRampToValueAtTime: 777,
  setTargetAtTime: 506,
  exponentialRampToValueAtTime: 23,
});
// How many of that graph the calibration builds: sized so the heaviest real graph costs about half of it on the same
// machine, where the 70% bound sits as far from it as from a graph twice as costly (0.7 / r = 2r / 0.7, r near 0.5).
// On a 2-core AMD EPYC 7763 under load, four runs measured the real graph at 49% to 55% and the doubled one at 95% to
// 108%.
const CALIBRATION_SCALE = 2.4;
// The calibration's wiring, as the radio's graph is wired: each constant source into this many gains (Tone's signals,
// about three each), and the gains left over in chains of this many into the channel strips.
const SIGNAL_FANOUT = 3;
const CHAIN = 4;
// The calibration's short renders that time nothing under load: the one that shows it does not use the radio's graph
// and the one that counts what it builds (tests/music-render-load.test.cjs).
const CHECK_SECONDS = 1;
// The render, without load, that finds the heaviest preset (shorter ones pick a preset whose first seconds are busy).
const SEARCH_SECONDS = 8;
// The length of tests/music-render-cost.test.cjs's renders (#453, C4): its budget's at the lightest profile and its
// report's at the defaults, the first seconds of each demo sheet.
const BUDGET_SECONDS = 10;
const REPORT_SECONDS = 4;
const LIGHTEST = () => FM.musicTiming.QUALITY_LIGHTEST;

// The load the kiosk plays under (a load average of 10 to 15 on 12 cores at home): one busy process per core the
// machine has, at the same priority as the render. Child processes, not worker threads: `process.cpuUsage` counts
// every thread of this process, and would read a worker's loop as the render's cost. Resolves a function that stops
// them.
function burn(cores = os.availableParallelism(), command = process.execPath) {
  const children = Array.from({ length: cores }, () => {
    const child = spawn(command, ["-e", "for (;;) {}"], { stdio: "ignore", env: {} });
    // A child that fails to start (or to be killed) emits `error`: unhandled, it would end the test process.
    child.on("error", () => {});
    return child;
  });
  return () =>
    Promise.all(
      children.map(
        (child) =>
          new Promise((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return resolve();
            child.once("exit", resolve);
            child.once("error", resolve);
            child.kill("SIGKILL");
          }),
      ),
    );
}

// The real render: scene/render-cost.js measure, on its CPU clock.
const realRender = (sheet, options) => FM.renderCost.measure(Tone, sheet, options);

// The heaviest preset at the lightest profile on short renders (no load), with its demo sheet.
async function heaviest(render = realRender) {
  let top = null;
  for (const preset of PRESETS) {
    const { sheet, bpm } = FM.renderCost.demoSheet(preset.genre, preset.style);
    const { ratio } = await render(sheet, { bpm, seconds: SEARCH_SECONDS, quality: LIGHTEST() });
    if (!top || ratio > top.ratio) top = { preset, sheet, bpm, ratio };
  }
  return top;
}

// The reference the loaded check measures against: a fixed Web Audio graph built directly on the engine's
// OfflineAudioContext (no Tone, no scene/music.js), so a costlier radio graph never makes it costlier. `sheet` is
// ignored; it renders `seconds` at the quality's sample rate, timed on the same CPU clock as the real render. It is
// NODE_INVENTORY times `scale`, wired the way the radio's graph is: a master chain (compressors, shapers, a splitter
// and a merger, analysers) with a delay and a room as sends, panned channel strips, Tone's signals (a constant source
// into gains that drive the oscillators' and filters' params at audio rate), chains of gains, and the notes
// (oscillators and buffer sources, some through a filter, each through an envelope gain) spread over the render,
// with AUTOMATION_INVENTORY's calls on their envelopes. Wired as a fixed graph of #453's kind was (nothing driving the
// params), the calibration cost half as much per node as the radio's graph.
async function calibrationRender(_sheet, { seconds = LOADED_SECONDS, quality = LIGHTEST(), scale = CALIBRATION_SCALE } = {}) {
  const rate = FM.renderCost.sampleRate(quality);
  const context = new OfflineAudioContext(2, Math.round(seconds * rate), rate);
  const count = (kind) => Math.max(1, Math.round(NODE_INVENTORY[kind] * scale));
  const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const buffer = (length) => {
    const made = context.createBuffer(2, Math.max(1, Math.round(length * rate)), rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = made.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] = noise() * Math.exp((-4 * i) / data.length);
    }
    return made;
  };
  const curve = new Float32Array(FM.musicTiming.graphCost(quality).shaperPoints);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(2 * ((2 * i) / (curve.length - 1) - 1));

  // The master: bus, compressors and shapers in series, a splitter into a merger, out; analysers tapping it.
  const gains = times(count("Gain"), () => context.createGain());
  let gainAt = 0;
  const gain = () => gains[gainAt++ % gains.length];
  const bus = gain();
  bus.gain.value = 0.05;
  let tail = bus;
  for (const compressor of times(count("DynamicsCompressor"), () => context.createDynamicsCompressor())) tail = tail.connect(compressor);
  for (const shaper of times(count("WaveShaper"), () => context.createWaveShaper())) {
    shaper.curve = curve;
    shaper.oversample = FM.musicTiming.graphCost(quality).oversample;
    tail = tail.connect(shaper);
  }
  const splitters = times(count("ChannelSplitter"), () => context.createChannelSplitter(2));
  const mergers = times(count("ChannelMerger"), () => context.createChannelMerger(2));
  splitters.forEach((splitter, i) => {
    tail.connect(splitter);
    const merger = mergers[i % mergers.length];
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
  });
  for (const merger of mergers) merger.connect(context.destination);
  for (const analyser of times(count("Analyser"), () => context.createAnalyser())) tail.connect(analyser);
  // The sends: delays in series with a feedback gain, into the room (a 1.2 s impulse, the lightest profile's).
  const delays = times(count("Delay"), (i) => {
    const delay = context.createDelay(1);
    delay.delayTime.value = 0.25 + i * 0.125;
    return delay;
  });
  let send = bus;
  for (const delay of delays) send = send.connect(delay);
  const feedback = gain();
  feedback.gain.value = 0.3;
  send.connect(feedback).connect(delays[0]);
  const impulse = buffer(FM.musicTiming.graphCost(quality).roomSeconds);
  for (const room of times(count("Convolver"), () => context.createConvolver())) {
    room.buffer = impulse;
    send.connect(room).connect(context.destination);
    bus.connect(room);
  }
  // The channel strips, panned into the bus.
  const strips = times(count("StereoPanner"), (i) => {
    const pan = context.createStereoPanner();
    pan.pan.value = (i % 5) / 2.5 - 1;
    pan.connect(bus);
    return pan;
  });
  // The notes: each source through an envelope gain (and a filter for the first ones), into a chain of gains.
  const sources = [
    ...times(count("Oscillator"), (i) => {
      const osc = context.createOscillator();
      osc.type = ["sawtooth", "square", "triangle", "sine"][i % 4];
      osc.frequency.value = 110 * (1 + (i % 24) / 7);
      return osc;
    }),
    ...times(count("AudioBufferSource"), () => context.createBufferSource()),
  ];
  const hit = buffer(0.3);
  const filters = times(count("BiquadFilter"), (i) => {
    const filter = context.createBiquadFilter();
    filter.type = ["lowpass", "highpass", "bandpass"][i % 3];
    filter.frequency.value = 800 + (i % 32) * 50;
    filter.Q.value = 2;
    return filter;
  });
  const envelopes = sources.map(() => gain());
  // The signals, as Tone builds its Signal and Param: a constant source into a few gains, each gain into a param it
  // drives (the oscillators' frequency and detune, the filters' frequency, detune, Q and gain, the next signal's
  // offset), and into the destination as Tone's are. Every oscillator and filter param is driven at audio rate, as on
  // air.
  const driven = [
    ...sources.filter((source) => source instanceof OscillatorNode).flatMap((osc) => [osc.frequency, osc.frequency, osc.detune, osc.detune]),
    ...filters.flatMap((filter) => [filter.frequency, filter.detune, filter.Q, filter.gain, filter.frequency, filter.detune, filter.Q, filter.gain]),
  ];
  const signals = times(count("ConstantSource"), () => context.createConstantSource());
  let drivenAt = 0;
  signals.forEach((signal, i) => {
    signal.offset.value = 1;
    for (let k = 0; k < SIGNAL_FANOUT && gainAt < gains.length; k++) {
      const scaled = gain();
      scaled.gain.value = 0.5;
      signal.connect(scaled);
      if (k < SIGNAL_FANOUT - 1) {
        scaled.connect(driven[drivenAt++ % driven.length]);
        scaled.connect(context.destination);
      } else if (i + 1 < signals.length) scaled.connect(signals[i + 1].offset);
      else scaled.connect(envelopes[0].gain);
    }
    signal.start(0);
  });
  // The chains: the gains left, in series of a few, each into a strip.
  const chained = gains.slice(gainAt);
  const heads = [];
  for (let i = 0; i < chained.length; i += CHAIN) {
    const chain = chained.slice(i, i + CHAIN);
    for (let j = 1; j < chain.length; j++) chain[j - 1].connect(chain[j]);
    chain[chain.length - 1].connect(strips[heads.length % strips.length]);
    heads.push(chain[0]);
  }
  sources.forEach((source, i) => {
    const start = (i / sources.length) * seconds;
    let node = source;
    if (source.buffer === null) source.buffer = hit;
    if (i < filters.length) node = node.connect(filters[i]);
    node.connect(envelopes[i]).connect(heads.length ? heads[i % heads.length] : strips[i % strips.length]);
    source.start(start);
    source.stop(start + 0.4);
  });
  // The automation, spread over the envelopes in time order within each note.
  const calls = Object.entries(AUTOMATION_INVENTORY).flatMap(([method, n]) => times(Math.round(n * scale), () => method));
  const perEnvelope = envelopes.map(() => []);
  calls.forEach((method, i) => perEnvelope[i % envelopes.length].push(method));
  perEnvelope.forEach((methods, i) => {
    const param = envelopes[i].gain;
    const start = (i / envelopes.length) * seconds;
    const step = 0.4 / (methods.length + 1);
    methods.forEach((method, k) => {
      const at = start + (k + 1) * step;
      const value = 0.05 + 0.45 * ((k % 3) / 2);
      if (method === "setTargetAtTime") param.setTargetAtTime(value, at, 0.05);
      else if (method === "cancelScheduledValues") param.cancelScheduledValues(at);
      else param[method](value, at);
    });
  });
  const started = FM.renderCost.cpuClock();
  const rendered = await context.startRendering();
  const renderSeconds = (FM.renderCost.cpuClock() - started) / 1000;
  return { ratio: renderSeconds / seconds, renderSeconds, seconds, sampleRate: rendered.sampleRate };
}

// Renders `sheet` through every one of `candidates` (named render functions) and through `reference` while every core
// is busy, interleaved, TRIES times each, and keeps the least of each: each candidate's `relative` is its CPU time over
// the reference's. One loaded session serves every candidate, so the load is started once. The busy processes always
// stop, whatever the render does.
async function compare(sheet, { bpm, seconds = LOADED_SECONDS, candidates = { real: realRender }, reference = calibrationRender } = {}) {
  const options = { bpm, seconds, quality: LIGHTEST() };
  const least = (best, tried) => (!best || tried.ratio < best.ratio ? tried : best);
  const names = Object.keys(candidates);
  const best = {};
  let theirs = null;
  // Every try's CPU seconds, each candidate's and the reference's (#475): the diagnostics the pull requests quote.
  const tries = [];
  const stop = burn();
  try {
    for (let i = 0; i < TRIES; i++) {
      const tried = {};
      for (const name of names) {
        const result = await candidates[name](sheet, options);
        tried[name] = result.renderSeconds;
        best[name] = least(best[name], result);
      }
      const ref = await reference(sheet, options);
      tried.reference = ref.renderSeconds;
      theirs = least(theirs, ref);
      tries.push(tried);
    }
  } finally {
    await stop();
  }
  const results = {};
  for (const name of names) results[name] = { ...best[name], relative: best[name].renderSeconds / theirs.renderSeconds };
  return { reference: theirs, candidates: results, tries };
}

// The audio seconds the two serial render files render (#453, C4), from their lengths: what tests/suite-isolation
// holds under a budget so they cannot grow back into the `test` job's time. `presets`: how many presets there are.
function plannedSeconds(presets) {
  // The search (which also counts the nodes each preset builds) and the calibration's two short checks.
  const search = presets * SEARCH_SECONDS + 2 * CHECK_SECONDS;
  // Per try: the real graph, the doubled stand-in (two real renders) and the calibration.
  const loaded = TRIES * LOADED_SECONDS * (1 + 2 + 1);
  // The budget: every preset once (a retry only when one is over it); the report: every preset, the heaviest again
  // and once per quality key but the plucked strings.
  const budget = presets * BUDGET_SECONDS;
  const report = (presets + 1 + FM.musicTiming.QUALITY_KEYS.length - 1) * REPORT_SECONDS;
  return { load: search + loaded, cost: budget + report, total: search + loaded + budget + report };
}

// A graph twice as costly, for the test only: the real render run twice back to back, its two times added up over
// the same audio duration.
async function doubledRender(sheet, options) {
  const one = await realRender(sheet, options);
  const two = await realRender(sheet, options);
  const renderSeconds = one.renderSeconds + two.renderSeconds;
  return { ...one, renderSeconds, ratio: renderSeconds / one.seconds };
}

module.exports = {
  RELATIVE_BOUND,
  SANITY_BUDGET,
  TRIES,
  LOADED_SECONDS,
  SEARCH_SECONDS,
  CHECK_SECONDS,
  BUDGET_SECONDS,
  REPORT_SECONDS,
  NODE_INVENTORY,
  AUTOMATION_INVENTORY,
  CALIBRATION_SCALE,
  burn,
  realRender,
  heaviest,
  calibrationRender,
  compare,
  doubledRender,
  plannedSeconds,
};
