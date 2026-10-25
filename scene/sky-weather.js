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
  const EASE_S = 6;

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

  function update(dt, t) {
    const k = 1 - Math.exp(-dt / EASE_S);
    now.cloud += (target.cloud - now.cloud) * k;
    now.rain += (target.rain - now.rain) * k;
    now.snow += (target.snow - now.snow) * k;
    now.fog += (target.fog - now.fog) * k;
    now.wind += (target.wind - now.wind) * k;
    now.windX += (target.windX - now.windX) * k;
    now.gust += (target.gust - now.gust) * k;
    now.storm += ((target.storm ? 1 : 0) - now.storm) * k;
    wetness += ((now.rain > 0.05 ? 1 : 0) - wetness) * (1 - Math.exp(-dt / (now.rain > 0.05 ? 40 : 600)));
    beach.setWeather({ cloud: now.cloud, wind: now.wind, windX: now.windX, moon });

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

  // The palette under this weather: greyer and darker with clouds, rain and storms; darker wet sand.
  function adjust(P) {
    const overcast = Math.max(0, now.cloud - 0.35) / 0.65;
    const grey = beach.mixColor("#a3abb3", "#141a22", 1 - P.light);
    const k = Math.min(0.85, 0.5 * overcast + 0.25 * now.rain + 0.3 * now.storm);
    if (k < 0.01 && wetness < 0.01 && now.fog < 0.01) return P;
    const out = Object.assign({}, P);
    for (const key of ["skyTop", "skyBottom", "sea", "seaNear", "glow"]) out[key] = beach.mixColor(P[key], grey, key === "skyTop" ? k : k * 0.85);
    const mud = beach.mixColor("#5c5246", "#26221d", 1 - P.light);
    out.wetSand = beach.mixColor(P.wetSand, mud, 0.35 * wetness);
    out.sand = beach.mixColor(P.sand, P.wetSand, 0.6 * wetness);
    out.dune = beach.mixColor(P.dune, mud, 0.25 * wetness);
    out.light = P.light * (1 - 0.22 * overcast - 0.18 * now.rain - 0.2 * now.storm);
    out.stars = P.stars;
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
      // The horizon and the pier's end disappear first; the near beach stays visible. The bank fades in from
      // the sky above it, so the lamp posts on the pier never cross a hard edge.
      const top = HORIZON - 200;
      const bottom = beach.SHORE + 40;
      const at = (y) => (y - top) / (bottom - top);
      const g = ctx.createLinearGradient(0, top, 0, bottom);
      const fogColor = beach.mixColor("#d5dbe0", "#2b333c", 1 - P.light);
      g.addColorStop(0, beach.rgba(fogColor, 0));
      g.addColorStop(at(HORIZON - 120), beach.rgba(fogColor, 0.75 * now.fog));
      g.addColorStop(at(HORIZON + 30), beach.rgba(fogColor, 0.9 * now.fog));
      g.addColorStop(1, beach.rgba(fogColor, 0.25 * now.fog));
      ctx.fillStyle = g;
      ctx.fillRect(0, top, W, bottom - top);
    }
  }

  // Over everything: rain, splashes, a light fog veil, and the flash that lights the whole scene.
  function drawFront(ctx, t, P) {
    const active = Math.round(DROPS * Math.min(1, now.rain + now.snow));
    if (active > 0) {
      const slant = now.windX * now.wind * 0.45;
      ctx.lineWidth = 1;
      ctx.strokeStyle = beach.rgba(beach.mixColor("#dfe8f2", "#8a9bb0", 1 - P.light), now.snow > now.rain ? 0.8 : 0.42);
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        const len = now.snow > now.rain ? 2 : 8 + dz[i] * 16;
        ctx.moveTo(dx[i], dy[i]);
        ctx.lineTo(dx[i] - slant * len, dy[i] - len);
      }
      ctx.stroke();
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
    if (now.fog > 0.3) {
      ctx.fillStyle = beach.rgba(beach.mixColor("#d5dbe0", "#2b333c", 1 - P.light), 0.12 * (now.fog - 0.3));
      ctx.fillRect(0, 0, W, H);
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
        cloud: now.cloud,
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
