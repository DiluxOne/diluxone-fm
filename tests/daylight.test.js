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
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeContext } = require("./helpers/scene-sandbox.js");
const { mainSandbox } = require("./helpers/main-sandbox.js");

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

// The daylight's rising spot is one radius under the sea line, written in weather-model.js, which loads before the
// files that own those numbers: the copies stay equal.
test("the sun rises from one radius under the horizon the beach, the ground and the overlay's guards use", () => {
  const { beach, space, frameMath } = loadBrowser(["space.js", "beach.js", "frame-math.js"]).FM;
  assert.deepEqual([beach.HORIZON, space.HORIZON, frameMath.SUN_R], [HORIZON, HORIZON, SUN_R]);
  assert.ok(Math.abs(light(at("05:25"), SUMMER).sun[1] - (beach.HORIZON + frameMath.SUN_R)) < 1e-6);
});

// In the evening the sun fades out at x 560 while the moon comes in at x 1010: the light on the water is each one's
// own, so it moves from one to the other by opacity, never by a jump of its columns.
test("the light on the water fades from under the sun to under the moon, with no jump between minutes", () => {
  const { beach } = loadBrowser(["space.js", "beach.js"]).FM;
  // How strong the path under each body is drawn: the opacity of its strokes (1.6 px high), 0 with none.
  const paths = (h) => {
    const P = light(h, SUMMER);
    const seen = { sun: 0, moon: 0 };
    const ctx = fakeContext({
      fillRect: (x, y, w, height) => {
        if (height !== 1.6) return;
        const side = Math.abs(x - P.sun[0]) < Math.abs(x - P.moon[0]) ? "sun" : "moon";
        seen[side] = Number(/([\d.]+)\)$/.exec(ctx.fillStyle)[1]);
      },
    });
    Object.defineProperty(ctx, "fillStyle", { value: "", writable: true }); // the fake context drops what is written
    beach.draw(ctx, P, 0, 0.3, { umbrella: false });
    return seen;
  };
  let prev = paths(at("18:15"));
  assert.ok(prev.sun > 0.4 && prev.moon === 0, `the sun's alone: ${JSON.stringify(prev)}`);
  let both = 0;
  for (let m = 1; m <= 120; m++) {
    const cur = paths(at("18:15") + m / 60);
    for (const side of ["sun", "moon"]) assert.ok(Math.abs(cur[side] - prev[side]) <= 0.05, `${side} at minute ${m}: ${prev[side]} → ${cur[side]}`);
    if (cur.sun > 0 && cur.moon > 0) both++;
    prev = cur;
  }
  assert.ok(both > 0, "both show while one gives way to the other");
  assert.ok(prev.sun === 0 && prev.moon > 0.2, `the moon's alone: ${JSON.stringify(prev)}`);
});

// scene/main.js in its sandbox with the real daylight: the sandbox stubs the palettes, their mix and the clock, so
// this gives it the real palettes, a clock the dev center moves and an `adjust` that mixes what the fader hands over.
function daylightScene(mode = "development") {
  const s = mainSandbox();
  const c = { hour: 12 };
  s.FM.clock.argentinaHour = () => c.hour;
  s.FM.clock.setFake = (o) => {
    if (o && typeof o.hour === "number") c.hour = o.hour;
  };
  s.FM.beach.HORIZON = HORIZON;
  Object.assign(s.PALETTES, model.PALETTES);
  Object.assign(s.FM.skyWeather.sun(), SUMMER);
  s.FM.weatherModel.daylightAt = model.daylightAt;
  const mixed = (P) => (P.from ? model.mixPalette(mixed(P.from), mixed(P.to), P.k) : P);
  s.FM.skyWeather.adjust = mixed;
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode });
  // A round, so the scene is the controller's and the autopilot leaves the time of day alone.
  s.link.onMessage({ type: "round", round: 1, scene: { waves: 0.4, estelita: "sitting", time_of_day: "auto" }, music: { genre: "cumbia", vibe: "upbeat", bpm: 96 } });
  const dev = (command, fields) => s.link.onMessage({ type: "dev", command, ...fields });
  return {
    s, c, dev,
    drawn: () => s.named("beach.draw").at(-1)[1],
    fade() {
      s.time.now += 13_000; // past the 12 s fade
      s.time.perf += 13_000;
      s.frames(10);
    },
  };
}

