const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");

const { frameMath } = loadBrowser(["frame-math.js"]).FM;
const PALETTES = { day: { name: "day" }, night: { name: "night" }, dusk: { name: "dusk" } };
const mixPalette = (from, to, k) => ({ from, to, k });
const fader = () => frameMath.paletteFader({ PALETTES, mixPalette, fadeMs: 1000 });
const smooth = (k) => k * k * (3 - 2 * k);
const plain = (v) => JSON.parse(JSON.stringify(v)); // the boxes come from the vm context's realm

test("the first frame starts already faded into its period", () => {
  const palette = fader();
  assert.deepEqual(palette("day", 5000), { from: PALETTES.day, to: PALETTES.day, k: 1 });
});

test("a new period fades in over fadeMs with a smoothstep, and k stays clamped at 1 after it", () => {
  const palette = fader();
  palette("day", 0);
  // The frame that sees the change still paints the old palette; the fade starts from it.
  const start = palette("night", 0);
  assert.deepEqual(start, { from: PALETTES.day, to: PALETTES.day, k: 1 });
  const quarter = palette("night", 250);
  assert.equal(quarter.from, start);
  assert.equal(quarter.to, PALETTES.night);
  assert.equal(quarter.k, smooth(0.25));
  assert.equal(palette("night", 500).k, 0.5);
  assert.equal(palette("night", 1000).k, 1);
  assert.equal(palette("night", 60000).k, 1);
});

test("a change mid-fade starts the next fade from wherever the last one had got to", () => {
  const palette = fader();
  palette("day", 0);
  palette("night", 0);
  const mid = palette("dusk", 500); // half way to night, and dusk is asked for
  assert.equal(mid.to, PALETTES.night);
  assert.equal(mid.k, 0.5);
  const next = palette("dusk", 750);
  assert.equal(next.from, mid);
  assert.equal(next.to, PALETTES.dusk);
  assert.equal(next.k, smooth(0.25));
});

test("the guard boxes cover Estelita and only the people standing near her", () => {
  const ppm = (y) => y / 10; // 50 px per metre at y 500
  const near = { x: 650, y: 500 }; // 50 px away, inside 2.5 m (125 px)
  const far = { x: 900, y: 400 };
  const boxes = plain(frameMath.guards([600, 500], [near, far], ppm));
  assert.deepEqual(boxes, [
    { x: 600 - 0.8 * 50, y: 500 - 1.05 * 50, w: 1.6 * 50, h: 1.15 * 50 },
    { x: 650 - 0.45 * 50, y: 500 - 1.95 * 50, w: 0.9 * 50, h: 2 * 50 },
  ]);
  assert.equal(frameMath.guards([600, 500], [], ppm).length, 1);
  // Right on the edge still counts as next to her.
  assert.equal(frameMath.guards([600, 500], [{ x: 725, y: 500 }], ppm).length, 2);
});

test("it loads on `this` when there is no self, as old browsers do", () => {
  const ctx = loadBrowser(["frame-math.js"], { self: undefined });
  assert.equal(typeof ctx.FM.frameMath.guards, "function");
});

// #430: the pill and the weather line covered the moon. The sun's and the moon's discs, as boxes the overlay keeps clear.
const beach = loadBrowser(["space.js", "beach.js"]).FM.beach;
const SUN_R = 34;
const MOON_R = 22;
const disc = ([x, y], r, margin) => ({ x: x - r - margin, y: y - r - margin, w: 2 * (r + margin), h: 2 * (r + margin) });

// Every position the sun and the moon can take: every palette pair mixed at k = 0..1.
function everySky() {
  const names = Object.keys(beach.PALETTES);
  const out = [];
  for (const a of names) for (const b of names) for (let i = 0; i <= 20; i++) out.push(beach.mixPalette(beach.PALETTES[a], beach.PALETTES[b], i / 20));
  return out;
}

test("C2 (#430): skyDiscs boxes each visible disc with its margin, and none for a hidden one", () => {
  assert.equal(typeof frameMath.skyDiscs, "function", "frameMath.skyDiscs");
  for (const P of everySky()) {
    const want = [];
    if (P.sun[2] > 0.01) want.push(disc(P.sun, SUN_R, 6));
    if (P.moon[2] > 0.01) want.push(disc(P.moon, MOON_R, 6));
    assert.deepEqual(plain(frameMath.skyDiscs(P)), want);
  }
  const night = beach.PALETTES.night;
  assert.deepEqual(plain(frameMath.skyDiscs(night, 0)), [disc(night.moon, MOON_R, 0)]);
  assert.deepEqual(plain(frameMath.skyDiscs({ light: 1 })), [], "a palette with no sun or moon");
});

