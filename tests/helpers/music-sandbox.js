// Loads the browser music modules (instruments, multisample, music) into Node, on a `self` that carries the FM
// namespace and a Tone stub (tests/helpers/tone-stub.js). The modules are loaded once per process; each test
// gives them a fresh Tone. Genres can be faked: `genre(id, preset)` adds a preset only these tests see.
"use strict";
const path = require("node:path");
const { createTone } = require("./tone-stub.js");

const root = (globalThis.self = globalThis.self || {});
root.FM = root.FM || {};
const genres = require("../../scene/genres.js");
const sheet = require("../../scene/sheet.js");
root.FM.genres = Object.create(genres);
root.FM.sheet = sheet;
require("../../scene/samples/samples.js");
require("../../scene/instruments.js");
require("../../scene/multisample.js");
require("../../scene/music.js");

const fakes = new Map();
root.FM.genres.get = (id, style) => fakes.get(id) || genres.get(id, style);
// A fake genre clamps to its own range (or its vibe's); a real one, with its style and vibe, as the scene does.
root.FM.genres.clampBpm = (id, bpm, style, vibe) => {
  if (!fakes.has(id)) return genres.clampBpm(id, bpm, style, vibe);
  const p = fakes.get(id);
  const [low, high] = (vibe && p.vibes && p.vibes[vibe] && p.vibes[vibe].tempo) || p.tempo.range;
  return Math.max(low, Math.min(high, Math.round(bpm)));
};

function genre(id, preset) {
  fakes.set(id, preset);
}

function withTone(options) {
  const stub = createTone(options);
  root.Tone = stub.Tone;
  return stub;
}

// The file each buffer source plays (the stub keeps the URL in the AudioBuffer).
const played = (stub, method = "start") =>
  stub.log.filter((e) => e.type === "ToneBufferSource" && e.method === method).map((e) => ({ url: String((e.node.options.url || {}).url || ""), at: e.args[0], node: e.node }));

module.exports = { root, FM: root.FM, genre, withTone, played, ROOT: path.join(__dirname, "..", "..") };
