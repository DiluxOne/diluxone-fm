const test = require("node:test");
const assert = require("node:assert/strict");

const catalog = require("../scene/catalog.js");
const messages = require("../scene/messages.js");
const autopilot = require("../scene/autopilot.js");
const clock = require("../scene/clock.js");

test("the catalog matches schema/round.schema.json", () => {
  const props = require("../schema/round.schema.json").properties;
  assert.deepEqual(catalog.ESTELITA, props.scene.properties.estelita.enum);
  assert.deepEqual(catalog.TIMES_OF_DAY, props.scene.properties.time_of_day.enum);
  assert.deepEqual(catalog.GENRES, props.music.properties.genre.enum);
  assert.deepEqual(catalog.VIBES, props.music.properties.vibe.enum);
  assert.equal(catalog.BPM_MIN, props.music.properties.bpm.minimum);
  assert.equal(catalog.BPM_MAX, props.music.properties.bpm.maximum);
  assert.equal(catalog.SCREEN_MAX, props.screen.maxLength);
  assert.equal(catalog.TITLE_MAX, props.track_title.maxLength);
});

const validRound = () => ({
  type: "round",
  round: 32,
  scene: { waves: 0.75, estelita: "chasing_foam", time_of_day: "auto" },
  music: { genre: "cumbia", vibe: "upbeat", bpm: 88 },
  screen: "Ronda 32 · ganaron las olas",
});

test("accepts a valid round", () => {
  assert.deepEqual(messages.validate(validRound()), validRound());
});

test("drops extra fields from a valid round", () => {
  const m = { ...validRound(), extra: "<img onerror=alert(1)>" };
  assert.deepEqual(messages.validate(m), validRound());
});

test("rejects rounds with values outside the catalog", () => {
  const withChange = (change) => messages.validate({ ...validRound(), ...change });
  const scene = validRound().scene;
  assert.equal(withChange({ scene: { ...scene, estelita: "flying" } }), null);
  assert.equal(withChange({ scene: { ...scene, time_of_day: "dawn" } }), null);
  assert.equal(withChange({ scene: { ...scene, waves: 1.5 } }), null);
  assert.equal(withChange({ scene: { ...scene, waves: "lots" } }), null);
  assert.equal(withChange({ music: { genre: "metal", vibe: "chill", bpm: 80 } }), null);
  assert.equal(withChange({ music: { genre: "cumbia", vibe: "fiesta", bpm: 80 } }), null);
  assert.equal(withChange({ music: { genre: "cumbia", bpm: 80 } }), null);
  assert.equal(withChange({ music: { genre: "jazz", vibe: "chill", bpm: 200 } }), null);
  assert.equal(withChange({ music: { genre: "jazz", vibe: "chill", bpm: 80.5 } }), null);
  assert.equal(withChange({ screen: "x".repeat(61) }), null);
  assert.equal(withChange({ round: 0 }), null);
});

test("rejects anything that is not a known message", () => {
  assert.equal(messages.validate(null), null);
  assert.equal(messages.validate("round"), null);
  assert.equal(messages.validate({ type: "exec", cmd: "rm -rf /" }), null);
  assert.equal(messages.validate({ type: "status", mode: "sleeping" }), null);
  assert.equal(messages.validate({ type: "toString" }), null);
});

test("greetings: caps the list, truncates text and drops invalid items", () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ author: `@a${i}`, text: "saludos desde Córdoba" }));
  items.unshift({ author: "@b", text: "x".repeat(500) });
  items.unshift({ author: 3, text: "hola" });
  const m = messages.validate({ type: "greetings", items });
  assert.equal(m.type, "greetings");
  assert.equal(m.items.length, messages.GREETINGS_MAX);
  assert.equal(m.items[0].author, "@b");
  assert.equal(m.items[0].text.length, 200);
});