// The stylesheet's boxes of what is never faded (the logo and the line under it, the top left's only lines since #435),
// sized generously: the logo "Dilo RADIO" at 9em (#578), "Música y Contenido con IA" at 0.6em for each of its 25 characters. The real boxes are measured in
// e2e/overlay.spec.ts.
test("C2 (#430): the logo and \"Música y Contenido con IA\" never overlap the sun or the moon", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "scene", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector) => {
    const out = {};
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1].split(",").map((s) => s.trim()).includes(selector)) continue;
      for (const d of m[2].split(";")) {
        const i = d.indexOf(":");
        if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
      }
    }
    return out;
  };
  const num = (v) => Number(/([\d.]+)px/.exec(v)[1]);
  const safe = num(rule(":root")["--safe"]);
  const top = (selector) => {
    const m = /calc\(var\(--safe\) \+ (\d+)px\)/.exec(rule(selector).top);
    if (m) return safe + Number(m[1]);
    return rule(selector).top === "var(--safe)" ? safe : num(rule(selector).top);
  };
  // #441: on-air sizes are the type scale's custom properties on :root.
  const font = (selector) => {
    const v = rule(selector)["font-size"];
    const scaled = /^var\((--[\w-]+)\)$/.exec(v);
    return num(scaled ? rule(":root")[scaled[1]] : v);
  };
  const LINE = "Música y Contenido con IA";
  assert.equal(LINE.length, 25);
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.ok(html.includes(`<div class="ai-note">${LINE}</div>`), "the scene's line is the one sized here");
  const boxes = {
    logo: { x: safe, y: top(".logo"), w: 9 * font(".logo"), h: 1.2 * font(".logo") },
    "Música y Contenido con IA": { x: safe, y: top(".ai-note"), w: LINE.length * 0.6 * font(".ai-note"), h: 1.2 * font(".ai-note") },
  };
  assert.equal(typeof frameMath.skyDiscs, "function", "frameMath.skyDiscs");
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const P of everySky()) {
    for (const d of plain(frameMath.skyDiscs(P))) {
      for (const [name, box] of Object.entries(boxes)) assert.ok(!overlaps(box, d), `${name} overlaps a disc at ${d.x},${d.y}`);
    }
  }
});

test("the fade is settled before any period and exactly fadeMs after a change by the clock, however few frames", () => {
  const palette = fader();
  assert.equal(typeof palette.settled, "function", "the fader says when its fade is done");
  assert.equal(palette.settled(0), true, "nothing asked yet: nothing to fade");
  palette("day", 0);
  assert.equal(palette.settled(0), true, "the first period starts already faded in");
  palette("night", 100); // the change, then no frame painted at all for a while
  assert.equal(palette.settled(100), false);
  assert.equal(palette.settled(1099), false, "one ms short of fadeMs");
  assert.equal(palette.settled(1100), true, "fadeMs after the change, with no frame in between");
  palette("dusk", 1200);
  assert.equal(palette.settled(1300), false, "a new period starts a new fade");
  palette("dusk", 2200);
  assert.equal(palette.settled(2200), true);
});

test("#558: \"auto\" fades to the moving palette it is given, and a clock jump fades from what was drawn last", () => {
  const palette = fader();
  const a = { name: "auto at 04:49" };
  const b = { name: "auto a minute later" };
  assert.deepEqual(palette("auto", 0, a), { from: a, to: a, k: 1 }, "the first frame starts on its target");
  assert.deepEqual(palette("auto", 60, b), { from: a, to: b, k: 1 }, "the same key follows its moving target");
  // A fixed time of day, then back to "auto": the fade runs from where it was to the target of the moment.
  palette("day", 100);
  const seen = palette("auto", 600, b); // the frame that sees "auto" still paints toward the day
  assert.equal(seen.to, PALETTES.day);
  const next = palette("auto", 850, b);
  assert.equal(next.from, seen);
  assert.equal(next.to, b);
  assert.equal(next.k, smooth(0.25));
  // The clock jumps under "auto": the fade restarts from the last palette drawn, toward the new hour's.
  const c = { name: "auto at 05:40" };
  palette("auto", 5000, b);
  const drawn = palette("auto", 5000, b);
  palette.restart(5000);
  assert.equal(palette.settled(5000), false, "a clock jump starts a fade");
  const mid = palette("auto", 5500, c);
  assert.equal(mid.from, drawn);
  assert.equal(mid.to, c);
  assert.equal(mid.k, 0.5);
  assert.equal(palette.settled(6000), true);
  // Nothing drawn yet: nothing to restart from.
  const fresh = fader();
  fresh.restart(0);
  assert.equal(fresh.settled(0), true);
});
