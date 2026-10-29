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

// An artist's style (controller/artists.ts styleFor): tempo inside the genre's, lead and comp from the palette.
const ROCK_STYLE = { tempo: [76, 104], instruments: { lead: ["guitar", "piano"], comp: ["piano", "guitar"] } };

test("validate with a style: bpm + nudge inside its tempo, lead and comp from its instruments (C2)", () => {
  const raw = { ...sheet.generate({ ...base, genre: "rock", vibe: "night", bpm: 100 }), instruments: { comp: "organ", lead: "sax", bass: "round" }, tempo_nudge: 4 };
  const v = sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 102, style: ROCK_STYLE });
  assert.equal(v.tempo_nudge, 2, "102 + 4 would leave 76–104");
  assert.deepEqual(v.instruments, { comp: "piano", lead: "guitar", bass: "round" }, "off-style instruments go to the style's first, the bass stays");
  // In-style choices stay; a nudge already inside stays.
  const ok = sheet.validate({ ...raw, instruments: { comp: "guitar", lead: "piano", bass: "punch" }, tempo_nudge: -3 }, { genre: "rock", vibe: "night", bpm: 90, style: ROCK_STYLE });
  assert.deepEqual(ok.instruments, { comp: "guitar", lead: "piano", bass: "punch" });
  assert.equal(ok.tempo_nudge, -3);
  // A bpm below the range: the nudge pulls toward it, 4 at most.
  assert.equal(sheet.validate({ ...raw, tempo_nudge: -2 }, { genre: "rock", vibe: "night", bpm: 70, style: ROCK_STYLE }).tempo_nudge, 4);
  // A style whose instruments the palette lacks never widens it: the palette as without a style.
  const none = sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 90, style: { tempo: [76, 104], instruments: { lead: ["melodica"], comp: [] } } });
  assert.deepEqual(none.instruments, sheet.validate(raw, { genre: "rock", vibe: "night" }).instruments);
  // Without a style nothing changes.
  assert.equal(sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 102 }).tempo_nudge, 4);
  assert.equal(checkSchema(v), true);
});

test("generate with a style stays in its tempo and its instruments over many seeds (C3)", () => {
  for (const settings of SETTINGS) {
    for (let seed = 1; seed <= 60; seed++) {
      for (const bpm of [76, 90, 104]) {
        const s = sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm, seed, settings, style: ROCK_STYLE });
        assert.ok(bpm + s.tempo_nudge >= 76 && bpm + s.tempo_nudge <= 104, `seed ${seed} bpm ${bpm} nudge ${s.tempo_nudge}`);
        assert.ok(ROCK_STYLE.instruments.lead.includes(s.instruments.lead), s.instruments.lead);
        assert.ok(ROCK_STYLE.instruments.comp.includes(s.instruments.comp), s.instruments.comp);
        assert.ok(sheet.PALETTES.rock.bass.includes(s.instruments.bass));
        assert.deepEqual(sheet.validate(s, { genre: "rock", vibe: "upbeat", bpm, style: ROCK_STYLE }), s);
      }
    }
  }
  // Without a style, the same seed writes the same sheet as ever.
  assert.deepEqual(sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm: 100, style: undefined }), sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm: 100 }));
});

// The Sala de escucha's ratings: the generator leans to the best-rated sheets and keeps off the worst's traits.
const genres = require("../scene/genres.js");
const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const ctxFor = (genre, vibe, seed, creativity) => ({ genre, vibe, bpm: genres.get(genre).vibes[vibe].bpm, minutes: 4, seed, settings: { creativity } });

test("with no ratings the generator writes exactly the same sheet for a seed (C4)", () => {
  for (const genre of genres.ORDER) for (const seed of [1, 2, 3, 17]) {
    const ctx = ctxFor(genre, "upbeat", seed, 0.55);
    assert.deepEqual(sheet.generate({ ...ctx, references: [], avoid: [] }), sheet.generate(ctx));
  }
});

test("the generator never repeats the worst-rated key and mode, A progression or grooves (C4)", () => {
  let progressions = 0;
  for (const genre of ["cumbia", "bossa", "jazz", "chacarera"]) {
    for (const seed of SEEDS) {
      const ctx = ctxFor(genre, "chill", seed, 0.55);
      const plain = sheet.generate(ctx);
      const was = sheet.summary(plain);
      const grooveA = plain.sections.find((s) => s.name === "A").groove;
      const keyed = sheet.generate({ ...ctx, avoid: [{ key: was.key, mode: was.mode }] });
      assert.notEqual(`${keyed.key} ${keyed.mode}`, `${was.key} ${was.mode}`, `${genre} ${seed}: key and mode`);
      const grooved = sheet.generate({ ...ctx, avoid: [{ grooves: [grooveA] }] });
      assert.ok(grooved.sections.filter((s) => s.name === "A" || s.name === "B" || s.name === "C").every((s) => s.groove !== grooveA || sheet.GROOVES[genre] === 1), `${genre} ${seed}: grooves`);
      const progressed = sheet.generate({ ...ctx, avoid: [{ progression: was.progression }] });
      if (sheet.summary(progressed).progression === was.progression) progressions++;
      for (const out of [keyed, grooved, progressed]) {
        assert.ok(checkSchema(out), `${genre} ${seed}: schema`);
        assert.ok(sheet.validate(out, { genre, vibe: "chill" }), `${genre} ${seed}: playable`);
      }
    }
  }
  // A genre with few progressions for a mode may come back to it after its retries: rarely.
  assert.ok(progressions <= 0.05 * 4 * SEEDS.length, `the avoided A progression came back ${progressions} times`);
});

test("the generator leans to the best-rated sheets: always at creativity 0, not at 1, sometimes in between (C4)", () => {
  const ref = (genre, vibe) => {
    const s = sheet.generate(ctxFor(genre, vibe, 999, 0.5));
    return { ...sheet.summary(s), bpm: 90 };
  };
  for (const genre of ["cumbia", "lofi", "rock"]) {
    const reference = ref(genre, "night");
    const leans = (creativity) =>
      SEEDS.filter((seed) => {
        const out = sheet.generate({ ...ctxFor(genre, "night", seed, creativity), references: [reference] });
        return out.key === reference.key && out.mode === reference.mode && out.sections.find((s) => s.name === "A").groove === reference.grooves[0];
      }).length;
    assert.equal(leans(0), SEEDS.length, `${genre}: creativity 0`);
    assert.ok(leans(1) <= 2, `${genre}: creativity 1 leans only by chance (${leans(1)})`);
    const some = leans(0.55);
    assert.ok(some > 5 && some < SEEDS.length - 5, `${genre}: creativity 0.55 leans ${some} of ${SEEDS.length}`);
  }
  // A reference's key is still kept away from the last tracks, and an avoided key and mode wins over it.
  const reference = ref("cumbia", "chill");
  const out = sheet.generate({ ...ctxFor("cumbia", "chill", 3, 0), references: [reference], history: [{ key: reference.key }] });
  assert.notEqual(out.key, reference.key);
  const avoided = sheet.generate({ ...ctxFor("cumbia", "chill", 3, 0), references: [reference], avoid: [{ key: reference.key, mode: reference.mode }] });
  assert.notEqual(`${avoided.key} ${avoided.mode}`, `${reference.key} ${reference.mode}`);
});
