// Life on the beach: gulls, sanderlings running with the foam, other dogs, people walking by, a fisherman on
// the pier at dawn. Everything is random (who, when, which side, how long), capped so the beach is never
// cluttered, kept above the overlay cards, and quieter at night.
//
// Estelita and the beach talk through two calls: life.interest(x, y) tells her what is worth looking at
// (someone waiting to greet her, a dog, a bird), and life.update(..., dog) lets people and birds react to her.
//
// Dev API (for the dev center; no UI here), on the live beach:
// - FM.life.trigger(kind): kind is one of FM.life.TRIGGERS: "seagulls", "shorebirds", "dog", "person",
//   "person_greets", "jogger", "leash", "mate", "chair", "fisherman". Returns false for an unknown kind.
// - FM.life.setDensity(d): 0 (nobody comes) .. 1 (normal) .. 2 (twice as often, one more of each at a time).
// - FM.life.clear(): everyone leaves the beach at once.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const LANE_BOTTOM = 566; // feet never go lower: the overlay cards live below
  // Sizes against Estelita (shoulder about 86 of her units): an adult is about 2.3 times her shoulder,
  // other dogs from small to her size, gulls and sanderlings at life size.
  const PERSON_SCALE = 0.95;
  const DOG_SCALE = 0.9;

  // Seconds between arrivals, per kind and time of day. null: never.
  const RATES = {
    dawn: { person: [35, 80], dog: [90, 200], gulls: [40, 90], sanderlings: [40, 90] },
    day: { person: [22, 65], dog: [55, 140], gulls: [30, 80], sanderlings: [45, 110] },
    dusk: { person: [30, 80], dog: [80, 170], gulls: [60, 140], sanderlings: [90, 200] },
    night: { person: [150, 320], dog: [240, 480], gulls: null, sanderlings: null },
  };
  const CAPS = { person: 2, dog: 1, gulls: 1, sanderlings: 1 };
  const TRIGGERS = ["seagulls", "shorebirds", "dog", "person", "person_greets", "jogger", "leash", "mate", "chair", "fisherman"];
  let live = null; // the beach on screen, for FM.life.trigger() and friends

  const SKIN = ["#f1c7a5", "#e3b08a", "#c98f66", "#9e6c4b", "#6f4a35"];
  const TOPS = ["#e4572e", "#2e86ab", "#f3c13a", "#f5f2ea", "#3a3a3a", "#7fb069", "#d17aa9", "#4b5d67", "#f28f3b", "#1f7a8c"];
  const BOTTOMS = ["#2b3a55", "#4f4f4f", "#c2b280", "#1f6f8b", "#8c2f39", "#3d5a3d"];
  const HAIR = ["#1d1a17", "#3b2a20", "#6b4a2b", "#a87c4f", "#d9c08c", "#9a9a9a"];
  const DOG_COATS = [
    { body: "#c9a266", belly: "#e2c89a", ears: "flop", tail: "straight" }, // yellow lab
    { body: "#3a2516", belly: "#4a3020", ears: "flop", tail: "straight" }, // chocolate
    { body: "#f1ede6", belly: "#ffffff", ears: "up", tail: "curl" }, // white mutt
    { body: "#9a6a3a", belly: "#d8b88c", ears: "semi", tail: "plume" }, // caramel street dog
    { body: "#d49a55", belly: "#f0d2a2", ears: "flop", tail: "plume" }, // golden
    { body: "#2b2b2b", belly: "#c9a266", ears: "up", tail: "straight" }, // black and tan shepherd
    { body: "#7c7c7c", belly: "#d9d9d9", ears: "semi", tail: "curl" }, // grey
    { body: "#f3efe8", belly: "#f3efe8", ears: "flop", tail: "straight", spots: "#2a2a2a" }, // dalmatian-ish
  ];

  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function scaleAt(y) {
    return FM.estelita.scaleAt(y);
  }

  // Night tints everything toward the blue of the sky.
  function tint(color, light) {
    return light >= 0.99 ? color : FM.beach.mixColor(color, "#1a2238", (1 - light) * 0.55);
  }

  function create(options) {
    const opts = options || {};
    const rnd = opts.random || Math.random;
    const sfx = opts.sfx || null;
    const entities = [];
    const next = {};
    let lastGreet = -120000;
    let nextId = 1;
    let fisherman = null;
    let density = 1;
    const pending = [];

    function laneY(t, env, x, near) {
      const foam = FM.beach.shoreline(t, env.waves, x);
      return clamp(foam + (near ? 18 + rnd() * 40 : 30 + rnd() * 70), foam + 16, LANE_BOTTOM);
    }

    function count(kind) {
      return entities.filter((e) => e.kind === kind && !e.leashed).length;
    }

    // ---- spawning -------------------------------------------------------------------------------------

    function spawnPerson(t, env, dogInfo, forced, greets) {
      const dir = rnd() < 0.5 ? 1 : -1;
      const night = env.period === "night";
      const r = rnd();
      const style = forced || (r < 0.18 && !night ? "jog" : r < 0.38 ? "leash" : r < 0.5 && !night ? "mate" : r < 0.6 && env.period !== "night" ? "chair" : "walk");
      const x = dir === 1 ? -60 : W + 60;
      const person = {
        kind: "person", id: nextId++, x, y: laneY(t, env, 640, style === "jog"), dir, style,
        speed: style === "jog" ? 120 + rnd() * 40 : 46 + rnd() * 22, phase: rnd(), drift: rnd() * 10,
        height: 185 + rnd() * 30, skin: pick(rnd, SKIN), top: pick(rnd, TOPS), bottom: pick(rnd, BOTTOMS),
        hair: pick(rnd, HAIR), longHair: rnd() < 0.4, shorts: !night && rnd() < 0.55, hat: night ? "none" : pick(rnd, ["none", "none", "cap", "sunhat", "bucket"]),
        hatColor: pick(rnd, TOPS), flashlight: night, wave: 0, crouch: 0, pet: 0, sit: 0, greet: null,
        sitAt: style === "chair" && rnd() < 0.6 ? 300 + rnd() * 680 : null, sitUntil: 0,
      };
      const canGreet = !dogInfo.asleep && style !== "jog" && t - lastGreet > 50000 && !entities.some((e) => e.greet);
      if (greets === true || (greets === undefined && canGreet && rnd() < 0.42)) person.greet = { state: "walking", stopGap: 90 + rnd() * 80, since: 0 };
      entities.push(person);
      if (style === "leash") entities.push(makeDog(t, env, { owner: person }));
    }

    function makeDog(t, env, extra) {
      const coat = pick(rnd, DOG_COATS);
      const owner = extra && extra.owner;
      const dir = owner ? owner.dir : rnd() < 0.5 ? 1 : -1;
      const running = !owner && rnd() < 0.35;
      return {
        kind: "dog", id: nextId++, leashed: Boolean(owner), owner, coat,
        size: 0.6 + rnd() * 0.5, legs: 0.85 + rnd() * 0.25, snout: 0.8 + rnd() * 0.4, fluffy: rnd() < 0.3,
        x: owner ? owner.x + dir * 60 : dir === 1 ? -80 : W + 80, y: owner ? Math.min(owner.y + 8, LANE_BOTTOM) : laneY(t, env, 640, running), dir,
        speed: owner ? owner.speed : running ? 160 + rnd() * 50 : 58 + rnd() * 20, running, phase: rnd(),
        pauseUntil: 0, met: false, nextBark: t + 4000 + rnd() * 20000, wag: 0, sniff: 0,
      };
    }

    function spawnBirds(kind, t, env, dogInfo) {
      const group = { kind, id: nextId++, birds: [], leaveAt: t + (kind === "gulls" ? 25000 + rnd() * 40000 : 35000 + rnd() * 50000), leaving: false };
      const n = kind === "gulls" ? 1 + Math.floor(rnd() * 3) : 5 + Math.floor(rnd() * 5);
      // Land away from Estelita.
      let cx = 300 + rnd() * 700;
      if (Math.abs(cx - dogInfo.x) < 260) cx = dogInfo.x < 640 ? Math.min(1050, dogInfo.x + 300) : Math.max(250, dogInfo.x - 300);
      const from = rnd() < 0.5 ? -1 : 1;
      for (let i = 0; i < n; i++) {
        const lx = cx + (rnd() - 0.5) * (kind === "gulls" ? 140 : 110);
        group.birds.push({
          x: from === -1 ? -40 - rnd() * 120 : W + 40 + rnd() * 120,
          y: kind === "gulls" ? 140 + rnd() * 100 : FM.beach.SHORE - 40 + rnd() * 20,
          landX: lx, offset: kind === "gulls" ? 30 + rnd() * 60 : 8 + rnd() * 22,
          state: "arrive", flap: rnd() * 6, dir: from === -1 ? 1 : -1, peck: 0, nextMove: t + rnd() * 3000, goalX: lx, speed: 0,
        });
      }
      entities.push(group);
    }

    function schedule(kind, t, env) {
      const r = RATES[env.period] && RATES[env.period][kind];
      next[kind] = r && density > 0 ? t + ((r[0] + rnd() * (r[1] - r[0])) * 1000) / density : t + 60000;
    }

    function runTriggers(t, env, dogInfo) {
      for (const kind of pending) {
        if (kind === "seagulls") spawnBirds("gulls", t, env, dogInfo);
        else if (kind === "shorebirds") spawnBirds("sanderlings", t, env, dogInfo);
        else if (kind === "dog") entities.push(makeDog(t, env));
        else if (kind === "person") spawnPerson(t, env, dogInfo, "walk", false);
        else if (kind === "person_greets") {
          lastGreet = -1e9;
          spawnPerson(t, env, dogInfo, "walk", true);
        } else if (kind === "jogger") spawnPerson(t, env, dogInfo, "jog", false);
        else if (kind === "leash" || kind === "mate" || kind === "chair") spawnPerson(t, env, dogInfo, kind, false);
        else if (kind === "fisherman") forceFisherman = t + 180000;
      }
      pending.length = 0;
    }

    // ---- update ---------------------------------------------------------------------------------------

    let forceFisherman = 0;

    function update(dt, t, env, dogInfo) {
      if (pending.length) runTriggers(t, env, dogInfo);
      for (const kind of ["person", "dog", "gulls", "sanderlings"]) {
        if (next[kind] === undefined) {
          // First arrivals come soon, but not all at once.
          next[kind] = t + (kind === "person" ? 6000 : kind === "gulls" ? 12000 : kind === "sanderlings" ? 20000 : 30000) * (0.5 + rnd());
          continue;
        }
        if (t < next[kind]) continue;
        schedule(kind, t, env);
        if (!RATES[env.period][kind] || density <= 0 || count(kind) >= CAPS[kind] + (density > 1.5 ? 1 : 0)) continue;
        if (kind === "person") spawnPerson(t, env, dogInfo);
        else if (kind === "dog") entities.push(makeDog(t, env));
        else spawnBirds(kind, t, env, dogInfo);
      }

      updateFisherman(t, env);

      for (const e of entities) {
        if (e.kind === "person") updatePerson(e, dt, t, env, dogInfo);
        else if (e.kind === "dog") updateDog(e, dt, t, env, dogInfo);
        else updateBirds(e, dt, t, env, dogInfo);
      }
      for (let i = entities.length - 1; i >= 0; i--) if (entities[i].gone) entities.splice(i, 1);
    }

    function updatePerson(p, dt, t, env, dogInfo) {
      const s = scaleAt(p.y);
      let speed = p.speed;
      const g = p.greet;
      if (g) {
        const gap = (dogInfo.x - p.x) * p.dir;
        if (g.state === "walking" && gap > 0 && gap < g.stopGap + 160 && !dogInfo.asleep) g.state = "slowing";
        if (g.state === "slowing") {
          speed = p.speed * clamp((gap - g.stopGap) / 90, 0.25, 1);
          if (gap <= g.stopGap + 2) {
            g.state = "waiting";
            g.since = t;
            lastGreet = t;
          }
        }
        if (g.state === "waiting" || g.state === "petting" || g.state === "bye") speed = 0;
        const spot = greetSpot(p);
        const dogThere = Math.hypot(dogInfo.x - spot[0], (dogInfo.y - spot[1]) * 2) < 26;
        if (g.state === "waiting") {
          p.face = Math.sign(dogInfo.x - p.x) || p.dir;
          if (dogThere) {
            g.state = "petting";
            g.since = t;
            g.petFor = 3500 + rnd() * 3500;
          } else if (t - g.since > 9000) {
            g.state = "bye";
            g.since = t;
          }
        } else if (g.state === "petting" && t - g.since > g.petFor) {
          g.state = "bye";
          g.since = t;
        } else if (g.state === "bye" && t - g.since > 1300) {
          g.state = "done";
          p.face = null;
        }
        p.wave = lerp(p.wave, g.state === "waiting" && !dogThere ? 1 : g.state === "bye" ? 1 : 0, 1 - Math.exp(-dt * 6));
        p.crouch = lerp(p.crouch, g.state === "petting" ? 1 : 0, 1 - Math.exp(-dt * 3.5));
      }
      // Chair: stop, sit a while with the mate, go on.
      if (p.sitAt !== null && Math.abs(p.x - p.sitAt) < 4 && !p.sitUntil) p.sitUntil = t + 40000 + rnd() * 50000;
      if (p.sitUntil && t < p.sitUntil) speed = 0;
      p.sit = lerp(p.sit, p.sitUntil && t < p.sitUntil ? 1 : 0, 1 - Math.exp(-dt * 2));
      if (p.sitUntil && t >= p.sitUntil) p.sitAt = null;

      p.vx = lerp(p.vx || speed, speed, 1 - Math.exp(-dt * 3));
      p.x += p.dir * p.vx * dt * s * 0.55;
      p.phase += (p.vx * dt) / (p.style === "jog" ? 95 : 70);
      p.y += Math.sin(t / 4000 + p.drift) * dt * 2 * clamp(p.vx / p.speed, 0, 1); // wanders only while walking
      p.y = clamp(p.y, FM.beach.shoreline(t, env.waves, p.x) + 14, LANE_BOTTOM);
      if ((p.dir === 1 && p.x > W + 80) || (p.dir === -1 && p.x < -80)) p.gone = true;
    }

    function greetSpot(p) {
      const s = scaleAt(p.y);
      const face = p.face || p.dir;
      return [p.x + face * 92 * s, p.y + 10];
    }

    function updateDog(d, dt, t, env, dogInfo) {
      const s = scaleAt(d.y);
      let speed = d.speed;
      if (d.owner) {
        // On the leash: a few steps ahead of the owner, sniffing when the owner stops.
        const o = d.owner;
        const want = o.x + o.dir * (55 + 10 * Math.sin(t / 2300 + d.phase)) * scaleAt(o.y);
        const gap = (want - d.x) * o.dir;
        speed = clamp(o.vx + gap * 1.6, 0, o.speed * 1.6);
        d.dir = o.dir;
        d.y = lerp(d.y, Math.min(o.y + 8, LANE_BOTTOM), 1 - Math.exp(-dt * 2));
        d.sniff = lerp(d.sniff, o.vx < 5 ? 1 : 0, 1 - Math.exp(-dt * 3));
        if (o.gone) d.gone = true;
      } else {
        // Loose: if Estelita is awake and close, stop to meet her for a moment.
        const near = Math.abs(dogInfo.x - d.x) < 150 && Math.abs(dogInfo.y - d.y) < 70 && !dogInfo.asleep;
        if (near && !d.met) {
          d.met = true;
          d.pauseUntil = t + 2000 + rnd() * 2500;
          if (sfx && rnd() < 0.5) setTimeout(() => sfx.bark(d.size > 0.95 ? "big" : d.size < 0.75 ? "small" : "medium", { pan: (d.x - 640) / 640, distance: 0.3 }), 300);
        }
        if (t < d.pauseUntil) {
          speed = 0;
          d.face = Math.sign(dogInfo.x - d.x) || d.dir;
        } else d.face = null;
        if (t > d.nextBark && sfx && rnd() < 0.35) {
          sfx.bark(d.size > 0.95 ? "big" : d.size < 0.75 ? "small" : "medium", { pan: (d.x - 640) / 640, distance: 0.55 });
          d.nextBark = t + 15000 + rnd() * 30000;
        } else if (t > d.nextBark) d.nextBark = t + 15000 + rnd() * 30000;
        if (d.running) d.y = clamp(lerp(d.y, FM.beach.shoreline(t, env.waves, d.x) + 30, 1 - Math.exp(-dt)), 0, LANE_BOTTOM);
        if ((d.dir === 1 && d.x > W + 100) || (d.dir === -1 && d.x < -100)) d.gone = true;
      }
      d.wag = lerp(d.wag, speed < 5 ? 1 : 0.4, 1 - Math.exp(-dt * 3));
      d.vx = lerp(d.vx === undefined ? speed : d.vx, speed, 1 - Math.exp(-dt * 4));
      d.x += d.dir * d.vx * dt * s * 0.55;
      d.phase += (d.vx * dt) / (d.running ? 70 : 34) / d.size;
    }

    function updateBirds(group, dt, t, env, dogInfo) {
      const gulls = group.kind === "gulls";
      let threat = false;
      for (const b of group.birds) {
        if (b.state === "ground" && Math.hypot(dogInfo.x - b.x, (dogInfo.y - b.y) * 2) < (gulls ? 150 : 170)) threat = true;
        for (const e of entities) {
          if ((e.kind === "person" || e.kind === "dog") && b.state === "ground" && Math.hypot(e.x - b.x, (e.y - b.y) * 2) < 90) threat = true;
        }
      }
      if ((threat || t > group.leaveAt) && !group.leaving) {
        group.leaving = true;
        group.leaveDir = dogInfo.x < 640 ? 1 : -1;
      }
      let all = true;
      for (const b of group.birds) {
        b.flap += dt * (gulls ? 7 : 16);
        const foam = FM.beach.shoreline(t, env.waves, b.x);
        if (group.leaving && b.state !== "leave") {
          b.state = "leave";
          b.vx = group.leaveDir * (gulls ? 120 : 220) * (0.85 + rnd() * 0.3);
          b.vy = gulls ? -70 - rnd() * 40 : -25 - rnd() * 15;
          b.dir = group.leaveDir;
        }
        if (b.state === "arrive") {
          const ty = gulls ? foam + b.offset : foam + b.offset;
          const dx = b.landX - b.x;
          const dy = ty - b.y;
          const d = Math.hypot(dx, dy);
          const sp = gulls ? 110 : 190;
          b.dir = Math.sign(dx) || b.dir;
          if (d < 4) b.state = "ground";
          else {
            b.x += (dx / d) * Math.min(d, sp * dt);
            b.y += (dy / d) * Math.min(d, sp * dt);
          }
        } else if (b.state === "ground") {
          if (gulls) {
            // Walk a few steps now and then, peck the sand.
            if (t > b.nextMove) {
              b.goalX = clamp(b.x + (rnd() - 0.5) * 70, 120, 1160);
              b.nextMove = t + 2500 + rnd() * 5000;
            }
            const dx = b.goalX - b.x;
            b.speed = Math.abs(dx) > 2 ? 18 : 0;
            if (b.speed) b.dir = Math.sign(dx);
            b.x += Math.sign(dx) * b.speed * dt;
            b.y = lerp(b.y, Math.max(b.y, foam + 14), 1 - Math.exp(-dt * 2));
            b.peck = b.speed ? 0 : Math.max(0, Math.sin(t / 380 + b.offset)) ** 6;
          } else {
            // Sanderlings: chase the foam down and run back up from it, all the time.
            const ty = foam + b.offset;
            const dy = ty - b.y;
            b.speed = Math.abs(dy) > 1.5 ? 1 : 0;
            b.y += clamp(dy, -110 * dt, 110 * dt);
            if (t > b.nextMove) {
              b.goalX = clamp(b.landX + (rnd() - 0.5) * 120, 100, 1180);
              b.nextMove = t + 1500 + rnd() * 3000;
            }
            const dx = b.goalX - b.x;
            if (Math.abs(dx) > 2) {
              b.x += Math.sign(dx) * 45 * dt;
              b.dir = Math.sign(dx);
              b.speed = 1;
            }
            b.peck = b.speed ? 0 : Math.max(0, Math.sin(t / 160 + b.offset)) ** 4;
          }
        } else {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.vy -= (gulls ? 8 : 3) * dt;
        }
        if (b.state !== "leave" || (b.x > -80 && b.x < W + 80 && b.y > -60)) all = false;
      }
      if (all) group.gone = true;
    }

    function updateFisherman(t, env) {
      const pier = FM.beach.pier;
      const wanted = pier && typeof pier.at === "function" && (env.period === "dawn" || (env.period === "day" && fisherman) || t < forceFisherman);
      if (wanted && !fisherman) fisherman = { along: 0.45 + rnd() * 0.3, top: pick(rnd, TOPS), cast: 0, nextCast: t + 20000 + rnd() * 40000, since: t };
      if (!wanted || (fisherman && env.period === "day" && t > forceFisherman && t - fisherman.since > 600000)) fisherman = null;
      if (fisherman && t > fisherman.nextCast) {
        fisherman.castAt = t;
        fisherman.nextCast = t + 40000 + rnd() * 60000;
      }
    }

    // ---- what Estelita notices ------------------------------------------------------------------------

    function interest(x, y) {
      let best = null;
      let bestScore = Infinity;
      for (const e of entities) {
        if (e.kind === "person" && e.greet && (e.greet.state === "waiting" || e.greet.state === "petting")) {
          const spot = greetSpot(e);
          return { kind: "greet", id: e.id, x: e.x, y: e.y, spot };
        }
        if (e.kind === "dog") {
          const d = Math.abs(e.x - x) + Math.abs(e.y - y) * 2;
          if (d < 520 && e.x > -20 && e.x < W + 20 && d < bestScore) {
            best = { kind: "dog", id: e.id, x: e.x, y: e.y };
            bestScore = d;
          }
        } else if (e.kind === "gulls" || e.kind === "sanderlings") {
          for (const b of e.birds) {
            if (b.state !== "ground") continue;
            const d = Math.abs(b.x - x) + Math.abs(b.y - y) * 2 + 200;
            if (d < 480 && d < bestScore) {
              best = { kind: "bird", id: e.id, x: b.x, y: b.y };
              bestScore = d;
            }
          }
        } else if (e.kind === "person") {
          const d = Math.abs(e.x - x) + Math.abs(e.y - y) * 2 + 320;
          if (d < 560 && d < bestScore) {
            best = { kind: "person", id: e.id, x: e.x, y: e.y - 60 };
            bestScore = d;
          }
        }
      }
      return best;
    }

    // ---- drawing --------------------------------------------------------------------------------------

    // layer "back": everything behind Estelita (further from the camera than her), "front": the rest.
    function draw(ctx, t, env, layer, dogY) {
      if (layer === "back") {
        if (fisherman) drawFisherman(ctx, t, env);
        for (const e of entities) if ((e.kind === "gulls" || e.kind === "sanderlings")) drawBirds(ctx, e, t, env, (b) => b.state !== "ground" || b.y < dogY);
      } else {
        for (const e of entities) if ((e.kind === "gulls" || e.kind === "sanderlings")) drawBirds(ctx, e, t, env, (b) => b.state === "ground" && b.y >= dogY);
      }
      // People and dogs, far to near.
      const walkers = entities.filter((e) => (e.kind === "person" || e.kind === "dog") && (layer === "back" ? e.y < dogY : e.y >= dogY));
      walkers.sort((a, b) => a.y - b.y);
      for (const e of walkers) {
        if (e.kind === "person") drawPerson(ctx, e, t, env);
        else drawDog(ctx, e, t, env);
      }
    }

    function drawPerson(ctx, p, t, env) {
      const s = scaleAt(p.y) * PERSON_SCALE;
      const H = p.height;
      const L = env.light;
      const face = p.face || p.dir;
      const jog = p.style === "jog";
      const moving = clamp((p.vx || 0) / 20, 0, 1);
      const cyc = p.phase * Math.PI * 2;
      const swing = (jog ? 0.75 : 0.42) * moving;
      const crouch = p.crouch;
      const sit = p.sit;
      const bob = Math.abs(Math.sin(cyc)) * (jog ? 5 : 2) * moving;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(s * face, s);
      ctx.lineCap = "round";

      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 26, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      if (p.flashlight) {
        const g = ctx.createRadialGradient(70, 0, 4, 70, 0, 90);
        g.addColorStop(0, "rgba(255,240,200,0.35)");
        g.addColorStop(1, "rgba(255,240,200,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(70, 0, 90, 16, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (sit > 0.01 && p.style === "chair") drawChair(ctx, H, sit, L);

      const hipH = lerp(lerp(H * 0.52 - bob, H * 0.3, crouch), H * 0.3, sit);
      const lean = (jog ? 0.18 : 0.04) * moving + crouch * 0.55 - sit * 0.08;
      const hip = [sit * -6, -hipH];
      const thigh = H * 0.25;
      const shin = H * 0.25;
      const legColor = tint(p.bottom, L);
      const skin = tint(p.skin, L);
      for (const side of [-1, 1]) {
        const a = Math.sin(cyc + (side === 1 ? 0 : Math.PI)) * swing;
        const knee0 = Math.max(0, Math.sin(cyc + (side === 1 ? 0 : Math.PI) + 1.2)) * (jog ? 1.3 : 0.7) * moving;
        // Crouching folds the knees forward; sitting puts the thighs level and the shins down.
        const tA = lerp(lerp(a, -1.1 - side * 0.15, crouch), -1.45, sit);
        const sA = lerp(lerp(a - knee0, 0.6, crouch), 0.05, sit);
        const kneeX = hip[0] - Math.sin(tA) * thigh;
        const kneeY = hip[1] + Math.cos(tA) * thigh;
        const footX = kneeX - Math.sin(sA) * shin;
        const footY = Math.min(0, kneeY + Math.cos(sA) * shin);
        ctx.strokeStyle = side === 1 ? legColor : FM.beach.mixColor(legColor, "#000000", 0.25);
        ctx.lineWidth = H * 0.075;
        ctx.beginPath();
        ctx.moveTo(hip[0], hip[1]);
        ctx.lineTo(kneeX, kneeY);
        if (!p.shorts) ctx.lineTo(footX, footY);
        ctx.stroke();
        if (p.shorts) {
          ctx.strokeStyle = side === 1 ? skin : FM.beach.mixColor(skin, "#000000", 0.2);
          ctx.lineWidth = H * 0.055;
          ctx.beginPath();
          ctx.moveTo(lerp(hip[0], kneeX, 0.55), lerp(hip[1], kneeY, 0.55));
          ctx.lineTo(kneeX, kneeY);
          ctx.lineTo(footX, footY);
          ctx.stroke();
        }
        ctx.strokeStyle = tint("#3a3a3a", L);
        ctx.lineWidth = H * 0.05;
        ctx.beginPath();
        ctx.moveTo(footX - 2, footY - 2);
        ctx.lineTo(footX + H * 0.06, footY - 1);
        ctx.stroke();
      }

      // Torso.
      const shoulder = [hip[0] + Math.sin(lean) * H * 0.3, hip[1] - Math.cos(lean) * H * 0.3];
      ctx.strokeStyle = tint(p.top, L);
      ctx.lineWidth = H * 0.15;
      ctx.beginPath();
      ctx.moveTo(hip[0], hip[1] - H * 0.02);
      ctx.lineTo(shoulder[0], shoulder[1]);
      ctx.stroke();

      // Arms.
      for (const side of [-1, 1]) {
        let a = -Math.sin(cyc + (side === 1 ? 0 : Math.PI)) * swing * 0.9;
        let elbow = jog ? 1.3 : 0.25;
        if (side === 1 && p.wave > 0.02) {
          a = lerp(a, Math.PI * 0.95 + Math.sin(t / 140) * 0.35, p.wave);
          elbow = lerp(elbow, 0.3, p.wave);
        }
        if (side === 1 && crouch > 0.02) {
          a = lerp(a, 0.9 + Math.sin(t / 300) * 0.25 * crouch, crouch);
          elbow = lerp(elbow, 0.2, crouch);
        }
        if (side === -1 && p.style === "mate") {
          a = 0.35;
          elbow = 1.9;
        }
        if (side === 1 && p.style === "leash") {
          a = lerp(a, 0.55, 1 - p.wave);
          elbow = 0.4;
        }
        if (side === -1 && p.style === "chair" && sit < 0.5) {
          a = Math.PI * 0.8;
          elbow = 2.2;
        }
        if (p.flashlight && side === 1) {
          a = 0.7;
          elbow = 0.3;
        }
        const upper = H * 0.16;
        const fore = H * 0.15;
        const e = [shoulder[0] + Math.sin(a) * upper, shoulder[1] + Math.cos(a) * upper];
        const h = [e[0] + Math.sin(a + elbow) * fore, e[1] + Math.cos(a + elbow) * fore];
        ctx.strokeStyle = side === 1 ? tint(p.top, L) : FM.beach.mixColor(tint(p.top, L), "#000000", 0.2);
        ctx.lineWidth = H * 0.055;
        ctx.beginPath();
        ctx.moveTo(shoulder[0], shoulder[1]);
        ctx.lineTo(e[0], e[1]);
        ctx.stroke();
        ctx.strokeStyle = skin;
        ctx.lineWidth = H * 0.045;
        ctx.beginPath();
        ctx.moveTo(e[0], e[1]);
        ctx.lineTo(h[0], h[1]);
        ctx.stroke();
        if (side === 1) p.hand = [p.x + h[0] * s * face, p.y + h[1] * s];
        if (side === -1 && p.style === "mate") drawMate(ctx, h, H, L);
        if (side === -1 && p.style === "chair" && sit < 0.5) drawFoldedChair(ctx, h, H, L);
        if (side === 1 && p.flashlight) {
          ctx.fillStyle = "#fff6d0";
          ctx.beginPath();
          ctx.arc(h[0], h[1], H * 0.02, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Head, hair, hat.
      const head = [shoulder[0] + Math.sin(lean) * H * 0.08, shoulder[1] - H * 0.085];
      if (p.longHair) {
        ctx.fillStyle = tint(p.hair, L);
        ctx.beginPath();
        ctx.ellipse(head[0] - H * 0.035, head[1] + H * 0.035, H * 0.05, H * 0.075, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.arc(head[0], head[1], H * 0.062, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tint(p.hair, L);
      ctx.beginPath();
      ctx.arc(head[0] - H * 0.008, head[1] - H * 0.012, H * 0.062, Math.PI * 0.95, Math.PI * 2.1);
      ctx.fill();
      if (p.hat === "cap") {
        ctx.fillStyle = tint(p.hatColor, L);
        ctx.beginPath();
        ctx.arc(head[0], head[1] - H * 0.01, H * 0.064, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(head[0], head[1] - H * 0.018, H * 0.09, H * 0.016);
      } else if (p.hat === "sunhat" || p.hat === "bucket") {
        ctx.fillStyle = tint(p.hat === "sunhat" ? "#d9c38b" : p.hatColor, L);
        ctx.beginPath();
        ctx.ellipse(head[0], head[1] - H * 0.035, H * (p.hat === "sunhat" ? 0.12 : 0.085), H * 0.018, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(head[0], head[1] - H * 0.03, H * 0.058, Math.PI, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawMate(ctx, hand, H, L) {
      ctx.fillStyle = tint("#8a5a2b", L);
      ctx.beginPath();
      ctx.ellipse(hand[0], hand[1] - H * 0.02, H * 0.022, H * 0.026, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = tint("#c9c9c9", L);
      ctx.lineWidth = H * 0.006;
      ctx.beginPath();
      ctx.moveTo(hand[0], hand[1] - H * 0.04);
      ctx.lineTo(hand[0] + H * 0.012, hand[1] - H * 0.07);
      ctx.stroke();
      // Thermos under the arm.
      ctx.fillStyle = tint("#3c6e47", L);
      ctx.fillRect(hand[0] - H * 0.09, hand[1] - H * 0.13, H * 0.035, H * 0.11);
    }

    function drawFoldedChair(ctx, hand, H, L) {
      ctx.strokeStyle = tint("#cfcfcf", L);
      ctx.lineWidth = H * 0.012;
      ctx.beginPath();
      ctx.moveTo(hand[0] - H * 0.02, hand[1] - H * 0.02);
      ctx.lineTo(hand[0] - H * 0.16, hand[1] + H * 0.2);
      ctx.moveTo(hand[0] + H * 0.02, hand[1] - H * 0.01);
      ctx.lineTo(hand[0] - H * 0.11, hand[1] + H * 0.22);
      ctx.stroke();
      ctx.fillStyle = tint("#2e86ab", L);
      ctx.beginPath();
      ctx.moveTo(hand[0] - H * 0.04, hand[1] + H * 0.02);
      ctx.lineTo(hand[0] - H * 0.13, hand[1] + H * 0.18);
      ctx.lineTo(hand[0] - H * 0.09, hand[1] + H * 0.19);
      ctx.lineTo(hand[0] - H * 0.0, hand[1] + H * 0.03);
      ctx.fill();
    }

    function drawChair(ctx, H, sit, L) {
      ctx.globalAlpha = sit;
      ctx.strokeStyle = tint("#cfcfcf", L);
      ctx.lineWidth = H * 0.012;
      ctx.beginPath();
      ctx.moveTo(-H * 0.12, 0);
      ctx.lineTo(H * 0.1, -H * 0.27);
      ctx.moveTo(H * 0.1, 0);
      ctx.lineTo(-H * 0.12, -H * 0.27);
      ctx.moveTo(-H * 0.14, -H * 0.27);
      ctx.lineTo(-H * 0.2, -H * 0.55);
      ctx.stroke();
      ctx.fillStyle = tint("#2e86ab", L);
      ctx.beginPath();
      ctx.moveTo(-H * 0.14, -H * 0.27);
      ctx.lineTo(H * 0.1, -H * 0.27);
      ctx.lineTo(H * 0.08, -H * 0.31);
      ctx.lineTo(-H * 0.19, -H * 0.55);
      ctx.lineTo(-H * 0.21, -H * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    function drawDog(ctx, d, t, env) {
      const s = scaleAt(d.y) * DOG_SCALE * d.size;
      const L = env.light;
      const face = d.face || d.dir;
      const body = tint(d.coat.body, L);
      const belly = tint(d.coat.belly, L);
      const far = FM.beach.mixColor(body, "#000000", 0.3);
      const moving = clamp((d.vx || 0) / 15, 0, 1);
      const cyc = d.phase * Math.PI * 2;
      const legH = 46 * d.legs;
      const amp = (d.running ? 0.75 : 0.45) * moving;
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.scale(s * face, s);
      ctx.lineCap = "round";

      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      const legs = [[24, 0, far], [-22, Math.PI, far], [28, Math.PI, body], [-18, 0, body]];
      const drawLeg = ([x, off, color], i) => {
        const a = Math.sin(cyc + off + (d.running && i % 2 ? 0.6 : 0)) * amp;
        const knee = [x + Math.sin(a) * legH * 0.5, -legH + Math.cos(a) * legH * 0.5];
        const bend = Math.max(0, Math.sin(cyc + off + 1.3)) * 0.9 * moving * (x > 0 ? -1 : 1);
        const foot = [knee[0] + Math.sin(a + bend) * legH * 0.5, Math.min(0, knee[1] + Math.cos(a + bend) * legH * 0.5)];
        ctx.strokeStyle = color;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(x, -legH);
        ctx.lineTo(knee[0], knee[1]);
        ctx.lineTo(foot[0], foot[1]);
        ctx.stroke();
      };
      drawLeg(legs[0], 0);
      drawLeg(legs[1], 1);

      // Tail.
      const wag = Math.sin(t / (d.wag > 0.6 ? 90 : 160)) * 0.5 * d.wag;
      ctx.strokeStyle = body;
      ctx.lineWidth = d.coat.tail === "plume" ? 9 : 5;
      ctx.beginPath();
      ctx.moveTo(-30, -legH - 6);
      if (d.coat.tail === "curl") ctx.quadraticCurveTo(-44, -legH - 34 + wag * 8, -28 + wag * 6, -legH - 26);
      else ctx.quadraticCurveTo(-46, -legH - 14 + wag * 14, -54 + wag * 4, -legH - 24 + wag * 18);
      ctx.stroke();

      // Body.
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(16, -legH - 8, 22, 16, 0, 0, Math.PI * 2);
      ctx.ellipse(-2, -legH - 6, 22, 13, 0, 0, Math.PI * 2);
      ctx.ellipse(-20, -legH - 7, 16, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = belly;
      ctx.beginPath();
      ctx.ellipse(12, -legH + 2, 16, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      if (d.coat.spots) {
        ctx.fillStyle = tint(d.coat.spots, L);
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.arc(-24 + i * 9, -legH - 12 + ((i * 7) % 11), 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (d.fluffy) {
        ctx.fillStyle = body;
        for (let i = 0; i < 7; i++) {
          ctx.beginPath();
          ctx.arc(-28 + i * 9, -legH - 20 - (i % 2) * 3, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      drawLeg(legs[2], 2);
      drawLeg(legs[3], 3);

      // Head: sniffing lowers it.
      const sniff = d.sniff || 0;
      const hx = 36 + sniff * 6;
      const hy = -legH - 22 + sniff * 30;
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(28 + sniff * 3, -legH - 14 + sniff * 14, 9, 14, 0.5 + sniff * 0.6, 0, Math.PI * 2);
      ctx.ellipse(hx, hy, 11, 9.5, 0, 0, Math.PI * 2);
      ctx.ellipse(hx + 11 * d.snout, hy + 3, 10 * d.snout, 5.5, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#111111";
      ctx.beginPath();
      ctx.arc(hx + 20 * d.snout, hy + 2, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hx + 3, hy - 3, 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = d.coat.ears === "flop" ? FM.beach.mixColor(body, "#000000", 0.15) : body;
      ctx.beginPath();
      if (d.coat.ears === "up") {
        ctx.moveTo(hx - 8, hy - 6);
        ctx.lineTo(hx - 6, hy - 22);
        ctx.lineTo(hx + 1, hy - 8);
      } else if (d.coat.ears === "semi") {
        ctx.moveTo(hx - 8, hy - 6);
        ctx.quadraticCurveTo(hx - 6, hy - 18, hx + 2, hy - 12);
        ctx.lineTo(hx + 1, hy - 6);
      } else {
        ctx.ellipse(hx - 6, hy + 2, 5, 10, 0.3, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();

      if (d.owner && d.owner.hand) {
        const collar = [d.x + face * (hx - 10) * s, d.y + (hy + 6) * s];
        const hand = d.owner.hand;
        ctx.strokeStyle = tint("#c0392b", L);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(hand[0], hand[1]);
        ctx.quadraticCurveTo((hand[0] + collar[0]) / 2, Math.max(hand[1], collar[1]) + 14, collar[0], collar[1]);
        ctx.stroke();
      }
    }

    function drawBirds(ctx, group, t, env, filter) {
      const gulls = group.kind === "gulls";
      const L = env.light;
      for (const b of group.birds) {
        if (!filter(b)) continue;
        const flying = b.state !== "ground";
        const s = flying ? (gulls ? 1.3 : 1) * (0.6 + Math.min(1, Math.max(0, (b.y - 120) / 400)) * 0.6) : scaleAt(b.y) * (gulls ? 1.5 : 1.15);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.scale(s * b.dir, s);
        if (gulls) drawGull(ctx, b, flying, L);
        else drawSanderling(ctx, b, flying, L, t);
        ctx.restore();
      }
    }

    function drawGull(ctx, b, flying, L) {
      const white = tint("#f7f7f4", L);
      const grey = tint("#a9b1b8", L);
      if (flying) {
        const wing = Math.sin(b.flap) * 0.7;
        ctx.strokeStyle = grey;
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-16, -8 - wing * 14);
        ctx.quadraticCurveTo(-6, -4, 0, 0);
        ctx.quadraticCurveTo(6, -4, 16, -8 - wing * 14);
        ctx.stroke();
        ctx.fillStyle = white;
        ctx.beginPath();
        ctx.ellipse(0, 0, 8, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.fillStyle = "rgba(0,0,0,0.16)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 11, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      const step = b.speed ? Math.sin(b.flap * 1.5) * 2 : 0;
      ctx.strokeStyle = tint("#d9a07a", L);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-1, -8);
      ctx.lineTo(-1 + step, 0);
      ctx.moveTo(2, -8);
      ctx.lineTo(2 - step, 0);
      ctx.stroke();
      ctx.fillStyle = white;
      ctx.beginPath();
      ctx.ellipse(0, -14, 12, 6.5, -0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = grey;
      ctx.beginPath();
      ctx.ellipse(-3, -16, 10, 4.5, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tint("#222222", L);
      ctx.beginPath();
      ctx.moveTo(-12, -16);
      ctx.lineTo(-18, -14);
      ctx.lineTo(-11, -13);
      ctx.fill();
      const peck = b.peck || 0;
      const hx = 10 + peck * 3;
      const hy = -22 + peck * 14;
      ctx.fillStyle = white;
      ctx.beginPath();
      ctx.arc(hx, hy, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tint("#f2c12e", L);
      ctx.beginPath();
      ctx.moveTo(hx + 3.5, hy - 1);
      ctx.lineTo(hx + 10, hy + 0.5 + peck * 2);
      ctx.lineTo(hx + 3.5, hy + 1.8);
      ctx.fill();
      ctx.fillStyle = "#111111";
      ctx.beginPath();
      ctx.arc(hx + 1.5, hy - 1, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawSanderling(ctx, b, flying, L, t) {
      const back = tint("#b7b2a8", L);
      const belly = tint("#f8f6f0", L);
      if (flying) {
        const wing = Math.sin(b.flap) * 0.8;
        ctx.strokeStyle = back;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-9, -3 - wing * 7);
        ctx.lineTo(0, 0);
        ctx.lineTo(9, -3 - wing * 7);
        ctx.stroke();
        ctx.fillStyle = belly;
        ctx.beginPath();
        ctx.ellipse(0, 0, 5, 2, 0, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      const run = b.speed ? Math.sin(t / 28 + b.offset) * 3 : 0;
      ctx.strokeStyle = "#151515";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(run, 0);
      ctx.moveTo(1, -6);
      ctx.lineTo(1 - run, 0);
      ctx.stroke();
      ctx.fillStyle = belly;
      ctx.beginPath();
      ctx.ellipse(0, -9, 7, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = back;
      ctx.beginPath();
      ctx.ellipse(-1, -10.5, 6.5, 3, -0.1, 0, Math.PI * 2);
      ctx.fill();
      const peck = b.peck || 0;
      ctx.fillStyle = belly;
      ctx.beginPath();
      ctx.arc(5, -12 + peck * 6, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#151515";
      ctx.beginPath();
      ctx.moveTo(7.5, -12 + peck * 6);
      ctx.lineTo(12, -11 + peck * 8);
      ctx.stroke();
    }

    function drawFisherman(ctx, t, env) {
      const at = FM.beach.pier.at(fisherman.along);
      const s = 0.42 + 0.3 * (1 - fisherman.along);
      const L = env.light;
      const cast = fisherman.castAt ? Math.max(0, 1 - (t - fisherman.castAt) / 2500) : 0;
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.scale(-s, s);
      ctx.strokeStyle = tint("#2b3a55", L);
      ctx.lineCap = "round";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(-3, 0);
      ctx.lineTo(-2, -48);
      ctx.moveTo(4, 0);
      ctx.lineTo(2, -48);
      ctx.stroke();
      ctx.strokeStyle = tint(fisherman.top, L);
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(0, -50);
      ctx.lineTo(1, -84);
      ctx.stroke();
      ctx.fillStyle = tint("#c98f66", L);
      ctx.beginPath();
      ctx.arc(2, -96, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tint("#3a3a3a", L);
      ctx.beginPath();
      ctx.arc(2, -98, 8.5, Math.PI, Math.PI * 2);
      ctx.fill();
      // Rod and line; now and then a cast swings it back and out.
      const rodA = -0.9 - Math.sin(cast * Math.PI) * 0.9;
      const hand = [10, -70];
      const tip = [hand[0] + Math.cos(rodA) * 70, hand[1] + Math.sin(rodA) * 70];
      ctx.strokeStyle = tint("#3b2f26", L);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hand[0], hand[1]);
      ctx.lineTo(tip[0], tip[1]);
      ctx.stroke();
      ctx.strokeStyle = "rgba(230,230,230,0.5)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(tip[0], tip[1]);
      ctx.quadraticCurveTo(tip[0] + 30, tip[1] + 40, tip[0] + 50, 60);
      ctx.stroke();
      ctx.restore();
    }

    const api = {
      update, draw, interest, entities,
      trigger(kind) {
        if (!TRIGGERS.includes(kind)) return false;
        pending.push(kind);
        return true;
      },
      setDensity(d) {
        density = clamp(Number(d) || 0, 0, 2);
        for (const kind of Object.keys(next)) delete next[kind];
      },
      clear() {
        entities.length = 0;
        fisherman = null;
        forceFisherman = 0;
      },
    };
    live = api;
    return api;
  }

  FM.life = {
    create, RATES, CAPS, LANE_BOTTOM, TRIGGERS,
    trigger: (kind) => Boolean(live && live.trigger(kind)),
    setDensity: (d) => live && live.setDensity(d),
    clear: () => live && live.clear(),
  };
})(typeof self !== "undefined" ? self : this);
