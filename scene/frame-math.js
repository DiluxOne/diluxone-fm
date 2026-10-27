// The frame loop's pure arithmetic (scene/main.js): the palette fade between periods of the day and the screen
// boxes the overlay must not cover. No DOM, no clock: everything comes in as arguments.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // A palette that fades into each new period over fadeMs (smoothstep), from wherever the last fade had got to.
  // The first call starts already faded in. Returns palette(name, now).
  function paletteFader({ PALETTES, mixPalette, fadeMs }) {
    const f = { from: null, to: null, start: 0 };
    return function palette(name, now) {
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
    };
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

  FM.frameMath = { paletteFader, guards };
})(typeof self !== "undefined" ? self : this);