test("interaction: a known kind and a clean, short name", () => {
  assert.deepEqual(messages.validate({ type: "interaction", kind: "greet", name: "Rogelio" }), { type: "interaction", kind: "greet", name: "Rogelio" });
  assert.deepEqual(messages.validate({ type: "interaction", kind: "pet", name: " <b>Ana</b> 123 " }), { type: "interaction", kind: "pet", name: "b Ana b" });
  assert.equal(messages.validate({ type: "interaction", kind: "play", name: "María de los Ángeles Pérez" }).name, "María de los Ángeles");
  assert.equal(messages.validate({ type: "interaction", kind: "ride", name: "Rogelio" }), null);
  assert.equal(messages.validate({ type: "interaction", kind: "treat", name: "123 !!" }), null);
  assert.equal(messages.validate({ type: "interaction", kind: "treat" }), null);
});

test("interaction: a look keeps only known words; groups and crowd greetings are capped", () => {
  const v = (m) => messages.validate({ type: "interaction", ...m });
  assert.deepEqual(v({ kind: "greet", name: "Rogelio", look: { hair: "black", hat: "cap", skin: "dark", glasses: "yes" } }), {
    type: "interaction", kind: "greet", name: "Rogelio", look: { hair: "black", hat: "cap" },
  });
  assert.deepEqual(v({ kind: "greet", name: "Ana", look: { skin: "dark" } }), { type: "interaction", kind: "greet", name: "Ana" });
  const group = v({ kind: "greet_group", people: [{ name: "A" }, { name: "B", look: { hair: "red" } }, { name: "!!" }, { name: "C" }, { name: "D" }, { name: "E" }] });
  assert.deepEqual(group.people, [{ name: "A" }, { name: "B", look: { hair: "red" } }, { name: "C" }]);
  assert.equal(v({ kind: "greet_group", people: [{ name: "!!" }] }), null);
  assert.deepEqual(v({ kind: "crowd_greet", names: ["Rogelio", "Ana", "Leo", "Caro"], count: 34 }), { type: "interaction", kind: "crowd_greet", names: ["Rogelio", "Ana", "Leo"], count: 34 });
  assert.equal(v({ kind: "crowd_greet", names: [], count: -1 }), null);
  assert.equal(v({ kind: "hit", name: "Pablo" }), null, "only the friendly kinds exist");
});

test("track and status", () => {
  assert.deepEqual(messages.validate({ type: "track", title: "Siesta en el médano", number: 13 }), {
    type: "track",
    title: "Siesta en el médano",
    number: 13,
  });
  assert.equal(messages.validate({ type: "track", title: "x".repeat(49), number: 1 }), null);
  assert.deepEqual(messages.validate({ type: "status", mode: "autopilot" }), { type: "status", mode: "autopilot" });
  // Claude switched off on purpose: the scene runs on its own, without the siesta note.
  assert.deepEqual(messages.validate({ type: "status", mode: "off" }), { type: "status", mode: "off" });
});

test("next pass countdown and the block's times", () => {
  assert.deepEqual(messages.validate({ type: "next_pass", seconds: 30 }), { type: "next_pass", seconds: 30 });
  assert.equal(messages.validate({ type: "next_pass", seconds: 0 }), null);
  assert.equal(messages.validate({ type: "next_pass", seconds: "30" }), null);
  assert.equal(messages.validate({ type: "next_round", seconds: 30 }), null);
  assert.deepEqual(messages.validate({ type: "block", endsAt: 2000, closesAt: 1000 }), { type: "block", endsAt: 2000, closesAt: 1000 });
  assert.equal(messages.validate({ type: "block", endsAt: 1000, closesAt: 2000 }), null);
  assert.equal(messages.validate({ type: "block", endsAt: "x", closesAt: 1 }), null);
});

test("Argentina time is UTC−3", () => {
  assert.equal(clock.argentinaHour(new Date("2026-10-24T21:30:00Z")), 18.5);
  assert.equal(clock.argentinaHour(new Date("2026-10-24T02:15:00Z")), 23.25);
  assert.equal(clock.hhmm(new Date("2026-10-24T20:42:00Z")), "17:42");
  assert.equal(clock.hhmm(new Date("2026-10-24T20:59:50Z")), "17:59");
});

test("time of day by Argentina hour", () => {
  assert.equal(clock.periodAt(6), "dawn");
  assert.equal(clock.periodAt(7.99), "dawn");
  assert.equal(clock.periodAt(8), "day");
  assert.equal(clock.periodAt(18.49), "day");
  assert.equal(clock.periodAt(18.5), "dusk");
  assert.equal(clock.periodAt(20.49), "dusk");
  assert.equal(clock.periodAt(20.5), "night");
  assert.equal(clock.periodAt(3), "night");
  assert.equal(clock.palette("auto", 12), "day");
  assert.equal(clock.palette("night", 12), "night");
});

