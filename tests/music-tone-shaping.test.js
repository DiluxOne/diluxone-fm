// The music's tone shaping (AGENTS.md, Video rules; #428 C4): whatever the "Audio quality" setting chooses, the
// music bus keeps its −6 dB high shelf at 4.5 kHz and its −24 dB/oct low-pass at 10 kHz. Measured, not read off the
// code: a quiet sine fed into the radio's real graph (scene/music.js buildGraph) on the real Tone.js and a real Web
// Audio engine (tests/helpers/web-audio.js), rendered offline at every sample rate the setting allows
// (scene/music-timing.js QUALITY_CHOICES), with every other choice at its default and at its lightest.
const test = require("node:test");
const assert = require("node:assert/strict");
// Loaded here, so a tree without the engine (before #428) fails an assertion rather than the file's loading.
let audio = null;
try {
  audio = require("./helpers/web-audio.js");
} catch {
  audio = null;
}
const { Tone, FM } = audio || {};

const SECONDS = 0.5;
const dB = (x) => 20 * Math.log10(x);

// The level (dBFS RMS, over the render's second half) of a sine of `freq` Hz at −40 dBFS fed into `input` ("bus":
// the music bus, through the glue, the level and the warmth to the shaping; "air": the low-pass alone), read right
// after the low-pass: the master's limiter and clipper are left out of the reading.
async function level(quality, freq, input) {
  const previous = Tone.getContext();
  const context = new Tone.OfflineContext(1, SECONDS, quality.sampleRate);
  let buffer;
  try {
    Tone.setContext(context);
    const graph = FM.music.buildGraph(Tone, FM.musicTiming.graphCost(quality));
    graph.air.disconnect();
    graph.air.connect(context.destination);
    const sine = new Tone.Oscillator({ frequency: freq, type: "sine", volume: -40 }).start(0);
    sine.connect(graph[input]);
    buffer = await context.render(false);
  } finally {
    Tone.setContext(previous);
  }
  const data = buffer.getChannelData(0);
  let sum = 0;
  const from = Math.floor(data.length / 2);
  for (let i = from; i < data.length; i++) sum += data[i] * data[i];
  return dB(Math.sqrt(sum / (data.length - from)) || 1e-12);
}

test("C4: at every sample rate the Audio quality setting allows, the music bus keeps the −6 dB shelf at 4.5 kHz and the 10 kHz low-pass", async (t) => {
  assert.ok(audio, "the tests render the graph on a real Web Audio engine (tests/helpers/web-audio.js)");
  const timing = FM.musicTiming;
  assert.deepEqual(timing.QUALITY_CHOICES?.sampleRate, [24000, 32000, 44100, 48000], "the Audio quality setting lists the music's sample rates");
  assert.equal(typeof timing.graphCost, "function", "scene/music-timing.js turns a quality into the graph's costs");
  assert.equal(timing.QUALITY_DEFAULTS.sampleRate, 44100, "by default the music runs at 44.1 kHz, as before #428");
  for (const base of [timing.QUALITY_DEFAULTS, timing.QUALITY_LIGHTEST]) {
    for (const sampleRate of timing.QUALITY_CHOICES.sampleRate) {
      const quality = { ...base, sampleRate };
      const name = `${sampleRate} Hz (${base === timing.QUALITY_DEFAULTS ? "default" : "lightest"})`;
      // The low-pass alone: flat in the band, more than 20 dB down an octave above 10 kHz, or as close to it as
      // the rate carries (11.5 kHz at 24 kHz, 15.5 kHz at 32 kHz).
      const high = Math.min(20000, sampleRate / 2 - 500);
      const lp1k = await level(quality, 1000, "air");
      const lp10k = await level(quality, 10000, "air");
      const lpHigh = await level(quality, high, "air");
      assert.ok(Math.abs(lp1k - (-40 + dB(Math.SQRT1_2))) < 0.5, `${name}: the low-pass passes 1 kHz (${lp1k.toFixed(1)} dBFS)`);
      assert.ok(lp10k - lp1k > -4 && lp10k - lp1k < 3, `${name}: the low-pass's corner is 10 kHz (${(lp10k - lp1k).toFixed(1)} dB there)`);
      assert.ok(lpHigh - lp1k < -20, `${name}: more than 20 dB down at ${high} Hz (${(lpHigh - lp1k).toFixed(1)} dB)`);
      // The shelf, through the whole bus: what the bus does at 9 kHz (or 0.375 of the rate) against 1 kHz, the
      // low-pass's own part taken out.
      const shelfAt = Math.min(9000, sampleRate * 0.375);
      const bus1k = await level(quality, 1000, "bus");
      const busHigh = await level(quality, shelfAt, "bus");
      const lpShelfAt = await level(quality, shelfAt, "air");
      assert.ok(bus1k > -70, `${name}: the music bus reaches the shaping (${bus1k.toFixed(1)} dBFS)`);
      const shelf = busHigh - bus1k - (lpShelfAt - lp1k);
      t.diagnostic(`${name}: shelf ${shelf.toFixed(2)} dB at ${shelfAt} Hz, low-pass ${(lpHigh - lp1k).toFixed(1)} dB at ${high} Hz`);
      assert.ok(shelf < -4.5 && shelf > -7, `${name}: about −6 dB of shelf above 4.5 kHz (${shelf.toFixed(2)} dB at ${shelfAt} Hz)`);
    }
  }
});
