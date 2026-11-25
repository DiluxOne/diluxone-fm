// The music engine's audio graph (scene/music.js, #366) on a strict fake Tone.js (tests/helpers/fake-tone.js),
// which throws `Cannot connect to undefined node` the way Tone.js does: every voice of every genre and style is
// built on a node that exists, a page plays through genre changes with no error, and the first track sounds at once.
const test = require("node:test");
const assert = require("node:assert/strict");

const genres = require("../scene/genres.js");
const catalog = require("../scene/catalog.js");
const sheets = require("../scene/sheet.js");
const { createFakeTone } = require("./helpers/fake-tone.js");

const fake = createFakeTone({ strict: true });
// The sample bank: empty until `bank.loaded`, then every kit lane, hit, pitched and layered instrument is there.
const bank = { loaded: false };
const sample = () => (bank.loaded ? { sample: true } : null);
globalThis.self = {
  FM: {
    genres,
    catalog,
    sheet: sheets,
    multisample: { create: () => ({ note() {}, hit() {} }) },
    instruments: { create: () => ({ load() {}, pitched: sample, layered: sample, hasLayered: () => bank.loaded, kit: sample, hit: sample, ready: () => 0, total: () => 0 }) },
  },
  Tone: fake.Tone,
};
// The engine's timers (fades, disposals, the loudness steering) on the fake clock, run as the test moves it.
const timers = [];
globalThis.setInterval = () => 0;
globalThis.setTimeout = (fn, ms = 0) => (timers.push({ at: fake.clock.now + ms / 1000, fn }), timers.length);
globalThis.clearTimeout = () => {};
function advance(to) {
  fake.clock.now = to;
  for (;;) {
    const due = timers.filter((t) => t.at <= to).sort((a, b) => a.at - b.at)[0];
    if (!due) return;
    timers.splice(timers.indexOf(due), 1);
    due.fn();
  }
}
require("../scene/music.js");
const FM = globalThis.self.FM;
const STEP = fake.Tone.Time("16n").toSeconds();

// Every preset in presets/genres/: each genre, and each style of it.
const PRESETS = genres.ORDER.flatMap((genre) => (genres.STYLES[genre] ? genres.STYLES[genre].map((style) => ({ genre, style })) : [{ genre, style: null }]));
const label = ({ genre, style }) => (style ? `${genre}/${style}` : genre);
const bpmOf = (genre, style, vibe) => genres.clampBpm(genre, genres.get(genre, style).vibes[vibe].bpm, style, vibe);
const sheetFor = ({ genre, style }, vibe, seed = 1) => sheets.generate({ genre, style, vibe, bpm: bpmOf(genre, style, vibe), minutes: 1, seed });

// Steps every live track's loop (the ones the engine has not cleared) from `from` for `steps` sixteenths.
function run(from, steps) {
  for (let i = 0; i < steps; i++) {
    const time = from + i * STEP;
    advance(time);
    fake.repeats.forEach((tick, k) => fake.cleared.has(k + 1) || tick(time));
  }
  return from + steps * STEP;
}

// The connections that, when made, did not land on a live node the fake built (or one of its params).
const dangling = (from = 0) => fake.connections.slice(from).filter((c) => !c.live);

test("C1: a fresh page plays through a genre change in every genre with no error and no dangling connection", async () => {
  const connectionsFrom = fake.connections.length;
  const music = FM.music.create();
  await music.start();
  let time = 0;
  for (const genre of genres.ORDER) {
    const style = genres.playing(genre, null);
    const vibe = "upbeat";
    music.set({ genre, style, vibe, bpm: bpmOf(genre, style, vibe) });
    // The next genre's track crossfades in over the one playing.
    music.playSheet(sheetFor({ genre, style }, vibe, 2));
    assert.doesNotThrow(() => (time = run(time, 64)), `${genre}: no step throws`);
  }
  assert.ok(time >= 60, `at least a minute of transport time (${time.toFixed(1)} s)`);
  assert.deepEqual(dangling(connectionsFrom), []);
});