test("autopilot schedule", () => {
  // Latin American styles first (#442): cumbia (any style), pop and rock take most of the day; every other
  // enabled genre still plays at some hour; night 0-6 and from 21, tranqui in the morning and at dusk, arriba in
  // the afternoon; the bpm is the preset's (or the style's) for the vibe.
  const genres = require("../scene/genres.js");
  const hours = {};
  for (let h = 0; h < 24; h++) {
    const m = autopilot.musicAt(h);
    hours[m.genre] = (hours[m.genre] || 0) + 1;
    const vibe = h < 6 || h >= 21 ? "night" : h >= 12 && h < 19 ? "upbeat" : "chill";
    assert.equal(m.vibe, vibe, `hour ${h}`);
    if (m.style !== undefined) assert.ok(genres.styleOf(m.genre, m.style) && m.style !== genres.STYLES[m.genre][0], `hour ${h}: ${m.style}`);
    assert.equal(m.bpm, genres.get(m.genre, m.style).vibes[m.vibe].bpm, `hour ${h}`);
    // Inside the hour the music holds.
    assert.deepEqual(autopilot.musicAt(h + 0.75), m, `hour ${h}.75`);
  }
  assert.ok((hours.cumbia || 0) + (hours.pop || 0) + (hours.rock || 0) >= 14, JSON.stringify(hours));
  for (const id of genres.ORDER) assert.ok(hours[id] >= 1, `${id} never plays`);
  // Some cumbia hours play another style than clásica.
  assert.ok([...Array(24).keys()].some((h) => autopilot.musicAt(h).style));
  assert.equal(autopilot.estelitaAt(2, 0), "sleeping");
  assert.equal(autopilot.estelitaAt(5.9, 3), "sleeping");
  assert.notEqual(autopilot.estelitaAt(12, 0), "sleeping");
  assert.notEqual(autopilot.estelitaAt(23, 0), "sleeping");
});

test("the autopilot always proposes a valid round", () => {
  for (let h = 0; h < 24; h += 0.25) {
    for (let block = 0; block < 6; block++) {
      const p = autopilot.proposal(h, block);
      assert.ok(messages.validate({ type: "round", round: 1, ...p, screen: "" }), `hour ${h} block ${block}`);
    }
  }
});

test("every sample the scene loads is in the repo", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(require.resolve("../scene/samples/samples.js"), "utf8"), sandbox);
  const files = [...Object.values(sandbox.FM.samples.pitched).flatMap((notes) => Object.values(notes)), ...Object.values(sandbox.FM.samples.hits)];
  assert.ok(files.length > 80);
  for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, "..", "scene", "samples", f)), f);
});

test("on-air clock in AM/PM, Argentina time", () => {
  assert.equal(clock.hhmm12(new Date("2026-10-24T22:42:00Z")), "7:42 PM");
  assert.equal(clock.hhmm12(new Date("2026-10-24T03:05:00Z")), "12:05 AM");
  assert.equal(clock.hhmm12(new Date("2026-10-24T15:00:00Z")), "12:00 PM");
  assert.equal(clock.hhmm12(new Date("2026-10-24T12:09:00Z")), "9:09 AM");
});

test("weather messages", () => {
  assert.deepEqual(messages.validate({ type: "weather", temperature: 11.9, description: "nublado" }), {
    type: "weather",
    temperature: 12,
    description: "nublado",
  });
  assert.equal(messages.validate({ type: "weather", temperature: "12", description: "nublado" }), null);
  assert.equal(messages.validate({ type: "weather", temperature: 99, description: "nublado" }), null);
  assert.equal(messages.validate({ type: "weather", temperature: 12, description: "x".repeat(41) }), null);
});

test("Spanish labels for every genre and vibe", () => {
  for (const g of catalog.GENRES) assert.ok(catalog.GENRE_LABELS[g], g);
  for (const v of catalog.VIBES) assert.ok(catalog.VIBE_LABELS[v], v);
});

