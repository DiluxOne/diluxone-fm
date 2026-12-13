// The music engine (scene/music.js) on a fake Tone.js: every genre plays its sheets, and the instruments and
// lanes the newer genres need (overdriven and clean guitar, violin, bombo legüero, güira, timbaleta) and the
// 12/8 triplet grid of folklore sound where and how they should.
const test = require("node:test");
const assert = require("node:assert/strict");

const genres = require("../scene/genres.js");
const catalog = require("../scene/catalog.js");
const sheets = require("../scene/sheet.js");
const { createFakeTone } = require("./helpers/fake-tone.js");

const fake = createFakeTone();
const sampled = new Set(); // hits the fake sample bank has loaded
globalThis.self = {
  FM: {
    genres,
    catalog,
    sheet: sheets,
    multisample: { create: () => ({ note() {}, hit() {} }) },
    instruments: { create: () => ({ load() {}, pitched: () => null, layered: () => null, hasLayered: () => false, kit: () => null, hit: (name) => (sampled.has(name) ? { name } : null), ready: () => 0, total: () => 0 }) },
  },
  Tone: fake.Tone,
};
// The loudness steering polls on a timer; with no real audio it has nothing to measure and must not keep the process alive.
globalThis.setInterval = () => 0;
require("../scene/music.js");
const FM = globalThis.self.FM;
const STEP = fake.Tone.Time("16n").toSeconds();

// Plays a sheet for `bars` bars (or the whole sheet) and returns what sounded, with the step each note fell on.
async function play(sheet, bars) {
  const music = FM.music.create();
  await music.start();
  music.set({ genre: sheet.genre, vibe: sheet.vibe, bpm: genres.get(sheet.genre).vibes[sheet.vibe].bpm });
  const builtFrom = fake.built.length;
  const playedFrom = fake.played.length;
  music.playSheet(sheet);
  const tick = fake.repeats[fake.repeats.length - 1];
  const total = bars ?? sheet.sections.reduce((n, s) => n + s.bars, 0) + 2;
  for (let step = 0; step < total * 16; step++) tick(step * STEP);
  return { built: fake.built.slice(builtFrom), played: fake.played.slice(playedFrom).map((p) => ({ ...p, step: Math.floor((p.time + 1e-9) / STEP), offset: p.time - Math.floor((p.time + 1e-9) / STEP) * STEP })) };
}

const sheetFor = (genre, vibe, patch = {}) => ({ ...sheets.generate({ genre, vibe, bpm: genres.get(genre).vibes[vibe].bpm, minutes: 1, seed: 3 }), ...patch });
const one = (genre, groove, patch = {}) =>
  sheetFor(genre, "upbeat", { sections: [{ name: "A", bars: 4, chords: ["C", "Am", "F", "G"], groove, energy: 0.9, melody: "motif", fill: true }, { name: "B", bars: 2, chords: ["F"], groove, energy: 0.9, melody: "solo", fill: false }, { name: "outro", bars: 2, chords: ["C"], groove, energy: 0.6, melody: "rest", fill: false }], surprises: [], ...patch });
const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);

test("every genre plays its generated sheets in every vibe", async () => {
  for (const genre of genres.ORDER) {
    for (const vibe of catalog.VIBES) {
      const { played } = await play(sheetFor(genre, vibe));
      assert.ok(played.length > 50, `${genre} ${vibe} played ${played.length} notes`);
    }
  }
});

test("rock: overdriven power chords and palm mutes through an amp that stays under 5 kHz", async () => {
  const { built, played } = await play(one("rock", 0, { instruments: { comp: "drive", lead: "guitar", bass: "punch" } }));
  const amps = built.filter((n) => n.type === "Distortion");
  assert.equal(amps.length, 2, "the rhythm and the lead guitar each have an amp");
  for (const f of built.filter((n) => n.type === "Filter" && n.options.type === "lowpass" && n.options.frequency <= 3000)) assert.ok(f.options.frequency < 5000);
  const chords = played.filter((p) => p.type === "PolySynth" && Array.isArray(p.notes) && p.notes.length === 3);
  assert.ok(chords.length > 10, "power chords");
  for (const c of chords) {
    const [r, fifth, octave] = c.notes;
    assert.ok(Math.abs(fifth / r - freq(7) / freq(0)) < 1e-6 && Math.abs(octave / r - 2) < 1e-6, "root, fifth and octave");
  }
  const mutes = chords.filter((c) => c.duration === 0.06);
  assert.ok(mutes.length > 0, "palm mutes are short");
  const lead = built.find((n) => n.type === "Synth" && n.options.oscillator.type === "fatsawtooth" && n.options.envelope.attack === 0.01);
  assert.ok(lead && played.some((p) => p.node === lead), "the lead guitar sings");
});

