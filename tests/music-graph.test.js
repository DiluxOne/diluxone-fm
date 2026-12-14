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
// The sample bank: empty until `bank.loaded`, then every kit lane, hit, pitched and layered instrument is there;
// which instruments are layered is the real map's (scene/samples/samples.js), as in scene/instruments.js.
const bank = { loaded: false };
const sample = () => (bank.loaded ? { sample: true } : null);
const LAYERED = (() => {
  const root = { FM: {} };
  new Function("self", require("node:fs").readFileSync(require.resolve("../scene/samples/samples.js"), "utf8")).call(root, root);
  return root.FM.samples.layered;
})();
globalThis.self = {
  FM: {
    genres,
    catalog,
    sheet: sheets,
    multisample: { create: () => ({ note() {}, hit() {} }) },
    instruments: { create: () => ({ load() {}, pitched: sample, layered: sample, hasLayered: (name) => Object.hasOwn(LAYERED, name), kit: sample, hit: sample, ready: () => 0, total: () => 0 }) },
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

// Steps every live track's loop (the ones the engine has not cleared, from the `first` one on) from `from` for
// `steps` sixteenths.
function run(from, steps, first = 0) {
  for (let i = 0; i < steps; i++) {
    const time = from + i * STEP;
    advance(time);
    for (let k = first; k < fake.repeats.length; k++) if (!fake.cleared.has(k + 1)) fake.repeats[k](time);
  }
  return from + steps * STEP;
}

// Every test runs on a fake Tone that checks the graph as Tone.js does: a connection to an undefined node throws,
// and every connection, param ramp and cleared loop is recorded. Asserted first, so that on a fake that checks
// nothing the test fails here rather than passing on a graph it never looked at.
function assertStrictGraph() {
  assert.throws(() => new fake.Tone.Gain(1).connect(undefined), /Cannot connect to undefined node/, "the fake Tone throws on an undefined node");
  for (const key of ["connections", "automation"]) assert.ok(Array.isArray(fake[key]), `the fake Tone records its ${key}`);
  assert.ok(fake.cleared instanceof Set, "the fake Tone records the cleared loops");
  assert.equal(typeof fake.clock?.now, "number", "the fake Tone has a clock the test moves");
}

// The connections that, when made, did not land on a live node the fake built (or one of its params).
const dangling = (from = 0) => fake.connections.slice(from).filter((c) => !c.live);

test("C1: a fresh page plays through a genre change in every genre with no error and no dangling connection", async () => {
  assertStrictGraph();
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

// A sheet that plays every groove of the preset for two bars each (its variations, a fill and a phrase end each),
// every part in, then a solo bar; on the given instruments.
function everyGroove(preset, vibe, instruments) {
  const base = sheetFor(preset, vibe);
  const grooves = genres.get(preset.genre, preset.style).grooves;
  const sections = grooves.map((g, groove) => ({ name: "full", bars: 2, chords: ["C", "Am", "F", "G7"], groove, energy: 0.95, melody: "motif", fill: true }));
  sections.push({ name: "full", bars: 1, chords: ["Dm7"], groove: 0, energy: 0.9, melody: "solo", fill: false });
  return { ...base, instruments, sections, surprises: [] };
}

test("C2: every preset, vibe and instrument builds and plays its voices on nodes that exist, before and after the samples load", async () => {
  assertStrictGraph();
  const seen = { dub: 0, bubble: 0, accordionParts: 0 };
  for (const loaded of [false, true]) {
    bank.loaded = loaded;
    for (const preset of PRESETS) {
      const p = genres.get(preset.genre, preset.style);
      // Every vibe with every comp, lead and bass the preset allows.
      const runs = catalog.VIBES.flatMap((vibe) =>
        p.instruments.comp.flatMap((comp) => p.instruments.lead.flatMap((lead) => p.instruments.bass.map((bass) => ({ vibe, instruments: { comp, lead, bass } })))),
      );
      for (const { vibe, instruments } of runs) {
        const what = `${label(preset)} ${vibe} ${JSON.stringify(instruments)}${loaded ? " sampled" : ""}`;
        const connectionsFrom = fake.connections.length;
        const builtFrom = fake.built.length;
        const playedFrom = fake.played.length;
        const repeatFrom = fake.repeats.length;
        const music = FM.music.create();
        await music.start();
        music.set({ genre: preset.genre, style: preset.style, vibe, bpm: bpmOf(preset.genre, preset.style, vibe) });
        const sheet = everyGroove(preset, vibe, instruments);
        assert.doesNotThrow(() => music.playSheet(sheet), what);
        const bars = sheet.sections.reduce((n, s) => n + s.bars, 0);
        assert.doesNotThrow(() => run(fake.clock.now, bars * 16, repeatFrom), what);
        assert.deepEqual(dangling(connectionsFrom), [], `${what}: every connection lands on a node`);
        assert.ok(fake.played.length - playedFrom > 20, `${what}: it plays`);
        const built = fake.built.slice(builtFrom);
        if (built.some((n) => n.type === "FeedbackDelay" && n.options.feedback === 0.55)) seen.dub++;
        if (built.some((n) => n.type === "PolySynth" && n.args[1]?.oscillator?.type === "custom" && n.args[1].volume === -29)) seen.bubble++;
        if (instruments.lead === "accordion" && built.filter((n) => n.type === "FMSynth" && n.options.volume === -27).length === 2) seen.accordionParts++;
      }
    }
  }
  bank.loaded = false;
  // The extras built only on their cue were built too: reggae's dub throw and bubble, the accordion's second part.
  assert.ok(seen.dub > 0 && seen.bubble > 0, `reggae's dub throw and bubble (${JSON.stringify(seen)})`);
  assert.ok(seen.accordionParts > 0, `the accordion's second voice (${JSON.stringify(seen)})`);
});

// Whether `node` reaches `target` through the connections made since `from` (a param leads to its node).
function reaches(node, target, from) {
  const out = new Map();
  for (const c of fake.connections.slice(from)) {
    if (!c.live || c.to === "destination") continue;
    const to = fake.nodeOf(c.to);
    if (!out.has(c.from)) out.set(c.from, []);
    out.get(c.from).push(to);
  }
  const seen = new Set();
  const queue = [node];
  while (queue.length) {
    const n = queue.shift();
    if (n === target) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    queue.push(...(out.get(n) || []));
  }
  return false;
}

test("C3: on a fresh page the first track fades in and sounds into the music bus within 10 seconds", async () => {
  assertStrictGraph();
  for (const pending of [true, false]) {
    for (const preset of PRESETS) {
      const what = `${label(preset)}${pending ? " (pending until start)" : ""}`;
      const connectionsFrom = fake.connections.length;
      const builtFrom = fake.built.length;
      const playedFrom = fake.played.length;
      const automationFrom = fake.automation.length;
      const repeatFrom = fake.repeats.length;
      const music = FM.music.create();
      const vibe = "chill";
      const sheet = sheetFor(preset, vibe);
      music.set({ genre: preset.genre, style: preset.style, vibe, bpm: bpmOf(preset.genre, preset.style, vibe) });
      // The scene may hand the first sheet over before the audio starts: it waits and plays at start.
      const playedAt = fake.clock.now;
      if (pending) music.playSheet(sheet);
      await music.start();
      if (!pending) music.playSheet(sheet);
      assert.equal(music.current(), sheet, what);
      assert.doesNotThrow(() => run(fake.clock.now, 16 * 16, repeatFrom), what);
      assert.deepEqual(dangling(connectionsFrom), [], what);

      const built = fake.built.slice(builtFrom);
      const glue = built.find((n) => n.type === "Compressor" && n.options.threshold === -20).proxy;
      const bus = fake.connections.slice(connectionsFrom).find((c) => c.to === glue && c.from.type === "Gain").from;
      const fader = fake.connections.slice(connectionsFrom).find((c) => c.to === bus && c.from.type === "Gain" && c.from.args[0] === 0).from;
      const fade = fake.automation.slice(automationFrom).find((a) => a.node === fader && a.path === "gain.linearRampTo" && a.args[0] === 1);
      assert.ok(fade, `${what}: the track fades in`);
      assert.ok(fade.args[2] - playedAt <= 10, `${what}: the fade starts within 10 s (${fade.args[2]})`);

      const notes = fake.played.slice(playedFrom).filter((p) => reaches(p.node.proxy, bus, connectionsFrom));
      assert.ok(notes.length > 0, `${what}: notes reach the music bus`);
      const first = Math.min(...notes.map((p) => p.time));
      assert.ok(first - playedAt <= 10, `${what}: the first note at ${first.toFixed(2)} s`);
      // Every part of the first sheet sounds through its own bus (built drums, bass, comp, lead, in that order).
      const heads = built.filter((n) => n.type === "EQ3").map((n) => n.proxy);
      assert.equal(heads.length, 4, what);
      ["drums", "bass", "comp", "lead"].forEach((part, i) => assert.ok(notes.some((p) => reaches(p.node.proxy, heads[i], connectionsFrom)), `${what}: the ${part} sounds`));
    }
  }
});

// #442: pop, rock and cumbia's new sheets cost no more voices than the sheets before it (#433's render cost held).
// A voice is a synth or sampler built, a polyphonic one counted as its maxPolyphony. A genre's count is the most
// any of its generated sheets builds, over every vibe and every comp, lead and bass of its palette, at the default
// Audio quality; each sheet also plays every groove, fill and solo first, so every voice built on a cue is built
// whatever the seed wrote. The figures before #442 are held here.
const VOICES_BEFORE = { pop: 27, rock: 30, cumbia: 26 };
const VOICE_TYPES = new Set(["Synth", "FMSynth", "MonoSynth", "MembraneSynth", "PluckSynth", "NoiseSynth", "Sampler", "PolySynth"]);
async function voicesOf(sheet, music) {
  const builtFrom = fake.built.length;
  const repeatFrom = fake.repeats.length;
  const engine = FM.music.create();
  await engine.start();
  engine.set(music);
  engine.playSheet(sheet);
  run(fake.clock.now, sheet.sections.reduce((n, s) => n + s.bars, 0) * 16, repeatFrom);
  return fake.built
    .slice(builtFrom)
    .filter((n) => VOICE_TYPES.has(n.type))
    .reduce((sum, n) => sum + (n.type === "PolySynth" ? n.maxPolyphony || 32 : 1), 0);
}

test("C6: a pop, a rock and a cumbia track build no more voices than before #442", async () => {
  assertStrictGraph();
  for (const genre of ["pop", "rock", "cumbia"]) {
    const style = genres.playing(genre, null);
    const p = genres.get(genre, style).instruments;
    let most = 0;
    for (const vibe of catalog.VIBES) {
      const sheet = sheetFor({ genre, style }, vibe, 2);
      for (const comp of p.comp) {
        for (const lead of p.lead) {
          for (const bass of p.bass) {
            const instruments = { comp, lead, bass };
            const sections = [...everyGroove({ genre, style }, vibe, instruments).sections, ...sheet.sections];
            const voices = await voicesOf({ ...sheet, instruments, sections }, { genre, style, vibe, bpm: bpmOf(genre, style, vibe) });
            most = Math.max(most, voices);
          }
        }
      }
    }
    assert.ok(most > 0, `${genre}: it builds voices`);
    assert.ok(most <= VOICES_BEFORE[genre], `${genre}: ${most} voices, ${VOICES_BEFORE[genre]} before`);
  }
});