test("on \"auto\" the scene draws the daylight of the moment every frame, and a fixed time of day its own palette", () => {
  const { s, c, dev, drawn, fade } = daylightScene();
  for (const hour of ["05:26", "05:35", "06:30", "19:00", "23:00"]) {
    c.hour = at(hour); // the real clock moves on its own: no command, no fade
    s.frames(2);
    assert.deepEqual(drawn(), light(at(hour), SUMMER), hour);
  }
  dev("scene", { time_of_day: "day" });
  fade();
  assert.deepEqual(drawn(), model.PALETTES.day);
});

// The same flow as e2e/lab-time-music.spec.ts without a browser: the dev center's fake clock set to the minute, and
// what the scene draws once the fade is done.
test("C5: with the sunrise at 05:25 the fake clock at 04:49 shows no sun, and at 05:40 the sun over the sea", () => {
  const { s, dev, drawn, fade } = daylightScene();
  s.frames(10);
  const sunAt = (hhmm) => {
    dev("clock", { hour: at(hhmm), speed: 1 });
    assert.equal(s.stage.paletteSettled, "false", `the jump to ${hhmm} fades`);
    fade();
    assert.equal(s.stage.paletteSettled, "true", `the fade to ${hhmm} is done`);
    return drawn().sun;
  };
  assert.equal(sunAt("04:49")[2], 0, "no sun 36 minutes before the sunrise");
  assert.equal(s.stage.sunShown, "false");
  const [x, y, opacity] = sunAt("05:40");
  assert.equal(s.stage.sunShown, "true", "the sun is up 15 minutes after the sunrise");
  assert.equal(opacity, 1);
  assert.ok(x > 640, `over the sea (the coast faces east): x ${x}`);
  assert.ok(y - SUN_R < HORIZON, `its top above the sea line: y ${y}`);
});

test("a clock command restarts the fade only when it moves the light of \"auto\"", () => {
  const { s, dev, fade } = daylightScene();
  const settled = () => s.stage.paletteSettled;
  s.frames(20);
  assert.equal(settled(), "true");
  dev("clock", { hour: null, speed: 10 });
  assert.equal(settled(), "true", "only the speed changed: the light is the same");
  dev("scene", { time_of_day: "day" });
  fade();
  dev("clock", { hour: 2, speed: 1 });
  assert.equal(settled(), "true", "a fixed time of day draws its own palette whatever the clock");
  dev("scene", { time_of_day: "auto" });
  assert.equal(settled(), "false", "back to \"auto\" at night fades");
  fade();
  assert.equal(settled(), "true");
  dev("clock", { hour: 13, speed: 1 });
  assert.equal(settled(), "false", "a new hour under \"auto\" fades");
});

test("data-sun-shown says whether the drawn sun is over the sea line, in development only", () => {
  const { s } = daylightScene();
  const shown = (sun) => {
    s.FM.weatherModel.daylightAt = () => ({ ...model.PALETTES.dawn, sun });
    s.frames(20);
    return s.stage.sunShown;
  };
  assert.equal(shown([930, 326, 0]), "false", "before the sunrise");
  assert.equal(shown([930, 320, 1]), "true", "its top 6 px above the line");
  assert.equal(shown([930, 330, 1]), "false", "all under the sea");
  assert.equal(shown([700, 150, 1]), "true");
  const production = daylightScene("production").s;
  production.frames(20);
  assert.equal("sunShown" in production.stage, false, "production writes nothing");
});
