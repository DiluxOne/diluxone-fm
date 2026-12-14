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

test("validate with an artist style: bpm + nudge inside its tempo, lead and comp from its instruments (C2)", () => {
  const raw = { ...sheet.generate({ ...base, genre: "rock", vibe: "night", bpm: 100 }), instruments: { comp: "organ", lead: "sax", bass: "round" }, tempo_nudge: 4 };
  const v = sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 102, artist: ROCK_STYLE });
  assert.equal(v.tempo_nudge, 2, "102 + 4 would leave 76–104");
  assert.deepEqual(v.instruments, { comp: "piano", lead: "guitar", bass: "round" }, "off-style instruments go to the style's first, the bass stays");
  // In-style choices stay; a nudge already inside stays.
  const ok = sheet.validate({ ...raw, instruments: { comp: "guitar", lead: "piano", bass: "punch" }, tempo_nudge: -3 }, { genre: "rock", vibe: "night", bpm: 90, artist: ROCK_STYLE });
  assert.deepEqual(ok.instruments, { comp: "guitar", lead: "piano", bass: "punch" });
  assert.equal(ok.tempo_nudge, -3);
  // A bpm below the range: the nudge pulls toward it, 4 at most.
  assert.equal(sheet.validate({ ...raw, tempo_nudge: -2 }, { genre: "rock", vibe: "night", bpm: 70, artist: ROCK_STYLE }).tempo_nudge, 4);
  // A style whose instruments the palette lacks never widens it: the palette as without a style.
  const none = sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 90, artist: { tempo: [76, 104], instruments: { lead: ["melodica"], comp: [] } } });
  assert.deepEqual(none.instruments, sheet.validate(raw, { genre: "rock", vibe: "night" }).instruments);
  // Without a style nothing changes.
  assert.equal(sheet.validate(raw, { genre: "rock", vibe: "night", bpm: 102 }).tempo_nudge, 4);
  assert.equal(checkSchema(v), true);
});

test("generate with an artist style stays in its tempo and its instruments over many seeds (C3)", () => {
  for (const settings of SETTINGS) {
    for (let seed = 1; seed <= 60; seed++) {
      for (const bpm of [76, 90, 104]) {
        const s = sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm, seed, settings, artist: ROCK_STYLE });
        assert.ok(bpm + s.tempo_nudge >= 76 && bpm + s.tempo_nudge <= 104, `seed ${seed} bpm ${bpm} nudge ${s.tempo_nudge}`);
        assert.ok(ROCK_STYLE.instruments.lead.includes(s.instruments.lead), s.instruments.lead);
        assert.ok(ROCK_STYLE.instruments.comp.includes(s.instruments.comp), s.instruments.comp);
        assert.ok(sheet.PALETTES.rock.bass.includes(s.instruments.bass));
        assert.deepEqual(sheet.validate(s, { genre: "rock", vibe: "upbeat", bpm, artist: ROCK_STYLE }), s);
      }
    }
  }
  // Without a style, the same seed writes the same sheet as ever.
  assert.deepEqual(sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm: 100, artist: undefined }), sheet.generate({ ...base, genre: "rock", vibe: "upbeat", bpm: 100 }));
});

test("C3: validate keeps a cumbia villera sheet inside villera's tempo and instruments", () => {
  const genres = require("../scene/genres.js");
  const villera = genres.get("cumbia", "villera");
  const raw = { ...sheet.generate({ ...base, genre: "cumbia", vibe: "upbeat", bpm: 98 }), instruments: { comp: "nylon", lead: "trumpet", bass: "upright" }, tempo_nudge: -4 };
  raw.sections = raw.sections.map((s) => ({ ...s, groove: 5 }));
  const v = sheet.validate(raw, { genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 94 });
  assert.equal(v.style, "villera");
  assert.deepEqual(v.instruments, { comp: villera.instruments.comp[0], lead: villera.instruments.lead[0], bass: villera.instruments.bass[0] }, "clásica's instruments go to villera's first");
  assert.ok(v.sections.every((s) => s.groove < villera.grooves.length), "grooves inside villera's");
  assert.equal(94 + v.tempo_nudge, villera.tempo.range[0], "bpm + nudge stays inside villera's range");
  // the sheet's own style is read when the context has none; an unknown one is dropped
  assert.equal(sheet.validate({ ...raw, style: "villera" }, { genre: "cumbia", vibe: "upbeat" }).style, "villera");
  assert.equal(sheet.validate({ ...raw, style: "metal" }, { genre: "cumbia", vibe: "upbeat" }).style, undefined);
  assert.equal(sheet.validate({ ...raw, style: "villera" }, { genre: "cumbia", style: "pop", vibe: "upbeat" }).style, "pop", "the context wins");
  // a sheet fits only its style
  assert.equal(sheet.fits(v, { genre: "cumbia", style: "villera", vibe: "upbeat" }), true);
  assert.equal(sheet.fits(v, { genre: "cumbia", style: "pop", vibe: "upbeat" }), false);
});

