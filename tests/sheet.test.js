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
    assert.ok(sheet.GROOVES[genre] >= 4, `${genre} has at least 4 grooves`);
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
  assert.equal(sheet.validate({ ...good, genre: "metal" }, { genre: "bossa", vibe: "chill" }), null);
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

test("each genre plays only its own instruments: what is off the list is replaced", () => {
  // The allow-lists that keep the band in style (no harp in a cumbia, no kalimba in a reggae).
  assert.ok(!sheet.PALETTES.cumbia.comp.includes("harp") && !sheet.PALETTES.cumbia.lead.includes("flute"));
  assert.deepEqual(sheet.PALETTES.reggae, { comp: ["skank", "organ"], lead: ["trumpet", "sax", "melodica"], bass: ["electric", "round"] });
  for (const genre of catalog.GENRES) {
    const good = sheet.generate({ ...base, genre, seed: 3 });
    for (const [role, name] of Object.entries({ comp: "harp", lead: "kalimba", bass: "punch" })) {
      if (sheet.PALETTES[genre][role].includes(name)) continue;
      const fixed = sheet.validate({ ...good, instruments: { ...good.instruments, [role]: name } }, { genre, vibe: good.vibe });
      assert.equal(fixed.instruments[role], sheet.PALETTES[genre][role][0], `${genre} ${role}: ${name} is not allowed`);
    }
    for (let seed = 1; seed <= 20; seed++) {
      const s = sheet.generate({ ...base, genre, seed });
      for (const role of ["comp", "lead", "bass"]) assert.ok(sheet.PALETTES[genre][role].includes(s.instruments[role]), `${genre} generator ${role}`);
    }
  }
});

test("each genre has its tempo range: reggae lives at 64-80", () => {
  for (const genre of catalog.GENRES) {
    const [low, high] = sheet.TEMPO[genre];
    assert.ok(low >= catalog.BPM_MIN && high <= catalog.BPM_MAX && low < high, genre);
  }
  const genres = require("../scene/genres.js");
  assert.equal(genres.clampBpm("reggae", 94), 80);
  assert.equal(genres.clampBpm("reggae", 50), 64);
  assert.equal(genres.clampBpm("reggae", 70), 70);
});

test("reggae: I-IV, i-iv, I-bVII; never a diminished chord from the scale", () => {
  for (let seed = 1; seed <= 40; seed++) {
    for (const vibe of catalog.VIBES) {
      const s = sheet.generate({ ...base, genre: "reggae", vibe, seed, settings: SETTINGS[seed % 3] });
      assert.ok(["major", "minor", "mixolydian", "dorian"].includes(s.mode), `${vibe} ${seed}: ${s.mode}`);
      for (const section of s.sections) for (const c of section.chords) assert.ok(!/m7b5|dim/.test(c), `${vibe} ${seed}: ${c}`);
    }
  }
});

test("a sheet fits only the music it was written for", () => {
  const s = sheet.generate({ ...base, genre: "reggae", vibe: "night" });
  assert.equal(sheet.fits(s, { genre: "reggae", vibe: "night", bpm: 70 }), true);
  assert.equal(sheet.fits(s, { genre: "electronic", vibe: "night", bpm: 100 }), false);
  assert.equal(sheet.fits(s, { genre: "reggae", vibe: "chill", bpm: 70 }), false);
});

test("folklore motifs stay on the triplet grid: no note starts on the 4th sixteenth of a beat", () => {
  for (const genre of ["chacarera", "zamba"]) {
    for (let seed = 1; seed <= 40; seed++) {
      const s = sheet.generate({ genre, vibe: "chill", bpm: 70, minutes: 2, seed, settings: { complexity: 1, creativity: 1 } });
      let at = 0;
      for (const n of s.motif) {
        assert.notEqual(at % 4, 3, `${genre} seed ${seed}: ${JSON.stringify(s.motif)}`);
        at += n.len;
      }
      assert.ok(checkSchema(s), genre);
    }
  }
});

// ---- ratings (the Listening room): references to lean on, traits to avoid ------------------------------------

// Every genre × vibe × a few seeds and creativities, as the generator wrote them before ratings existed.
const PINNED = "3ee2e22c4510b5f2080d797b2b5e59b9ce0d8154117130d578a659082029d83a";
function fingerprint(extra) {
  const out = [];
  for (const g of catalog.GENRES) for (const v of catalog.VIBES) for (let seed = 1; seed <= 5; seed++) for (const cr of [0, 0.5, 1]) {
    out.push(sheet.generate({ genre: g, vibe: v, bpm: 84, minutes: 4, seed, settings: { creativity: cr }, history: [], ...extra }));
  }
  return require("node:crypto").createHash("sha256").update(JSON.stringify(out)).digest("hex");
}
const traits = (s) => {
  const { key, mode, progression, grooves, instruments } = sheet.summary(s);
  return { key, mode, progression, grooves, instruments };
};

test("C4: without ratings the generator writes exactly what it wrote before", () => {
  assert.equal(fingerprint({}), PINNED);
  assert.equal(fingerprint({ references: [], avoid: [] }), PINNED);
});

test("C4: the generator avoids the worst-rated traits: key and mode, the A progression, the grooves", () => {
  for (const genre of ["bossa", "cumbia", "jazz"]) {
    for (let seed = 1; seed <= 25; seed++) {
      const ctx = { ...base, genre, seed, settings: { creativity: 0.5 } };
      const worst = traits(sheet.generate(ctx));
      const next = sheet.generate({ ...ctx, avoid: [worst] });
      const t = traits(next);
      assert.notEqual(`${t.key} ${t.mode}`, `${worst.key} ${worst.mode}`, `${genre} ${seed} key and mode`);
      assert.notEqual(t.progression, worst.progression, `${genre} ${seed} progression`);
      const grooveA = next.sections.find((s) => s.name === "A").groove;
      if (sheet.GROOVES[genre] > worst.grooves.length) assert.ok(!worst.grooves.includes(grooveA), `${genre} ${seed} groove ${grooveA} of ${worst.grooves}`);
      assert.equal(checkSchema(next), true);
    }
  }
});

test("C4: the generator leans to the best-rated references, more so with less creativity", () => {
  const ref = { ...traits(sheet.generate({ ...base, seed: 77 })), bpm: 84 };
  const leaning = (creativity) => {
    let n = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = sheet.generate({ ...base, seed, settings: { creativity }, references: [ref] });
      if (s.key === ref.key && s.mode === ref.mode && s.sections.find((x) => x.name === "A").groove === ref.grooves[0]) n++;
    }
    return n;
  };
  const low = leaning(0);
  const high = leaning(1);
  assert.equal(low, 40, "with no creativity every track takes the reference's key, mode and groove");
  assert.ok(high < low / 2, `creative tracks wander off it (${high} of 40)`);
  // A reference's key the last tracks used stays away, as ever.
  const s = sheet.generate({ ...base, seed: 3, settings: { creativity: 0 }, references: [ref], history: [{ key: ref.key }] });
  assert.notEqual(s.key, ref.key);
});
