// The frame loop's pure arithmetic (scene/main.js): the palette fade between periods of the day and the screen
// boxes the overlay must not cover (Estelita and her neighbours, the sun and the moon). No DOM, no clock: everything comes in as arguments.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // A palette that fades into each new period over fadeMs (smoothstep), from wherever the last fade had got to.
  // The first call starts already faded in. Returns palette(name, now).
  function paletteFader({ PALETTES, mixPalette, fadeMs }) {
    const f = { from: null, to: null, start: 0 };
    function palette(name, now) {
      if (!f.to) {
        f.to = name;
        f.from = PALETTES[name];
        f.start = now - fadeMs;
      }
      const k = Math.min(1, (now - f.start) / fadeMs);
      const current = mixPalette(f.from, PALETTES[f.to], k * k * (3 - 2 * k));
      if (name !== f.to) {
        f.from = current;
        f.to = name;
        f.start = now;
      }
      return current;
    }
    // Whether the current period's fade is done at `now`: timed by the clock, so it ends at fadeMs however few frames
    // were painted. True before any period too (development mirrors it on the stage for the E2E tests, #454).
    palette.settled = (now) => !f.to || now - f.start >= fadeMs;
    return palette;
  }

  // Screen boxes the overlay must not cover: Estelita at `position`, and anyone standing right next to her.
  // `ppm(y)` is the pixels per metre at that height on screen (FM.space.ppm).
  function guards(position, obstacles, ppm) {
    const [x, y] = position;
    const p = ppm(y);
    const boxes = [{ x: x - 0.8 * p, y: y - 1.05 * p, w: 1.6 * p, h: 1.15 * p }];
    for (const o of obstacles) {
      if (Math.hypot(o.x - x, o.y - y) > 2.5 * p) continue;
      const q = ppm(o.y);
      boxes.push({ x: o.x - 0.45 * q, y: o.y - 1.95 * q, w: 0.9 * q, h: 2 * q });
    }
    return boxes;
  }

  // The sun's and the moon's discs as screen boxes (#430): the pill and the weather line fade out while they would cover
  // one. Radii as scene/beach.js draws them, plus `margin`. The visibility is the palette's, not the cloud veil's, so a
  // moon behind thin cloud is still kept clear. A palette with no sun or moon has no discs.
  const SUN_R = 34;
  const MOON_R = 22;
  function skyDiscs(P, margin = 6) {
    const out = [];
    for (const [body, r] of [[P.sun, SUN_R], [P.moon, MOON_R]]) {
      if (!Array.isArray(body) || !(body[2] > 0.01)) continue;
      const half = r + margin;
      out.push({ x: body[0] - half, y: body[1] - half, w: 2 * half, h: 2 * half });
    }
    return out;
  }

  FM.frameMath = { paletteFader, guards, skyDiscs };
})(typeof self !== "undefined" ? self : this);