// ---- the ratings (the Listening room): references to lean to, traits to avoid (C4) ------------------------------

test("C4: with no ratings the generator writes today's sheets exactly (pinned), and empty lists change nothing", () => {
  const crypto = require("node:crypto");
  const pin = (list) => {
    const all = [];
    for (const genre of list) for (const vibe of catalog.VIBES) for (let seed = 1; seed <= 5; seed++) all.push(sheet.generate({ genre, vibe, bpm: 84, minutes: 4, seed, settings: { creativity: seed / 5 } }));
    return crypto.createHash("sha256").update(JSON.stringify(all)).digest("hex");
  };
  // Pop, rock and cumbia play their bank progressions straight and in song forms since #442; the chromatic
  // genres write exactly the sheets they wrote before it.
  const latin = ["pop", "rock", "cumbia"];
  assert.equal(pin(catalog.GENRES.filter((g) => !latin.includes(g))), "0c7d194ba9c35b63cde143b57c3fe9c3ed7bd433f66106f040d6b07226c2adb2");
  assert.equal(pin(latin), "fd4b8104596fbd7da6a35806610c9886057a880b14680865c8dfe0f1ab4f22e6");
  for (let seed = 1; seed <= 20; seed++) assert.deepEqual(sheet.generate({ ...base, seed, references: [], avoid: [] }), sheet.generate({ ...base, seed }));
});

const traits = (s) => {
  const x = sheet.summary(s);
  return { key_mode: `${x.key} ${x.mode}`, progression: x.progression, grooves: x.grooves, instruments: x.instruments };
};

test("C4: the generator stays away from the worst-rated key and mode, progression and grooves", () => {
  const worst = [1, 2, 3].map((seed) => sheet.generate({ ...base, seed }));
  const avoid = worst.map(traits);
  const badKeys = new Set(avoid.map((a) => a.key_mode));
  const badProgressions = new Set(avoid.map((a) => a.progression));
  let hitsBefore = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const before = traits(sheet.generate({ ...base, seed }));
    if (badKeys.has(before.key_mode) || badProgressions.has(before.progression)) hitsBefore++;
    const s = sheet.generate({ ...base, seed, avoid });
    const t = traits(s);
    assert.ok(!badKeys.has(t.key_mode), `seed ${seed}: ${t.key_mode} was rated badly`);
    assert.ok(!badProgressions.has(t.progression), `seed ${seed}: ${t.progression} was rated badly`);
    assert.ok(sheet.validate(s, { genre: "bossa", vibe: "chill" }), "still a playable sheet");
  }
  assert.ok(hitsBefore > 0, "without the ratings some sheets would repeat them");
  // A groove rated badly is skipped while others are left; when every groove was, the genre's grooves stay.
  const one = [{ key_mode: "x", progression: "x", grooves: [0], instruments: {} }];
  for (let seed = 1; seed <= 30; seed++) assert.notEqual(sheet.generate({ ...base, seed, avoid: one }).sections.find((x) => x.name === "A").groove, 0);
  const all = [{ grooves: Array.from({ length: sheet.GROOVES.bossa }, (_, i) => i) }];
  for (let seed = 1; seed <= 10; seed++) assert.ok(sheet.validate(sheet.generate({ ...base, seed, avoid: all }), { genre: "bossa", vibe: "chill" }));
});

