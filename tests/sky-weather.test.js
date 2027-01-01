// The weather drawn on the beach (scene/sky-weather.js and the weather parts of scene/beach.js): a covered sky
// is grey and hides the sun, a storm is dark, fog is one smooth veil with no hard line, and the rain pool,
// lightning and the read-only view behave.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadWeatherScene, paintContext, parseColor, saturation, lightness } = require("./helpers/weather-scene.js");

const PRESETS = require("../scene/weather-model.js").PRESETS;
const plain = (v) => JSON.parse(JSON.stringify(v)); // what is drawn comes from the vm context's realm
const reading = (name, extra) => ({ type: "weather", ...PRESETS[name], ...extra });

// A fresh scene with a reading, eased for `seconds` (in 50 ms frames from t0 ms).
function scene(message, seconds = 30, t0 = 0) {
  const FM = loadWeatherScene();
  if (message) FM.skyWeather.set(message);
  let t = t0;
  for (let i = 0; i < seconds * 20; i++) FM.skyWeather.update(0.05, (t += 50));
  return { FM, t };
}
// What the sky looks like at a period: the adjusted palette and everything beach.draw paints.
function paint(FM, period = "day", t = 1000) {
  const P = FM.skyWeather.adjust(FM.beach.PALETTES[period]);
  const ctx = paintContext();
  FM.beach.draw(ctx, P, t, 0.5);
  FM.skyWeather.drawBack(ctx, t, P);
  FM.skyWeather.drawFront(ctx, t, P);
  return { P, ops: ctx.ops };
}
const filledWith = (ops, color) => ops.filter((o) => (o.op === "fill" || o.op === "fillRect") && o.fillStyle === color && o.alpha > 0.01);
const sunDisk = (ops) => filledWith(ops, "#fff4d0").filter((o) => o.path.some((p) => p.kind === "arc" && p.r === 34));
const moonDisk = (ops) => filledWith(ops, "#eef1f8").filter((o) => o.path.some((p) => p.kind === "arc" && p.r === 22));
// The sun's glow (a radial gradient centred on the sun; the pier's lamps have their own).
const halos = (ops, [x, y] = [560, 96]) => ops.filter((o) => o.op === "fillRect" && o.fillStyle && o.fillStyle.kind === "radial" && o.fillStyle.coords[0] === x && o.fillStyle.coords[1] === y && o.fillStyle.stops[0].color.a > 0.01);

test("a clear day keeps its blue sky and its sun; dry weather leaves the palette untouched", () => {
  const { FM } = scene(reading("dia_soleado"));
  const { P, ops } = paint(FM);
  assert.equal(P, FM.beach.PALETTES.day, "no veil, no wetness, no fog: the palette is returned as is");
  assert.ok(saturation(P.skyTop) > 0.4, "blue sky");
  assert.equal(sunDisk(ops).length, 1, "the sun is drawn");
});

test("rain: a grey overcast sky, no sun, darker and duller sea and sand", () => {
  const { FM } = scene(reading("llovizna"));
  const clear = FM.beach.PALETTES.day;
  const { P, ops } = paint(FM);
  assert.ok(saturation(P.skyTop) < 0.15, `grey sky, saturation ${saturation(P.skyTop).toFixed(2)}`);
  assert.ok(saturation(P.skyBottom) < 0.15);
  assert.equal(sunDisk(ops).length, 0, "no sun disk in the rain");
  assert.equal(halos(ops).length, 0, "not even a glow");
  assert.ok(saturation(P.sea) < saturation(clear.sea), "duller sea");
  assert.ok(lightness(P.sand) < lightness(clear.sand), "darker sand");
  assert.ok(P.light < clear.light, "less light");
});

test("a storm at noon is dark slate, darker than drizzle, with a low heavy shelf of cloud", () => {
  const storm = paint(scene(reading("tormenta")).FM);
  const drizzle = paint(scene(reading("llovizna")).FM);
  assert.ok(saturation(storm.P.skyTop) < 0.15);
  assert.ok(lightness(storm.P.skyTop) < 0.4, `dark sky at noon, lightness ${lightness(storm.P.skyTop).toFixed(2)}`);
  assert.ok(lightness(storm.P.skyTop) < lightness(drizzle.P.skyTop) - 0.1, "darker than drizzle");
  assert.ok(storm.P.light < 0.6, "the beach goes dim");
  // The shelf: big dark lumps just above the horizon.
  const shelf = storm.ops.filter((o) => o.op === "fill" && o.path.some((p) => p.kind === "ellipse" && p.y > 200 && p.y < 260 && p.rx >= 120));
  assert.ok(shelf.length >= 5, "low clouds over the sea");
  assert.equal(drizzle.ops.filter((o) => o.op === "fill" && o.path.some((p) => p.kind === "ellipse" && p.y > 200 && p.y < 260 && p.rx >= 120 && p.ry > p.rx * 0.3)).length, 0, "no shelf without a storm");
});

