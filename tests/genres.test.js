// The genre presets (presets/genres) are the one source of every genre: valid, built, playable and kept apart
// from real artists.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { build } = require("../scripts/build-genres.js");
const genres = require("../scene/genres.js");
const catalog = require("../scene/catalog.js");
const sheet = require("../scene/sheet.js");
const trackSchema = require("../schema/track.schema.json");
const roundSchema = require("../schema/round.schema.json");

test("everything built from the presets is up to date (run node scripts/build-genres.js)", () => {
  for (const [file, text] of Object.entries(build())) assert.equal(fs.readFileSync(file, "utf8"), text, path.relative(path.join(__dirname, ".."), file));
});

test("the build writes only what is stale, and --check lists it without writing", (t) => {
  const { run, OUT } = require("../scripts/build-genres.js");
  const lines = [];
  const log = { log: (l) => lines.push(l), error: (l) => lines.push(l) };
  assert.deepEqual(run({ check: true, log }), [], "everything is up to date");
  // the prompt lives in memory for this test: the checkout may be read-only (the "Test first" sandbox writes only build/)
  const original = fs.readFileSync(OUT.prompt, "utf8");
  let prompt = original.replace("<!-- /genres -->", "stale\n<!-- /genres -->");
  const read = fs.readFileSync;
  const written = [];
  t.mock.method(fs, "readFileSync", (file, ...rest) => (file === OUT.prompt ? prompt : read(file, ...rest)));
  t.mock.method(fs, "writeFileSync", (file, text) => {
    assert.equal(file, OUT.prompt, "only the stale file is written");
    written.push(file);
    prompt = text;
  });
  assert.deepEqual(run({ check: true, log }), ["prompts/round.md"]);
  assert.deepEqual(written, [], "check never writes");
  assert.notEqual(prompt, original);
  assert.deepEqual(run({ log }), ["prompts/round.md"]);
  assert.deepEqual(written, [OUT.prompt]);
  assert.equal(prompt, original, "the build rewrites it");
  assert.deepEqual(lines, ["out of date: prompts/round.md", "wrote prompts/round.md"]);
});

test("closest: a research genre plays as its own preset, a stand-in or its fallback chain, or the build fails", () => {
  const { closest } = require("../scripts/build-genres.js");
  const enabled = genres.ORDER.map((id) => genres.get(id));
  const bible = [{ id: "a", fallback: "b" }, { id: "b", engine: { mapsTo: "rock" } }, { id: "lost", fallback: "nowhere" }, { id: "rock_nacional" }];
  assert.equal(closest("rock_nacional", bible, enabled, {}), "rock");
  assert.equal(closest("a", bible, enabled, {}), "rock");
  assert.equal(closest("a", bible, enabled, { a: "jazz" }), "jazz");
  assert.throws(() => closest("lost", bible, enabled, {}), /no enabled genre stands in for it/);
});

test("in the browser the genres and the catalog hang from FM, with the moods", () => {
  const vm = require("node:vm");
  const sandbox = {};
  sandbox.self = sandbox;
  for (const file of ["genre-data.js", "genres.js", "catalog.js"]) vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "scene", file), "utf8"), sandbox, { filename: path.join(__dirname, "..", "scene", file) });
  assert.deepEqual([...sandbox.FM.catalog.GENRES], genres.ORDER);
  assert.equal(sandbox.FM.catalog.GENRE_MOODS.zamba, genres.get("zamba").mood);
  assert.equal(sandbox.FM.genres.closestTo("rock_nacional"), "rock");
});

