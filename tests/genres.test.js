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

test("the catalog, the schemas and the prompt come from the presets", () => {
  assert.deepEqual(catalog.GENRES, genres.ORDER);
  assert.deepEqual(roundSchema.properties.music.properties.genre.enum, genres.ORDER);
  assert.deepEqual(trackSchema.properties.genre.enum, genres.ORDER);
  assert.deepEqual(require("../schema/brain.schema.json").properties.resolved.items.properties.genre.enum, genres.ORDER);
  const prompt = fs.readFileSync(path.join(__dirname, "..", "prompts", "round.md"), "utf8");
  for (const id of genres.ORDER) assert.ok(prompt.includes(`"${id}" (${genres.get(id).name})`), id);
  assert.ok(/Chacarera → bossa/.test(prompt), "a genre we do not play yet maps to one we do");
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
      assert.ok(bpm >= p.tempo.range[0] && bpm <= p.tempo.range[1], `${id} ${vibe} at ${bpm}`);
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
  assert.equal(genres.closestTo("chacarera"), "bossa");
  assert.equal(genres.closestTo("nope"), null);
});