test("broken cloud shows the sun; a thin overcast leaves only a diffuse glow; overcast hides sun and moon", () => {
  const broken = paint(scene(reading("dia_soleado", { cloud: 45 })).FM);
  assert.equal(sunDisk(broken.ops).length, 1, "the sun between the clouds");
  const thin = paint(scene(reading("dia_soleado", { cloud: 75 })).FM);
  assert.ok(halos(thin.ops).length >= 1, "a glow");
  assert.equal(sunDisk(thin.ops).length, 0, "the disk goes first");
  const overcast = paint(scene(reading("nublado")).FM);
  assert.equal(sunDisk(overcast.ops).length, 0);
  assert.equal(halos(overcast.ops).length, 0);
  const night = paint(scene(reading("nublado")).FM, "night");
  assert.equal(moonDisk(night.ops).length, 0, "no moon behind the clouds");
  const clearNight = paint(scene(reading("noche_luna_llena")).FM, "night");
  assert.equal(moonDisk(clearNight.ops).length, 1, "the moon on a clear night");
});

// #690: the night moon sits 20 px lower, clear of the three rows at the top right. Its glow is drawn round the same place,
// so it goes down with it; its path of light on the sea takes only its x and starts at the horizon, so it stays under it.
test("#690: the moon keeps one place from the night to the dawn, its glow goes with it and its light on the sea stays under it", () => {
  const { FM } = scene(reading("noche_luna_llena"));
  for (const name of ["night", "blue", "dawn"]) assert.deepEqual(plain(FM.weatherModel.PALETTES[name].moon.slice(0, 2)), [990, 138], name);
  const { P, ops } = paint(FM, "night");
  const [mx, my] = P.moon;
  assert.deepEqual(plain(moonDisk(ops)[0].path.find((p) => p.r === 22)), { kind: "arc", x: mx, y: my, r: 22 });
  const glow = ops.filter((o) => o.op === "fillRect" && o.fillStyle && o.fillStyle.kind === "radial" && o.rect[2] === 220);
  assert.equal(glow.length, 1, "one glow");
  assert.deepEqual(plain(glow[0].rect), [mx - 110, my - 110, 220, 220], "the glow round the disc");
  const path = ops.filter((o) => o.op === "fillRect" && o.rect[1] > FM.beach.HORIZON && o.rect[3] === 1.6);
  assert.ok(path.length > 10, "the path of light on the sea");
  for (const o of path) assert.ok(Math.abs(o.rect[0] + o.rect[2] / 2 - mx) < 110, `light at x ${o.rect[0]}, far from under the moon`);
});

test("stars hide behind clouds", () => {
  const stars = (ops) => ops.filter((o) => o.op === "fillRect" && o.fillStyle === "#ffffff" && o.alpha > 0.01).length;
  const clear = paint(scene(reading("noche_luna_llena")).FM, "night");
  const cloudy = paint(scene(reading("nublado")).FM, "night");
  assert.ok(stars(clear.ops) > 50);
  assert.equal(stars(cloudy.ops), 0);
});

test("fog is one smooth veil over the whole scene: no hard line, the horizon gone, the near sand clear", () => {
  const { FM } = scene(reading("niebla"));
  const { P, ops } = paint(FM);
  const veils = ops.filter((o) => o.op === "fillRect" && o.fillStyle && o.fillStyle.kind === "linear");
  const whole = veils.find((o) => o.rect[1] === 0 && o.rect[3] === FM.beach.H);
  assert.ok(whole, "the veil covers the whole height");
  const [, y0, , y1] = whole.fillStyle.coords;
  const stops = whole.fillStyle.stops.map((s) => ({ y: y0 + s.at * (y1 - y0), a: s.color.a }));
  // Opacity changes by less than 1% per pixel anywhere: a hard line would be a big jump over a few pixels.
  for (let i = 1; i < stops.length; i++) {
    const slope = Math.abs(stops[i].a - stops[i - 1].a) / Math.max(1, stops[i].y - stops[i - 1].y);
    assert.ok(slope < 0.01, `soft between y=${stops[i - 1].y} and y=${stops[i].y} (slope ${slope.toFixed(4)})`);
  }
  const at = (y) => stops.reduce((best, s) => (Math.abs(s.y - y) < Math.abs(best.y - y) ? s : best)).a;
  assert.ok(at(FM.beach.HORIZON) > 0.9, "the horizon is gone");
  assert.ok(at(0) > 0.7, "the sky is washed out");
  assert.ok(at(FM.beach.H) < 0.1, "the near sand stays clear");
  // The front pass fades far figures and starts and ends fully transparent: no edges of its own.
  const front = veils.find((o) => o.fillStyle.coords[1] === FM.beach.HORIZON - 140);
  assert.ok(front);
  assert.equal(front.fillStyle.stops[0].color.a, 0);
  assert.equal(front.fillStyle.stops.at(-1).color.a, 0);
  // Clouds are washed away with the sky, and the sky is white-grey.
  assert.ok(saturation(P.skyTop) < 0.12 && lightness(P.skyTop) > 0.6, "white-grey sky");
  const clouds = ops.filter((o) => o.op === "fill" && typeof o.fillStyle === "string" && o.fillStyle.startsWith("rgba") && o.path.some((p) => p.kind === "ellipse" && p.y < 240));
  for (const c of clouds) assert.ok(parseColor(c.fillStyle).a < 0.2, "no sharp clouds on top of fog");
});