test("the catalog, the schemas and the prompt come from the presets", () => {
  assert.deepEqual(catalog.GENRES, genres.ORDER);
  assert.deepEqual(roundSchema.properties.music.properties.genre.enum, genres.ORDER);
  // A sheet is only for a genre that can be composed: never a library-only one (#575).
  assert.deepEqual(trackSchema.properties.genre.enum, genres.ORDER.filter(genres.composable));
  assert.deepEqual(require("../schema/brain.schema.json").properties.resolved.items.properties.genre.enum, genres.ORDER);
  const prompt = fs.readFileSync(path.join(__dirname, "..", "prompts", "round.md"), "utf8");
  for (const id of genres.ORDER) assert.ok(prompt.includes(`"${id}" (${genres.get(id).name})`), id);
  assert.ok(/Folklore fusión → chacarera/.test(prompt), "a genre we do not play yet maps to one we do");
});

test("every preset that can be composed is playable: lines, instruments, modes and tempo", () => {
  const props = trackSchema.properties;
  const lanes = /^[xo.\-]+$/;
  for (const id of genres.ORDER.filter(genres.composable)) {
    const p = genres.get(id);
    assert.equal(p.meter.stepsPerBar, 16, id);
    for (const g of p.grooves) {
      for (const [lane, line] of Object.entries(g.percussion)) assert.ok(lanes.test(line) && (line.length === 16 || line.length === 32), `${id} ${g.name} ${lane}`);
      assert.ok(g.bass === "walk" || g.bass.length === 16, `${id} ${g.name} bass`);
    }
    for (const lane of p.defining) assert.ok(p.grooves.some((g) => lane in g.percussion), `${id}: ${lane} is defining and plays somewhere`);
    for (const role of ["comp", "lead", "bass"]) for (const name of p.instruments[role]) assert.ok(props.instruments.properties[role].enum.includes(name), `${id} ${role} ${name}`);
    for (const mode of p.harmony.modes) assert.ok(props.mode.enum.includes(mode), `${id} ${mode}`);
    for (const vibe of catalog.VIBES) {
      for (const mode of [...p.harmony.byVibe[vibe], ...p.harmony.colors[vibe]]) assert.ok(p.harmony.modes.includes(mode), `${id} ${vibe} ${mode}`);
      const bpm = p.vibes[vibe].bpm;
      const [low, high] = genres.rangeOf(id, null, vibe); // the vibe's own tempo, else the genre's
      assert.ok(bpm >= low && bpm <= high, `${id} ${vibe} at ${bpm}`);
      if (p.vibes[vibe].tempo) assert.ok(low >= 60 && high <= catalog.BPM_MAX && low <= high, `${id} ${vibe} tempo`);
    }
    assert.ok(p.tempo.sweet >= p.tempo.range[0] && p.tempo.sweet <= p.tempo.range[1], id);
  }
});

test("the bible's fixes: real bossa, swung reggae sixteenths with a straight skank, latin jazz straight", () => {
  const bossa = genres.get("bossa");
  assert.equal(bossa.meter.engineBeat, "half");
  assert.equal(bossa.grooves[0].percussion.rim, "x--x--x---x--x--");
  assert.ok(bossa.grooves.every((g) => Object.values(g.percussion).every((line) => line.length === 16)), "one resolution");
  const reggae = genres.get("reggae");
  assert.equal(reggae.swing.type, "swing16");
  assert.deepEqual(reggae.swing.straight, ["comp", "bubble"]);
  assert.ok(reggae.tempo.range[1] <= 80);
  assert.equal(genres.get("jazz").grooves.find((g) => g.name === "latin").swing.type, "straight");
});

test("tempo: a new genre starts at its typical bpm, the same one stays inside its range, people read the real tempo", () => {
  assert.deepEqual(genres.settle({ genre: "reggae", vibe: "upbeat", bpm: 94 }, { genre: "cumbia", vibe: "upbeat", bpm: 94 }), { genre: "reggae", vibe: "upbeat", bpm: 78 });
  assert.deepEqual(genres.settle({ genre: "reggae", vibe: "upbeat", bpm: 90 }, { genre: "reggae", vibe: "upbeat", bpm: 78 }), { genre: "reggae", vibe: "upbeat", bpm: 80 });
  assert.equal(genres.realTempo("bossa", 66), "♩ = 132");
  assert.equal(genres.realTempo("cumbia", 94), "♩ = 94");
  const autopilot = require("../scene/autopilot.js");
  for (let h = 0; h < 24; h++) {
    const m = autopilot.musicAt(h);
    assert.equal(m.bpm, genres.get(m.genre).vibes[m.vibe].bpm, `hour ${h}`);
  }
});

