// Sky, sea, waves, shoreline, dune, pier and umbrella on a fixed 1280×720 canvas.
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

  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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

  // Swash: period and amplitude of the foam's back-and-forth for a given "waves" value (0 to 1).
  function swash(t, waves) {
    const period = 9 - 3.5 * waves; // seconds
    const amplitude = 10 + 46 * waves;
    const phase = (t / 1000 / period) * Math.PI * 2;
    return { period, amplitude, phase };
  }

  // Foam line height at x (bigger = further up the beach).
  function shoreline(t, waves, x) {
    const s = swash(t, waves);
    const px = x === undefined ? 640 : x;
    const ripple = Math.sin(px * 0.011 + t * 0.0004) * 5 + Math.sin(px * 0.027 - t * 0.0003) * 3;
    return SHORE + Math.sin(s.phase) * s.amplitude + ripple;
  }

  // Whether the water is pulling back right now (the moment Estelita chases the foam).
  function receding(t, waves) {
    return Math.cos(swash(t, waves).phase) < 0;
  }

  // Breaker intensity (0 to 1): drives the sea sound.
  function breaker(t, waves) {
    const s = swash(t, waves);
    return Math.max(0, Math.cos(s.phase - 0.6)) * (0.35 + 0.65 * waves);
  }

  // The sky's share of the weather (scene/sky-weather.js sets it): cloud cover and wind 0..1, windX -1..1 (screen
  // drift), moon phase 0..1 (0 new, 0.5 full). Defaults: a few clouds, a breeze, full moon.
  // veil: how covered the sky is (clouds, rain, storm, fog); storm and fog 0..1.
  const sky = { cloud: 0.2, wind: 0.15, windX: 0, moon: 0.5, veil: 0, storm: 0, fog: 0 };
  const cloudX = CLOUDS.map(([x0]) => x0);
  let cloudDrift = 0.25 + sky.wind * 1.1;
  let cloudClock = null;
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
    const speed = 0.000045 + waves * 0.00005;
    for (let k = 0; k < lines; k++) {
      const p = (t * speed + k / lines) % 1;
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
  }

  // The Mar de Ajó pier, on the right, running straight out to sea. Both deck edges converge on the
  // vanishing point at the center of the horizon; pilings get closer together with distance.
  // Sized in meters with the shared perspective (scene/space.js): a 3 m wide deck 1.6 m above the sand, a 1 m
  // rail, a 0.3 m thick deck. Its near end sits where the deck spans x 1196–1420, which puts it on ground row
  // GROUND (where 3 m are 224 px); every height follows from the pixels per meter there.
  const PIER_M = { width: 3, deck: 1.6, rail: 1, thickness: 0.3 };
  const PIER = (() => {
    const x0 = 1196;
    const x1 = 1420;
    const ppm = (x1 - x0) / PIER_M.width;
    const ground = HORIZON + ppm * FM.space.CAMERA_HEIGHT_M;
    const deckY = ground - PIER_M.deck * ppm;
    return {
      inner: [x0, deckY], // near end of the edge facing the camera
      outer: [x1, deckY], // near end of the far edge: same height, the deck is level
      end: 0.56, // how far toward the vanishing point the pier reaches
      thickness: PIER_M.thickness * ppm,
      height: PIER_M.deck * ppm, // deck above the sand and the water at the near end
      rail: PIER_M.rail * ppm,
      meters: PIER_M,
    };
  })();
  const toVanishing = (p, t) => [p[0] + (W / 2 - p[0]) * t, p[1] + (HORIZON - p[1]) * t];
  const PILINGS = [];
  for (let i = 0; ; i++) {
    const t = 1 - 1 / (1 + i * 0.32);
    if (t > PIER.end) break;
    PILINGS.push(t);
  }
  PILINGS.push(PIER.end);

  // Geometry along the deck for other layers (t from 0, the near end, to 1, the far end).
  const pier = {
    at(t) {
      const k = t * PIER.end;
      const a = toVanishing(PIER.inner, k);
      const b = toVanishing(PIER.outer, k);
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, width: Math.hypot(b[0] - a[0], b[1] - a[1]), scale: 1 - k };
    },
  };

  function drawPier(ctx, P) {
    const wood = mixColor(P.dune, "#4a3b2e", 0.55);
    const woodDark = mixColor(wood, "#000000", 0.35);
    const deckTop = mixColor(P.dune, "#8a7560", 0.45);
    const lamp = P.light < 0.75;
    const inner = (t) => toVanishing(PIER.inner, t);
    const outer = (t) => toVanishing(PIER.outer, t);
    const end = PIER.end;

    // Far pilings first, darker, then their reflections on the water.
    for (const t of PILINGS) {
      const [x, y] = outer(t);
      const s = 1 - t;
      ctx.fillStyle = woodDark;
      ctx.fillRect(x - 2.2 * s, y, 4.4 * s, PIER.height * s + 6 * s);
    }
    for (const t of PILINGS) {
      const [x, y] = inner(t);
      const s = 1 - t;
      const bottom = y + PIER.thickness * s + PIER.height * s;
      ctx.fillStyle = rgba(woodDark, 0.25);
      ctx.fillRect(x - 2 * s, bottom, 4 * s, 14 * s);
      ctx.fillStyle = wood;
      ctx.fillRect(x - 3 * s, y, 6 * s, PIER.thickness * s + PIER.height * s);
      ctx.fillStyle = rgba("#ffffff", 0.08 + 0.1 * P.light);
      ctx.fillRect(x - 3 * s, y, 1.5 * s, PIER.thickness * s + PIER.height * s);
    }

    // Deck: the top surface, then the side that faces the camera.
    ctx.fillStyle = deckTop;
    ctx.beginPath();
    ctx.moveTo(...inner(0));
    ctx.lineTo(...inner(end));
    ctx.lineTo(...outer(end));
    ctx.lineTo(...outer(0));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(woodDark, 0.35);
    ctx.lineWidth = 0.8;
    for (let i = 1; i < 40; i++) {
      const t = (1 - 1 / (1 + i * 0.09)) * 1.12;
      if (t > end) break;
      ctx.beginPath();
      ctx.moveTo(...inner(t));
      ctx.lineTo(...outer(t));
      ctx.stroke();
    }
    ctx.fillStyle = woodDark;
    ctx.beginPath();
    ctx.moveTo(...inner(0));
    ctx.lineTo(...inner(end));
    const [ex, ey] = inner(end);
    ctx.lineTo(ex, ey + PIER.thickness * (1 - end));
    ctx.lineTo(inner(0)[0], inner(0)[1] + PIER.thickness);
    ctx.closePath();
    ctx.fill();

    // Railings on both edges, with posts at the pilings.
    for (const edge of [outer, inner]) {
      ctx.strokeStyle = edge === inner ? wood : woodDark;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const [i, t] of [0, ...PILINGS].entries()) {
        const [x, y] = edge(t);
        const top = y - PIER.rail * (1 - t);
        if (i === 0) ctx.moveTo(x, top);
        else ctx.lineTo(x, top);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
      for (const t of PILINGS) {
        const [x, y] = edge(t);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - PIER.rail * (1 - t));
        ctx.stroke();
      }
    }

    // Lamp posts along the far rail; they glow from dusk on.
    for (const t of PILINGS.filter((_, i) => i % 3 === 1)) {
      const [x, y] = outer(t);
      const s = 1 - t;
      const top = y - 46 * s;
      ctx.strokeStyle = woodDark;
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, top);
      ctx.stroke();
      if (lamp) {
        const glow = ctx.createRadialGradient(x, top, 0, x, top, 18 * s);
        glow.addColorStop(0, rgba("#ffd98a", 0.75 * (1 - P.light)));
        glow.addColorStop(1, rgba("#ffd98a", 0));
        ctx.fillStyle = glow;
        ctx.fillRect(x - 18 * s, top - 18 * s, 36 * s, 36 * s);
      }
      ctx.fillStyle = lamp ? "#ffe3a3" : woodDark;
      ctx.beginPath();
      ctx.arc(x, top, 2.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // A small shelter at the far end.
    const [hx, hy] = outer(end);
    const hs = 1 - end;
    ctx.fillStyle = woodDark;
    ctx.fillRect(hx - 22 * hs, hy - 26 * hs, 20 * hs, 26 * hs);
    ctx.fillStyle = mixColor(wood, "#9c4a3a", 0.35);
    ctx.beginPath();
    ctx.moveTo(hx - 27 * hs, hy - 25 * hs);
    ctx.lineTo(hx - 12 * hs, hy - 36 * hs);
    ctx.lineTo(hx + 3 * hs, hy - 25 * hs);
    ctx.closePath();
    ctx.fill();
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
    for (let x = W; x >= 0; x -= 8) ctx.lineTo(x, shoreline(t - 900, waves, x) + 26);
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

  function drawDune(ctx, P, t) {
    ctx.fillStyle = P.dune;
    ctx.beginPath();
    ctx.moveTo(-20, H);
    ctx.lineTo(-20, 528);
    ctx.bezierCurveTo(70, 500, 200, 506, 300, 552);
    ctx.bezierCurveTo(360, 580, 420, 640, 470, H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.06)";
    ctx.beginPath();
    ctx.moveTo(220, 530);
    ctx.bezierCurveTo(300, 560, 380, 620, 430, H);
    ctx.lineTo(470, H);
    ctx.bezierCurveTo(420, 640, 360, 580, 300, 552);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P.grass;
    ctx.lineCap = "round";
    ctx.lineWidth = 1.6;
    // Grass sways more with the wind and leans the way it blows.
    const amp = 4 + sky.wind * 12;
    const lean = sky.windX * sky.wind * 12;
    const rate = 0.0013 * (1 + sky.wind * 2.5);
    for (const [x, height, f] of GRASS) {
      const base = 512 + Math.pow((x - 130) / 170, 2) * 26;
      const sway = Math.sin(t * rate + f) * amp + lean;
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.quadraticCurveTo(x + 2, base - 18 * height, x + 5 + sway, base - 34 * height);
      ctx.stroke();
    }
  }

  // The yellow beach umbrella: drawn 172 px tall at scale 1, sized to UMBRELLA_M with the shared perspective,
  // planted above the greetings card.
  const UMBRELLA = [1080, 548];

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
    mixPalette, mixColor, rgba, shoreline, receding, breaker, pier, PIER_WIDTH_M: PIER_M.width, UMBRELLA, drawUmbrella, setWeather,
    // options.umbrella === false: the scene draws the umbrella itself, sorted by depth with the figures.
    draw(ctx, P, t, waves, options) {
      drawSky(ctx, P, t);
      drawSea(ctx, P, t, waves);
      drawSand(ctx, P, t, waves);
      drawPier(ctx, P);
      drawDune(ctx, P, t);
      if (!options || options.umbrella !== false) drawUmbrella(ctx, P);
    },
  };
})(typeof self !== "undefined" ? self : this);
