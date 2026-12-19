// #558: the light of "auto" follows the real sun of Mar de Ajó continuously (scene/weather-model.js daylightAt):
// no sun before the real sunrise, a disc that comes out of the sea and climbs, and no jump between minutes.
const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../scene/weather-model.js");

const at = (hhmm) => model.hours(hhmm);
function light(h, sun) {
  assert.equal(typeof model.daylightAt, "function", "weather-model exports daylightAt");
  return model.daylightAt(h, sun);
}

const SUMMER = { sunrise: "05:25", sunset: "20:15" };

test("C1: no sun before the real sunrise, and 36 minutes before it the light is still nearer the night's", () => {
  const early = light(at("04:49"), SUMMER);
  const late = light(at("05:20"), SUMMER);
  assert.equal(early.sun[2], 0, "no disc at 04:49");
  assert.equal(late.sun[2], 0, "no disc at 05:20");
  const { night, dawn } = model.PALETTES;
  assert.ok(Math.abs(early.light - night.light) < Math.abs(early.light - dawn.light), `light ${early.light}`);
  // Deep night two hours before, the stars out and the moon up.
  const deep = light(at("03:00"), SUMMER);
  assert.equal(deep.light, night.light);
  assert.equal(deep.stars, night.stars);
  assert.equal(deep.sun[2], 0);
});

const HORIZON = 292;
const SUN_R = 34;

test("C2: from the sunrise the disc comes out of the sea, cut by the horizon, and climbs", () => {
  const [x1, y1, a1] = light(at("05:26"), SUMMER).sun;
  const [, y2, a2] = light(at("05:35"), SUMMER).sun;
  const [x3, y3, a3] = light(at("06:30"), SUMMER).sun;
  assert.ok(a1 > 0 && a2 > 0 && a3 > 0, `visible: ${a1} ${a2} ${a3}`);
  assert.ok(y1 - SUN_R < HORIZON && y1 + SUN_R > HORIZON, `cut by the horizon at 05:26: centre ${y1}`);
  assert.ok(y2 < y1 && y3 < y2, `higher each time: ${y1} ${y2} ${y3}`);
  assert.ok(y3 + SUN_R < HORIZON, "clear of the sea by 06:30");
  assert.ok(x1 > 640 && x3 <= x1, "over the sea, moving toward its day position");
  assert.equal(a3, 1);
});

test("C2: the beach draws the sun's disc and halo only above the horizon", () => {
  const { loadBrowser } = require("./helpers/browser-module.js");
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const { beach } = loadBrowser(["space.js", "beach.js"]).FM;
  const rects = [];
  let clipped = false;
  let sunArcClipped = null;
  const ctx = fakeContext({
    rect: (x, y, w, h) => rects.push([x, y, w, h]),
    clip: () => (clipped = rects.some(([, y, , h]) => y <= 0 && y + h <= HORIZON + 0.5 && y + h >= HORIZON - 0.5)),
    restore: () => (clipped = false),
    arc: (x, y, r) => {
      if (r === SUN_R) sunArcClipped = clipped;
    },
  });
  beach.draw(ctx, light(at("05:26"), SUMMER), 0, 0.3, { umbrella: false });
  assert.equal(sunArcClipped, true, "the sun's disc is drawn clipped to the sky");
});

// C3's "small fixed step" per minute: light 0.02, a colour channel 10/255, the stars and the moon's opacity 0.05, the
// sun's x and y 6 px, the sun's opacity 0.2 (its 5-minute show at the sunrise, still almost all under the sea).
const STEP = { light: 0.02, channel: 10, stars: 0.05, moon: 0.05, xy: 6, sun: 0.2 + 1e-9 };
const rgb = (hex) => [16, 8, 0].map((s) => (parseInt(hex.slice(1), 16) >> s) & 255);
function assertSmoothDay(sun, label) {
  const minutes = 24 * 60;
  let prev = light(0, sun);
  let sawSun = false;
  for (let i = 1; i <= minutes; i++) {
    const cur = light((i % minutes) / 60, sun);
    const where = `${label} at minute ${i}`;
    for (const key of Object.keys(cur)) {
      const a = prev[key];
      const b = cur[key];
      if (typeof b === "string") {
        const [x, y] = [rgb(a), rgb(b)];
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(x[c] - y[c]) <= STEP.channel, `${where}: ${key} ${a} → ${b}`);
      } else if (Array.isArray(b)) {
        assert.ok(Math.abs(a[0] - b[0]) <= STEP.xy && Math.abs(a[1] - b[1]) <= STEP.xy, `${where}: ${key} moves ${a} → ${b}`);
        const max = key === "sun" ? STEP.sun : STEP.moon;
        assert.ok(Math.abs(a[2] - b[2]) <= max, `${where}: ${key} opacity ${a[2]} → ${b[2]}`);
      } else {
        const max = key === "light" ? STEP.light : STEP.stars;
        assert.ok(Math.abs(a - b) <= max, `${where}: ${key} ${a} → ${b}`);
      }
    }
    if (cur.sun[2] > 0) sawSun = true;
    prev = cur;
  }
  assert.ok(sawSun, `${label}: the sun shows during the day`);
}

test("C3: a summer and a winter day, minute by minute, never jump", () => {
  assertSmoothDay(SUMMER, "summer");
  assertSmoothDay({ sunrise: "07:55", sunset: "17:55" }, "winter");
  // Night on both sides of midnight; the day at noon; no sun after the sunset.
  assert.equal(light(0, SUMMER).light, model.PALETTES.night.light);
  assert.equal(light(23.99, SUMMER).light, model.PALETTES.night.light);
  assert.equal(light(13, SUMMER).light, model.PALETTES.day.light);
  assert.equal(light(at("20:15"), SUMMER).sun[2], 0);
});

test("C4: with no weather reading yet the light uses the default sunrise and sunset, and meets C1 to C3", () => {
  const DEFAULT = { sunrise: "06:30", sunset: "19:30" };
  for (const none of [undefined, null, {}]) {
    for (let i = 0; i < 24 * 4; i++) assert.deepEqual(light(i / 4, none), light(i / 4, DEFAULT), `${JSON.stringify(none)} at ${i / 4} h`);
  }
  // C1: 36 and 5 minutes before the default sunrise, no sun, and the light nearer the night's.
  const early = light(at("05:54"), null);
  assert.equal(early.sun[2], 0);
  assert.equal(light(at("06:25"), null).sun[2], 0);
  const { night, dawn } = model.PALETTES;
  assert.ok(Math.abs(early.light - night.light) < Math.abs(early.light - dawn.light), `light ${early.light}`);
  // C2: out of the sea a minute after the sunrise, then higher.
  const [, y1, a1] = light(at("06:31"), null).sun;
  const [, y2] = light(at("06:40"), null).sun;
  const [, y3] = light(at("07:35"), null).sun;
  assert.ok(a1 > 0 && y1 - SUN_R < HORIZON && y1 + SUN_R > HORIZON, `cut by the horizon: ${y1}`);
  assert.ok(y2 < y1 && y3 < y2);
  // C3: the whole default day in small steps.
  assertSmoothDay(null, "no reading");
});