test("artists only map a request: recognized, never on air", () => {
  assert.equal(genres.namesArtist("poné algo de Soda Stereo"), "Soda Stereo");
  assert.equal(genres.namesArtist("GILDA por favor"), "Gilda");
  assert.equal(genres.namesArtist("Estelita persigue la espuma"), null);
  const good = sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed: 1 });
  assert.ok(sheet.validate(good, { genre: "cumbia", vibe: "upbeat" }));
  assert.equal(sheet.validate({ ...good, title: "Homenaje a Gilda" }, { genre: "cumbia", vibe: "upbeat" }), null);
});

test("a sheet stays in the genre's modes unless creativity is high", () => {
  const good = sheet.generate({ genre: "reggae", vibe: "chill", bpm: 70, minutes: 4, seed: 4 });
  assert.equal(sheet.validate({ ...good, mode: "lydian" }, { genre: "reggae", vibe: "chill" }).mode, genres.get("reggae").harmony.modes[0]);
  assert.equal(sheet.validate({ ...good, mode: "lydian" }, { genre: "reggae", vibe: "chill", creativity: 0.9 }).mode, "lydian");
});

test("closestTo: any bible genre plays as an enabled one", () => {
  const bible = require("../docs/music/research/genres.json").genres;
  for (const g of bible) assert.ok(genres.ORDER.includes(genres.closestTo(g.id)), g.id);
  assert.equal(genres.closestTo("bossa_nova"), "bossa");
  assert.equal(genres.closestTo("bossa"), "bossa");
  assert.equal(genres.closestTo("chacarera"), "chacarera");
  assert.equal(genres.closestTo("rock_nacional"), "rock");
  assert.equal(genres.closestTo("rock_barrial"), "rock");
  assert.equal(genres.closestTo("pop_electro"), "pop");
  assert.equal(genres.closestTo("folklore_fusion"), "chacarera");
  assert.equal(genres.closestTo("nope"), null);
});

test("rock, pop, cuarteto, chacarera and zamba are real presets: enabled, no stand-in, a name and a mood", () => {
  const index = require("../presets/genres/index.json");
  for (const id of ["rock", "pop", "cuarteto", "chacarera", "zamba"]) {
    const p = genres.get(id);
    assert.ok(index.enabled.includes(id), id);
    assert.equal(index.standIns[p.research], undefined, `${id} has no stand-in`);
    assert.ok(p.mood.length >= 10 && p.mood.length <= 120, id);
    assert.equal(catalog.GENRE_MOODS[id], p.mood);
  }
  for (const id of genres.ORDER) assert.ok(catalog.GENRE_MOODS[id], `${id} has a mood for the control center`);
  // Every stand-in points to a genre we play, and none to a research genre we now play ourselves.
  const own = new Set(genres.ORDER.map((id) => genres.get(id).research));
  for (const [from, to] of Object.entries(index.standIns)) {
    assert.ok(genres.ORDER.includes(to), `${from} → ${to}`);
    assert.ok(!own.has(from), `${from} is enabled`);
  }
});

test("every preset file passes the preset schema, and the schema rejects what the engine cannot play", () => {
  const Ajv2020 = require("ajv/dist/2020.js").default;
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(require("../presets/genre.schema.json"));
  for (const id of genres.ORDER) assert.ok(check(require(`../presets/genres/${id}.json`)), `${id}: ${JSON.stringify(check.errors)}`);
  const rock = require("../presets/genres/rock.json");
  const { mood, ...noMood } = rock;
  assert.equal(check(noMood), false, "a mood is required");
  assert.equal(check({ ...rock, swing: { type: "shuffle", amount: 0 } }), false, "an unknown swing");
  assert.equal(check({ ...rock, mood: "corto" }), false, "a mood too short");
  assert.equal(check({ ...rock, grooves: rock.grooves.map((g) => ({ ...g, percussion: { snare: "x---" } })) }), false, "a line of the wrong length");
});

