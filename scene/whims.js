// Estelita's moments on her own (#556, docs/SPEC.md 3.2): short things she does by herself between her quiet
// moments, like a real dog. This module only decides (which one, when, how long); scene/estelita.js plays them
// through its springs. Pure and seeded, so a whole day can be replayed in a test (simulateDay).
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).whims = mod;
})(typeof self !== "undefined" ? self : this, function () {
  // Each whim is a list of phases with their nominal lengths (ms): a start, a middle and an end. A phase that walks
  // somewhere ends when she arrives or at its length, whichever comes first. `line` is its beach-log template.
  const WHIMS = {
    dig: {
      lively: true, line: "Estelita cava un pozo en la arena",
      phases: [{ id: "start", ms: 1200 }, { id: "dig", ms: 4200 }, { id: "sniff", ms: 2600 }],
    },
    roll: {
      lively: true, line: "Estelita se revuelca en la arena",
      phases: [{ id: "down", ms: 1600 }, { id: "roll", ms: 3600 }, { id: "up", ms: 1500 }, { id: "shake", ms: 1500 }],
    },
    stretch: {
      lively: false, line: "Estelita se estira y bosteza",
      phases: [{ id: "bow", ms: 2400 }, { id: "down", ms: 1800 }, { id: "yawn", ms: 2200 }],
    },
    scratch: {
      lively: false, line: "Estelita se rasca una oreja",
      phases: [{ id: "sit", ms: 1400 }, { id: "scratch", ms: 2600 }, { id: "end", ms: 900 }],
    },
    stick: {
      lively: true, line: "Estelita encontró un palito y juega con él",
      phases: [{ id: "find", ms: 7000 }, { id: "pick", ms: 1000 }, { id: "toss", ms: 1400 }, { id: "fetch", ms: 5000 }, { id: "carry", ms: 5000 }, { id: "drop", ms: 1200 }],
    },
    gulls: {
      lively: true, line: "Estelita corre a las gaviotas",
      phases: [{ id: "stalk", ms: 5000 }, { id: "run", ms: 4000 }, { id: "watch", ms: 2500 }],
    },
    joy_run: {
      lively: true, line: "Estelita corre de alegría",
      phases: [{ id: "start", ms: 600 }, { id: "run", ms: 5000 }, { id: "end", ms: 1800 }],
    },
    look_far: {
      lively: true, line: "Estelita se queda mirando a lo lejos",
      phases: [{ id: "walk", ms: 5000 }, { id: "look", ms: 5500 }, { id: "end", ms: 1200 }],
    },
  };
  const IDS = Object.keys(WHIMS);
  const LIVELY = IDS.filter((id) => WHIMS[id].lively);
  const CALM = IDS.filter((id) => !WHIMS[id].lively);
  // Her states alone that are calm (sitting, lying down or looking at the sea): a whim starts only from one of them.
  const CALM_STATES = ["watching_sea", "sitting"];

  // How lively she is on her own (Administración, `estelita.liveliness`): moments an hour on average.
  const LEVELS = ["calm", "normal", "lively"];
  const RATE = { calm: 3, normal: 6, lively: 10 };
  const CALM_FLOOR = 0.55; // a whim waits while it would bring the last hour's calm share under this
  const RETRY_MS = 30000; // held by the calm budget or not free: she tries again this much later
  const WINDOW_MIN = 60;

  // Weights by period: lively at dawn and dusk, a little less by day and much less at noon, only calm ones at night.
  const WEIGHTS = {
    dawn: { dig: 3, roll: 2, stretch: 3, scratch: 2, stick: 3, gulls: 3, joy_run: 3, look_far: 2 },
    day: { dig: 2, roll: 2, stretch: 2, scratch: 2, stick: 3, gulls: 2, joy_run: 2, look_far: 3 },
    dusk: { dig: 3, roll: 3, stretch: 2, scratch: 2, stick: 3, gulls: 3, joy_run: 3, look_far: 2 },
    night: { dig: 0, roll: 0, stretch: 3, scratch: 3, stick: 0, gulls: 0, joy_run: 0, look_far: 0 },
  };
  const NOON = [11.5, 15]; // calm at noon: the lively ones weigh a third

  function periodAt(h) {
    if (h >= 6 && h < 8) return "dawn";
    if (h >= 8 && h < 18.5) return "day";
    if (h >= 18.5 && h < 20.5) return "dusk";
    return "night";
  }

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

  // The nominal length of a whim (ms).
  function lengthOf(id) {
    return WHIMS[id].phases.reduce((s, p) => s + p.ms, 0);
  }

  // Which whim, or null: by weight for the period (or the hour), scaled by her energy (0..1); in the rain only the
  // calm ones and only under the umbrella; never `last` again.
  function nextWhim(ctx, rnd) {
    const c = ctx || {};
    const random = rnd || Math.random;
    if (c.rain && !c.underUmbrella) return null;
    const period = c.period || periodAt(typeof c.hour === "number" ? c.hour : 12);
    const noon = typeof c.hour === "number" && c.hour >= NOON[0] && c.hour < NOON[1];
    const energy = typeof c.energy === "number" ? Math.max(0, Math.min(1, c.energy)) : 0.7;
    const table = WEIGHTS[period] || WEIGHTS.day;
    const pool = [];
    let total = 0;
    for (const id of IDS) {
      if (id === c.last) continue;
      if (c.rain && WHIMS[id].lively) continue;
      if (c.exclude && c.exclude.includes(id)) continue;
      let w = table[id];
      if (WHIMS[id].lively) w *= (noon ? 0.33 : 1) * (0.25 + energy);
      else w *= 1.4 - energy * 0.6;
      if (w > 0) {
        pool.push([id, w]);
        total += w;
      }
    }
    if (!total) return null;
    let r = random() * total;
    for (const [id, w] of pool) {
      r -= w;
      if (r <= 0) return id;
    }
    return pool[pool.length - 1][0];
  }

  // The wait until the next one (ms): the level's mean, jittered between half and one and a half of it.
  function gapMs(level, rnd) {
    const rate = RATE[level] || RATE.normal;
    return (3600000 / rate) * (0.5 + (rnd || Math.random)());
  }

  // The scheduler she keeps: her energy, the last hour's calm share and when the next whim is due.
  // tick(dtMs, t, kind) counts her time ("calm", "lively" or "asleep"); poll(t, ctx) says which whim starts now,
  // or null (ctx: { free, hour, period, rain, underUmbrella }).
  function createScheduler(options) {
    const o = options || {};
    const rnd = o.random || Math.random;
    let level = LEVELS.includes(o.liveliness) ? o.liveliness : "normal";
    let nextAt = null;
    let last = null;
    let energy = 0.8;
    const buckets = new Map(); // minute → { calm, awake }

    function window(t) {
      const now = Math.floor(t / 60000);
      let calm = 0;
      let awake = 0;
      for (const [m, b] of buckets) {
        if (m <= now - WINDOW_MIN) buckets.delete(m);
        else {
          calm += b.calm;
          awake += b.awake;
        }
      }
      return { calm, awake };
    }

    return {
      get liveliness() {
        return level;
      },
      get energy() {
        return energy;
      },
      get last() {
        return last;
      },
      get nextAt() {
        return nextAt;
      },
      setLiveliness(l) {
        if (!LEVELS.includes(l)) return false;
        if (l !== level) {
          level = l;
          nextAt = null; // applied live: the next one comes at the new pace
        }
        return true;
      },
      tick(dtMs, t, kind) {
        if (kind === "lively") energy = Math.max(0, energy - dtMs / 600000);
        else energy = Math.min(1, energy + dtMs / (kind === "asleep" ? 900000 : 1500000));
        if (kind === "asleep") return;
        const m = Math.floor(t / 60000);
        const b = buckets.get(m) || { calm: 0, awake: 0 };
        b.awake += dtMs;
        if (kind === "calm") b.calm += dtMs;
        buckets.set(m, b);
      },
      calmShare(t) {
        const w = window(t);
        return w.awake ? w.calm / w.awake : 1;
      },
      // Would a lively whim of `id` bring the last hour's calm share under the floor?
      overBudget(t, id) {
        if (!WHIMS[id].lively) return false;
        const w = window(t);
        const len = lengthOf(id);
        return w.calm / (w.awake + len) < CALM_FLOOR;
      },
      poll(t, ctx) {
        if (nextAt === null) nextAt = t + gapMs(level, rnd);
        if (t < nextAt) return null;
        const c = ctx || {};
        if (!c.free) return null;
        const id = nextWhim({ ...c, energy, last, liveliness: level }, rnd);
        if (!id || this.overBudget(t, id)) {
          nextAt = t + RETRY_MS;
          return null;
        }
        last = id;
        nextAt = t + lengthOf(id) + gapMs(level, rnd);
        return id;
      },
      // A whim started by hand (the Laboratorio): it counts as the last one.
      started(id, t) {
        last = id;
        nextAt = t + lengthOf(id) + gapMs(level, rnd);
      },
    };
  }

  // Replays hours alone (no visits) at 1 s steps: the autopilot's states (scene/autopilot.js) and the whims
  // between them. options: { from (hour, 0), hours (24), rain (boolean or (hour) => boolean), liveliness }.
  // Returns the time per kind (states and whims, ms), her awake and calm time, the whims in order, and whether she
  // ever left the umbrella in the rain.
  function simulate(seed, options) {
    const o = options || {};
    const autopilot = typeof module === "object" && module.exports ? require("./autopilot.js") : (self.FM || {}).autopilot;
    const rnd = seeded(seed);
    const sched = createScheduler({ random: rnd, liveliness: o.liveliness });
    const from = typeof o.from === "number" ? o.from : 0;
    const hours = typeof o.hours === "number" ? o.hours : 24;
    const rainAt = typeof o.rain === "function" ? o.rain : () => Boolean(o.rain);
    const STEP = 1000;
    const out = { time: {}, awake: 0, calm: 0, whims: [], log: [], leftUmbrella: false };
    let whim = null;
    let whimEnd = 0;
    for (let t = 0; t < hours * 3600000; t += STEP) {
      const hour = (from + t / 3600000) % 24;
      const state = autopilot.estelitaAt(hour, Math.floor(t / 1000 / 150));
      const rain = rainAt(hour);
      const asleep = state === "sleeping";
      // In the rain she lies under the umbrella (scene/life.js shelterFor): calm, unless it is time to sleep.
      let kind = asleep ? "sleeping" : rain ? "sheltering" : state;
      if (whim && (asleep || t >= whimEnd)) whim = null;
      if (!whim && !asleep) {
        const free = rain || CALM_STATES.includes(state);
        const id = sched.poll(t, { free, hour, rain, underUmbrella: rain });
        if (id) {
          whim = id;
          whimEnd = t + lengthOf(id);
          out.whims.push(id);
          out.log.push({ at: t, hour, id, rain });
          if (rain && WHIMS[id].lively) out.leftUmbrella = true;
        }
      }
      if (whim) kind = whim;
      out.time[kind] = (out.time[kind] || 0) + STEP;
      const calm = kind === "sheltering" || CALM_STATES.includes(kind) || CALM.includes(kind);
      if (!asleep) {
        out.awake += STEP;
        if (calm) out.calm += STEP;
      }
      sched.tick(STEP, t, asleep ? "asleep" : calm ? "calm" : "lively");
    }
    return out;
  }

  function simulateDay(seed, weather, liveliness) {
    return simulate(seed, { from: 0, hours: 24, rain: weather && weather.rain, liveliness });
  }

  return { WHIMS, IDS, LIVELY, CALM, CALM_STATES, LEVELS, RATE, CALM_FLOOR, periodAt, seeded, lengthOf, nextWhim, gapMs, createScheduler, simulate, simulateDay };
});
