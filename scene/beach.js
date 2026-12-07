// Sky, sea, waves, shoreline, dune and umbrella on a fixed 1280×720 canvas; the pier (scene/pier.js) is drawn
// between the sand and the dune.
// The Mar de Ajó coast faces east: the sun rises out of the sea and sets behind the beach.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const H = 720;
  const HORIZON = 292;
  const SHORE = 468; // mean foam line; the waves move it
  const DRY = 590; // where the dry sand starts

  const PALETTES = {
    dawn: {
      skyTop: "#5b6fa8", skyBottom: "#f7c49a", sea: "#46677e", seaNear: "#7d9aa0",
      foam: "#fff3e6", wetSand: "#b9a080", sand: "#e6cca2", dune: "#dcc094", grass: "#80884e",
      sun: [930, 268, 1], moon: [990, 118, 0], stars: 0.15, glow: "#ffd9a8", light: 0.85,
    },
    day: {
      skyTop: "#4f9bd3", skyBottom: "#cfe8f2", sea: "#2f6f7a", seaNear: "#5f9c98",
      foam: "#ffffff", wetSand: "#bba27a", sand: "#ead3a6", dune: "#e2c592", grass: "#7a8c46",
      sun: [560, 96, 1], moon: [1010, 196, 0], stars: 0, glow: "#fff6d8", light: 1,
    },
    dusk: {
      skyTop: "#3a3f78", skyBottom: "#f2a07a", sea: "#3a4f69", seaNear: "#6f7684",
      foam: "#ffe9de", wetSand: "#9f8670", sand: "#cfae86", dune: "#c7a57c", grass: "#62693c",
      sun: [560, 96, 0], moon: [1010, 196, 0.55], stars: 0.25, glow: "#ffd2b8", light: 0.7,
    },
    night: {
      skyTop: "#081430", skyBottom: "#22365c", sea: "#122633", seaNear: "#20384a",
      foam: "#c9d8e6", wetSand: "#4f4a45", sand: "#6e6555", dune: "#655c4c", grass: "#3a4530",
      sun: [930, 268, 0], moon: [990, 118, 1], stars: 1, glow: "#e8eefc", light: 0.42,
    },
  };

  // Every frame mixes and shades the same few palette colours: each is parsed once (#407). The arrays are shared,
  // read only; the cache starts over past a few hundred colours (a slow dusk mixes new ones all the time).
  const rgbCache = new Map();
  function hexToRgb(h) {
    let rgb = rgbCache.get(h);
    if (rgb) return rgb;
    const n = parseInt(h.slice(1), 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    if (rgbCache.size >= 512) rgbCache.clear();
    rgbCache.set(h, rgb);
    return rgb;
  }
  function mixColor(a, b, k) {
    const x = hexToRgb(a);
    const y = hexToRgb(b);
    return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join("");
  }
  function mixPalette(a, b, k) {
    const out = {};
    for (const key of Object.keys(a)) {
      const va = a[key];
      const vb = b[key];
      if (typeof va === "string") out[key] = mixColor(va, vb, k);
      else if (Array.isArray(va)) out[key] = va.map((v, i) => v + (vb[i] - v) * k);
      else out[key] = va + (vb - va) * k;
    }
    return out;
  }
  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }

  // Seeded generator: the scene is the same on every load.
  function seeded(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rnd = seeded(1979);
  const STARS = Array.from({ length: 90 }, () => [rnd() * W, rnd() * (HORIZON - 30), rnd() * 6, 0.6 + rnd() * 1.2]);
  // Up to 14 clouds: how many show, how opaque and how fast they drift comes from the real cloud cover and wind.
  const CLOUDS = Array.from({ length: 14 }, (_, i) => [rnd() * W, 30 + rnd() * 170, 60 + rnd() * 110, 0.004 + rnd() * 0.006 + (i % 5) * 0.001]);
  const SHELLS = Array.from({ length: 70 }, () => [rnd() * W, SHORE + 40 + rnd() * (H - SHORE - 40), 1 + rnd() * 2.2, rnd()]);
  const GRASS = Array.from({ length: 34 }, (_, i) => [12 + i * 9.5 + rnd() * 6, 0.6 + rnd() * 0.5, rnd() * 6]);

  // The swell's clock: one phase for the whole sea, grown by its speed × each frame's own step, never recomputed
  // from the total time (a new speed times hours on air would race through many breaks at once). The speed eases
  // to a new waves value over several seconds; a stalled tab advances at most 250 ms; a time going back resets it.
  // Every module reading the sea at the same t sees the same phase.
  const TAU = Math.PI * 2;
  const SWELL_EASE = 2500; // ms, the time constant of the speed's easing
  const swellState = { phase: 0, hz: 0, drift: 0, clock: null };
  const clampWaves = (waves) => Math.max(0, Math.min(1, Number(waves) || 0));
  const swellHz = (w) => 1 / (9 - 3.5 * w); // cycles per second: one break every 9 s (calm) to 5.5 s (highest)
  const driftSpeed = (w) => 0.000045 + w * 0.00005; // the swell lines' travel, per ms
  function advance(t, waves) {
    const w = clampWaves(waves);
    const s = swellState;
    if (s.clock === null) {
      s.clock = t;
      s.hz = swellHz(w);
      s.phase = (t / 1000) * s.hz * TAU;
      s.drift = (((t * driftSpeed(w)) % 1) + 1) % 1;
      return s;
    }
    if (!(t > s.clock)) {
      if (t < s.clock) s.clock = t;
      return s;
    }
    const dt = Math.min(t - s.clock, 250);
    s.clock = t;
    s.hz += (swellHz(w) - s.hz) * (1 - Math.exp(-dt / SWELL_EASE));
    s.phase += (dt / 1000) * s.hz * TAU;
    s.drift = (s.drift + dt * driftSpeed(w)) % 1;
    return s;
  }

  // Foam line height at x (bigger = further up the beach), `lag` ms behind the swell (the wet sand's back edge).
  function shoreAt(t, waves, x, lag) {
    const s = advance(t, waves);
    const px = x === undefined ? 640 : x;
    const tl = t - lag;
    const phase = s.phase - (lag / 1000) * s.hz * TAU;
    const amplitude = 10 + 46 * waves;
    const ripple = Math.sin(px * 0.011 + tl * 0.0004) * 5 + Math.sin(px * 0.027 - tl * 0.0003) * 3;
    return SHORE + Math.sin(phase) * amplitude + ripple;
  }

  // Foam line height at x (bigger = further up the beach).
  function shoreline(t, waves, x) {
    return shoreAt(t, waves, x, 0);
  }

  // Whether the water is pulling back right now (the moment Estelita chases the foam).
  function receding(t, waves) {
    return Math.cos(advance(t, waves).phase) < 0;
  }

  // Breaker intensity (0 to 1): drives the sea sound.
  function breaker(t, waves) {
    return Math.max(0, Math.cos(advance(t, waves).phase - 0.6)) * (0.35 + 0.65 * waves);
  }

  // The sky's share of the weather (scene/sky-weather.js sets it): cloud cover and wind 0..1, windX -1..1 (screen
  // drift), moon phase 0..1 (0 new, 0.5 full). Defaults: a few clouds, a breeze, full moon.
  // veil: how covered the sky is (clouds, rain, storm, fog); storm and fog 0..1.
  const sky = { cloud: 0.2, wind: 0.15, windX: 0, moon: 0.5, veil: 0, storm: 0, fog: 0 };
  const cloudX = CLOUDS.map(([x0]) => x0);
  let cloudDrift = 0.25 + sky.wind * 1.1;
  let cloudClock = null;
  // The sea's chop follows the wind frame by frame (a few seconds to settle), so a new reading never jumps.
  let chop = sky.wind;
  let chopClock = null;
  function setWeather(v) {
    if (!v) return;
    sky.cloud = v.cloud;
    sky.wind = v.wind;
    sky.windX = v.windX;
    if (typeof v.moon === "number") sky.moon = v.moon;
    sky.veil = v.veil || 0;
    sky.storm = v.storm || 0;
    sky.fog = v.fog || 0;
  }
  const smooth = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };

  // The moon's phase: a sky-coloured disk slid over it. Mar de Ajó is south of the equator, where a waxing moon is
  // lit on the left, so the shadow sits on the right while waxing and on the left while waning.
  function drawMoonPhase(ctx, mx, my, r, phase, skyColor) {
    const lit = (1 - Math.cos(2 * Math.PI * phase)) / 2;
    if (lit > 0.97) return;
    const waxing = phase < 0.5;
    const side = waxing ? 1 : -1; // the shadow sits on the right while waxing (southern hemisphere)
    const offset = side * r * 2 * lit;
    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, r + 0.5, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = skyColor;
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.arc(mx + offset, my, r * 1.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSky(ctx, P, t) {
    const g = ctx.createLinearGradient(0, 0, 0, HORIZON);
    g.addColorStop(0, P.skyTop);
    g.addColorStop(1, P.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, HORIZON + 1);

    // Clouds hide the stars.
    const starAlpha = P.stars * (1 - 0.95 * sky.cloud);
    if (starAlpha > 0.01) {
      ctx.fillStyle = "#ffffff";
      for (const [x, y, f, size] of STARS) {
        ctx.globalAlpha = starAlpha * (0.35 + 0.55 * Math.abs(Math.sin(t * 0.0008 + f)));
        ctx.fillRect(x, y, size, size);
      }
      ctx.globalAlpha = 1;
    }

    // A covered sky hides the sun and the moon: the disk goes first, a thin overcast leaves a diffuse glow,
    // rain, a storm or fog leave nothing.
    const disk = 1 - smooth(0.2, 0.55, sky.veil);
    const diffuse = 1 - smooth(0.5, 0.8, sky.veil);
    const [sx, sy, sun] = P.sun;
    const sa = sun * disk;
    if (sun * diffuse > 0.01) {
      const halo = ctx.createRadialGradient(sx, sy, 10, sx, sy, 160);
      halo.addColorStop(0, rgba(P.glow, 0.55 * sun * diffuse));
      halo.addColorStop(1, rgba(P.glow, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(sx - 160, sy - 160, 320, 320);
    }
    if (sa > 0.01) {
      ctx.globalAlpha = sa;
      ctx.fillStyle = "#fff4d0";
      ctx.beginPath();
      ctx.arc(sx, sy, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const [mx, my, moon] = P.moon;
    const ma = moon * disk;
    if (moon * diffuse > 0.01) {
      const halo = ctx.createRadialGradient(mx, my, 6, mx, my, 110);
      halo.addColorStop(0, rgba("#dfe6f7", 0.35 * moon * diffuse));
      halo.addColorStop(1, rgba("#dfe6f7", 0));
      ctx.fillStyle = halo;
      ctx.fillRect(mx - 110, my - 110, 220, 220);
    }
    if (ma > 0.01) {
      ctx.globalAlpha = ma;
      ctx.fillStyle = "#eef1f8";
      ctx.beginPath();
      ctx.arc(mx, my, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(170,180,205,0.35)";
      ctx.beginPath();
      ctx.arc(mx - 6, my - 4, 5, 0, Math.PI * 2);
      ctx.arc(mx + 7, my + 6, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = ma;
      drawMoonPhase(ctx, mx, my, 22, sky.moon, P.skyTop);
      ctx.globalAlpha = 1;
    }

    // A covered sky is one grey deck; in a storm, low heavy clouds hang over the sea.
    if (sky.veil > 0.4) drawDeck(ctx, P, t);

    // Low clouds: more and thicker with the cloud cover, drifting with the wind (direction and speed). Grey
    // under rain, slate in a storm, washed away by fog.
    ctx.fillStyle = rgba(mixColor("#ffffff", mixColor("#8d959c", "#3f454c", sky.storm), smooth(0.3, 0.9, sky.veil)), (0.18 + 0.32 * P.light) * (0.75 + 0.5 * sky.cloud) * (1 - 0.85 * sky.fog));
    const shown = Math.round(2 + sky.cloud * (CLOUDS.length - 2));
    // Positions advance frame by frame, so a change in the wind changes the pace without making clouds jump.
    const dt = cloudClock === null ? 0 : Math.min(Math.max(t - cloudClock, 0), 250);
    cloudClock = t;
    const target = (0.25 + sky.wind * 1.1) * (sky.windX < -0.15 ? -1 : 1);
    cloudDrift += (target - cloudDrift) * Math.min(1, dt / 8000);
    const span = W + 300;
    for (let i = 0; i < shown; i++) {
      const [, y, width, speed] = CLOUDS[i];
      cloudX[i] = (((cloudX[i] + dt * speed * cloudDrift) % span) + span) % span;
      const x = cloudX[i] - 150;
      ctx.beginPath();
      ctx.ellipse(x, y, width, width * 0.16, 0, 0, Math.PI * 2);
      ctx.ellipse(x + width * 0.35, y - width * 0.09, width * 0.45, width * 0.15, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Seagulls in daylight.
    if (P.light > 0.6) {
      ctx.strokeStyle = rgba("#2b3640", (P.light - 0.6) * 1.6);
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) {
        const x = ((t * (0.02 + i * 0.006) + i * 430) % (W + 200)) - 100;
        const y = 120 + i * 34 + Math.sin(t * 0.001 + i) * 8;
        const wing = Math.sin(t * 0.006 + i * 2) * 4;
        ctx.beginPath();
        ctx.moveTo(x - 9, y - wing);
        ctx.quadraticCurveTo(x - 4, y - 5, x, y);
        ctx.quadraticCurveTo(x + 4, y - 5, x + 9, y - wing);
        ctx.stroke();
      }
    }
  }

  // The overcast deck: wide soft bands of cloud over the whole sky, and in a storm a low, dark, lumpy shelf
  // above the horizon. Fixed shapes with a slow constant drift, so a change of wind never makes them jump.
  const deckRnd = seeded(2026); // its own seed: the rest of the scene keeps its shapes
  const DECK = Array.from({ length: 7 }, (_, i) => [i * 230 + deckRnd() * 80, 20 + deckRnd() * 190, 260 + deckRnd() * 160]);
  const SHELF = Array.from({ length: 9 }, (_, i) => [i * 165 + deckRnd() * 50, HORIZON - 70 + deckRnd() * 30, 120 + deckRnd() * 70]);
  function drawDeck(ctx, P, t) {
    const k = smooth(0.4, 0.9, sky.veil) * (1 - 0.8 * sky.fog);
    if (k < 0.01) return;
    const span = W + 600;
    const shift = t * 0.004;
    ctx.fillStyle = rgba(mixColor(P.skyBottom, "#e9edf0", 0.25 * P.light * (1 - sky.storm)), 0.35 * k);
    for (const [x0, y, w] of DECK) {
      const x = ((x0 + shift) % span) - 300;
      ctx.beginPath();
      ctx.ellipse(x, y, w, w * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (sky.storm < 0.05) return;
    ctx.fillStyle = rgba(mixColor(P.skyTop, "#1d2227", 0.45), 0.85 * sky.storm * k);
    const shelf = W + 400;
    for (const [x0, y, w] of SHELF) {
      const x = ((x0 + shift * 1.6) % shelf) - 200;
      ctx.beginPath();
      ctx.ellipse(x, y, w, w * 0.32, 0, 0, Math.PI * 2);
      ctx.ellipse(x + w * 0.5, y + 12, w * 0.7, w * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawSea(ctx, P, t, waves) {
    const edge = shoreline(t, waves) + 70;
    const g = ctx.createLinearGradient(0, HORIZON, 0, edge);
    g.addColorStop(0, P.sea);
    g.addColorStop(1, P.seaNear);
    ctx.fillStyle = g;
    ctx.fillRect(0, HORIZON, W, edge - HORIZON);

    // Path of light from the sun or the moon on the water.
    const source = P.sun[2] > P.moon[2] ? P.sun : P.moon;
    if (source[2] > 0.05) {
      ctx.fillStyle = rgba(P.glow, 0.45 * source[2]);
      for (let y = HORIZON + 4; y < SHORE - 20; y += 7) {
        const k = (y - HORIZON) / (SHORE - HORIZON);
        const width = 14 + k * 90;
        const x = source[0] + Math.sin(y * 0.9 + t * 0.002) * width * 0.5;
        ctx.fillRect(x - width * 0.3, y, width * (0.25 + 0.35 * Math.abs(Math.sin(y * 1.7 + t * 0.003))), 1.6);
      }
    }

    // Swell lines travelling from the horizon to the shore.
    const lines = 5 + Math.round(waves * 3);
    const drift = advance(t, waves).drift;
    for (let k = 0; k < lines; k++) {
      const p = (drift + k / lines) % 1;
      const y = HORIZON + Math.pow(p, 1.7) * (SHORE - 30 - HORIZON);
      ctx.strokeStyle = rgba(P.foam, (0.08 + 0.55 * p) * (0.6 + 0.4 * waves));
      ctx.lineWidth = 0.6 + p * (1.6 + waves * 2.4);
      ctx.beginPath();
      for (let x = 0; x <= W; x += 12) {
        const yy = y + Math.sin(x * 0.012 + k * 1.9 + t * 0.0005) * (1 + p * (2 + waves * 6));
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }

    // Breaker: a white band that grows with the waves.
    const b = breaker(t, waves);
    const yb = SHORE - 36 - waves * 18;
    ctx.fillStyle = rgba(P.foam, 0.25 + 0.5 * b);
    ctx.beginPath();
    ctx.moveTo(0, yb);
    for (let x = 0; x <= W; x += 10) ctx.lineTo(x, yb + Math.sin(x * 0.02 + t * 0.001) * 2 - b * (4 + waves * 10));
    for (let x = W; x >= 0; x -= 10) ctx.lineTo(x, yb + 5 + waves * 6 + Math.sin(x * 0.03 - t * 0.0008) * 2);
    ctx.closePath();
    ctx.fill();

    drawWind(ctx, P, t, yb, b);
  }

  // A fixed pseudo-random 0..1 for a whole number, so the wind's marks have stable places without a table.
  const hash = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // The wind on the water: a short chop, whitecaps that swell and fade, and streaks on the breaker's foam. They
  // start with a moderate breeze (about 12 km/h) and grow to a gale; calm water gets none of them.
  function drawWind(ctx, P, t, yb, b) {
    const dt = chopClock === null ? 0 : Math.min(Math.max(t - chopClock, 0), 250);
    chopClock = t;
    const target = Math.max(0, Math.min(1, Number(sky.wind) || 0));
    chop += (target - chop) * Math.min(1, dt / 2500);
    const amount = smooth(0.2, 0.9, chop);
    if (amount < 0.01) return;
    const lean = Math.max(-1, Math.min(1, Number(sky.windX) || 0));
    const depth = yb - 14 - HORIZON;

    // Chop: short dashes between the horizon and the breaker, longer near the shore, drifting with the wind.
    const dashes = Math.round(amount * 46);
    ctx.strokeStyle = rgba(P.foam, 0.12 + 0.28 * amount);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < dashes; i++) {
      const k = Math.pow(hash(i), 1.4);
      const y = HORIZON + 6 + k * depth;
      const len = (3 + k * 14) * (0.6 + 0.4 * amount);
      const x = ((((hash(i + 50) * W + t * 0.012 * lean * (0.3 + k)) % W) + W) % W);
      const sway = Math.sin(t * 0.004 + i * 2.3) * (0.5 + k);
      ctx.moveTo(x, y + sway);
      ctx.lineTo(x + len, y + sway - 0.6 - k);
    }
    ctx.stroke();

    // Whitecaps: each one swells and fades over its life, then comes back somewhere else.
    const caps = Math.round(amount * 26);
    ctx.fillStyle = rgba(P.foam, 0.2 + 0.5 * amount);
    ctx.beginPath();
    for (let i = 0; i < caps; i++) {
      const life = t * 0.00045 + hash(i + 100);
      const cycle = Math.floor(life);
      const size = Math.sin((life - cycle) * Math.PI);
      if (size < 0.05) continue;
      const k = Math.pow(hash(i * 7 + cycle * 13), 1.2);
      const x = hash(i * 3 + cycle * 17 + 200) * W;
      const y = HORIZON + 10 + k * (depth - 6);
      const w = (1.5 + k * 9) * size * (0.6 + 0.4 * amount);
      ctx.moveTo(x + w, y);
      ctx.ellipse(x, y, w, w * 0.32, 0, 0, Math.PI * 2);
    }
    ctx.fill();

    // Streaks on the breaker's foam, leaning the way the wind blows.
    const streaks = Math.round(amount * 16);
    ctx.strokeStyle = rgba(P.foam, (0.2 + 0.4 * amount) * (0.5 + 0.5 * b));
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let i = 0; i < streaks; i++) {
      const x = ((((hash(i + 300) * W + t * 0.02 * lean) % W) + W) % W);
      const y = yb + 1 + hash(i + 400) * 6;
      const len = 10 + hash(i + 500) * 22 * amount;
      ctx.moveTo(x, y);
      ctx.lineTo(x + len * (lean >= 0 ? 1 : -1), y - 1.5);
    }
    ctx.stroke();
  }

  function drawSand(ctx, P, t, waves) {
    // Wet sand from the foam down to the dry sand.
    ctx.fillStyle = P.wetSand;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) ctx.lineTo(x, shoreline(t, waves, x) + 6);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Sheen of the water pulling back.
    ctx.fillStyle = rgba(P.glow, 0.12 + 0.1 * P.light);
    ctx.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const y = shoreline(t, waves, x) + 8;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let x = W; x >= 0; x -= 8) ctx.lineTo(x, shoreAt(t, waves, x, 900) + 26);
    ctx.closePath();
    ctx.fill();

    // Dry sand.
    ctx.fillStyle = P.sand;
    ctx.beginPath();
    ctx.moveTo(0, DRY + 8);
    for (let x = 0; x <= W; x += 16) ctx.lineTo(x, DRY + Math.sin(x * 0.009) * 6 + Math.sin(x * 0.031) * 2);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();

    // Shells.
    for (const [x, y, size, tone] of SHELLS) {
      if (y < shoreline(t, waves, x) + 10) continue;
      ctx.fillStyle = tone > 0.5 ? rgba("#ffffff", 0.45 * P.light + 0.1) : rgba("#6b5a48", 0.4);
      ctx.beginPath();
      ctx.ellipse(x, y, size, size * 0.6, tone * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Foam on the shoreline.
    ctx.fillStyle = rgba(P.foam, 0.9);
    ctx.beginPath();
    for (let x = 0; x <= W; x += 6) {
      const y = shoreline(t, waves, x) + 7 + Math.sin(x * 0.08 + t * 0.003) * 1.6;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let x = W; x >= 0; x -= 6) ctx.lineTo(x, shoreline(t, waves, x) - 2);
    ctx.closePath();
    ctx.fill();
  }

  // The dune: a sand mound in ground meters, its top just off the bottom-left corner. Its height field lifts
  // whoever walks on it (FM.beach.liftAt) and is what the drawing projects, so feet and sand always agree.
  // h = top · (1 − d²)^1.5, d the elliptical distance from the center: a soft toe and a rounded crest.
  const DUNE = { X: -5.4, Z: 4.6, rx: 4.4, rz: 5.2, top: 1.1 };
  function heightAt(X, Z) {
    const dx = (X - DUNE.X) / DUNE.rx;
    const dz = (Z - DUNE.Z) / DUNE.rz;
    const q = 1 - dx * dx - dz * dz;
    return q > 0 ? DUNE.top * q * Math.sqrt(q) : 0;
  }
  // Pixels to raise a figure standing on ground point (x, y) of the flat beach.
  function liftAt(x, y) {
    const g = FM.space.toGround(x, y);
    const h = heightAt(g.X, g.Z);
    return h > 0 ? h * FM.space.ppm(y) : 0;
  }
  // The slope across the screen at (x, y), as a small lean in radians (positive: rising to the right).
  function slopeAt(x, y) {
    const g = FM.space.toGround(x, y);
    const d = (heightAt(g.X + 0.1, g.Z) - heightAt(g.X - 0.1, g.Z)) / 0.2;
    return Math.atan(d);
  }

  // The mound as seen by the camera, worked out once at half resolution: for each pixel, the sand surface it
  // sees (marching the view ray onto the height field), how much it faces the light and how high it is.
  // Recolored only when the palette changes; drawn scaled up, smooth, with a toe that melts into the beach.
  const DUNE_BOX = { x: -20, y: 440, w: 600, h: 280, k: 2 };
  let duneMap = null;
  function buildDuneMap() {
    const { FOCAL: F, CAMERA_HEIGHT_M: CAM } = FM.space;
    const w = DUNE_BOX.w / DUNE_BOX.k;
    const h = DUNE_BOX.h / DUNE_BOX.k;
    const height = new Float32Array(w * h);
    const light = new Float32Array(w * h);
    const top = new Float32Array(w).fill(Infinity);
    const L = [0.42, 0.82, -0.38]; // from the right, high, a little from the camera's side
    const n = Math.hypot(...L);
    for (let j = 0; j < h; j++) {
      const y = DUNE_BOX.y + (j + 0.5) * DUNE_BOX.k;
      for (let i = 0; i < w; i++) {
        const x = DUNE_BOX.x + (i + 0.5) * DUNE_BOX.k;
        let Z = (F * CAM) / (y - HORIZON);
        let hh = 0;
        for (let it = 0; it < 6; it++) {
          hh = heightAt(((x - 640) * Z) / F, Z);
          Z = (F * (CAM - hh)) / (y - HORIZON);
        }
        const X = ((x - 640) * Z) / F;
        hh = heightAt(X, Z);
        const o = j * w + i;
        height[o] = hh;
        if (hh <= 0) continue;
        const gx = (heightAt(X + 0.05, Z) - heightAt(X - 0.05, Z)) / 0.1;
        const gz = (heightAt(X, Z + 0.05) - heightAt(X, Z - 0.05)) / 0.1;
        const len = Math.hypot(gx, 1, gz);
        light[o] = (-gx * L[0] + L[1] - gz * L[2]) / (len * n);
        if (hh > 0.04 && top[i] === Infinity) top[i] = y;
      }
    }
    const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    if (canvas) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h, height, light, top, canvas, key: "", at: -1e9 };
  }

  function paintDuneMap(P, t) {
    const m = duneMap;
    const key = [P.dune, P.sand, P.glow, Math.round(P.light * 40)].join("|");
    if (key === m.key || t - m.at < 800) return;
    m.key = key;
    m.at = t;
    const c = m.canvas.getContext("2d");
    const img = c.createImageData(m.w, m.h);
    const dune = hexToRgb(P.dune);
    const sand = hexToRgb(P.sand);
    const glow = hexToRgb(P.glow);
    const shadow = [58, 44, 30];
    for (let o = 0; o < m.w * m.h; o++) {
      const hh = m.height[o];
      if (hh <= 0) continue;
      const toe = Math.min(1, hh / 0.35);
      const lit = Math.max(0, Math.min(1, (m.light[o] - 0.55) / 0.45)); // 0 on the slopes facing away, 1 facing the light
      const k = 4 * o;
      for (let ch = 0; ch < 3; ch++) {
        let v = sand[ch] + (dune[ch] - sand[ch]) * toe; // the toe is the beach's own sand
        v = v + (shadow[ch] - v) * (1 - lit) * 0.38 * toe; // the side away from the light
        v = v + (glow[ch] - v) * lit * 0.3 * P.light * toe; // the side facing it
        img.data[k + ch] = v;
      }
      img.data[k + 3] = 255 * Math.min(1, hh / 0.06); // no hard edge
    }
    c.putImageData(img, 0, 0);
  }

  function drawDune(ctx, P, t) {
    if (!duneMap) duneMap = buildDuneMap();
    if (duneMap.canvas) {
      paintDuneMap(P, t);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(duneMap.canvas, DUNE_BOX.x, DUNE_BOX.y, DUNE_BOX.w, DUNE_BOX.h);
    }

    ctx.strokeStyle = P.grass;
    ctx.lineCap = "round";
    ctx.lineWidth = 1.6;
    // Grass on the crest sways more with the wind and leans the way it blows.
    const amp = 4 + sky.wind * 12;
    const lean = sky.windX * sky.wind * 12;
    const rate = 0.0013 * (1 + sky.wind * 2.5);
    for (const [x, height, f] of GRASS) {
      const base = duneMap.top[Math.floor((x - DUNE_BOX.x) / DUNE_BOX.k)] + 6;
      if (!Number.isFinite(base)) continue;
      const sway = Math.sin(t * rate + f) * amp + lean;
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.quadraticCurveTo(x + 2, base - 18 * height, x + 5 + sway, base - 34 * height);
      ctx.stroke();
    }
  }

  // The yellow beach umbrella: drawn 172 px tall at scale 1, sized to UMBRELLA_M with the shared perspective,
  // planted near the front, against the right side (Estelita naps under it when it rains).
  const UMBRELLA = [1100, 640];

  function drawUmbrella(ctx, P) {
    const base = UMBRELLA;
    const k = (FM.space.ppm(base[1]) * FM.space.SIZE.umbrella) / 172;
    ctx.save();
    ctx.translate(base[0], base[1]);
    ctx.scale(k, k);
    const x = 0;
    const y = 0;
    ctx.fillStyle = "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.ellipse(x - 26, y + 4, 70, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = mixColor("#d9d2c4", P.sand, 0.3);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 10, y - 122);
    ctx.stroke();
    ctx.fillStyle = mixColor("#f0b323", P.skyTop, 1 - Math.min(1, P.light + 0.15));
    ctx.beginPath();
    ctx.moveTo(x - 64, y - 104);
    ctx.quadraticCurveTo(x + 6, y - 172, x + 86, y - 112);
    ctx.quadraticCurveTo(x + 10, y - 124, x - 64, y - 104);
    ctx.fill();
    ctx.fillStyle = rgba("#ffffff", 0.5 * P.light);
    ctx.beginPath();
    ctx.moveTo(x - 20, y - 130);
    ctx.quadraticCurveTo(x + 8, y - 166, x + 20, y - 150);
    ctx.quadraticCurveTo(x + 10, y - 132, x - 20, y - 130);
    ctx.fill();
    ctx.restore();
  }

  FM.beach = {
    W, H, HORIZON, SHORE, DRY, PALETTES,
    mixPalette, mixColor, rgba, shoreline, receding, breaker, UMBRELLA, drawUmbrella, setWeather, DUNE, heightAt, liftAt, slopeAt, drawSea,
    // How rough the sea is with the wind, 0..1 (eased toward the real wind; read-only).
    chop: () => chop,
    // The swell's phase (radians, only grows) and speed (cycles per second), eased toward the waves (read-only).
    swell: () => ({ phase: swellState.phase, hz: swellState.hz }),
    // options.umbrella === false: the scene draws the umbrella itself, sorted by depth with the figures.
    draw(ctx, P, t, waves, options) {
      drawSky(ctx, P, t);
      drawSea(ctx, P, t, waves);
      drawSand(ctx, P, t, waves);
      if (FM.pier) FM.pier.draw(ctx, P, t, waves);
      drawDune(ctx, P, t);
      if (FM.pier) FM.pier.drawShade(ctx, P);
      if (!options || options.umbrella !== false) drawUmbrella(ctx, P);
    },
  };
})(typeof self !== "undefined" ? self : this);
