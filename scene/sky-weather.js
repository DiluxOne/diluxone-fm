// The real Mar de Ajó weather drawn on the beach: clouds and a greyer light, rain with splashes and wet sand,
// storms with distant lightning, fog that swallows the horizon and the pier, wind in the grass and the clouds.
// The controller's `weather` reading arrives through main.js (set); values ease toward it over a few seconds.
// Other layers read the weather with FM.weather.current() (people, clothes, Estelita's ears and wet fur).
(function (root) {
  const FM = (root.FM = root.FM || {});
  const model = FM.weatherModel;
  const beach = FM.beach;
  const W = beach.W;
  const H = beach.H;
  const HORIZON = beach.HORIZON;

  let reading = null; // the last validated message
  let target = model.visuals(null);
  const now = { cloud: target.cloud, rain: 0, snow: 0, fog: 0, wind: target.wind, windX: 0, storm: 0, gust: target.gust };
  let moon = model.moonPhase(new Date()).phase;
  let sun = null; // { sunrise, sunset } as "HH:MM"
  // Real readings change slowly (every 10 min), so they ease over seconds; a dev-center simulation shows fast.
  const EASE_S = 6;
  const EASE_FORCED_S = 1.5;
  let veil = 0; // how covered the sky is, 0..1: clouds, rain, storm and fog all hide the sun

  // How covered the sky looks: any rain means an overcast sky, a storm a full one, fog a white one.
  function veilOf(v) {
    const overcast = Math.min(1, Math.max(0, v.cloud - 0.3) / 0.6);
    const rainy = v.rain > 0.02 ? 0.8 + 0.2 * Math.min(1, v.rain * 2) : 0;
    return Math.min(1, Math.max(overcast, rainy, v.storm, v.fog));
  }

  // ---- rain: a fixed pool of drops (no allocation per frame), as many active as the intensity asks --------
  const DROPS = 320;
  const dx = new Float32Array(DROPS);
  const dy = new Float32Array(DROPS);
  const dz = new Float32Array(DROPS); // depth 0 (far) .. 1 (near): length, speed and alpha
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < DROPS; i++) {
    dx[i] = rand() * (W + 200) - 100;
    dy[i] = rand() * H;
    dz[i] = rand();
  }
  const SPLASHES = 40;
  const sx = new Float32Array(SPLASHES);
  const sy = new Float32Array(SPLASHES);
  const sl = new Float32Array(SPLASHES); // life left, seconds
  let splashNext = 0;

  // ---- lightning: a pre-sized bolt path, regenerated on each strike ------------------------------------------
  const BOLT = 9;
  const bx = new Float32Array(BOLT);
  const by = new Float32Array(BOLT);
  let flashAt = -1;
  let nextStrike = 0;
  const thunderListeners = [];

  // Puddles appear on the wet sand when it has rained a while.
  const PUDDLES = [[220, 640, 70, 9], [520, 688, 95, 10], [760, 610, 60, 7], [930, 672, 85, 9], [1180, 640, 55, 6]];
  let wetness = 0; // 0..1, follows the rain slowly

  function set(message) {
    reading = message;
    target = model.visuals(message);
    if (typeof message.moon === "number") moon = message.moon;
    sun = message.sunrise && message.sunset ? { sunrise: message.sunrise, sunset: message.sunset } : sun;
  }

  // Whether every eased value has arrived (within 0.01) at the reading's target (development mirrors it, #454).
  const SETTLED = 0.01;
  function settled() {
    const goal = { cloud: target.cloud, rain: target.rain, snow: target.snow, fog: target.fog, wind: target.wind, windX: target.windX, gust: target.gust, storm: target.storm ? 1 : 0 };
    return Object.keys(goal).every((key) => Math.abs(goal[key] - now[key]) <= SETTLED);
  }

  function update(dt, t) {
    const k = 1 - Math.exp(-dt / (reading && reading.forced ? EASE_FORCED_S : EASE_S));
    now.cloud += (target.cloud - now.cloud) * k;
    now.rain += (target.rain - now.rain) * k;
    now.snow += (target.snow - now.snow) * k;
    now.fog += (target.fog - now.fog) * k;
    now.wind += (target.wind - now.wind) * k;
    now.windX += (target.windX - now.windX) * k;
    now.gust += (target.gust - now.gust) * k;
    now.storm += ((target.storm ? 1 : 0) - now.storm) * k;
    wetness += ((now.rain > 0.05 ? 1 : 0) - wetness) * (1 - Math.exp(-dt / (now.rain > 0.05 ? 40 : 600)));
    veil = veilOf(now);
    beach.setWeather({ cloud: Math.max(now.cloud, veil), wind: now.wind, windX: now.windX, moon, veil, storm: now.storm, fog: now.fog });

    // Rain falls slanted by the wind; drops that reach the sand leave a short splash.
    const slant = now.windX * now.wind * 260;
    for (let i = 0; i < DROPS; i++) {
      const speed = 520 + dz[i] * 640;
      dy[i] += speed * dt;
      dx[i] += slant * dt * (0.5 + dz[i]);
      const ground = HORIZON + 40 + dz[i] * (H - HORIZON - 40);
      if (dy[i] > ground || dx[i] < -120 || dx[i] > W + 120) {
        if (dy[i] > ground && now.rain > 0.25 && dz[i] > 0.45) {
          sx[splashNext] = dx[i];
          sy[splashNext] = ground;
          sl[splashNext] = 0.25;
          splashNext = (splashNext + 1) % SPLASHES;
        }
        dy[i] = -20 - rand() * 120;
        dx[i] = rand() * (W + 200) - 100 - slant * 0.3;
      }
    }
    for (let i = 0; i < SPLASHES; i++) if (sl[i] > 0) sl[i] -= dt;

    // Lightning every 6–20 s in a storm, with the rumble a couple of seconds later.
    if (now.storm > 0.6 && t > nextStrike) {
      nextStrike = t + 6000 + rand() * 14000;
      flashAt = t;
      let x = 200 + rand() * 880;
      let y = HORIZON - 160 - rand() * 60;
      for (let i = 0; i < BOLT; i++) {
        bx[i] = x;
        by[i] = y;
        x += (rand() - 0.5) * 50;
        y += (HORIZON - 4 - y) / (BOLT - i);
      }
      const delay = 1500 + rand() * 2500;
      const strength = 0.6 + rand() * 0.4;
      for (const fn of thunderListeners) setTimeout(() => fn({ strength }), delay);
    }
  }

  // The palette under this weather. An overcast or rainy sky is grey (no blue left), a storm dark grey, fog
  // white-grey; the sea, the sand and the light go darker and duller with it; the sand darkens when wet.
  // Mist is pale; the haze of a storm takes the slate of its clouds; both darken with the night.
  const fogColorOf = (P) => beach.mixColor(beach.mixColor("#d6dade", "#5d656d", now.storm), "#2a3036", 1 - P.light);
  function adjust(P) {
    if (veil < 0.01 && wetness < 0.01 && now.fog < 0.01) return P;
    const night = 1 - P.light; // 0 at noon, ~0.6 at night
    const storm = now.storm;
    // The cloud deck's grey: light under a thin overcast, dark slate in a storm, nearly black at night.
    const deckTop = beach.mixColor(beach.mixColor("#8f979f", "#4a5159", storm), "#11151a", night * 1.4);
    const deckBottom = beach.mixColor(beach.mixColor("#aab1b7", "#5d656d", storm), "#1b2027", night * 1.4);
    const out = Object.assign({}, P);
    const k = Math.min(0.97, veil);
    out.skyTop = beach.mixColor(P.skyTop, deckTop, k);
    out.skyBottom = beach.mixColor(P.skyBottom, deckBottom, k);
    out.glow = beach.mixColor(P.glow, deckBottom, 0.8 * k);
    const seaGrey = beach.mixColor(beach.mixColor("#55616a", "#323b42", storm), "#0e151b", night * 1.2);
    out.sea = beach.mixColor(P.sea, seaGrey, 0.7 * k);
    out.seaNear = beach.mixColor(P.seaNear, beach.mixColor(seaGrey, "#7d8a90", 0.4), 0.6 * k);
    out.foam = beach.mixColor(P.foam, "#c4ccd2", 0.5 * k);
    // Dull, darker land: less sun means less colour.
    const dull = beach.mixColor("#8a857d", "#2e2b27", night * 1.3);
    const dark = 0.3 * k + 0.25 * storm;
    for (const key of ["sand", "dune", "grass", "wetSand"]) out[key] = beach.mixColor(P[key], dull, Math.min(0.75, dark));
    const mud = beach.mixColor("#5c5246", "#26221d", night);
    out.wetSand = beach.mixColor(out.wetSand, mud, 0.35 * wetness);
    out.sand = beach.mixColor(out.sand, out.wetSand, 0.55 * wetness);
    out.dune = beach.mixColor(out.dune, mud, 0.25 * wetness);
    out.light = P.light * (1 - 0.28 * k - 0.25 * storm);
    out.stars = P.stars * (1 - veil);
    // Fog: the whole sky washes to the fog colour; the sea fades toward it too (drawBack adds the depth).
    if (now.fog > 0.01) {
      const fc = fogColorOf(P);
      out.skyTop = beach.mixColor(out.skyTop, fc, 0.85 * now.fog);
      out.skyBottom = beach.mixColor(out.skyBottom, fc, 0.95 * now.fog);
      out.sea = beach.mixColor(out.sea, fc, 0.6 * now.fog);
      out.seaNear = beach.mixColor(out.seaNear, fc, 0.35 * now.fog);
      out.glow = beach.mixColor(out.glow, fc, now.fog);
    }
    return out;
  }

  // After the beach, before the figures: fog over the sea and the pier, puddles, the lightning in the sky.
  function drawBack(ctx, t, P) {
    if (wetness > 0.05) {
      ctx.fillStyle = beach.rgba(P.glow, 0.18 * wetness * (0.5 + 0.5 * P.light));
      for (const [x, y, w, h] of PUDDLES) {
        ctx.beginPath();
        ctx.ellipse(x, y, w * wetness, h * wetness, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (flashAt >= 0 && t - flashAt < 260) {
      const a = (t - flashAt < 80 || (t - flashAt > 140 && t - flashAt < 200)) ? 0.95 : 0.35;
      ctx.strokeStyle = `rgba(235,240,255,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx[0], by[0]);
      for (let i = 1; i < BOLT; i++) ctx.lineTo(bx[i], by[i]);
      ctx.stroke();
    }
    if (now.fog > 0.02) {
      // One smooth veil over the whole scene, thickest at the horizon: the sky washed out (and its clouds with
      // it), the horizon and the pier's end gone, the shore softened, the near sand nearly clear.
      const fc = fogColorOf(P);
      const f = now.fog;
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, beach.rgba(fc, 0.8 * f));
      g.addColorStop(HORIZON / H, beach.rgba(fc, 0.97 * f));
      g.addColorStop((HORIZON + 70) / H, beach.rgba(fc, 0.85 * f));
      g.addColorStop(beach.SHORE / H, beach.rgba(fc, 0.5 * f));
      g.addColorStop(Math.min(1, (beach.SHORE + 120) / H), beach.rgba(fc, 0.2 * f));
      g.addColorStop(1, beach.rgba(fc, 0.06 * f));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // Over everything: rain, splashes, a light fog veil, and the flash that lights the whole scene.
  // `lean` (the scene's frame budget, scene/music-timing.js): half the drops and no splashes; the fog stays.
  function drawFront(ctx, t, P, opts) {
    const lean = Boolean(opts && opts.lean);
    const active = Math.round(DROPS * Math.min(1, now.rain + now.snow));
    if (active > 0) {
      const slant = now.windX * now.wind * 0.45;
      ctx.lineWidth = 1;
      ctx.strokeStyle = beach.rgba(beach.mixColor("#dfe8f2", "#8a9bb0", 1 - P.light), now.snow > now.rain ? 0.8 : 0.42);
      ctx.beginPath();
      for (let i = 0; i < active; i += lean ? 2 : 1) {
        const len = now.snow > now.rain ? 2 : 8 + dz[i] * 16;
        ctx.moveTo(dx[i], dy[i]);
        ctx.lineTo(dx[i] - slant * len, dy[i] - len);
      }
      ctx.stroke();
    }
    if (active > 0 && !lean) {
      ctx.strokeStyle = beach.rgba("#e8eef5", 0.35);
      ctx.beginPath();
      for (let i = 0; i < SPLASHES; i++) {
        if (sl[i] <= 0) continue;
        const r = (0.25 - sl[i]) * 22;
        ctx.moveTo(sx[i] - r, sy[i]);
        ctx.quadraticCurveTo(sx[i], sy[i] - r * 0.6, sx[i] + r, sy[i]);
      }
      ctx.stroke();
    }
    if (now.fog > 0.02) {
      // The figures far away (on the pier, at the water's edge) sink into the fog too; the near ones stay clear.
      const fc = fogColorOf(P);
      const f = now.fog;
      const g = ctx.createLinearGradient(0, HORIZON - 140, 0, beach.SHORE + 80);
      g.addColorStop(0, beach.rgba(fc, 0));
      g.addColorStop(140 / (beach.SHORE + 220 - HORIZON), beach.rgba(fc, 0.6 * f));
      g.addColorStop(0.65, beach.rgba(fc, 0.3 * f));
      g.addColorStop(1, beach.rgba(fc, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, HORIZON - 140, W, beach.SHORE + 220 - HORIZON);
    }
    if (flashAt >= 0 && t - flashAt < 260) {
      const a = (t - flashAt < 80 ? 0.35 : t - flashAt > 140 && t - flashAt < 200 ? 0.2 : 0) * now.storm;
      if (a > 0) {
        ctx.fillStyle = `rgba(230,236,255,${a})`;
        ctx.fillRect(0, 0, W, H);
      }
    }
  }

  FM.skyWeather = {
    set,
    update,
    settled,
    adjust,
    drawBack,
    drawFront,
    sun: () => sun,
    reading: () => reading,
  };

  // Read-only view for other layers (life, Estelita, sound): all values 0..1 except windX (-1..1, screen drift),
  // temperature in °C (null until the first reading) and windKmh.
  FM.weather = {
    current() {
      return {
        precipitation: now.rain,
        drizzle: target.drizzle,
        snow: now.snow,
        storm: now.storm > 0.5,
        cloud: Math.max(now.cloud, veil),
        fog: now.fog,
        wind: now.wind,
        windKmh: now.wind * 60,
        windX: now.windX,
        gust: now.gust,
        wetness,
        temperature: reading ? reading.temperature : null,
        description: reading ? reading.description : null,
        forced: Boolean(reading && reading.forced),
      };
    },
    // fn({ strength }) a couple of seconds after each lightning flash (for a thunder sound).
    onThunder(fn) {
      thunderListeners.push(fn);
    },
  };
})(typeof self !== "undefined" ? self : this);