test("C4: the generator leans to the best-rated key, mode and groove, more the lower the creativity", () => {
  const ref = sheet.generate({ ...base, seed: 7 });
  const reference = { ...sheet.summary(ref), bpm: 84 };
  const leaning = (creativity) => {
    let n = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = sheet.generate({ ...base, seed, settings: { creativity }, references: [reference] });
      const a = s.sections.find((x) => x.name === "A");
      if (s.key === ref.key && s.mode === ref.mode && a.groove === reference.grooves[0]) n++;
    }
    return n;
  };
  const without = (() => {
    let n = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = sheet.generate({ ...base, seed, settings: { creativity: 0 } });
      if (s.key === ref.key && s.mode === ref.mode) n++;
    }
    return n;
  })();
  assert.equal(leaning(0), 60, "at creativity 0 every sheet takes the reference's key, mode and groove");
  assert.ok(leaning(1) < leaning(0) && leaning(1) > without, `creativity 1 leans less (${leaning(1)}), but still more than without (${without})`);
  // A reference never repeats the key that just played, and a mode the genre lacks for the vibe is not taken.
  const s = sheet.generate({ ...base, seed: 3, settings: { creativity: 0 }, references: [reference], history: [{ key: ref.key }] });
  assert.notEqual(s.key, ref.key);
  const odd = sheet.generate({ ...base, seed: 3, settings: { creativity: 0 }, references: [{ ...reference, mode: "locrian" }] });
  assert.notEqual(odd.mode, "locrian");
  // A broken reference is ignored.
  assert.deepEqual(sheet.generate({ ...base, seed: 3, references: [null, { key: "H" }] }), sheet.generate({ ...base, seed: 3 }));
});

// Where a motif's notes start, in sixteenths (rests are not onsets).
function motifOnsets(motif) {
  let at = 0;
  const onsets = [];
  for (const n of motif) {
    if (n.degree !== null) onsets.push(at);
    at += n.len;
  }
  return onsets;
}
const cellOnsets = (cell) => [...cell].flatMap((c, i) => (c === "x" ? [i] : []));

test("the generator builds its motif from the preset's melodic cells: one cell, or two joined (C3)", () => {
  const genres = require("../scene/genres.js");
  for (const genre of catalog.GENRES) {
    const cells = genres.get(genre).melody.cells;
    assert.ok(cells.length > 0, `${genre} has cells`);
    const patterns = new Set(cells.map((c) => JSON.stringify(cellOnsets(c))));
    for (const a of cells) for (const b of cells) patterns.add(JSON.stringify(cellOnsets(a + b)));
    for (let seed = 1; seed <= 12; seed++) {
      for (const settings of SETTINGS) {
        const s = sheet.generate({ genre, vibe: "upbeat", bpm: 90, minutes: 2, seed, settings });
        assert.ok(patterns.has(JSON.stringify(motifOnsets(s.motif))), `${genre} seed ${seed}: ${JSON.stringify(s.motif)}`);
        assert.ok(checkSchema(s), `${genre} seed ${seed}`);
        assert.ok(sheet.validate(s, { genre, vibe: "upbeat" }), `${genre} seed ${seed} validates`);
      }
    }
  }
});

test("a cell's held notes keep their length, and a preset without cells keeps the stepwise motif", () => {
  let n = 0;
  const rnd = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  const preset = { melody: { cells: ["x~~-x-x-x~~~----"] }, swing: { type: "straight" } };
  const motif = sheet.makeMotif(preset, { repetition: 0, creativity: 0.5, complexity: 0.5 }, rnd);
  const lens = motif.filter((m) => m.degree !== null).map((m) => m.len);
  const total = motif.reduce((t, m) => t + m.len, 0);
  assert.ok(total === 16 || total === 32, `total ${total}`);
  assert.deepEqual(lens.slice(0, 4), [3, 1, 1, 4], "x~~ is three sixteenths, x~~~ four");
  assert.ok(motif.every((m) => m.len >= 1 && m.len <= 8));
  const plain = sheet.makeMotif({ melody: {}, swing: { type: "straight" } }, { repetition: 0.5, creativity: 0.5, complexity: 0.5 }, rnd);
  assert.ok(plain.length >= 3 && plain.reduce((t, m) => t + m.len, 0) <= 32);
});

