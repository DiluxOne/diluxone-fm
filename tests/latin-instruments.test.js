// The Latin genres play their real instruments (#372): on the fake Tone.js with a sample bank where every file of
// scene/samples/samples.js is loaded, each cumbia style, cuarteto, chacarera and zamba plays its lead, comp, bass
// and percussion from samples (a Sampler, or the multisample player for the layered ones) with the instruments its
// preset names, and never builds a synth for them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const genres = require("../scene/genres.js");
const catalog = require("../scene/catalog.js");
const sheets = require("../scene/sheet.js");
const { createFakeTone } = require("./helpers/fake-tone.js");

const box = {};
box.self = box;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "scene", "samples", "samples.js"), "utf8"), box);
const MAP = box.FM.samples;

const fake = createFakeTone();
const player = []; // what the multisample player played: { kind, tag }
// Every buffer the bank hands out names its instrument, so a test can tell which samples a node plays.
const bank = {
  load() {},
  pitched: (name) => (MAP.pitched[name] ? Object.fromEntries(Object.keys(MAP.pitched[name]).map((note) => [note, `${name}:${note}`])) : null),
  hit: (name) => (MAP.hits[name] ? `hit:${name}` : null),
  kit: (kit, lane) => (MAP.kits[kit] && MAP.kits[kit][lane] ? Object.assign([[`kit:${lane}`]], { tag: `kit:${lane}` }) : null),
  layered: (name) => (MAP.layered[name] ? { tag: name, 40: [[name]] } : null),
  hasLayered: (name) => Object.hasOwn(MAP.layered, name),
  ready: () => 1,
  total: () => 1,
};
globalThis.self = {
  FM: {
    genres,
    catalog,
    sheet: sheets,
    multisample: { create: () => ({ note: (zones) => player.push({ kind: "note", tag: zones.tag }), hit: (layers) => player.push({ kind: "hit", tag: layers.tag }) }) },
    instruments: { create: () => bank },
  },
  Tone: fake.Tone,
};
globalThis.setInterval = () => 0;
require("../scene/music.js");
const FM = globalThis.self.FM;
const STEP = fake.Tone.Time("16n").toSeconds();

// The ten Latin presets: the genre cumbia alone (its first style), its six styles, cuarteto, chacarera and zamba.
const LATIN = [["cumbia", null], ...genres.STYLES.cumbia.map((style) => ["cumbia", style]), ["cuarteto", null], ["chacarera", null], ["zamba", null]];

// A sheet of the preset with every groove of it, each closing on a fill, so every lane and fill sounds (as "B"
// sections, where every arrangement plays every part).
function sheetOf(genre, style, instruments) {
  const preset = genres.get(genre, style);
  const base = sheets.generate({ genre, style, vibe: "upbeat", bpm: preset.vibes.upbeat.bpm, minutes: 1, seed: 5 });
  const sections = preset.grooves.map((g, i) => ({ name: "B", bars: 4, chords: ["C", "Am", "F", "G"], groove: i, energy: 0.95, melody: i % 2 ? "solo" : "motif", fill: true }));
  return { ...base, instruments, sections: [...sections, { name: "outro", bars: 1, chords: ["C"], groove: 0, energy: 0.6, melody: "rest", fill: false }], surprises: [] };
}

async function play(sheet) {
  const music = FM.music.create();
  await music.start();
  const preset = genres.get(sheet.genre, sheet.style);
  music.set({ genre: sheet.genre, vibe: sheet.vibe, bpm: preset.vibes[sheet.vibe].bpm });
  const builtFrom = fake.built.length;
  const playedFrom = fake.played.length;
  const playerFrom = player.length;
  music.playSheet(sheet);
  const tick = fake.repeats[fake.repeats.length - 1];
  const bars = sheet.sections.reduce((n, s) => n + s.bars, 0);
  for (let step = 0; step < bars * 16; step++) tick(step * STEP);
  return { music, built: fake.built.slice(builtFrom), played: fake.played.slice(playedFrom), player: player.slice(playerFrom) };
}

// The instrument a Sampler plays: the name its buffers carry.
const samplerOf = (node) => {
  const first = Object.values((node.options && node.options.urls) || {})[0];
  return typeof first === "string" ? first.split(":").slice(0, first.startsWith("hit:") ? 2 : 1).join(":") : null;
};
const isSynth = (node) => /Synth$/.test(node.type);
// The kit's kick is a synth unless the genre's mix plays the sampled one; it is the only synth the kit builds eagerly.
const isKick = (node) => node.type === "MembraneSynth" && node.options && node.options.octaves === 6;

