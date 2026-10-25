// The Mar de Ajó fishing pier (opened in 1936, 270 m of reinforced concrete, the longest in La Costa) and the
// fisherman who walks onto it. Everything is built in meters and projected with the shared camera
// (scene/space.js): the pier runs straight out to sea on the left of the frame, so both rails converge on the
// vanishing point at the center of the horizon. Its root stands on the sand behind the dune, where a short
// stair comes up from the beach.
//
// World coordinates: X across (negative to the left of the camera axis), h up from the sand and the mean sea
// level, Z away from the camera. The camera sits CAMERA_HEIGHT_M above the sand at X = 0, Z = 0.
//
// Drawing: the static structure is rendered into two offscreen layers (behind and in front of the fisherman)
// and redrawn only when the light, the fog or the wetness change; every frame only adds the water at the
// piles, the lamps' glow and the fisherman.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const { FOCAL: F, HORIZON: HZ, CAMERA_HEIGHT_M: CAM } = FM.space;
  const CX = FM.space.CENTER_X;

  // Sizes in meters. The deck is lower than the real one (about 5 m over the water) so its surface reads
  // from the beach camera; everything else is to scale.
  const M = {
    inner: -3.0, // the deck edge closer to the camera axis
    width: 3.0,
    deck: 1.5, // top of the deck above the sand and the mean water line
    slab: 0.35,
    rail: 1.0,
    start: 11.4, // the root, on the sand just above the swash
    length: 270,
    bent: 6, // piles every 6 m
    pile: 0.42,
    stairBase: 10.0,
    stairX: -5.4, // a narrow stair against the outer edge, coming up from the beach toward the root
    stairWidth: 1.1,
    head: { length: 16, width: 8 }, // the wider platform at the end
    lampFirst: 24,
    lampEvery: 30,
    lampHeight: 3.6,
  };
  const OUTER = M.inner - M.width;
  const END = M.start + M.length;
  const CENTER = M.inner - M.width / 2;
  const FISH_X = M.inner - 0.75; // where the fisherman stands, close to the inner rail

  const project = (X, h, Z) => [CX + (X * F) / Z, HZ + ((CAM - h) * F) / Z];
  const ppmAt = (Z) => F / Z;

  // Piles and lamps along the pier.
  const BENTS = [];
  for (let Z = M.start + 0.25; Z < END - 0.5; Z += M.bent) BENTS.push(Z);
  BENTS.push(END - 0.3);
  // Single piles are drawn while bents are at least 3 px apart on screen; further out they merge into a band.
  const NEAR_BENTS = BENTS.filter((Z) => (Math.abs(M.inner) * F * M.bent) / (Z * (Z + M.bent)) > 3);
  const BAND_FROM = NEAR_BENTS.length ? NEAR_BENTS[NEAR_BENTS.length - 1] : M.start;
  const LAMPS = [];
  for (let Z = M.lampFirst; Z < END - M.head.length; Z += M.lampEvery) LAMPS.push([OUTER + 0.6, Z]);
  LAMPS.push([CENTER - M.head.width / 2 + 0.6, END - 1], [CENTER + M.head.width / 2 - 0.6, END - 1]);

  // The offscreen area that holds the structure (screen pixels).
  const BOX = { x: 0, y: 150, w: 700, h: 400 };
  const DRY_TOP = 0.3; // the cached piles stop here, above the highest swell; each frame adds the rest to the water

  function makeCanvas(w, h) {
    if (typeof document !== "undefined" && document.createElement) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    return null;
  }

  // ---- light, weather and colors ------------------------------------------------------------------------

  function weatherNow() {
    const w = FM.weather && typeof FM.weather.current === "function" ? FM.weather.current() : null;
    return { fog: w ? w.fog || 0 : 0, wetness: w ? w.wetness || 0 : 0 };
  }

  // Concrete in the light of the moment: warm at sunrise and sunset, blue at night, darker when wet; things
  // far out fade into the haze, much sooner in fog.
  function palette(P, wx) {
    const mix = FM.beach.mixColor;
    const light = P.light;
    const fogColor = mix("#d5dbe0", "#2b333c", 1 - light);
    const haze = mix(P.skyBottom, fogColor, Math.min(1, wx.fog * 1.3));
    const visibility = 45 + 900 * (1 - wx.fog) ** 2;
    const sun = Array.isArray(P.sun) ? P.sun[2] : 0;
    let concrete = mix("#d9d3c7", "#6b665e", 0.45 * wx.wetness);
    concrete = mix(concrete, P.glow, 0.18 * sun * (1 - Math.min(1, Math.abs(light - 0.85) * 4)));
    const night = (c) => mix(c, "#1a2238", (1 - light) * 0.95);
    const tone = (k, c) => night(mix(c || concrete, "#000000", 1 - k));
    const hazed = (c, Z) => mix(c, haze, Math.min(0.97, 1 - Math.exp(-Z / visibility)));
    return { tone, hazed, haze, light, lampOn: Math.max(0, Math.min(1, (0.8 - light) / 0.3)), fog: wx.fog };
  }

  // A gradient along a line of the pier at (X, h), from the root to the end, that fades into the haze.
  function along(ctx, X, h, color, C) {
    const a = project(X, h, M.start);
    const b = project(X, h, END);
    const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    const inv = (Z) => (1 / M.start - 1 / Z) / (1 / M.start - 1 / END);
    for (const Z of [M.start, 20, 35, 60, 100, 160, END]) g.addColorStop(Math.min(1, inv(Z)), C.hazed(color, Z));
    return g;
  }

  function quad(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  }

  function line(ctx, a, b) {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  // ---- the static structure -------------------------------------------------------------------------------

  // Everything behind the fisherman: piles, the deck, the stair, the far rail and the lamps.
  function drawBack(ctx, C) {
    const top = C.tone(1);
    const side = C.tone(0.8);
    const front = C.tone(0.9);
    const pileNear = C.tone(0.72);
    const pileFar = C.tone(0.5);
    const beam = C.tone(0.6);
    const capBottom = M.deck - M.slab;

    // Far out the piles merge into one dark band under the deck, standing in the water.
    ctx.fillStyle = along(ctx, M.inner, 0, pileFar, C);
    quad(ctx, [project(M.inner - 0.3, capBottom, BAND_FROM), project(M.inner - 0.3, capBottom, END), project(M.inner - 0.3, -0.1, END), project(M.inner - 0.3, -0.1, BAND_FROM)]);
    ctx.globalAlpha = 0.55;
    for (let i = BENTS.indexOf(BAND_FROM) + 1; i < BENTS.length; i++) {
      const Z = BENTS[i];
      const w = Math.max(0.6, (M.pile * F) / Z);
      const [x, y0] = project(M.inner - 0.3, capBottom, Z);
      const y1 = project(0, -0.1, Z)[1];
      ctx.fillStyle = C.hazed(pileNear, Z);
      ctx.fillRect(x - w / 2, y0, w, y1 - y0);
    }
    ctx.globalAlpha = 1;

    // The shade under the deck on the sand by the root.
    ctx.fillStyle = `rgba(20,24,30,${0.05 + 0.06 * C.light})`;
    quad(ctx, [project(OUTER - 0.3, 0, M.start - 0.2), project(M.inner + 0.5, 0, M.start - 0.2), project(M.inner + 0.5, 0, 13.5), project(OUTER - 0.3, 0, 13.5)]);

    // Near bents, far to near: the outer pile, the tie beam, the cap under the deck, then the inner pile. Piles
    // in the sea stop at DRY_TOP here; the water at their feet moves every frame (drawWater). The root bent
    // stands on the sand on two footings.
    C.piles = [];
    for (let i = NEAR_BENTS.length - 1; i >= 0; i--) {
      const Z = NEAR_BENTS[i];
      const onSand = i === 0;
      const w = (M.pile * F) / Z;
      const xo = project(OUTER + 0.3, 0, Z)[0];
      const xi = project(M.inner - 0.3, 0, Z)[0];
      const yTop = project(0, capBottom, Z)[1];
      const yBase = project(0, onSand ? 0 : DRY_TOP, Z)[1];
      const colors = { far: C.hazed(pileFar, Z), near: C.hazed(pileNear, Z), lit: C.hazed(C.tone(0.92), Z) };
      if (!onSand) C.piles.push([Z, colors]);
      ctx.fillStyle = colors.far;
      ctx.fillRect(xo - w / 2, yTop, w, yBase - yTop);
      ctx.fillStyle = C.hazed(beam, Z);
      const [, t0] = project(0, 0.8, Z);
      const [, t1] = project(0, 0.62, Z);
      ctx.fillRect(xo, t0, xi - xo, t1 - t0);
      const [, c0] = project(0, capBottom, Z);
      const [, c1] = project(0, capBottom - 0.22, Z);
      ctx.fillRect(project(OUTER, 0, Z)[0], c0, project(M.inner, 0, Z)[0] - project(OUTER, 0, Z)[0], c1 - c0);
      ctx.fillStyle = colors.near;
      ctx.fillRect(xi - w / 2, yTop, w, yBase - yTop);
      ctx.fillStyle = colors.lit;
      ctx.fillRect(xi + w * 0.18, yTop, w * 0.32, yBase - yTop);
      if (onSand) {
        ctx.fillStyle = C.tone(0.62);
        for (const x of [xo, xi]) {
          ctx.beginPath();
          ctx.ellipse(x, yBase, w * 0.9, Math.max(1.5, (w * 0.9 * CAM) / Z), 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // The slab's front at the root.
    const Za = M.start;
    ctx.fillStyle = front;
    quad(ctx, [project(OUTER, M.deck, Za), project(M.inner, M.deck, Za), project(M.inner, capBottom, Za), project(OUTER, capBottom, Za)]);

    // The deck slab's side face, then the walking surface.
    ctx.fillStyle = along(ctx, M.inner, M.deck, side, C);
    quad(ctx, [project(M.inner, M.deck, Za), project(M.inner, M.deck, END), project(M.inner, capBottom, END), project(M.inner, capBottom, Za)]);
    ctx.fillStyle = along(ctx, CENTER, M.deck, top, C);
    quad(ctx, [project(OUTER, M.deck, M.start), project(M.inner, M.deck, M.start), project(M.inner, M.deck, END), project(OUTER, M.deck, END)]);
    // The platform at the end, a little wider.
    const hx0 = CENTER - M.head.width / 2;
    const hx1 = CENTER + M.head.width / 2;
    const hz = END - M.head.length;
    ctx.fillStyle = C.hazed(top, END);
    quad(ctx, [project(hx0, M.deck, hz), project(hx1, M.deck, hz), project(hx1, M.deck, END), project(hx0, M.deck, END)]);
    ctx.fillStyle = C.hazed(side, END);
    quad(ctx, [project(hx0, M.deck, hz), project(hx1, M.deck, hz), project(hx1, capBottom, hz), project(hx0, capBottom, hz)]);
    // Expansion joints across the deck at every bent.
    ctx.lineWidth = 0.8;
    for (const Z of NEAR_BENTS) {
      ctx.strokeStyle = C.hazed(C.tone(0.84), Z);
      line(ctx, project(OUTER, M.deck, Z), project(M.inner, M.deck, Z));
    }
    // The stair comes up from the beach to the root.
    drawStair(ctx, C);

    // The far rail (and the rail across the root, beside the stair opening).
    drawRail(ctx, C, OUTER + 0.06, 0.62);
    ctx.strokeStyle = C.tone(0.95, "#eceff1");
    ctx.lineWidth = 1.6;
    for (const h of [M.deck + M.rail, M.deck + M.rail / 2]) {
      line(ctx, project(OUTER, h, M.start), project(M.stairX - M.stairWidth / 2, h, M.start));
      line(ctx, project(M.stairX + M.stairWidth / 2, h, M.start), project(M.inner, h, M.start));
    }
    for (const X of [OUTER, M.stairX - M.stairWidth / 2, M.stairX + M.stairWidth / 2]) {
      ctx.lineWidth = 2.6;
      line(ctx, project(X, M.deck, M.start), project(X, M.deck + M.rail, M.start));
    }

    // Lamp posts on the far side: a slim post, a short arm over the deck and a lantern with a white globe.
    for (const [X, Z] of LAMPS) {
      const s = ppmAt(Z);
      const postX = X - 0.55;
      const post = C.hazed(C.tone(0.7, "#46524f"), Z);
      ctx.strokeStyle = post;
      ctx.lineWidth = Math.max(0.6, 0.08 * s);
      const base = project(postX, M.deck, Z);
      const topP = project(postX, M.deck + M.lampHeight, Z);
      const [lx, ly] = project(X, M.deck + M.lampHeight - 0.05, Z);
      line(ctx, base, topP);
      ctx.lineWidth = Math.max(0.5, 0.05 * s);
      line(ctx, topP, [lx, ly]);
      const r = Math.max(0.7, 0.13 * s);
      const globe = C.tone(1, "#f2efe6");
      ctx.fillStyle = C.hazed(C.lampOn > 0.05 ? FM.beach.mixColor(globe, "#ffe9b0", C.lampOn) : globe, Z);
      ctx.beginPath();
      ctx.arc(lx, ly + r * 1.2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = post;
      ctx.fillRect(lx - r * 0.8, ly - r * 0.1, r * 1.6, r * 0.5);
    }
  }

  // The near rail, in front of the fisherman.
  function drawFront(ctx, C) {
    drawRail(ctx, C, M.inner - 0.06, 0.95);
  }

  // A rail along the pier at X: posts every 2 m while they are far enough apart, then just the two bars,
  // which are straight lines in perspective.
  function drawRail(ctx, C, X, k) {
    const color = C.tone(k, "#eceff1");
    ctx.lineCap = "round";
    for (let Z = M.start + 1.6; Z < END - M.head.length; Z += 2) {
      const step = (Math.abs(X) * F * 2) / (Z * (Z + 2));
      if (step < 2.5) break;
      ctx.strokeStyle = C.hazed(color, Z);
      ctx.lineWidth = Math.max(0.7, (0.07 * F) / Z);
      line(ctx, project(X, M.deck, Z), project(X, M.deck + M.rail, Z));
    }
    for (const [h, w] of [[M.deck + M.rail, 0.08], [M.deck + M.rail / 2, 0.05]]) {
      const a = project(X, h, M.start);
      const b = project(X, h, END - M.head.length);
      // A bar thins with distance: drawn as a thin quad.
      const wa = Math.max(1, (w * F) / M.start);
      ctx.fillStyle = along(ctx, X, h, color, C);
      quad(ctx, [[a[0], a[1] - wa / 2], [b[0], b[1] - 0.4], [b[0], b[1] + 0.4], [a[0], a[1] + wa / 2]]);
    }
    ctx.lineCap = "butt";
  }

  function drawStair(ctx, C) {
    const steps = 8;
    const x0 = M.stairX - M.stairWidth / 2;
    const x1 = M.stairX + M.stairWidth / 2;
    const tread = C.tone(0.97);
    const riser = C.tone(0.8);
    for (let i = 0; i < steps; i++) {
      const h0 = (M.deck * i) / steps;
      const h1 = (M.deck * (i + 1)) / steps;
      const z0 = M.stairBase + ((M.start - M.stairBase) * i) / steps;
      const z1 = M.stairBase + ((M.start - M.stairBase) * (i + 1)) / steps;
      ctx.fillStyle = riser;
      quad(ctx, [project(x0, h1, z0), project(x1, h1, z0), project(x1, h0, z0), project(x0, h0, z0)]);
      ctx.fillStyle = tread;
      quad(ctx, [project(x0, h1, z0), project(x1, h1, z0), project(x1, h1, z1), project(x0, h1, z1)]);
    }
    // The stringer on the side toward the camera.
    ctx.fillStyle = C.tone(0.7);
    quad(ctx, [project(x1, 0, M.stairBase), project(x1, 0, M.start), project(x1, M.deck, M.start), project(x1, M.deck / steps, M.stairBase)]);
    // The far handrail.
    stairRail(ctx, C, x0, 0.7);
  }

  function stairRail(ctx, C, X, k) {
    ctx.strokeStyle = C.tone(k, "#eceff1");
    ctx.lineWidth = 2.2;
    line(ctx, project(X, M.deck + M.rail, M.start), project(X, 0.95, M.stairBase));
    ctx.lineWidth = 2.4;
    line(ctx, project(X, 0, M.stairBase), project(X, 0.95, M.stairBase));
  }

  // ---- cache ----------------------------------------------------------------------------------------------

  const cache = { key: "", at: -1e9, back: null, front: null, C: null, failed: false };

  function layers(P, t) {
    const wx = weatherNow();
    const key = [Math.round(P.light * 60), P.skyBottom, P.glow, Math.round(wx.fog * 25), Math.round(wx.wetness * 12), Array.isArray(P.sun) ? Math.round(P.sun[2] * 20) : 0].join("|");
    if (!cache.back && !cache.failed) {
      cache.back = makeCanvas(BOX.w, BOX.h);
      cache.front = makeCanvas(BOX.w, BOX.h);
      if (!cache.back || !cache.front || !cache.back.getContext) cache.failed = true;
    }
    // During a slow change (a palette fade, the fog rolling in) the layers are redrawn at most twice a second.
    if (key !== cache.key && (t - cache.at > 500 || !cache.C)) {
      cache.key = key;
      cache.at = t;
      cache.C = palette(P, wx);
      if (!cache.failed) {
        for (const [canvas, fn] of [[cache.back, drawBack], [cache.front, drawFront]]) {
          const c = canvas.getContext("2d");
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.clearRect(0, 0, BOX.w, BOX.h);
          c.translate(-BOX.x, -BOX.y);
          fn(c, cache.C);
        }
      }
    }
    return cache.C;
  }

  function paintLayer(ctx, which, C) {
    if (!cache.failed) ctx.drawImage(which === "back" ? cache.back : cache.front, BOX.x, BOX.y);
    else if (which === "back") drawBack(ctx, C);
    else drawFront(ctx, C);
  }

  // ---- water and lights, every frame ----------------------------------------------------------------------

  // The water at a pile rises and falls with the swell passing by, the swell travelling toward the beach.
  function waterLevel(t, waves, Z) {
    const period = 6.5 - 2.5 * waves;
    return (0.06 + 0.2 * waves) * Math.sin((t / 1000 / period) * Math.PI * 2 + Z * 0.45);
  }

  function drawWater(ctx, P, C, t, waves) {
    const rgba = FM.beach.rgba;
    const period = 6.5 - 2.5 * waves;
    const foamAlpha = 1 - 0.6 * C.fog;
    for (const [Z, colors] of C.piles || []) {
      const s = ppmAt(Z);
      const hw = waterLevel(t, waves, Z);
      const yTop = project(0, DRY_TOP, Z)[1];
      const yw = project(0, hw, Z)[1];
      const surge = 0.5 + 0.5 * Math.cos((t / 1000 / period) * Math.PI * 2 + Z * 0.45);
      const w = M.pile * s;
      for (const [X, color] of [[OUTER + 0.3, colors.far], [M.inner - 0.3, colors.near]]) {
        const x = CX + X * s;
        // The pile down to the water, its wet foot darker; a broken reflection; a ring of foam around it.
        ctx.fillStyle = color;
        ctx.fillRect(x - w / 2, yTop - 0.5, w, yw - yTop + 0.5);
        ctx.fillStyle = rgba("#14202a", 0.14);
        ctx.fillRect(x - w / 2, yw - 0.14 * s, w, 0.14 * s);
        ctx.fillStyle = rgba("#14202a", 0.07 * (0.4 + 0.6 * C.light));
        for (let k = 0; k < 3; k++) {
          const yy = yw + 1 + k * 0.2 * s;
          ctx.fillRect(x - w * 0.35 + Math.sin(t * 0.003 + Z + k * 1.9) * 0.06 * s, yy, w * 0.7 * (1 - k * 0.25), 0.1 * s);
        }
        const rx = w * 0.7 + 0.1 * s * (0.5 + waves) * (0.5 + 0.5 * surge);
        const ry = Math.max(0.8, (rx * CAM) / Z);
        ctx.fillStyle = rgba(P.foam, (0.35 + 0.45 * waves * surge) * foamAlpha);
        ctx.beginPath();
        ctx.ellipse(x, yw, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // The swash reaching the footings at the root now and then.
    const Z = NEAR_BENTS[0];
    for (const X of [OUTER + 0.3, M.inner - 0.3]) {
      const [x, y] = project(X, 0, Z);
      const reach = FM.beach.shoreline(t, waves, x) - y;
      if (reach < -2) continue;
      const k = Math.min(1, (reach + 2) / 8);
      const rx = (M.pile * 1.6 * F) / Z;
      ctx.fillStyle = rgba(P.foam, 0.7 * k * foamAlpha);
      ctx.beginPath();
      ctx.ellipse(x, y, rx, Math.max(1.5, (rx * CAM) / Z), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // How bright a lamp looks from the beach: they fade in at dusk and the haze swallows the far ones.
  function lampFade(C, Z) {
    return (1 - Math.min(0.9, 1 - Math.exp(-Z / (45 + 900 * (1 - C.fog) ** 2)))) * C.lampOn;
  }

  // The lamps on the water: each reflection shows under its mirror image (the lamp as far below the surface as
  // it is above), broken by the swell, and only where that falls on open sea.
  function drawReflections(ctx, P, C, t) {
    if (C.lampOn < 0.02) return;
    for (const [X, Z] of LAMPS) {
      const fade = lampFade(C, Z);
      if (fade < 0.02) continue;
      const s = ppmAt(Z);
      const h = M.deck + M.lampHeight;
      const x = CX + X * s;
      const y = HZ + (CAM + h) * s;
      const len = Math.max(4, 0.9 * s);
      if (y + len / 2 > FM.beach.SHORE - 40) continue; // that far down it would be on the beach
      ctx.fillStyle = `rgba(255,205,130,${0.3 * fade})`;
      for (let k = 0; k < 6; k++) {
        const yy = y - len / 2 + (k / 6) * len;
        const ww = Math.max(1, 0.3 * s) * (0.5 + 0.5 * Math.sin(t * 0.004 + k * 1.7 + Z));
        ctx.fillRect(x - ww / 2 + Math.sin(t * 0.002 + k + Z) * 0.15 * s, yy, ww, Math.max(0.8, len / 10));
      }
    }
  }

  // Lamps: a glow and a pool of light on the deck. They fade in at dusk.
  function drawLights(ctx, C, t) {
    if (C.lampOn < 0.02) return;
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = "lighter";
    for (const [X, Z] of LAMPS) {
      const s = ppmAt(Z);
      const fade = lampFade(C, Z);
      if (fade < 0.02) continue;
      const [x, y] = project(X, M.deck + M.lampHeight - 0.1, Z);
      const r = Math.max(3, (1.2 + 1.2 * C.fog) * s);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,214,140,${0.55 * fade})`);
      g.addColorStop(1, "rgba(255,214,140,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      // The pool on the deck below.
      const [px, py] = project(X + 0.4, M.deck, Z);
      const prx = 1.8 * s;
      ctx.fillStyle = `rgba(255,205,130,${0.16 * fade})`;
      ctx.beginPath();
      ctx.ellipse(px, py, prx, Math.max(0.6, (prx * (CAM - M.deck)) / Z), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = prev;
  }

  // ---- the fisherman --------------------------------------------------------------------------------------

  const WALK = 1.1; // m/s on the deck and the sand
  const CLIMB = 0.45; // m/s up and down the stair
  const OFF_FRAME_X = -8.2; // on the sand behind the dune, just past the left edge
  const FISH_HEADING = -0.35; // facing the inner rail and the sea, a little toward the camera
  const CAST_MS = 2600;
  const REEL_MS = 1600;
  const smooth = (k) => k * k * (3 - 2 * k);
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

  // The way onto the pier: along the sand behind the dune from off the left edge, up the stair, along the deck.
  function arrivalPath(spotZ) {
    return [
      [OFF_FRAME_X, 0, M.stairBase],
      [M.stairX, 0, M.stairBase],
      [M.stairX, M.deck, M.start],
      [M.stairX, M.deck, M.start + 0.6],
      [FISH_X, M.deck, M.start + 2],
      [FISH_X, M.deck, spotZ],
    ];
  }

  let fisher = null;

  function arrive(t, human, random) {
    if (fisher) return false;
    const rnd = random || Math.random;
    const spotZ = 17 + rnd() * 13;
    const path = arrivalPath(spotZ);
    fisher = { human, rnd, state: "walk", path, seg: 0, pos: path[0].slice(), heading: 0, spotZ, since: t, castAt: 0, nextCast: 0, gone: false };
    return true;
  }

  // He reels in, turns around and walks back the way he came.
  function leave(t) {
    if (!fisher || fisher.leaving) return;
    fisher.leaving = true;
    if (fisher.state === "walk") startReturn();
    else {
      fisher.state = "reel";
      fisher.stateAt = t;
    }
  }

  // Back along the way he came, from wherever he is: the waypoints he has reached, in reverse.
  function startReturn() {
    const p = fisher.pos;
    const reached = fisher.path.slice(0, fisher.seg + 1).reverse();
    fisher.path = [p.slice(), ...reached.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 0.01)];
    fisher.seg = 0;
    fisher.state = "walk";
  }

  function update(dt, t) {
    const f = fisher;
    if (!f) return;
    const units = (m) => m / FM.estelita.UNIT_M;
    if (f.state === "walk") {
      const a = f.path[f.seg];
      const b = f.path[f.seg + 1];
      if (!b) {
        if (f.leaving) {
          fisher = null;
          return;
        }
        f.state = "turn";
        f.stateAt = t;
        f.from = f.heading;
        f.human.step(dt, 0, "walk", 0);
        return;
      }
      const climbing = a[1] !== b[1];
      const total = Math.hypot(b[0] - a[0], b[2] - a[2], b[1] - a[1]);
      const speed = climbing ? CLIMB * 1.6 : WALK;
      const done = Math.hypot(f.pos[0] - a[0], f.pos[2] - a[2], f.pos[1] - a[1]) + speed * dt;
      f.pos = done >= total ? b.slice() : lerp3(a, b, done / total);
      if (done >= total) f.seg++;
      const want = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
      f.heading = turnToward(f.heading, want, dt * 5);
      f.human.step(dt, units(speed), "walk", 0);
    } else if (f.state === "turn") {
      const k = Math.min(1, (t - f.stateAt) / 1500);
      const before = f.heading;
      f.heading = lerp(f.from, FISH_HEADING, smooth(k));
      f.human.step(dt, 0, "walk", dt > 0 ? (f.heading - before) / dt : 0);
      if (k >= 1) {
        f.state = "cast";
        f.stateAt = t;
      }
    } else if (f.state === "cast") {
      f.human.step(dt, 0, "walk", 0);
      if (t - f.stateAt > CAST_MS) {
        f.state = "fish";
        f.stateAt = t;
        f.nextCast = t + 40000 + f.rnd() * 50000;
      }
    } else if (f.state === "fish") {
      f.human.step(dt, 0, "walk", 0);
      if (t > f.nextCast) {
        f.state = "cast";
        f.stateAt = t;
      }
    } else if (f.state === "reel") {
      f.human.step(dt, 0, "walk", 0);
      if (t - f.stateAt > REEL_MS) startReturn();
    }
  }

  function turnToward(a, b, max) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + Math.max(-max, Math.min(max, d));
  }

  // Rod tip and sinker in world meters for the moment.
  function tackle(f, t) {
    const [X, h, Z] = f.pos;
    const rest = [X + 2.1, h + 2.2, Z + 0.7];
    const sink = [M.inner + 2.0, 0, f.spotZ + 6];
    if (f.state === "cast") {
      const k = Math.min(1, (t - f.stateAt) / CAST_MS);
      const back = [X - 0.7, h + 2.9, Z - 0.8];
      const fwd = [X + 2.5, h + 1.5, Z + 0.9];
      let tip;
      if (k < 0.35) tip = lerp3(rest, back, smooth(k / 0.35));
      else if (k < 0.55) tip = lerp3(back, fwd, smooth((k - 0.35) / 0.2));
      else tip = lerp3(fwd, rest, smooth((k - 0.55) / 0.45));
      if (k < 0.45) return { tip, sinker: [tip[0], tip[1] - 0.5, tip[2]], flying: true };
      const u = (k - 0.45) / 0.55;
      const fly = lerp3(tip, sink, u);
      fly[1] += Math.sin(u * Math.PI) * 2.2;
      return { tip, sinker: u >= 1 ? sink : fly, flying: u < 1, landed: k };
    }
    if (f.state === "reel") {
      const k = Math.min(1, (t - f.stateAt) / REEL_MS);
      const tip = lerp3(rest, [X + 0.4, h + 2.5, Z + 0.2], smooth(k));
      return { tip, sinker: lerp3(sink, [tip[0], tip[1] - 0.4, tip[2]], smooth(k)), flying: k > 0 };
    }
    if (f.state === "fish") {
      rest[1] += Math.sin(t * 0.0011) * 0.04;
      return { tip: rest, sinker: sink, splashAge: t - f.stateAt };
    }
    return null;
  }

  function drawFisherman(ctx, C, P, t, waves) {
    const f = fisher;
    if (!f) return;
    const [X, h, Z] = f.pos;
    const s = ppmAt(Z) * FM.estelita.UNIT_M;
    const [fx, fy] = project(X, h, Z);
    const H = f.human.look.H;
    const fishing = f.state !== "walk";

    // His bucket, set down beside him while he fishes.
    if (fishing) {
      const [bx, by] = project(X - 0.45, M.deck, Z - 0.2);
      const bw = 0.3 * ppmAt(Z - 0.2);
      ctx.fillStyle = C.tone(0.85, "#e8e2d4");
      ctx.fillRect(bx - bw / 2, by - bw * 1.1, bw, bw * 1.1);
      ctx.fillStyle = C.tone(0.6, "#2f6f8f");
      ctx.fillRect(bx - bw / 2, by - bw * 1.1, bw, bw * 0.22);
    }

    ctx.save();
    ctx.translate(fx, fy);
    ctx.scale(s, s);
    f.human.draw(ctx, { heading: f.heading, light: C.light, holdOut: true });
    ctx.restore();
    const hand = f.human.hand || [0.1 * H, -0.5 * H];
    const hx = fx + hand[0] * s;
    const hy = fy + hand[1] * s;

    // The rod: carried upright while he walks, then cast over the inner rail and held out over the water.
    const T = fishing ? tackle(f, t) : null;
    let tip;
    if (T) tip = project(...T.tip);
    else {
      const dir = Math.cos(f.heading) >= 0 ? -1 : 1;
      tip = [hx + dir * 0.25 * H * s, hy - 1.15 * H * s];
    }
    ctx.strokeStyle = C.tone(0.5, "#2b2622");
    ctx.lineWidth = Math.max(0.8, 0.025 * ppmAt(Z));
    ctx.lineCap = "round";
    line(ctx, [hx, hy], tip);
    ctx.lineCap = "butt";
    if (!T) return;
    const sk = project(...T.sinker);
    ctx.strokeStyle = `rgba(235,238,240,${0.25 + 0.3 * C.light})`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    const sag = T.flying ? 0 : 0.6 * ppmAt(f.spotZ);
    ctx.quadraticCurveTo((tip[0] + sk[0]) / 2, Math.max(tip[1], sk[1]) + sag * 0.4, sk[0], sk[1]);
    ctx.stroke();
    // A small splash where the sinker lands, then a float bobbing on the swell.
    const age = T.splashAge !== undefined ? T.splashAge : -1;
    const ps = ppmAt(f.spotZ + 6);
    if (age >= 0 && age < 1200) {
      const r = (0.15 + age / 1200) * ps;
      ctx.strokeStyle = FM.beach.rgba(P.foam, 0.6 * (1 - age / 1200));
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(sk[0], sk[1], r, Math.max(0.6, (r * CAM) / (f.spotZ + 6)), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (!T.flying) {
      const bob = waterLevel(t, waves, f.spotZ + 6) * ps;
      ctx.fillStyle = C.tone(0.95, "#e8572a");
      ctx.beginPath();
      ctx.arc(sk[0], sk[1] - bob, Math.max(0.8, 0.07 * ps), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---- public ---------------------------------------------------------------------------------------------

  function draw(ctx, P, t, waves) {
    const C = layers(P, t);
    // The feet of the piles and the reflections go first: the cached structure covers whatever is behind it.
    drawWater(ctx, P, C, t, waves);
    drawReflections(ctx, P, C, t);
    paintLayer(ctx, "back", C);
    const onStair = fisher && fisher.pos[2] < M.start + 0.1;
    if (!onStair) drawFisherman(ctx, C, P, t, waves);
    paintLayer(ctx, "front", C);
    if (onStair) drawFisherman(ctx, C, P, t, waves);
    stairRail(ctx, C, M.stairX + M.stairWidth / 2, 0.95);
    drawLights(ctx, C, t);
  }

  FM.pier = {
    METERS: M,
    BENTS, // the Z of every row of piles, root first
    END,
    project,
    // The deck under the fisherman's feet, and the root on the sand (for tests and other layers).
    deckAt: (X, Z) => project(X, M.deck, Z),
    rootOnSand: () => project(CENTER, 0, M.start),
    draw,
    fisherman: {
      arrive,
      leave,
      update,
      clear() {
        fisher = null;
      },
      get present() {
        return Boolean(fisher);
      },
      // { state, leaving, X, h, Z, heading, screen: [x, y] } or null.
      get state() {
        if (!fisher) return null;
        const [X, h, Z] = fisher.pos;
        return { state: fisher.state, leaving: Boolean(fisher.leaving), X, h, Z, heading: fisher.heading, screen: project(X, h, Z), scale: ppmAt(Z) };
      },
    },
  };
})(typeof self !== "undefined" ? self : this);
