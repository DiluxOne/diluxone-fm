// Catches on the pier (#576): about one every 10 to 25 minutes for the whole pier, each told in the beach log
// with its one fixed line, which the controller and the public feed's schema accept.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const activity = require("../scene/activity.js");
const grouping = require("../scene/group-log.js");

const STEP = 200;
const MIN = 60_000;
const CLEAR = { precipitation: 0, drizzle: false, snow: 0, storm: false, cloud: 0.1, fog: 0, wind: 0.15, windKmh: 9, windX: 0, gust: 0.12, wetness: 0, temperature: 18, description: "despejado" };
const LINE = "Hay pique en el muelle";
const dog = { x: 900, y: 640, asleep: false, speed: 0 };

// A night on the beach, recording what the beach reports and when.
function night(seed, hours) {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js", "life.js"], { random: seeded(seed) });
  const events = [];
  let now = 0;
  FM.activity = { emit: (e) => events.push({ ...e, at: now }) };
  const glances = [];
  FM.estelita.glance = (look, ms) => glances.push({ at: now, look, ms });
  assert.ok(FM.pier.fishermen, "the pier keeps a list of the people fishing");
  FM.pier.fishermen.clear();
  const life = FM.life.create({ random: seeded(seed + 1) });
  const env = { period: "night", hour: 0, waves: 0.4, light: 0.1, weather: CLEAR };
  const states = [];
  for (now = 0; now <= hours * 60 * MIN; now += STEP) {
    life.update(STEP / 1000, now, env, dog);
    if (events.length && events[events.length - 1].kind === "catch" && events[events.length - 1].at === now) states.push(FM.pier.fishermen.states());
  }
  return { FM, life, events, states, glances };
}

test("C4: through a 6-hour night the catches come every 10 to 25 minutes, each told as \"Hay pique en el muelle\"", () => {
  for (const seed of [2, 8]) {
    const { FM, events, states, glances } = night(seed, 6);
    const catches = events.filter((e) => e.kind === "catch");
    assert.ok(catches.length >= 14 && catches.length <= 36, `seed ${seed}: ${catches.length} catches in 6 hours`);
    assert.ok(catches[0].at <= 25 * MIN, "the first comes within 25 minutes");
    for (let i = 1; i < catches.length; i++) {
      const gap = (catches[i].at - catches[i - 1].at) / MIN;
      assert.ok(gap >= 10 && gap <= 25, `seed ${seed}: ${gap.toFixed(2)} minutes between catches`);
    }
    for (const c of catches) {
      assert.deepEqual(Object.keys(c).sort(), ["at", "kind"], "the report carries the kind alone");
      assert.equal(activity.describe(c), LINE);
      assert.equal(activity.beachLine(c), LINE);
    }
    // Each catch is someone's: the rod bends and the fish goes into their bucket.
    for (const st of states) assert.equal(st.filter((s) => s.state === "catch").length, 1, "one person lands it");
    // Estelita looks toward the pier (up and to the left) right away on each catch, and now and then besides.
    for (const c of catches) assert.ok(glances.some((g) => g.at === c.at && g.look < -Math.PI / 2), "she glances at the pier on a catch");
    assert.ok(glances.length > catches.length * 2, "and now and then while they fish");
    assert.ok(FM.pier.fishermen.states().reduce((n, s) => n + s.caught, 0) >= 1, "fish in the buckets");
  }
});

test("C4: the line is the beach log's, accepted by the controller's check and the public feed's schema, and a burst folds apart from arrivals", () => {
  assert.ok(activity.BEACH_KINDS.includes("catch"));
  assert.equal(activity.isBeachLine("catch", LINE), true);
  assert.equal(activity.isBeachLine("catch", "Llega un pescador al muelle"), false);
  assert.equal(activity.isBeachLine("catch", grouping.SUMMARIES.catch), true);
  assert.equal(grouping.SUMMARIES.catch, "Hubo varios piques en el muelle");
  for (const file of ["schema/public-feed.schema.json", "site/public-feed.schema.json"]) {
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
    assert.ok(schema.$defs.beachKind.enum.includes("catch"), `${file}: beachKind`);
    assert.ok(schema.$defs.beachText.enum.includes(LINE), `${file}: beachText`);
    assert.ok(schema.$defs.beachText.enum.includes(grouping.SUMMARIES.catch), `${file}: the burst's summary`);
  }
  const groups = grouping.groupLog([
    { at: 1, kind: "fisherman", text: "Llega un pescador al muelle" },
    { at: 2, kind: "catch", text: LINE },
    { at: 3, kind: "catch", text: LINE },
  ]);
  assert.deepEqual(groups.map((g) => [g.kind, g.count]), [["catch", 2], ["fisherman", 1]]);
});

test("C4: a catch draws a bent rod and a fish on the line; nobody fishing means no catch", () => {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js"]);
  const F = FM.pier.fishermen;
  assert.ok(F, "the pier keeps a list of the people fishing");
  F.clear();
  assert.equal(F.catchFish(0), false, "an empty pier lands nothing");
  const human = { look: { H: 1.75 / FM.estelita.UNIT_M }, hand: null, step() {}, room: () => Infinity, draw() {} };
  F.place(0, human, seeded(3));
  assert.equal(F.catchFish(10, seeded(1)), true);
  assert.equal(F.states()[0].state, "catch");
  let quads = 0;
  let ellipses = 0;
  const ctx = fakeContext({ quadraticCurveTo: () => quads++, ellipse: () => ellipses++ });
  F.update(1 / 30, 4000);
  FM.pier.draw(ctx, { ...FM.beach.PALETTES.day }, 4000, 0.5);
  assert.ok(quads >= 2, "the rod bows and the line runs to the fish");
  assert.ok(ellipses >= 1, "the fish on the hook");
  for (let t = 4000; t < 9000; t += 1000 / 30) F.update(1 / 30, t);
  assert.equal(F.states()[0].caught, 1, "into the bucket");
  assert.equal(F.states()[0].state, "cast", "and the line goes back in the water");
});
