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
  // Everyone is sized in meters through the shared perspective (scene/space.js) and drawn in Estelita's
  // units: people with FM.human, dogs on Estelita's own rig (FM.estelita.createRig), birds at life size.
  const WALK_MS = [0.85, 1.35]; // m/s
  const JOG_MS = [2.3, 3.0];
  const DOG_WALK_MS = [0.8, 1.3];
  const DOG_RUN_MS = [2.4, 3.2];
  const BIRD_DRAWN = { gulls: 28, sanderlings: 15 }; // height of the bird drawings, in their own units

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

  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
  // What happens on the beach, for the dev center's activity feed (scene/activity.js).
  const report = (event) => FM.activity && FM.activity.emit(event);
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Screen pixels per shared unit on ground row y, and units for a speed in meters per second.
  function scaleAt(y) {
    return FM.estelita.scaleAt(y);
  }
  function units(meters) {
    return meters / FM.estelita.UNIT_M;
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
      const x = dir === 1 ? -70 : W + 70;
      const ms = style === "jog" ? JOG_MS : WALK_MS;
      const person = {
        kind: "person", id: nextId++, x, y: 0, lane: laneY(t, env, 640, style === "jog"), dir, style,
        speed: units(ms[0] + rnd() * (ms[1] - ms[0])), vx: 0, heading: dir === 1 ? 0 : Math.PI, drift: rnd() * 10,
        human: FM.human.create(FM.human.randomLook(rnd, night)),
        prop: style === "mate" || style === "chair" ? style : night ? "flashlight" : null,
        wave: 0, crouch: 0, pet: 0, sit: 0, greet: null, face: null,
        sitAt: style === "chair" && rnd() < 0.6 ? 300 + rnd() * 680 : null, sitUntil: 0,
      };
      person.vx = person.speed;
      person.y = person.lane;
      person.x = entryX(dir, person.y, FM.space.FOOTPRINT.person);
      const canGreet = !dogInfo.asleep && style !== "jog" && t - lastGreet > 50000 && !entities.some((e) => e.greet);
      if (greets === true || (greets === undefined && canGreet && rnd() < 0.42)) person.greet = { state: "walking", stopGap: 90 + rnd() * 80, since: 0 };
      entities.push(person);
      report({ kind: "person", style, dir, greets: Boolean(person.greet) });
      if (style === "leash") entities.push(makeDog(t, env, { owner: person }));
    }

    // Off-screen start for someone arriving from one side: further out if that spot is taken.
    function entryX(dir, y, r) {
      let x = dir === 1 ? -80 : W + 80;
      for (let i = 0; i < 12; i++) {
        const g = FM.space.toGround(x, y);
        const taken = entities.some((e) => {
          if (e.kind !== "person" && e.kind !== "dog") return false;
          const o = FM.space.toGround(e.x, e.y || y);
          return Math.hypot(o.X - g.X, o.Z - g.Z) < r + radius(e) + 0.5;
        });
        if (!taken) return x;
        x -= dir * (1.3 * FM.space.ppm(y));
      }
      return x;
    }

    function makeDog(t, env, extra) {
      const breedKey = pick(rnd, Object.keys(FM.estelita.BREEDS));
      const breed = FM.estelita.BREEDS[breedKey];
      const owner = extra && extra.owner;
      const dir = owner ? owner.dir : rnd() < 0.5 ? 1 : -1;
      if (!owner) report({ kind: "dog", breed: breedKey, dir, leashed: false });
      const running = !owner && rnd() < 0.35;
      const ms = running ? DOG_RUN_MS : DOG_WALK_MS;
      const lane = owner ? Math.min(owner.y + 8, LANE_BOTTOM) : laneY(t, env, 640, running);
      const d = {
        kind: "dog", id: nextId++, leashed: Boolean(owner), owner, breed, rig: FM.estelita.createRig(breed, rnd),
        x: owner ? owner.x + dir * units(0.9) * scaleAt(owner.y) : entryX(dir, lane, breed.withers * 0.7), y: lane, lane, dir,
        heading: dir === 1 ? 0 : Math.PI, omega: 0, speed: owner ? owner.speed : units(ms[0] + rnd() * (ms[1] - ms[0])), vx: 0, running,
        pauseUntil: 0, met: false, nextBark: t + 4000 + rnd() * 20000, sniff: false, excite: 0, phase: rnd(),
      };
      return d;
    }

    // ---- nobody walks through anybody -------------------------------------------------------------------

    // Changing lane (screen row) is a pure step in depth: keep the ground position along the beach, or
    // perspective would slide them sideways.
    function setRow(e, y) {
      if (!e.y || Math.abs(y - e.y) < 1e-6) {
        e.y = y;
        return;
      }
      const X = FM.space.toGround(e.x, e.y).X;
      e.y = y;
      e.x = FM.space.fromGround(X, FM.space.toGround(e.x, y).Z)[0];
    }

    function radius(e) {
      if (e.kind === "person") return e.sit > 0.5 ? FM.space.FOOTPRINT.personSitting : e.crouch > 0.3 ? FM.space.FOOTPRINT.personCrouching : FM.space.FOOTPRINT.person;
      return e.breed.withers * 0.7;
    }

    // Footprints of everyone but Estelita, for her steering.
    function obstacles() {
      const out = [];
      for (const e of entities) if (e.kind === "person" || e.kind === "dog") out.push({ id: e.id, x: e.x, y: e.y, r: radius(e), owner: e.owner });
      return out;
    }

    // Looking ahead along its walk: if someone stands in the way, drift to a free lane beside them and slow
    // down until there is room. Returns the speed factor.
    function giveWay(e, dt, t, env, dogInfo, ignoreEstelita) {
      const me = FM.space.toGround(e.x, e.y);
      const r = radius(e);
      let slow = 1;
      let shiftZ = null;
      const bodies = frameBodies.filter((o) => o.id !== e.id && !(e.owner && o.id === e.owner.id) && !(e.kind === "person" && o.owner === e));
      if (!ignoreEstelita) bodies.push({ id: "estelita", x: dogInfo.x, y: dogInfo.y, r: dogInfo.r || FM.space.FOOTPRINT.estelita });
      for (const o of bodies) {
        const g = FM.space.toGround(o.x, o.y);
        const ahead = (g.X - me.X) * e.dir;
        const side = g.Z - me.Z;
        const need = r + o.r + 0.2;
        if (ahead <= -0.2 || ahead > need + 2.2 || Math.abs(side) >= need) continue;
        // Go around on the side with more room (people keep to the lane band above the overlay cards).
        const nearer = g.Z - need - 0.05;
        const farther = g.Z + need + 0.05;
        const nearerY = FM.space.fromGround(me.X, Math.max(1, nearer))[1];
        shiftZ = nearerY <= LANE_BOTTOM && (side >= 0 || FM.space.fromGround(me.X, farther)[1] < FM.beach.shoreline(t, env.waves, e.x) + 14) ? nearer : farther;
        slow = Math.min(slow, Math.max(0, (ahead - need) / 1.4)); // stop short rather than tread into them
      }
      if (shiftZ !== null) e.avoidY = FM.space.fromGround(me.X, Math.max(1, shiftZ))[1];
      else if (e.avoidY !== undefined && Math.abs(e.y - e.lane) > 0.5) e.avoidY = e.lane;
      else e.avoidY = undefined;
      return slow;
    }

    // Any footprints that still touch are pushed apart on the ground. Each body has a weight along the beach
    // and one in depth: a person is never pushed along their walk (their legs would tread one way while the
    // body slides the other) and only steps a little aside in depth; dogs and Estelita give way to people,
    // a dog standing still barely moves, someone on a chair never does.
    function separate(dogInfo) {
      const bodies = [];
      for (const e of entities) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        if (e.kind === "person") bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: e.sit > 0.5 ? 0 : 0.3 });
        else if ((e.vx || 0) < 5) bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: 0.25 });
        else bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: 0.8 }); // walking: steps aside, never back
      }
      const we = dogInfo.asleep ? 0.4 : 1.4;
      bodies.push({ estelita: true, x: dogInfo.x, y: dogInfo.y, r: dogInfo.r || FM.space.FOOTPRINT.estelita, wx: we, wz: we });
      const move = (body, g, mx, mz) => {
        if (!mx && !mz) return;
        const to = FM.space.fromGround(g.X + mx, Math.max(1, g.Z + mz));
        if (body.estelita) dogInfo.nudge(to[0] - body.x, to[1] - body.y);
        else {
          body.e.x = to[0];
          body.e.y = to[1];
        }
        body.x = to[0];
        body.y = to[1];
      };
      for (let pass = 0; pass < 5; pass++) {
        for (let i = 0; i < bodies.length; i++) {
          for (let j = i + 1; j < bodies.length; j++) {
            const a = bodies[i];
            const b = bodies[j];
            const ga = FM.space.toGround(a.x, a.y);
            const gb = FM.space.toGround(b.x, b.y);
            let nx = gb.X - ga.X;
            let nz = gb.Z - ga.Z;
            const d = Math.hypot(nx, nz) || 1e-6;
            const overlap = a.r + b.r + 0.03 - d;
            if (overlap <= 0) continue;
            nx /= d;
            nz /= d;
            // Push b along +n and a along −n, each by its weights, so that together they open the gap.
            let denom = (a.wx + b.wx) * nx * nx + (a.wz + b.wz) * nz * nz;
            if (denom < 1e-4) {
              // Only depth can move (two people in line): step aside in depth.
              nz = nz >= 0 ? 1 : -1;
              nx = 0;
              denom = a.wz + b.wz;
              if (denom === 0) continue;
            }
            const k = Math.min(overlap / denom, 1.5 / Math.max(0.1, a.wz + b.wz + a.wx + b.wx));
            move(a, ga, -k * a.wx * nx, -k * a.wz * nz);
            move(b, gb, k * b.wx * nx, k * b.wz * nz);
          }
        }
      }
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
      report({ kind: "birds", species: kind });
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
    let frameBodies = []; // everyone's footprint this frame, computed once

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
      frameBodies = obstacles();

      for (const e of entities) {
        if (e.kind === "person") updatePerson(e, dt, t, env, dogInfo);
        else if (e.kind === "dog") updateDog(e, dt, t, env, dogInfo);
        else updateBirds(e, dt, t, env, dogInfo);
      }
      for (let i = entities.length - 1; i >= 0; i--) if (entities[i].gone) entities.splice(i, 1);
      if (dogInfo.nudge) separate(dogInfo);
    }

    // Turn a heading toward a target at a limited rate; returns the turning rate used.
    function steer(e, target, rate, dt) {
      const err = Math.atan2(Math.sin(target - e.heading), Math.cos(target - e.heading));
      const step = Math.max(-rate * dt, Math.min(rate * dt, err * Math.min(1, dt * 8)));
      e.heading += step;
      return step / dt;
    }

    function updatePerson(p, dt, t, env, dogInfo) {
      const s = scaleAt(p.y);
      let speed = p.speed;
      const g = p.greet;
      const dogThere = g && Math.hypot(dogInfo.x - greetSpot(p)[0], (dogInfo.y - greetSpot(p)[1]) * 2) < 28;
      if (g) {
        const gap = (dogInfo.x - p.x) * p.dir;
        if (g.state === "walking" && gap > 0 && gap < g.stopGap + 160 && !dogInfo.asleep) g.state = "slowing";
        if (g.state === "slowing") {
          speed = p.speed * clamp((gap - g.stopGap) / 90, 0.25, 1);
          if (gap <= g.stopGap + 2) {
            g.state = "waiting";
            g.since = t;
            lastGreet = t;
            report({ kind: "greet", phase: "waiting" });
          }
        }
        if (g.state === "waiting" || g.state === "petting" || g.state === "bye") speed = 0;
        if (g.state === "waiting") {
          p.face = Math.atan2((dogInfo.y - p.y) / FM.estelita.K, dogInfo.x - p.x);
          if (dogThere) {
            g.state = "petting";
            g.since = t;
            g.petFor = 3500 + rnd() * 3500;
            report({ kind: "greet", phase: "petting" });
          } else if (t - g.since > 9000) {
            g.state = "bye";
            g.since = t;
          }
        } else if (g.state === "petting" && t - g.since > g.petFor) {
          g.state = "bye";
          g.since = t;
        } else if (g.state === "bye" && t - g.since > 1400) {
          g.state = "done";
          p.face = null;
        }
        p.wave = lerp(p.wave, (g.state === "waiting" && !dogThere) || g.state === "bye" ? 1 : 0, 1 - Math.exp(-dt * 5));
        p.crouch = lerp(p.crouch, g.state === "petting" ? 1 : 0, 1 - Math.exp(-dt * 3));
        if (g.state === "petting") p.pet += dt * 1.3;
      }
      // Is Estelita close and awake? (A seated person may wave at her.)
      const gp = FM.space.toGround(p.x, p.y);
      const gd = FM.space.toGround(dogInfo.x, dogInfo.y);
      p.dogNear = !dogInfo.asleep && Math.hypot(gp.X - gd.X, gp.Z - gd.Z) < 4;
      // Chair: stop, sit a while with the mate, go on.
      if (p.sitAt !== null && Math.abs(p.x - p.sitAt) < 6 && !p.sitUntil) p.sitUntil = t + 40000 + rnd() * 50000;
      if (p.sitUntil && t < p.sitUntil) speed = 0;
      p.sit = lerp(p.sit, p.sitUntil && t < p.sitUntil ? 1 : 0, 1 - Math.exp(-dt * 1.5));
      if (p.sitUntil && t >= p.sitUntil) p.sitAt = null;

      // One heading drives the whole body. To face the dog (or turn back to their way) they turn with small
      // steps on the spot, and they only walk once they face where they go: never sideways or backwards.
      const travel = p.dir === 1 ? 0 : Math.PI;
      const omega = steer(p, p.face !== null ? p.face : travel, 2.4, dt);
      const aligned = Math.max(0, Math.min(1, (Math.cos(p.heading - travel) - 0.6) / 0.4)); // walks only once facing its way
      speed *= aligned * aligned;
      if (speed > 0) speed *= giveWay(p, dt, t, env, dogInfo, g && g.state !== "done");
      p.vx = lerp(p.vx, speed, 1 - Math.exp(-dt * 3));
      if (speed === 0 && p.vx < 8) p.vx = 0; // come to a full stop
      p.x += p.dir * p.vx * aligned * aligned * dt * s; // only ever where the body faces
      p.human.step(dt, p.vx, p.style, omega);
      p.lane += Math.sin(t / 4000 + p.drift) * dt * 2 * clamp(p.vx / p.speed, 0, 1); // wanders only while walking
      p.lane = clamp(p.lane, FM.beach.shoreline(t, env.waves, p.x) + 14, LANE_BOTTOM);
      setRow(p, clamp(lerp(p.y, p.avoidY !== undefined ? p.avoidY : p.lane, 1 - Math.exp(-dt * 1.6)), FM.beach.shoreline(t, env.waves, p.x) + 12, LANE_BOTTOM));
      if ((p.dir === 1 && p.x > W + 90) || (p.dir === -1 && p.x < -90)) p.gone = true;
    }

    // Where Estelita sits to be petted: about a meter in front of the person, toward her (footprints apart).
    function greetSpot(p) {
      const s = scaleAt(p.y);
      const face = p.face !== null && p.face !== undefined ? Math.sign(Math.cos(p.face)) || p.dir : p.dir;
      return [p.x + face * units(1.0) * s, p.y + 6];
    }

    function barkVoice(d) {
      return d.breed.withers > 0.58 ? "big" : d.breed.withers < 0.36 ? "small" : "medium";
    }

    function updateDog(d, dt, t, env, dogInfo) {
      const s = scaleAt(d.y);
      let speed = d.speed;
      let look = null;
      d.sniff = false;
      d.excite = 0;
      if (d.owner) {
        // On the leash: a few steps ahead of the owner, sniffing when the owner stops.
        const o = d.owner;
        const want = o.x + o.dir * units(0.9 + 0.15 * Math.sin(t / 2300 + d.phase)) * scaleAt(o.y);
        const gapUnits = ((want - d.x) * o.dir) / s;
        speed = clamp(o.vx + gapUnits * 1.6, 0, o.speed * 1.8);
        d.dir = o.dir;
        d.lane = Math.min(o.y + 8, LANE_BOTTOM);
        setRow(d, lerp(d.y || d.lane, d.lane, 1 - Math.exp(-dt * 2)));
        d.sniff = o.vx < 5;
        if (speed > 0) speed *= giveWay(d, dt, t, env, dogInfo, false);
        if (o.gone) d.gone = true;
      } else {
        // Loose: if Estelita is awake and close, stop to meet her at sniffing distance for a moment.
        const gd = FM.space.toGround(d.x, d.y);
        const ge = FM.space.toGround(dogInfo.x, dogInfo.y);
        const near = Math.hypot(gd.X - ge.X, gd.Z - ge.Z) < radius(d) + (dogInfo.r || 0.42) + 0.55 && !dogInfo.asleep;
        if (near && !d.met) {
          d.met = true;
          d.pauseUntil = t + 2200 + rnd() * 2600;
          if (sfx && rnd() < 0.5) setTimeout(() => sfx.bark(barkVoice(d), { pan: (d.x - 640) / 640, distance: 0.3 }), 300);
        }
        if (t < d.pauseUntil) {
          speed = 0;
          d.excite = 1;
        }
        if (t > d.nextBark && sfx && rnd() < 0.35) sfx.bark(barkVoice(d), { pan: (d.x - 640) / 640, distance: 0.55 });
        if (t > d.nextBark) d.nextBark = t + 15000 + rnd() * 30000;
        if (d.running) d.lane = clamp(lerp(d.lane, FM.beach.shoreline(t, env.waves, d.x) + 30, 1 - Math.exp(-dt)), 0, LANE_BOTTOM);
        if (speed > 0) speed *= giveWay(d, dt, t, env, dogInfo, false);
        setRow(d, clamp(lerp(d.y || d.lane, d.avoidY !== undefined ? d.avoidY : d.lane, 1 - Math.exp(-dt * 2)), 0, LANE_BOTTOM));
        if ((d.dir === 1 && d.x > W + 110) || (d.dir === -1 && d.x < -110)) d.gone = true;
      }
      // Meeting Estelita it turns to her; otherwise it faces the way it goes.
      const toHer = Math.atan2((dogInfo.y - d.y) / FM.estelita.K, dogInfo.x - d.x);
      const target = t < d.pauseUntil ? toHer : d.dir === 1 ? 0 : Math.PI;
      d.omega = steer(d, target, 3.2, dt);
      if (Math.hypot(dogInfo.x - d.x, dogInfo.y - d.y) < 420) look = Math.atan2(Math.sin(toHer - d.heading), Math.cos(toHer - d.heading));
      const aligned = Math.max(0, Math.min(1, (Math.cos(d.heading - (d.dir === 1 ? 0 : Math.PI)) - 0.6) / 0.4));
      speed *= aligned * aligned; // walks only where it faces
      d.vx = lerp(d.vx, speed, 1 - Math.exp(-dt * 4));
      if (speed === 0 && d.vx < 6) d.vx = 0;
      d.x += d.dir * d.vx * aligned * aligned * dt * s;
      d.rig.update(dt, t, { speed: d.vx / d.rig.scale, omega: d.omega, heading: d.heading, look, sniff: d.sniff, excite: d.excite, bpm: env.bpm });
    }

    function updateBirds(group, dt, t, env, dogInfo) {
      const gulls = group.kind === "gulls";
      // Birds take off when anyone comes within a few meters.
      let threat = false;
      const reach = gulls ? 2.5 : 3;
      const near = (x, y, b) => {
        const g1 = FM.space.toGround(x, y);
        const g2 = FM.space.toGround(b.x, b.y);
        return Math.hypot(g1.X - g2.X, g1.Z - g2.Z) < reach;
      };
      for (const b of group.birds) {
        if (b.state !== "ground") continue;
        if (near(dogInfo.x, dogInfo.y, b)) threat = true;
        for (const e of entities) if ((e.kind === "person" || e.kind === "dog") && near(e.x, e.y, b)) threat = true;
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
      if (wanted && !fisherman) {
        fisherman = { along: 0.35 + rnd() * 0.3, human: FM.human.create({ ...FM.human.randomLook(rnd, false), hat: "cap", shorts: false, sleeves: "long" }), cast: 0, nextCast: t + 20000 + rnd() * 40000, since: t };
        report({ kind: "fisherman" });
      }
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
            best = { kind: "person", id: e.id, x: e.x, y: e.y };
            bestScore = d;
          }
        }
      }
      return best;
    }

    // ---- drawing --------------------------------------------------------------------------------------

    // layer "shadows": every shadow on the sand, under everyone. "back": everything further from the camera
    // than Estelita; "front": the rest. Within a layer, figures go far to near by their ground row, the
    // umbrella included, so whoever is closer to the camera is always in front.
    function draw(ctx, t, env, layer, dogY) {
      if (layer === "shadows") {
        for (const e of entities) {
          if (e.kind === "person") drawPersonShadow(ctx, e);
          else if (e.kind === "dog") e.rig.drawShadow(ctx, e.x, e.y, scaleAt(e.y));
        }
        return;
      }
      if (layer === "back") {
        if (fisherman) drawFisherman(ctx, t, env);
        for (const e of entities) if (e.kind === "gulls" || e.kind === "sanderlings") drawBirds(ctx, e, t, env, (b) => b.state !== "ground");
      }
      const behind = (y) => (layer === "back" ? y < dogY : y >= dogY);
      const items = [];
      for (const e of entities) {
        if ((e.kind === "person" || e.kind === "dog") && behind(e.y)) items.push([e.y, () => (e.kind === "person" ? drawPerson(ctx, e, t, env) : drawDog(ctx, e, t, env))]);
        else if (e.kind === "gulls" || e.kind === "sanderlings") {
          for (const b of e.birds) if (b.state === "ground" && behind(b.y)) items.push([b.y, () => drawBirds(ctx, e, t, env, (x) => x === b)]);
        }
      }
      if (env.palette && FM.beach.drawUmbrella && behind(FM.beach.UMBRELLA[1])) items.push([FM.beach.UMBRELLA[1], () => FM.beach.drawUmbrella(ctx, env.palette)]);
      items.sort((a, b) => a[0] - b[0]);
      for (const item of items) item[1]();
    }

    function drawPersonShadow(ctx, p) {
      const s = scaleAt(p.y);
      const H = p.human.look.H;
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 0.12 * H * s, 0.03 * H * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawPerson(ctx, p, t, env) {
      const s = scaleAt(p.y);
      const H = p.human.look.H;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(s, s);
      if (p.prop === "flashlight") {
        const ahead = Math.cos(p.heading) * 0.9 * H;
        const g = ctx.createRadialGradient(ahead, 0, 4, ahead, 0, 0.6 * H);
        g.addColorStop(0, "rgba(255,240,200,0.35)");
        g.addColorStop(1, "rgba(255,240,200,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(ahead, 0, 0.6 * H, 0.1 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      p.human.draw(ctx, {
        heading: p.heading, light: env.light, crouch: p.crouch, wave: p.wave, sit: p.sit, pet: p.pet,
        waveT: t / 1000, time: t / 1000, prop: p.prop, holdOut: p.style === "leash", dogNear: p.dogNear,
      });
      ctx.restore();
      const hand = p.human.hand;
      if (hand) p.hand = [p.x + hand[0] * s, p.y + hand[1] * s];
    }

    function drawDog(ctx, d, t, env) {
      const collar = d.rig.draw(ctx, d.x, d.y, scaleAt(d.y), env.light);
      if (d.owner && d.owner.hand) {
        const hand = d.owner.hand;
        ctx.strokeStyle = tint("#c0392b", env.light);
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
        // Life size: a gull stands about 0.42 m, a sanderling 0.16 m; in flight they keep the size of their depth.
        const row = flying ? FM.beach.SHORE + (b.offset || 30) : b.y;
        const s = (FM.space.ppm(row) * FM.space.SIZE[gulls ? "gull" : "sanderling"]) / BIRD_DRAWN[group.kind];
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

    // The fisherman stands on the deck facing the sea, his size taken from the pier's own width in meters.
    function drawFisherman(ctx, t, env) {
      const at = FM.beach.pier.at(fisherman.along);
      const s = (at.width / FM.beach.PIER_WIDTH_M) * FM.estelita.UNIT_M;
      const H = fisherman.human.look.H;
      const cast = fisherman.castAt ? Math.max(0, 1 - (t - fisherman.castAt) / 2500) : 0;
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.scale(s, s);
      fisherman.human.step(0, 0, "walk");
      fisherman.human.draw(ctx, { heading: -Math.PI / 2 - 0.5, light: env.light, holdOut: true });
      const hand = fisherman.human.hand || [0, -0.5 * H];
      // Rod and line; now and then a cast swings it back and out to sea.
      const rodA = -1.1 - Math.sin(cast * Math.PI) * 0.8;
      const tip = [hand[0] - Math.cos(rodA) * 0.95 * H, hand[1] + Math.sin(rodA) * 0.95 * H];
      ctx.strokeStyle = tint("#3b2f26", env.light);
      ctx.lineWidth = 0.012 * H;
      ctx.beginPath();
      ctx.moveTo(hand[0], hand[1]);
      ctx.lineTo(tip[0], tip[1]);
      ctx.stroke();
      ctx.strokeStyle = "rgba(230,230,230,0.5)";
      ctx.lineWidth = 0.004 * H;
      ctx.beginPath();
      ctx.moveTo(tip[0], tip[1]);
      ctx.quadraticCurveTo(tip[0] - 0.3 * H, tip[1] + 0.4 * H, tip[0] - 0.5 * H, 0.6 * H);
      ctx.stroke();
      ctx.restore();
    }

    const api = {
      update, draw, interest, obstacles, entities,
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
        report({ kind: "clear" });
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
