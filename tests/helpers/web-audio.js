// The real Tone.js (scene/vendor/Tone.js) on a real Web Audio engine in Node (node-web-audio-api, a devDependency,
// #428), for the tests that render the radio's graph offline and measure it. The scene's music modules (genres,
// sheet, music-timing, music, render-cost) are loaded on `self.FM` the way the page loads them. A realtime
// AudioContext never opens a device here: Tone makes one when it loads, so it gets no sink.
"use strict";
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const audio = require("node-web-audio-api");

for (const [name, value] of Object.entries(audio)) if (name !== "default" && name !== "__esModule" && !(name in globalThis)) globalThis[name] = value;
// No sound card on a CI runner: a realtime context renders to nothing.
// node-web-audio-api 2.3.0 throws "cannot be borrowed mutably" when `listener` is first read while a decodeAudioData
// is pending, which Tone's context does as it is built (#495). Read once at construction, the facade keeps it, and
// every later read is that same object: nothing the render tests measure changes.
globalThis.AudioContext = class extends audio.AudioContext {
  constructor(options = {}) {
    super({ ...options, sinkId: { type: "none" } });
    void this.listener;
  }
};
globalThis.OfflineAudioContext = class extends audio.OfflineAudioContext {
  constructor(...args) {
    super(...args);
    void this.listener;
  }
};
globalThis.window = globalThis.window || globalThis;
// Tone's Draw rides animation frames, which Node has none of.
globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 16);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
// Tone builds its comb filters (the plucked strings) as an AudioWorklet, which needs a secure context.
globalThis.isSecureContext = true;
// Tone reads the Web Audio classes off `self`, as in a page: `self` is the global object here too.
const root = (globalThis.self = globalThis);
root.FM = root.FM || {};

const Tone = require(path.join(ROOT, "scene", "vendor", "Tone.js"));
root.Tone = Tone;
// The realtime context Tone made as it loaded is closed (it would keep the test process alive): an offline one is
// current until a test sets its own.
Tone.setContext(new Tone.OfflineContext(2, 0.1, 24000), true);
const genres = require(path.join(ROOT, "scene", "genres.js"));
root.FM.genres = genres;
root.FM.sheet = require(path.join(ROOT, "scene", "sheet.js"));
// Set here, not by the module itself: a test may have required it (and cached it) before `self` existed.
root.FM.musicTiming = require(path.join(ROOT, "scene", "music-timing.js"));
require(path.join(ROOT, "scene", "music.js"));
// Absent before #428: the tests that need it say so on an assertion rather than failing to load.
if (require("node:fs").existsSync(path.join(ROOT, "scene", "render-cost.js"))) require(path.join(ROOT, "scene", "render-cost.js"));

// Every preset in presets/genres/ that can be composed (a library-only genre never is, #575): each genre, and each style of it.
const PRESETS = genres.ORDER.filter(genres.composable).flatMap((genre) => (genres.STYLES[genre] ? genres.STYLES[genre].map((style) => ({ genre, style })) : [{ genre, style: null }]));
const label = ({ genre, style }) => (style ? `${genre}/${style}` : genre);

module.exports = { Tone, FM: root.FM, PRESETS, label, ROOT };
