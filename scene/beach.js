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
  const CLOUDS = Array.from({ length: 5 }, (_, i) => [rnd() * W, 40 + rnd() * 140, 60 + rnd() * 90, 0.004 + rnd() * 0.006 + i * 0.001]);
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

  function drawSky(ctx, P, t) {
    const g = ctx.createLinearGradient(0, 0, 0, HORIZON);
    g.addColorStop(0, P.skyTop);
    g.addColorStop(1, P.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, HORIZON + 1);

    if (P.stars > 0.01) {
      ctx.fillStyle = "#ffffff";
      for (const [x, y, f, size] of STARS) {
        ctx.globalAlpha = P.stars * (0.35 + 0.55 * Math.abs(Math.sin(t * 0.0008 + f)));
        ctx.fillRect(x, y, size, size);
      }
      ctx.globalAlpha = 1;
    }

    const [sx, sy, sa] = P.sun;
    if (sa > 0.01) {
      const halo = ctx.createRadialGradient(sx, sy, 10, sx, sy, 160);
      halo.addColorStop(0, rgba(P.glow, 0.55 * sa));
      halo.addColorStop(1, rgba(P.glow, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(sx - 160, sy - 160, 320, 320);
      ctx.globalAlpha = sa;
      ctx.fillStyle = "#fff4d0";
      ctx.beginPath();
      ctx.arc(sx, sy, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const [mx, my, ma] = P.moon;
    if (ma > 0.01) {
      const halo = ctx.createRadialGradient(mx, my, 6, mx, my, 110);
      halo.addColorStop(0, rgba("#dfe6f7", 0.35 * ma));
      halo.addColorStop(1, rgba("#dfe6f7", 0));
      ctx.fillStyle = halo;
      ctx.fillRect(mx - 110, my - 110, 220, 220);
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
      ctx.globalAlpha = 1;
    }

    // Low clouds drifting slowly.
    ctx.fillStyle = rgba("#ffffff", 0.18 + 0.32 * P.light);
    for (const [x0, y, width, speed] of CLOUDS) {
      const x = ((x0 + t * speed) % (W + 300)) - 150;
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

  function drawPier(ctx, P) {
    // The Mar de Ajó pier, on the right, reaching into the sea.
    const wood = mixColor(P.dune, "#3b2f26", 0.62);
    const xs = [1250, 1196, 1158, 1132, 1114, 1101, 1092];
    const ys = [512, 432, 384, 352, 330, 315, 304];
    ctx.strokeStyle = wood;
    for (let i = 0; i < xs.length; i++) {
      const k = 1 - i / xs.length;
      ctx.lineWidth = 1 + k * 4;
      ctx.beginPath();
      ctx.moveTo(xs[i], ys[i] - 4 - k * 10);
      ctx.lineTo(xs[i], ys[i] + 10 + k * 26);
      ctx.stroke();
    }
    ctx.fillStyle = wood;
    ctx.beginPath();
    ctx.moveTo(1290, 500);
    ctx.lineTo(1090, 300);
    ctx.lineTo(1094, 297);
    ctx.lineTo(1290, 476);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(1290, 470);
    ctx.lineTo(1092, 292);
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
    for (const [x, height, f] of GRASS) {
      const base = 512 + Math.pow((x - 130) / 170, 2) * 26;
      const sway = Math.sin(t * 0.0013 + f) * 4;
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.quadraticCurveTo(x + 2, base - 18 * height, x + 5 + sway, base - 34 * height);
      ctx.stroke();
    }
  }

  function drawUmbrella(ctx, P) {
    const x = 1110;
    const y = 640;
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
  }

  FM.beach = {
    W, H, HORIZON, SHORE, DRY, PALETTES,
    mixPalette, mixColor, rgba, shoreline, receding, breaker,
    draw(ctx, P, t, waves) {
      drawSky(ctx, P, t);
      drawSea(ctx, P, t, waves);
      drawPier(ctx, P);
      drawSand(ctx, P, t, waves);
      drawDune(ctx, P, t);
      drawUmbrella(ctx, P);
    },
  };
})(typeof self !== "undefined" ? self : this);