test("rock has a real kit and an overdriven guitar; pop a clean kit, keys and a pad", () => {
  const rock = genres.get("rock");
  assert.ok(rock.defining.includes("snare"));
  assert.ok(rock.grooves.some((g) => "snare" in g.percussion && "hat" in g.percussion));
  assert.equal(rock.instruments.comp[0], "drive");
  assert.ok(rock.instruments.comp.includes("guitar") && rock.instruments.lead.includes("guitar"));
  assert.ok(rock.fills.every((f) => f.lines.snareHard), "every fill on the snare");
  assert.ok(rock.fills.length >= 2, "more than one fill");
  const pop = genres.get("pop");
  assert.ok(pop.instruments.comp.includes("piano") && pop.instruments.comp.includes("pad"));
  assert.ok(!pop.instruments.comp.includes("drive"), "nothing overdriven");
  const cuarteto = genres.get("cuarteto");
  assert.ok(cuarteto.grooves.some((g) => g.comp.includes("b") && g.percussion.kick === "x---x---x---x---"), "the tunga on a four-beat kick");
  assert.ok(cuarteto.grooves.every((g) => "guira" in g.percussion));
});

test("folklore: 6/8 + 3/4 on the triplet grid, counted in dotted quarters, nothing on the 4th step", () => {
  for (const id of ["chacarera", "zamba"]) {
    const p = genres.get(id);
    assert.equal(p.swing.type, "triplet", id);
    assert.equal(p.meter.engineBeat, "dotted_quarter", id);
    assert.equal(p.meter.feel, "sesquialtera", id);
    assert.match(genres.realTempo(id, 100), /^♩\. = 100$/);
    const onFourth = (line, holds) => [...line].some((c, i) => i % 4 === 3 && c !== "-" && !(holds && c === "~"));
    for (const g of p.grooves) {
      for (const [lane, line] of Object.entries(g.percussion)) assert.ok(!onFourth(line), `${id} ${g.name} ${lane}`);
      assert.ok(!onFourth(g.bass, true) && !onFourth(g.comp, true), `${id} ${g.name}`);
    }
    for (const fill of p.fills) for (const line of Object.values(fill.lines)) assert.ok(!onFourth(line), `${id} fill ${fill.name}`);
    for (const g of p.grooves) for (const v of g.variations || []) assert.ok(!onFourth(v.bass || "", true) && !onFourth(v.comp || "", true), `${id} ${g.name} variation`);
    for (const cell of p.melody.cells) assert.ok(!onFourth(cell, true), `${id} cell ${cell}`);
    assert.ok(p.instruments.lead.includes("violin") || p.instruments.lead.includes("flute"));
    assert.ok(p.grooves.some((g) => "bomboParche" in g.percussion));
  }
});

test("cumbia's tempo lies inside the range the research documents for Argentine cumbia, about 95-115 (C5)", () => {
  const research = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "music", "research", "genres.json"), "utf8"));
  const bible = research.genres.find((g) => g.id === "cumbia_argentina");
  const [low, high] = bible.tempo.range;
  assert.ok(Math.abs(low - 95) <= 3 && Math.abs(high - 115) <= 3, `the research says ${low}-${high}`);
  assert.ok(bible.sources.some((id) => research.sources[id]), "with its source");
  const cumbia = genres.get("cumbia");
  assert.equal(cumbia.research, "cumbia_argentina");
  assert.ok(cumbia.tempo.range[0] >= low && cumbia.tempo.range[1] <= high, `cumbia ${cumbia.tempo.range}`);
  assert.ok(cumbia.tempo.sweet >= cumbia.tempo.range[0] && cumbia.tempo.sweet <= cumbia.tempo.range[1]);
  // Cuarteto goes up to its real tempo too, and the global cap lets both through.
  assert.deepEqual(genres.get("cuarteto").tempo.range, [105, 130]);
  assert.equal(catalog.BPM_MAX, 130);
  assert.equal(roundSchema.properties.music.properties.bpm.maximum, 130);
});

