const test = require("node:test");
const assert = require("node:assert/strict");
const Ajv2020 = require("ajv/dist/2020.js").default;

const sheet = require("../scene/sheet.js");
const catalog = require("../scene/catalog.js");
const schema = require("../schema/track.schema.json");

const checkSchema = new Ajv2020({ allErrors: true }).compile(schema);
const totalBars = (s) => s.sections.reduce((n, x) => n + x.bars, 0);
const base = { genre: "bossa", vibe: "chill", bpm: 84, seed: 1, minutes: 4, history: [] };
const SETTINGS = [
  { creativity: 0, repetition: 0, complexity: 0, surprises: 0 },
  { creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.5 },
  { creativity: 1, repetition: 1, complexity: 1, surprises: 1 },
];

test("palettes and grooves cover every genre and stay inside the schema", () => {
  const props = schema.properties.instruments.properties;
  for (const genre of catalog.GENRES) {
    const p = sheet.PALETTES[genre];
    assert.ok(p, genre);
    for (const role of ["comp", "lead", "bass"]) {
      assert.ok(p[role].length >= 1, `${genre} ${role}`);
      for (const name of p[role]) assert.ok(props[role].enum.includes(name), `${genre} ${role} ${name}`);
    }
    assert.ok(sheet.GROOVES[genre] >= 5, `${genre} has at least 5 grooves`);
  }
});

test("reads chord symbols", () => {
  assert.deepEqual(sheet.parseChord("Am7"), { pc: 9, quality: "m7" });
  assert.deepEqual(sheet.parseChord("Bb"), { pc: 10, quality: "maj" });
  assert.deepEqual(sheet.parseChord("F#m7b5"), { pc: 6, quality: "m7b5" });
  assert.deepEqual(sheet.parseChord("Csus"), { pc: 0, quality: "sus" });
  assert.deepEqual(sheet.parseChord("Gdim7"), { pc: 7, quality: "dim7" });
  assert.deepEqual(sheet.parseChord("Ebmaj9"), { pc: 3, quality: "maj9" });
  assert.equal(sheet.parseChord("H7"), null);
  assert.equal(sheet.parseChord("Cadd11"), null);
});

test("the generator always writes a sheet the schema and the scene accept", () => {
  for (const genre of catalog.GENRES) {
    for (const vibe of catalog.VIBES) {
      for (const settings of SETTINGS) {
        for (let seed = 1; seed <= 6; seed++) {
          const s = sheet.generate({ ...base, genre, vibe, seed, settings });
          assert.ok(checkSchema(s), `${genre} ${vibe} ${seed}: ${JSON.stringify(checkSchema.errors)}`);
          assert.deepEqual(sheet.validate(s, { genre, vibe }), s, `${genre} ${vibe} ${seed}`);
          assert.equal(s.genre, genre);
          assert.equal(s.vibe, vibe);
          const target = sheet.targetBars(base.bpm, base.minutes);
          assert.ok(Math.abs(totalBars(s) - target) <= target * 0.25, `${totalBars(s)} bars vs ${target}`);
        }
      }
    }
  }
});

test("the same seed gives the same sheet; different seeds give different music", () => {
  assert.deepEqual(sheet.generate({ ...base, seed: 7 }), sheet.generate({ ...base, seed: 7 }));
  const sheets = Array.from({ length: 20 }, (_, i) => sheet.generate({ ...base, seed: i + 1, settings: SETTINGS[1] }));
  const progressions = new Set(sheets.map((s) => s.sections.find((x) => x.name === "A").chords.join(" ")));
  const motifs = new Set(sheets.map((s) => JSON.stringify(s.motif)));
  const keys = new Set(sheets.map((s) => s.key));
  const forms = new Set(sheets.map((s) => s.sections.map((x) => x.name).join("")));
  assert.ok(progressions.size >= 12, `progressions ${progressions.size}`);
  assert.ok(motifs.size >= 18, `motifs ${motifs.size}`);
  assert.ok(keys.size >= 5, `keys ${keys.size}`);
  assert.ok(forms.size >= 5, `forms ${forms.size}`);
});

test("the creative controls change the music", () => {
  const many = (settings) => Array.from({ length: 30 }, (_, i) => sheet.generate({ ...base, genre: "jazz", seed: i + 1, settings }));
  const count = (sheets, fn) => sheets.reduce((n, s) => n + fn(s), 0);
  const low = many(SETTINGS[0]);
  const high = many(SETTINGS[2]);
  const surprises = (s) => s.surprises.length;
  assert.ok(count(high, surprises) > count(low, surprises) + 20, "more surprises");
  const extended = (s) => s.sections.flatMap((x) => x.chords).filter((c) => /(9|13|7b9|m7b5|dim7)$/.test(c)).length;
  assert.ok(count(high, extended) > count(low, extended) * 1.5, "more extended chords");
  const motifSections = (s) => s.sections.filter((x) => x.melody === "motif").length;
  const repeat = (r) => many({ ...SETTINGS[1], repetition: r });
  assert.ok(count(repeat(1), motifSections) > count(repeat(0), motifSections), "repetition brings the motif back");
  const keys = (sheets) => new Set(sheets.map((s) => s.mode)).size;
  assert.ok(keys(high) > keys(low), "creativity reaches more modes");
});

test("a new track avoids the key and progression of the last ones", () => {
  const first = sheet.generate({ ...base, seed: 3 });
  for (let seed = 1; seed <= 15; seed++) {
    const next = sheet.generate({ ...base, seed, history: [sheet.summary(first)] });
    assert.notEqual(next.key, first.key, `seed ${seed}`);
  }
});

test("validate cleans what it can and rejects what it cannot", () => {
  const good = sheet.generate({ ...base, seed: 2 });
  assert.equal(sheet.validate({ ...good, genre: "rock" }, { genre: "bossa", vibe: "chill" }), null);
  assert.equal(sheet.validate({ ...good, sections: [] }, { genre: "bossa", vibe: "chill" }), null);
  assert.equal(sheet.validate("nope", { genre: "bossa", vibe: "chill" }), null);
  const fixed = sheet.validate({ ...good, instruments: { comp: "skank", lead: "pluck", bass: "synth" } }, { genre: "bossa", vibe: "chill" });
  assert.ok(sheet.PALETTES.bossa.comp.includes(fixed.instruments.comp));
  assert.ok(sheet.PALETTES.bossa.lead.includes(fixed.instruments.lead));
  const late = sheet.validate({ ...good, surprises: [{ bar: 199, kind: "stop_time" }] }, { genre: "bossa", vibe: "chill" });
  assert.deepEqual(late.surprises, []);
  const long = sheet.validate({ ...good, motif: Array.from({ length: 16 }, () => ({ degree: 0, len: 8 })) }, { genre: "bossa", vibe: "chill" });
  assert.ok(long.motif.reduce((n, m) => n + m.len, 0) <= 32);
  const genreFromState = sheet.validate({ ...good, genre: "jazz" }, { genre: "bossa", vibe: "chill" });
  assert.equal(genreFromState.genre, "bossa", "the composer works inside the current genre");
});

test("track_sheet messages are validated by the scene", () => {
  const messages = require("../scene/messages.js");
  const s = sheet.generate({ ...base, seed: 5 });
  assert.deepEqual(messages.validate({ type: "track_sheet", number: 3, sheet: s }), { type: "track_sheet", number: 3, sheet: s });
  assert.equal(messages.validate({ type: "track_sheet", number: 3, sheet: { ...s, sections: "x" } }), null);
  assert.equal(messages.validate({ type: "track_sheet", number: 0, sheet: s }), null);
});