test("rain falls from a bounded pool, splashes, wets the sand with puddles, and dries slowly", () => {
  const { FM, t } = scene(reading("tormenta"), 60);
  const wet = FM.weather.current().wetness;
  assert.ok(wet > 0.6, "wet after a minute of rain");
  const ctx = paintContext();
  const P = FM.skyWeather.adjust(FM.beach.PALETTES.day);
  FM.skyWeather.drawFront(ctx, t, P);
  const streaks = ctx.ops.find((o) => o.op === "stroke" && o.path.length > 100);
  assert.ok(streaks, "rain streaks");
  assert.ok(streaks.path.length <= 2 * 320, "never more drops than the pool");
  assert.ok(ctx.ops.some((o) => o.op === "stroke" && o.path.some((p) => p.kind === "curve")), "splashes");
  const back = paintContext();
  FM.skyWeather.drawBack(back, t, P);
  assert.ok(back.ops.filter((o) => o.op === "fill" && o.path.some((p) => p.kind === "ellipse")).length >= 5, "puddles");
  assert.ok(lightness(P.sand) < lightness(FM.beach.PALETTES.day.sand) - 0.1, "dark wet sand");
  FM.skyWeather.set(reading("dia_soleado"));
  for (let i = 0; i < 20 * 180; i++) FM.skyWeather.update(0.05, t + i * 50);
  const after = FM.weather.current();
  assert.ok(after.precipitation < 0.01, "the rain stops");
  assert.ok(after.wetness > 0.3 && after.wetness < wet, "the sand dries slowly");
});

test("a lean frame (the frame budget) draws half the rain and no splashes; the rain never vanishes", () => {
  const { FM, t } = scene(reading("tormenta"), 60);
  const P = FM.skyWeather.adjust(FM.beach.PALETTES.day);
  const full = paintContext();
  FM.skyWeather.drawFront(full, t, P);
  const lean = paintContext();
  FM.skyWeather.drawFront(lean, t, P, { lean: true });
  const streaks = (ctx) => ctx.ops.find((o) => o.op === "stroke" && o.path.length > 100);
  assert.ok(streaks(lean), "rain streaks still");
  assert.ok(Math.abs(streaks(lean).path.length - streaks(full).path.length / 2) <= 2, "half the drops");
  assert.ok(!lean.ops.some((o) => o.op === "stroke" && o.path.some((p) => p.kind === "curve")), "no splashes");
});

test("snow falls as short flakes", () => {
  const { FM, t } = scene(reading("nublado", { description: "nieve", code: 73, precipitation: { rain: 0, showers: 0, snow: 2 } }));
  assert.ok(FM.weather.current().snow > 0.3);
  const ctx = paintContext();
  FM.skyWeather.drawFront(ctx, t, FM.skyWeather.adjust(FM.beach.PALETTES.day));
  const flakes = ctx.ops.find((o) => o.op === "stroke" && o.path.length > 20);
  assert.ok(flakes);
  assert.ok(Math.abs(flakes.path[1].y - flakes.path[0].y) <= 2, "flakes, not streaks");
});