test("a vibe's own tempo: cumbia tranqui stays at 88-94 while the genre dances at 95-115", () => {
  const chill = genres.get("cumbia").vibes.chill;
  assert.deepEqual(chill.tempo, [88, 94]);
  assert.ok(chill.bpm >= 88 && chill.bpm <= 94);
  assert.equal(genres.clampBpm("cumbia", 120), 115);
  assert.equal(genres.clampBpm("cumbia", 90), 95);
  assert.equal(genres.clampBpm("cumbia", 120, null, "chill"), 94);
  assert.equal(genres.clampBpm("cumbia", 80, null, "chill"), 88);
  assert.equal(genres.clampBpm("cumbia", 100, null, "upbeat"), 100, "a vibe without its own tempo uses the genre's");
  assert.equal(genres.settle({ genre: "cumbia", vibe: "chill", bpm: 110 }, { genre: "cumbia", vibe: "chill", bpm: 92 }).bpm, 94);
  assert.equal(genres.settle({ genre: "cumbia", vibe: "upbeat", bpm: 110 }, { genre: "cumbia", vibe: "upbeat", bpm: 104 }).bpm, 110);
  assert.equal(genres.settle({ genre: "cumbia", vibe: "chill", bpm: 110 }, null).bpm, chill.bpm);
});

// ---- styles: a preset layered over its genre (cumbia villera, pop, santafesina…) -------------------------------

const STYLE_KEYS = ["clasica", "villera", "pop", "santafesina", "peruana", "colombiana"];

test("C3: every style preset passes the preset schema, is listed under its genre and names its genre", () => {
  const Ajv2020 = require("ajv/dist/2020.js").default;
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(require("../presets/genre.schema.json"));
  const index = require("../presets/genres/index.json");
  assert.deepEqual(index.styles.cumbia, STYLE_KEYS);
  assert.deepEqual(genres.STYLES.cumbia, STYLE_KEYS);
  for (const key of STYLE_KEYS) {
    const preset = require(`../presets/genres/cumbia_${key}.json`);
    assert.ok(check(preset), `cumbia_${key}: ${JSON.stringify(check.errors)}`);
    assert.equal(preset.styleOf, "cumbia");
    assert.equal(preset.style, key);
    assert.ok(preset.sources.length >= 1, key);
  }
  // a style needs its genre and its key; a style shape without them is refused
  const villera = require("../presets/genres/cumbia_villera.json");
  const { style, ...noStyle } = villera;
  assert.equal(check(noStyle), false, "a style preset needs its style key");
});

test("C3: a style's preset is its own grooves, tempo and instruments over the genre's other fields", () => {
  const villera = genres.get("cumbia", "villera");
  const clasica = genres.get("cumbia", "clasica");
  const file = require("../presets/genres/cumbia_villera.json");
  assert.deepEqual(villera.grooves, file.grooves);
  assert.deepEqual(villera.tempo, file.tempo);
  assert.deepEqual(villera.instruments, file.instruments);
  assert.equal(villera.id, "cumbia");
  assert.equal(villera.style, "villera");
  assert.equal(villera.name, "cumbia villera");
  // what the style leaves out comes from the genre
  assert.deepEqual(villera.mix, genres.get("cumbia").mix);
  assert.deepEqual(villera.meter, genres.get("cumbia").meter);
  // villera is not clásica
  assert.notDeepEqual(villera.grooves, clasica.grooves);
  assert.notDeepEqual(villera.tempo.range, clasica.tempo.range);
  assert.notDeepEqual(villera.instruments, clasica.instruments);
  // an unknown style, or none, is the genre itself; a genre with no styles ignores one
  assert.equal(genres.get("cumbia", "metal"), genres.get("cumbia"));
  assert.equal(genres.get("rock", "villera"), genres.get("rock"));
  // the tempo: inside the style's range; a new style starts at its typical bpm
  assert.equal(genres.clampBpm("cumbia", 84, "villera"), 92);
  assert.equal(genres.clampBpm("cumbia", 84, "clasica"), 95);
  assert.equal(genres.settle({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 84 }, { genre: "cumbia", style: "clasica", vibe: "upbeat", bpm: 84 }).bpm, file.vibes.upbeat.bpm);
  assert.equal(genres.settle({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 84 }, { genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 99 }).bpm, 92);
});