// A plucked string's stand-in (#428): a mono synth with a sharp attack and a falling 12 dB low-pass, native nodes
// only (Tone's PluckSynth is an AudioWorklet that runs on the audio thread every block).
const plucked = (p) => p.type === "MonoSynth" && p.node.options.envelope.attack === 0.002 && p.node.options.filter && p.node.options.filter.rolloff === -12;

test("rock and pop: the clean guitar strums plucked strings through a chorus", async () => {
  for (const genre of ["rock", "pop"]) {
    const { built, played } = await play(one(genre, 3, { instruments: { comp: "guitar", lead: "piano", bass: "round" } }));
    assert.ok(built.some((n) => n.type === "Chorus"), genre);
    assert.ok(played.filter((p) => plucked(p) && p.method === "triggerAttack").length > 8, genre);
  }
});

test("rock: a real sampled snare and crash once the bank has them, a synth until then", async () => {
  const before = await play(one("rock", 0, { instruments: { comp: "drive", lead: "guitar", bass: "punch" } }), 4);
  assert.ok(!before.built.some((n) => n.type === "Sampler"), "no samples yet");
  sampled.add("snare");
  sampled.add("crash");
  const after = await play(one("rock", 0, { instruments: { comp: "drive", lead: "guitar", bass: "punch" } }), 6);
  sampled.clear();
  const samplers = after.built.filter((n) => n.type === "Sampler");
  assert.equal(samplers.length, 2, "a sampler each for the crash and the snare");
  assert.ok(after.played.some((p) => p.type === "Sampler"));
});

test("folklore: the violin bows, the bombo legüero hits skin and rim on the 12/8 triplet grid", async () => {
  const { built, played } = await play(one("chacarera", 0, { instruments: { comp: "nylon", lead: "violin", bass: "upright" } }));
  const violin = built.find((n) => n.type === "Synth" && n.options.envelope.attack === 0.09);
  assert.ok(violin && played.some((p) => p.node === violin), "the violin plays");
  const skin = played.filter((p) => p.type === "MembraneSynth" && p.notes === "D2");
  const rim = played.filter((p) => p.type === "Synth" && p.notes === 1150);
  assert.ok(skin.length > 4 && rim.length > 4, "skin and rim");
  const humanize = genres.get("chacarera").swing.humanize;
  // Steps 1 and 2 of each beat are the 2nd and 3rd triplet eighths; the 4th step never sounds.
  for (const hit of [...skin, ...rim, ...played.filter(plucked)]) {
    const s = hit.step % 4;
    assert.notEqual(s, 3, "nothing on the 4th step");
    const late = hit.offset - [0, STEP / 3, (2 * STEP) / 3][s];
    assert.ok(late >= -1e-6 && late <= humanize + 0.04, `step ${s} lands on its triplet (${late})`);
  }
  assert.ok(rim.some((h) => h.step % 4 === 1) && rim.some((h) => h.step % 4 === 2), "the rim plays the 2nd and 3rd triplets");
});

test("zamba: its night leaves the skin out except in the fills", async () => {
  const night = sheetFor("zamba", "night");
  const { played } = await play({ ...night, sections: night.sections.map((s) => ({ ...s, fill: false })) });
  assert.ok(!played.some((p) => p.type === "MembraneSynth" && p.notes === "D2"), "no skin at night");
  assert.ok(played.some((p) => plucked(p) || p.type === "PolySynth"));
});

test("cuarteto: the tunga-tunga, güira scrapes and timbaleta in the fills", async () => {
  const { played } = await play(one("cuarteto", 1, { instruments: { comp: "piano", lead: "accordion", bass: "punch" } }));
  const timbal = played.filter((p) => p.type === "MembraneSynth" && p.notes === "E4");
  assert.ok(timbal.length >= 2, "timbaleta");
  // The güira (three quick scrapes on the noise stand-in) on every eighth.
  const scrapes = played.filter((p) => p.type === "NoiseSynth");
  assert.ok(scrapes.length > 30, `güira scrapes: ${scrapes.length}`);
  // The tunga: the low note alone on the beat, a chord on the offbeat.
  const piano = played.filter((p) => p.type === "PolySynth");
  assert.ok(piano.some((p) => p.notes.length === 1 && p.step % 4 === 0) && piano.some((p) => p.notes.length >= 3 && p.step % 4 === 2));
});

test("pop: a clean kit with claps and a synth pad", async () => {
  const { built, played } = await play(one("pop", 1, { instruments: { comp: "pad", lead: "pluck", bass: "synth" } }));
  assert.ok(built.some((n) => n.type === "PolySynth" && n.args[1].envelope.attack === 0.6), "the pad");
  assert.ok(played.some((p) => p.type === "NoiseSynth"), "claps on the synth stand-in");
  assert.ok(!built.some((n) => n.type === "Distortion"), "nothing overdriven");
});