test("a storm throws lightning with a flash and calls the thunder listeners a few seconds later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { FM, t: now } = scene(reading("tormenta"), 30, 100_000);
  const heard = [];
  FM.weather.onThunder((e) => heard.push(e.strength));
  let flashed = false;
  let at = now;
  for (let i = 0; i < 20 * 25 && !flashed; i++) {
    FM.skyWeather.update(0.05, (at += 50));
    const ctx = paintContext();
    const P = FM.skyWeather.adjust(FM.beach.PALETTES.day);
    FM.skyWeather.drawBack(ctx, at + 10, P);
    FM.skyWeather.drawFront(ctx, at + 10, P);
    flashed = ctx.ops.some((o) => o.op === "stroke" && String(o.strokeStyle).startsWith("rgba(235,240,255")) && ctx.ops.some((o) => o.op === "fillRect" && String(o.fillStyle).startsWith("rgba(230,236,255"));
  }
  assert.ok(flashed, "a bolt and a flash within 20 s");
  t.mock.timers.tick(4100);
  assert.ok(heard.length >= 1 && heard.every((s) => s >= 0.6 && s <= 1), "thunder after the flash");
});

test("a dev-center simulation shows within a second or two; a real reading eases slowly", () => {
  const forced = scene(reading("niebla", { forced: true }), 2).FM.weather.current();
  const real = scene(reading("niebla"), 2).FM.weather.current();
  assert.ok(forced.fog > 0.7, `forced fog after 2 s: ${forced.fog.toFixed(2)}`);
  assert.ok(real.fog < 0.4, `real fog after 2 s: ${real.fog.toFixed(2)}`);
  assert.equal(forced.forced, true);
});

test("FM.weather.current() describes the weather for the other layers", () => {
  const before = loadWeatherScene();
  assert.equal(before.weather.current().temperature, null);
  assert.equal(before.weather.current().description, null);
  assert.equal(before.skyWeather.reading(), null);
  const { FM } = scene(reading("viento_fuerte", { sunrise: "05:49", sunset: "19:12", moon: 0.25 }));
  const w = FM.weather.current();
  assert.equal(w.temperature, 15);
  assert.equal(w.description, "parcialmente nublado");
  assert.ok(Math.abs(w.windKmh - 48) < 1);
  assert.ok(w.windX < 0, "a south-west wind drifts left on screen");
  assert.equal(w.storm, false);
  assert.equal(w.forced, false);
  assert.deepEqual(FM.skyWeather.sun(), { sunrise: "05:49", sunset: "19:12" });
  assert.equal(FM.skyWeather.reading().description, "parcialmente nublado");
  // A reading without sunrise keeps the last one.
  FM.skyWeather.set(reading("nublado"));
  assert.deepEqual(FM.skyWeather.sun(), { sunrise: "05:49", sunset: "19:12" });
});

test("beach.setWeather ignores an empty update and the moon shows its phase", () => {
  const FM = loadWeatherScene();
  FM.beach.setWeather(null);
  FM.beach.setWeather({ cloud: 0, wind: 0.1, windX: 0, moon: 0.25 });
  const ctx = paintContext();
  FM.beach.draw(ctx, FM.beach.PALETTES.night, 1000, 0.5);
  assert.equal(moonDisk(ctx.ops).length, 1);
  // A first-quarter moon: a sky-coloured disk slid over half of it.
  assert.ok(ctx.ops.some((o) => o.op === "fill" && o.fillStyle === FM.beach.PALETTES.night.skyTop && o.path.some((p) => p.kind === "arc" && p.r > 22)));
  const full = paintContext();
  FM.beach.setWeather({ cloud: 0, wind: 0.1, windX: 0, moon: 0.5 });
  FM.beach.draw(full, FM.beach.PALETTES.night, 1000, 0.5);
  assert.ok(!full.ops.some((o) => o.op === "fill" && o.fillStyle === FM.beach.PALETTES.night.skyTop && o.path.some((p) => p.kind === "arc" && p.r > 22)), "a full moon has no shadow");
});

test("settled() is false while the eased values are far from a new forced reading, and true once they arrive, whatever the frame sizes", () => {
  for (const dt of [0.016, 0.1]) {
    const { FM } = scene(reading("dia_soleado"), 60);
    assert.equal(typeof FM.skyWeather.settled, "function", "the weather says when its easing is done");
    assert.equal(FM.skyWeather.settled(), true, "eased all the way to a clear day");
    FM.skyWeather.set(reading("tormenta", { forced: true }));
    assert.equal(FM.skyWeather.settled(), false, "a storm is far from a clear day");
    let t = 0;
    let frames = 0;
    while (!FM.skyWeather.settled() && frames < 10000) {
      FM.skyWeather.update(dt, (t += dt * 1000));
      frames++;
    }
    assert.ok(frames > 1 && frames < 10000, `settled after ${frames} frames of ${dt} s`);
    const now = FM.weather.current();
    assert.ok(now.storm, "the storm has arrived");
    assert.ok(now.precipitation > 0.5, `rain ${now.precipitation}`);
  }
});