test("every instrument the Latin presets list has samples in samples.js", () => {
  for (const [genre, style] of LATIN) {
    const preset = genres.get(genre, style);
    const label = `${genre}${style ? "/" + style : ""}`;
    for (const role of ["lead", "comp", "bass"]) {
      for (const name of preset.instruments[role]) assert.ok(MAP.pitched[name] || MAP.layered[name], `${label}: ${role} ${name} has no samples`);
    }
    assert.ok(Array.isArray(preset.instruments.percussion) && preset.instruments.percussion.length, `${label}: lists its percussion`);
    for (const name of preset.instruments.percussion) {
      const hits = FM.music.PERCUSSION[name];
      assert.ok(hits && hits.length, `${label}: percussion ${name} is an instrument the engine knows`);
      for (const hit of hits) assert.ok(MAP.hits[hit], `${label}: percussion ${name} has no ${hit} sample`);
    }
  }
});

test("each Latin preset plays its lead, comp, bass and percussion from samples, never a synth (C1)", async () => {
  for (const [genre, style] of LATIN) {
    const preset = genres.get(genre, style);
    const { lead, comp, bass, percussion } = preset.instruments;
    const turns = Math.max(lead.length, comp.length, bass.length);
    for (let i = 0; i < turns; i++) {
      const instruments = { lead: lead[i % lead.length], comp: comp[i % comp.length], bass: bass[i % bass.length] };
      const label = `${genre}${style ? "/" + style : ""} ${JSON.stringify(instruments)}`;
      const { built, played, player: sampled } = await play(sheetOf(genre, style, instruments));
      const synths = built.filter((n) => isSynth(n) && !isKick(n));
      assert.deepEqual(synths.map((n) => n.type), [], `${label}: no synth is built`);
      for (const p of played) assert.ok(p.node.type === "Sampler" || isKick(p.node), `${label}: ${p.type} played`);
      const samplers = new Set(played.filter((p) => p.node.type === "Sampler").map((p) => samplerOf(p.node)));
      const fromPlayer = new Set(sampled.filter((p) => p.kind === "note").map((p) => p.tag));
      for (const role of ["lead", "comp", "bass"]) {
        const name = instruments[role];
        assert.ok(samplers.has(name) || fromPlayer.has(name), `${label}: the ${role} plays ${name}'s samples`);
      }
      for (const name of percussion) {
        assert.ok(FM.music.PERCUSSION[name].some((hit) => samplers.has(`hit:${hit}`)), `${label}: the ${name} plays its samples`);
      }
      // Nothing but what the preset names sounds as a pitched instrument.
      const named = new Set([instruments.lead, instruments.comp, instruments.bass]);
      for (const s of samplers) if (!s.startsWith("hit:")) assert.ok(named.has(s), `${label}: ${s} is not the sheet's`);
    }
  }
});

test("a cumbia villera block: the keyboard lead, the fingered bass and the güira are sampled and audible in the mix (C4)", async () => {
  const preset = genres.get("cumbia", "villera");
  const instruments = { lead: preset.instruments.lead[0], comp: preset.instruments.comp[0], bass: preset.instruments.bass[0] };
  assert.deepEqual(instruments, { lead: "keyboard", comp: "keyboard", bass: "finger" }, "villera's own instruments come first");
  const { music } = await play(sheetOf("cumbia", "villera", instruments));
  const voices = music.activeVoices();
  const find = (part, instrument) => voices.find((v) => v.part === part && v.instrument === instrument);
  for (const [part, instrument] of [["lead", "keyboard"], ["comp", "keyboard"], ["bass", "finger"], ["perc", "guira"]]) {
    const voice = find(part, instrument);
    assert.ok(voice, `${part} ${instrument} is among the active voices (${JSON.stringify(voices)})`);
    assert.equal(voice.source, "sample", `${part} ${instrument} plays its samples`);
    assert.ok(Number.isFinite(voice.gainDb) && voice.gainDb > -30, `${part} ${instrument} at ${voice.gainDb} dB after the mix`);
  }
  // Nothing sounds from a synth, and what fell silent long ago is not active: with no track, nothing is.
  assert.ok(voices.every((v) => v.source === "sample" || v.instrument === "kick"), JSON.stringify(voices.filter((v) => v.source !== "sample")));
  assert.deepEqual(FM.music.create().activeVoices(), []);
});

test("activeVoices tells a synth stand-in from samples, and forgets what has not sounded for 4 bars (C4)", async () => {
  const saved = bank.pitched;
  bank.pitched = (name) => (name === "keyboard" ? null : saved(name));
  try {
    const sheet = sheetOf("cumbia", "villera", { lead: "keyboard", comp: "piano", bass: "finger" });
    const { music } = await play(sheet);
    const lead = music.activeVoices().find((v) => v.part === "lead");
    assert.deepEqual(lead, { part: "lead", instrument: "keyboard", source: "synth", gainDb: null });
    // The last bar is a rest for the lead: a window of a bar leaves it out.
    assert.ok(!music.activeVoices(1).some((v) => v.part === "lead"), "the lead rested in the last bar");
  } finally {
    bank.pitched = saved;
  }
});