test("cumbia clásica, what a bare cumbia means, plays the genre's own tempo, grooves, fills, melody and voices", () => {
  const cumbia = genres.get("cumbia");
  const clasica = genres.get("cumbia", "clasica");
  for (const field of ["tempo", "vibes", "grooves", "fills", "melody", "instruments"]) assert.deepEqual(clasica[field], cumbia[field], field);
  assert.equal(genres.clampBpm("cumbia", 84, "clasica"), genres.clampBpm("cumbia", 84));
  assert.equal(genres.clampBpm("cumbia", 120, "clasica", "chill"), 94);
});

test("C3: generate for cumbia villera plays villera's grooves, tempo range and instruments, not clásica's", () => {
  const villera = genres.get("cumbia", "villera");
  const clasica = genres.get("cumbia", "clasica");
  const leads = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    for (const vibe of catalog.VIBES) {
      const s = sheet.generate({ genre: "cumbia", style: "villera", vibe, bpm: villera.vibes[vibe].bpm, minutes: 4, seed, history: [] });
      assert.equal(s.style, "villera");
      for (const role of ["comp", "lead", "bass"]) assert.ok(villera.instruments[role].includes(s.instruments[role]), `${role} ${s.instruments[role]}`);
      for (const sec of s.sections) assert.ok(sec.groove < villera.grooves.length, `groove ${sec.groove}`);
      const bpm = villera.vibes[vibe].bpm + s.tempo_nudge;
      assert.ok(bpm >= villera.tempo.range[0] && bpm <= villera.tempo.range[1], `bpm ${bpm}`);
      leads.add(s.instruments.lead);
    }
  }
  assert.ok([...leads].some((l) => !clasica.instruments.lead.includes(l)), "villera's keyboard lead is not clásica's");
  // without a style the sheet is today's, with none in it
  const plain = sheet.generate({ genre: "cumbia", vibe: "chill", bpm: 88, minutes: 4, seed: 3, history: [] });
  assert.equal(plain.style, undefined);
});

test("the build writes the styles into the three schemas' enums and the prompt's catalog (C5)", () => {
  const { build: rebuild, run, OUT } = require("../scripts/build-genres.js");
  const out = rebuild();
  const STYLES = ["clasica", "villera", "pop", "santafesina", "peruana", "colombiana"];
  const round = JSON.parse(out[OUT.round]);
  const brain = JSON.parse(out[OUT.brain]);
  const track = JSON.parse(out[OUT.track]);
  assert.deepEqual(round.properties.music.properties.style.enum, STYLES);
  assert.deepEqual(brain.properties.resolved.items.properties.style.enum, STYLES);
  assert.deepEqual(track.properties.style.enum, STYLES);
  assert.ok(!round.properties.music.required.includes("style") && !track.required.includes("style"), "a style is optional");
  const block = out[OUT.prompt].match(/<!-- genres:[\s\S]*?<!-- \/genres -->/)[0];
  assert.match(block, /music\.style/);
  for (const style of STYLES) assert.ok(block.includes(`"${style}" (${genres.get("cumbia", style).name})`), style);
  assert.ok(!/Cumbia villera → cumbia/.test(block), "a style we play is not among the ones we don't play yet");
  const errors = [];
  assert.deepEqual(run({ check: true, log: { error: (e) => errors.push(e), log: () => {} } }), [], errors.join("\n"));
});
