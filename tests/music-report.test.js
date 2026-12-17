// The music report's instruments (#462, scene/music-report.js): what the engine's activeVoices() says the current
// sheet played lately, as catalog ids, for `music_state`.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

globalThis.self = globalThis.self || globalThis;
const { instrumentsReport, PARTS, MAX_INSTRUMENTS } = require(path.join(__dirname, "..", "scene", "music-report.js"));

test("C1: each voice becomes { part, instrument, source }, deduplicated and sorted, without its level", () => {
  const voices = [
    { part: "lead", instrument: "flute", source: "synth", gainDb: null },
    { part: "comp", instrument: "nylon", source: "sample", gainDb: -12 },
    { part: "bass", instrument: "upright", source: "sample", gainDb: -8 },
    { part: "comp", instrument: "nylon", source: "sample", gainDb: -12 },
    { part: "perc", instrument: "bombo", source: "sample", gainDb: -6 },
  ];
  assert.deepEqual(instrumentsReport(voices), [
    { part: "bass", instrument: "upright", source: "samples" },
    { part: "comp", instrument: "nylon", source: "samples" },
    { part: "lead", instrument: "flute", source: "synth" },
    { part: "perc", instrument: "bombo", source: "samples" },
  ]);
  assert.deepEqual(PARTS, ["comp", "lead", "bass", "perc"]);
});

test("C1: nothing played yet, or no engine, is an empty list; anything not a catalog id is left out; at most 24", () => {
  assert.deepEqual(instrumentsReport([]), []);
  assert.deepEqual(instrumentsReport(undefined), []);
  assert.deepEqual(instrumentsReport(null), []);
  assert.deepEqual(
    instrumentsReport([
      { part: undefined, instrument: "nylon", source: "sample" },
      { part: "comp", instrument: "nylon guitar", source: "sample" },
      { part: "comp", instrument: "", source: "synth" },
      { part: "comp", instrument: "x".repeat(25), source: "synth" },
      null,
      { part: "comp", instrument: "piano", source: "synth" },
    ]),
    [{ part: "comp", instrument: "piano", source: "synth" }],
  );
  const many = Array.from({ length: 40 }, (_, i) => ({ part: "perc", instrument: `hit${String(i).padStart(2, "0")}`, source: "synth" }));
  const report = instrumentsReport(many);
  assert.equal(MAX_INSTRUMENTS, 24);
  assert.equal(report.length, 24);
});
