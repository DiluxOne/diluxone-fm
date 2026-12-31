// The music's volume at its top (#529, +6 dB): the trim sits before the master, so the limiter and the soft clipper
// still hold every peak under −1 dBFS. Rendered on the real Tone.js and a real Web Audio engine.
const test = require("node:test");
const assert = require("node:assert/strict");
let audio = null;
try {
  audio = require("./helpers/web-audio.js");
} catch {
  audio = null;
}
const { Tone, FM } = audio || {};

test("C4: a +6 dB music volume stays under −1 dBFS after the master", async () => {
  assert.ok(audio, "the test renders the graph on a real Web Audio engine (tests/helpers/web-audio.js)");
  const previous = Tone.getContext();
  const context = new Tone.OfflineContext(1, 1, 44100);
  let buffer;
  try {
    Tone.setContext(context);
    const graph = FM.music.buildGraph(Tone);
    graph.trim.gain.value = Tone.dbToGain(6);
    new Tone.Oscillator({ frequency: 220, type: "square", volume: 0 }).connect(graph.bus).start(0);
    buffer = await context.render(false);
  } finally {
    Tone.setContext(previous);
  }
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  assert.ok(peak > 0.1, `the music sounds (${peak})`);
  assert.ok(peak <= Tone.dbToGain(-1) + 1e-6, `peak ${20 * Math.log10(peak)} dBFS`);
});
