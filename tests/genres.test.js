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

test("the build writes only what is stale, and --check lists it without writing", () => {
  const { run, OUT } = require("../scripts/build-genres.js");
  const lines = [];
  const log = { log: (l) => lines.push(l), error: (l) => lines.push(l) };
  assert.deepEqual(run({ check: true, log }), [], "everything is up to date");
  const original = fs.readFileSync(OUT.prompt, "utf8");
  try {
    fs.writeFileSync(OUT.prompt, original.replace("<!-- /genres -->", "stale\n<!-- /genres -->"));
    assert.deepEqual(run({ check: true, log }), ["prompts/round.md"]);
    assert.notEqual(fs.readFileSync(OUT.prompt, "utf8"), original, "check never writes");
    assert.deepEqual(run({ log }), ["prompts/round.md"]);
    assert.equal(fs.readFileSync(OUT.prompt, "utf8"), original, "the build rewrites it");
    assert.deepEqual(lines, ["out of date: prompts/round.md", "wrote prompts/round.md"]);
  } finally {
    fs.writeFileSync(OUT.prompt, original);
  }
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
  assert.deepEqual(trackSchema.properties.genre.enum, genres.ORDER);
  assert.deepEqual(require("../schema/brain.schema.json").properties.resolved.items.properties.genre.enum, genres.ORDER);
  const prompt = fs.readFileSync(path.join(__dirname, "..", "prompts", "round.md"), "utf8");
  for (const id of genres.ORDER) assert.ok(prompt.includes(`"${id}" (${genres.get(id).name})`), id);
  assert.ok(/Folklore fusión → chacarera/.test(prompt), "a genre we do not play yet maps to one we do");
});

test("every preset is playable: lines, instruments, modes and tempo", () => {
  const props = trackSchema.properties;
  const lanes = /^[xo.\-]+$/;
  for (const id of genres.ORDER) {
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
      const [low, high] = genres.rangeOf(id, vibe); // the vibe's own tempo, else the genre's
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
  assert.equal(genres.clampBpm("cumbia", 120, "chill"), 94);
  assert.equal(genres.clampBpm("cumbia", 80, "chill"), 88);
  assert.equal(genres.clampBpm("cumbia", 100, "upbeat"), 100, "a vibe without its own tempo uses the genre's");
  assert.equal(genres.settle({ genre: "cumbia", vibe: "chill", bpm: 110 }, { genre: "cumbia", vibe: "chill", bpm: 92 }).bpm, 94);
  assert.equal(genres.settle({ genre: "cumbia", vibe: "upbeat", bpm: 110 }, { genre: "cumbia", vibe: "upbeat", bpm: 104 }).bpm, 110);
  assert.equal(genres.settle({ genre: "cumbia", vibe: "chill", bpm: 110 }, null).bpm, chill.bpm);
});