// #442: pop, rock and every cumbia style play current progressions straight, in a song form with a chorus hook.
const genres = require("../scene/genres.js");
const LATIN_FIRST = [
  { genre: "pop" },
  { genre: "rock" },
  ...genres.STYLES.cumbia.map((style) => ({ genre: "cumbia", style })),
];
// A chord's family: the triad under its extensions ("sus" stands on the V).
const FAMILY = { maj: "maj", maj7: "maj", maj9: "maj", 6: "maj", 7: "maj", 9: "maj", 13: "maj", "7b9": "maj", min: "min", m7: "min", m9: "min", m6: "min", m7b5: "dim", dim7: "dim", sus: "sus" };
// Each bank progression's chords in the key and mode, as root and family (the V major in minor and dorian).
function bankChords(preset, key, mode) {
  const scale = sheet.MODES[mode];
  const keyPc = sheet.KEYS.indexOf(key);
  const fitting = preset.harmony.generator.filter((g) => Array.isArray(g) || g.modes.includes(mode)).map((g) => (Array.isArray(g) ? g : g.degrees));
  const bank = fitting.length ? fitting : preset.harmony.generator.map((g) => (Array.isArray(g) ? g : g.degrees));
  const at = (i) => scale[i % 7] + 12 * Math.floor(i / 7);
  const chord = (d) => {
    const third = (at(d + 2) - at(d) + 12) % 12;
    const fifth = (at(d + 4) - at(d) + 12) % 12;
    let family = third === 4 ? "maj" : fifth === 6 ? "dim" : "min";
    if ((mode === "minor" || mode === "dorian") && d === 4) family = "maj";
    return { pc: (keyPc + scale[d % 7]) % 12, family, degree: d };
  };
  return bank.map((degrees) => degrees.map(chord));
}
function sameAs(names, expected) {
  if (names.length !== expected.length) return false;
  return names.every((name, i) => {
    const c = sheet.parseChord(name);
    const want = expected[i];
    if (!c || c.pc !== want.pc) return false;
    const family = FAMILY[c.quality];
    return family === want.family || (family === "sus" && want.degree === 4);
  });
}
function latinSheets(each) {
  for (const music of LATIN_FIRST) {
    for (const vibe of catalog.VIBES) {
      for (const settings of SETTINGS) {
        for (let seed = 1; seed <= 25; seed++) {
          const s = sheet.generate({ ...music, vibe, bpm: genres.get(music.genre, music.style).vibes[vibe].bpm, minutes: 4, seed, settings, history: [] });
          each(s, `${music.genre}/${music.style || ""} ${vibe} seed ${seed} creativity ${settings.creativity}`);
        }
      }
    }
  }
}

test("C3: pop, rock and every cumbia style: each section plays one bank progression, diatonic, no chromatic substitute", () => {
  latinSheets((s, label) => {
    const preset = genres.get(s.genre, s.style);
    const bank = bankChords(preset, s.key, s.mode);
    for (const section of s.sections) {
      const names = preset.harmony.color.slow ? section.chords.filter((_, i) => i % 2 === 0) : section.chords;
      assert.ok(
        bank.some((expected) => sameAs(names, expected)),
        `${label} ${s.key} ${s.mode} ${section.name}: ${section.chords.join(" ")}`,
      );
    }
  });
});

test("C4: pop, rock and every cumbia style have a chorus that comes back at least twice with the same hook", () => {
  latinSheets((s, label) => {
    const choruses = s.sections.filter((x) => x.name === "B");
    assert.ok(choruses.length >= 2, `${label}: ${s.sections.map((x) => x.name).join(" ")}`);
    for (const b of choruses) {
      assert.equal(b.melody, "motif", `${label}: a chorus plays the hook`);
      assert.deepEqual(b.chords, choruses[0].chords, `${label}: every chorus plays the same chords`);
    }
    assert.ok(sheet.validate(s, { genre: s.genre, style: s.style, vibe: s.vibe }), `${label}: playable`);
  });
  // Short tracks too (a 30-second demo), and long ones.
  for (const minutes of [0.5, 1, 8]) {
    for (const music of LATIN_FIRST) {
      const s = sheet.generate({ ...music, vibe: "upbeat", bpm: genres.get(music.genre, music.style).vibes.upbeat.bpm, minutes, seed: 3 });
      assert.ok(s.sections.filter((x) => x.name === "B").length >= 2, `${music.genre}/${music.style} ${minutes} min`);
      assert.ok(sheet.validate(s, { genre: s.genre, style: s.style, vibe: s.vibe }));
    }
  }
});
