// Groups who come to spend a while at the beach (#577): families with children, couples and friends, 1 to 4 people
// each, in beachwear. Besides the passers-by of scene/life.js, they settle on a towel and do one thing together:
//
// - "sea": they walk into the water, which covers them by the depth where they stand (depthAt: knee, waist, chest);
//   they jump a wave, splash or float, and come out wet. Children stay at knee depth at most, an adult near them.
// - "ball": two or more throw or kick a ball to each other at the water's edge; now and then one misses it and
//   runs for it. The ball is always in a hand, at a foot, rolling, or on an arc with its shadow (scene/ball.js).
// - "sand": the children dig a castle by the edge and run from the foam; the adults stay a step away.
//
// After 3 to 10 minutes the group gathers and leaves: about one in two stops by Estelita on the way (she comes and
// one of them pets her), the others wave and go. Every group ends past the frame's edge.
//
// When they come is the real date, hour and weather (groupPlan): December to March by day, 1 to 3 groups; November
// and April at most 1; none from May to October, at dusk (the ones there finish and leave) or at night. The sea only
// with 22 °C or more, no rain and wind under 40 km/h; from 18 to 22 °C only the ball and the sand. Rain empties the
// beach. A hard cap of MAX_PEOPLE counts children too; walkers keep their own caps (scene/life.js CAPS).
//
// scene/life.js owns one (create) and updates and draws it each frame; it works in Node for the tests. The groups
// keep clear of Estelita and whoever is next to her, the pier's piles and the umbrella, and never cover her; a
// viewer's visit is never held by them (life.js starts it as before), and whoever stands in its way steps aside.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const LANE_BOTTOM = 566; // as scene/life.js: feet never go lower (the overlay cards live below)
  const OFF_PX = 70; // past the frame's edge by this much, a group is gone
  const EDGE_PX = 110; // spots stay this far inside the frame
  const MAX_GROUPS = 3;
  const MAX_PEOPLE = 8; // of these groups on the beach at once, children included
  const SLOPE = 0.15; // meters of depth per meter past the foam line
  const BANDS = { knee: 0.5, waist: 0.9, chest: 1.3 };
  const CHILD_MAX_DEPTH = BANDS.knee;
  const CHILD_DEPTH = 0.3; // how deep a child aims at most, against the highest foam waves may bring
  const CHILD_SCALE = 0.6; // a child's height, as a share of an adult's
  const NEAR_ADULT_M = 3; // a child is always this close to an adult of their group
  const KEEP_M = 2.3; // farther than this from the nearest adult, a child goes back to them
  const KID_GAP_M = 1.6; // in a ball game, a child stands this far from the adult beside them (under KEEP_M)
  const CLEAR_M = 3; // a group's spot is this far from Estelita, whoever is next to her, the piles and the umbrella
  const CAMP_GAP_M = 2.5; // and from another group's spot
  const SPEED = { walk: 1.2, run: 2.6, wade: 0.6, follow: 2.9 }; // m/s
  const MAX_STEP_MS = 3.5; // nobody moves faster than this, whatever pushes them: they never jump
  const STAY_S = [180, 600];
  const SEA_C = 22;
  const GAMES_C = 18;
  const WIND_KMH = 40;
  const HIGH = [12, 1, 2, 3];
  const LOW = [11, 4];
  const ACTIVITIES = ["sea", "ball", "sand"];
  const MIN_SIZE = { sea: 1, ball: 2, sand: 2 }; // the fewest an activity takes (two players; a child and an adult)
  const GREET_WAIT_MS = 25000;
  const PET_MS = 3500;
  const WAVE_MS = 2200;
  const GATHER_MS = 30000;
  const WRAP_UP_MS = 30000; // the activity ends this long before the stay does: gathering, greeting, walking out
  const MISS = 0.2; // a throw or a kick that goes past the one it was meant for
  const FOOT_M = 0.22; // the ball at a foot: this far ahead of an adult's feet
  // A free way across (#654): the groups keep a strip of the walkers' lane band at least LANE_M deep (meters in
  // depth) free across the whole frame (freeLane), so a walker always has a way past them. The castle is a
  // footprint of CASTLE_R_M, the drawn castle's base, that walkers go round like a person.
  const LANE_M = 1.5;
  const LANE_GAP_M = 0.05; // kept between the strip and what it is free of
  const CASTLE_R_M = 0.45;
  const TOWEL_Z = [-0.1, 0.55]; // the towel's extent in depth from the camp's spot (drawGround)
  // The games, by the water past the lane band's top (#654): the ball line on row dryLine + BALL_ROW (every other
  // player BALL_DZ seaward of it), the children digging on dryLine + SAND_ROW with their castle CASTLE_DZ seaward.
  const BALL_ROW = 3;
  const BALL_DZ = 0.3;
  const SAND_ROW = 2;
  const CASTLE_DZ = 0.3;
  const FLEE_M = 0.1; // running from the foam, a child goes back this far up the beach from their spot (and aside)
  const CHILD_R = 0.2; // a child's footprint
  const TOWELS = ["#e4572e", "#2e86ab", "#f3c13a", "#7fb069", "#d17aa9", "#f28f3b", "#1f7a8c"];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (k) => k * k * (3 - 2 * k);
  const Zof = (row) => FM.space.toGround(0, row).Z;
  const ZMIN = () => Zof(LANE_BOTTOM);
  const dist = (a, b) => Math.hypot(a.X - b.X, a.Z - b.Z);
  const dryLine = (env) => FM.beach.SHORE + 10 + 46 * env.waves + 8; // as scene/life.js
  // The highest the foam may come in a while (the waves may grow by a pass's change): a child's depth is set
  // against it, so the water never takes them past their knees.
  const worstFoam = (env) => FM.beach.SHORE + 10 + 46 * Math.min(1, env.waves + 0.3) + 8;

  // Month (1–12) and decimal hour in Argentina (UTC−3, no daylight saving), from a Date.
  function argentina(date) {
    const d = new Date(date.getTime() - 3 * 3600000);
    return { month: d.getUTCMonth() + 1, hour: d.getUTCHours() + d.getUTCMinutes() / 60 };
  }

  // Any rain, drizzle, snow or storm (as scene/life.js).
  function raining(w) {
    return Boolean(w && ((w.precipitation || 0) > 0.03 || w.drizzle || (w.snow || 0) > 0.03 || w.storm));
  }

  // When groups come, for the scene's date and hour (FM.clock), its weather (null with no reading) and the period
  // of the day: { maxGroups, minGroups, sea, rates: [min, max] seconds between arrivals, leave, wet }. leave: the
  // groups on the beach finish and go (dusk, night, rain); wet: they come out and go now.
  function groupPlan(date, hour, weather, period) {
    const none = { maxGroups: 0, minGroups: 0, sea: false, rates: null, leave: false, wet: false };
    if (!date || typeof date.getTime !== "function" || !Number.isFinite(date.getTime())) return none;
    const at = argentina(date);
    const h = Number.isFinite(hour) ? hour : at.hour;
    const w = weather || null;
    if (raining(w)) return { ...none, leave: true, wet: true };
    if (period !== "day") return { ...none, leave: true };
    const high = HIGH.includes(at.month);
    if (!high && !LOW.includes(at.month)) return none;
    const temp = w && typeof w.temperature === "number" && Number.isFinite(w.temperature) ? w.temperature : null;
    if (temp !== null && temp < GAMES_C) return none;
    const wind = w && Number.isFinite(w.windKmh) ? w.windKmh : 0;
    const peak = h >= 11 && h < 19;
    return {
      maxGroups: high ? (peak ? MAX_GROUPS : 2) : 1,
      minGroups: high ? 1 : 0,
      sea: (temp === null || temp >= SEA_C) && wind < WIND_KMH,
      rates: high ? (peak ? [60, 180] : [240, 600]) : [300, 900],
      leave: false,
      wet: false,
    };
  }

  // How deep the water is (meters) where someone stands at screen (x, y): meters past the foam line there, along a
  // gentle slope, up to a grown-up's chest. 0 on the sand.
  function depthAt(x, y, t, waves) {
    const foam = FM.beach.shoreline(t, waves, x);
    if (!(y < foam)) return 0;
    return clamp((Zof(y) - Zof(foam)) * SLOPE, 0, BANDS.chest);
  }

  // The band a depth reaches: "dry", "knee", "waist" or "chest".
  const band = (depth) => (depth <= 0.02 ? "dry" : depth <= BANDS.knee ? "knee" : depth <= BANDS.waist ? "waist" : "chest");
  const childDepthOk = (depth) => depth <= CHILD_MAX_DEPTH;

  // Where a camp's members stand round it (meters along the beach, and in depth away from the camera).
  // Shallow in depth, beside the towel (#654): the camp keeps the walkers' free way.
  const SLOTS = [[-0.55, 0], [0.55, 0.1], [-1.25, 0.35], [1.3, 0.4]];

  function create(options) {
    const opts = options || {};
    const rnd = opts.random || Math.random;
    const report = opts.report || (() => {});
    const stayS = opts.stayS || STAY_S; // how long a group stays, seconds [min, max] (shorter only in the tests)
    const groups = [];
    const departed = []; // the latest groups that left: { id, greeted, x }
    let nextAt = null;
    let started = false;
    let nextId = 1;
    let lastEnv = null;
    let lastT = 0;

    const count = (list) => list.reduce((n, g) => n + g.members.length, 0);
    const staying = () => groups.filter((g) => !g.leaving);
    const byId = (g, id) => g.members.find((m) => m.id === id) || null;
    const adults = (g) => g.members.filter((m) => !m.child);

    function setScreen(m) {
      const [x, y] = FM.space.fromGround(m.X, m.Z);
      m.x = x;
      m.y = y;
    }

    // ---- arrivals ---------------------------------------------------------------------------------------

    // Who comes, for an activity, in at most `room` people: { kind, adults, kids }, or null when it does not fit.
    function compose(activity, room) {
      const r = rnd();
      let c;
      if (r < 0.5) c = { kind: "family", adults: rnd() < 0.6 ? 2 : 1, kids: rnd() < 0.45 ? 2 : 1 };
      else if (r < 0.72) c = { kind: "couple", adults: 2, kids: 0 };
      else if (r < 0.92) c = { kind: "friends", adults: 2 + Math.floor(rnd() * 3), kids: 0 };
      else c = { kind: "solo", adults: 1, kids: 0 };
      if (activity === "sand" && !c.kids) c = { kind: "family", adults: 1, kids: 1 };
      if (activity === "ball" && c.adults + c.kids < 2) c = { kind: "couple", adults: 2, kids: 0 };
      while (c.adults + c.kids > room) {
        if (c.kids > 1) c.kids--;
        else if (c.adults > 1) c.adults--;
        else if (c.kids === 1 && activity !== "sand" && (activity !== "ball" || c.adults >= 2)) c.kids--;
        else return null;
      }
      if (activity === "ball" && c.adults + c.kids < 2) return null;
      if (!c.kids && c.kind === "family") c.kind = c.adults === 2 ? "couple" : "solo";
      return c;
    }

    function pickActivity(plan) {
      const choices = [["ball", 0.3], ["sand", 0.2]];
      if (plan.sea) choices.unshift(["sea", 0.5]);
      const total = choices.reduce((s, c) => s + c[1], 0);
      let r = rnd() * total;
      for (const [a, w] of choices) {
        if ((r -= w) < 0) return a;
      }
      return choices[choices.length - 1][0];
    }

    // What a spot must keep clear of: Estelita, whoever is next to her, the pier's piles, the umbrella; each as
    // { g: ground point, r: meters kept }.
    function keepClear(dog, ctx) {
      const out = [];
      if (dog && Number.isFinite(dog.x)) out.push({ g: FM.space.toGround(dog.x, dog.y), r: CLEAR_M });
      for (const n of (ctx && ctx.near) || []) out.push({ g: FM.space.toGround(n.x, n.y), r: CLEAR_M });
      if (FM.pier && FM.pier.near) for (const p of FM.pier.near()) out.push({ g: FM.space.toGround(p.x, p.y), r: CLEAR_M });
      if (FM.beach.UMBRELLA) out.push({ g: FM.space.toGround(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]), r: CLEAR_M });
      return out;
    }

    // The depth intervals [from, to] (ground Z) a group camped at depth Z covers, people and towel, and where it
    // plays: the ball game's line and the sand game's children and castle (#654).
    function campSpans(Z, size, activity, env) {
      const r = FM.space.FOOTPRINT.person;
      const out = [[Z + TOWEL_Z[0], Z + TOWEL_Z[1]]];
      for (let i = 0; i < size; i++) out.push([Z + SLOTS[i][1] - r, Z + SLOTS[i][1] + r]);
      if (activity === "ball") {
        const line = Zof(dryLine(env) + BALL_ROW);
        out.push([line - r, line + BALL_DZ + r]);
      }
      if (activity === "sand") {
        // The children (and running from the foam), the adult minding them beside them, and the castle.
        const dig = Zof(dryLine(env) + SAND_ROW);
        out.push([Math.min(dig - FLEE_M - CHILD_R, dig - r), dig + CASTLE_DZ + CASTLE_R_M]);
      }
      return out;
    }

    // A free spot on dry sand for a group's towel: the best of a few random draws, kept CLEAR_M from what keepClear
    // lists and CAMP_GAP_M from the other groups, and only where the walkers keep a free way across with it
    // (freeLane, #654), half the draws by the water where it leaves one. A group asked for by hand takes the best there
    // is that keeps the free way; with none, null.
    function campSpot(env, dog, ctx, forced, size, activity) {
      const top = dryLine(env) + 2;
      const avoid = keepClear(dog, ctx);
      for (const g of groups) if (!g.leaving) avoid.push({ g: g.camp, r: CAMP_GAP_M });
      let best = null;
      let bestRoom = -Infinity;
      for (let i = 0; i < 40; i++) {
        const x = EDGE_PX + 30 + rnd() * (W - 2 * EDGE_PX - 60);
        const y = top + rnd() * (i % 2 ? 8 : LANE_BOTTOM - 4 - top);
        const g = FM.space.toGround(x, y);
        const room = avoid.reduce((m, o) => Math.min(m, dist(g, o.g) - o.r), Infinity);
        if (room > bestRoom && freeLane(campSpans(g.Z, size, activity, env), env)) {
          best = g;
          bestRoom = room;
        }
      }
      return best && (bestRoom >= 0 || forced) ? { X: best.X, Z: best.Z } : null;
    }

    function makeMember(g, child, i, x0) {
      const look = FM.human.randomLook(rnd, false, false, { beach: true, child });
      const m = {
        id: nextId++, gid: g.id, child, scale: child ? CHILD_SCALE : 1, human: FM.human.create(look),
        X: FM.space.toGround(x0, FM.space.fromGround(0, g.camp.Z + SLOTS[i][1])[1]).X, Z: g.camp.Z + SLOTS[i][1], x: 0, y: 0,
        heading: g.dir === 1 ? 0 : Math.PI, v: 0, depth: 0, cover: 0, lift: 0, wet: 0, act: null, nextAct: 0,
        crouch: 0, wave: 0, pet: 0, gesture: null, hand: null, holding: false, target: null,
      };
      m.Hm = look.H * FM.estelita.UNIT_M;
      m.footM = FOOT_M * m.scale;
      setScreen(m);
      return m;
    }

    // A group comes in for an activity, or null when there is no room (people or spot). forced: asked for by hand.
    function spawn(t, env, dog, ctx, activity, forced) {
      const present = forced ? groups.filter((g) => !g.leaving) : groups;
      // A group asked for by hand leaves room for a smallest group (2) in each group slot still free, so the next
      // buttons fit in the 8 too.
      const reserve = forced ? 2 * Math.max(0, MAX_GROUPS - present.length - 1) : 0;
      const room = Math.max(MAX_PEOPLE - count(present) - reserve, Math.min(MIN_SIZE[activity], MAX_PEOPLE - count(present)));
      const comp = compose(activity, room);
      if (!comp) return null;
      const camp = campSpot(env, dog, ctx, forced, comp.adults + comp.kids, activity);
      if (!camp) return null;
      const campX = FM.space.fromGround(camp.X, camp.Z)[0];
      const dir = campX < W / 2 ? 1 : -1; // from the nearer side
      const g = {
        id: nextId++, kind: comp.kind, activity, state: "arrive", since: t, start: t, forced: Boolean(forced),
        greets: rnd() < 0.5, greeted: false, leaving: false, wet: false,
        stay: (stayS[0] + rnd() * (stayS[1] - stayS[0])) * 1000, camp, dir, members: [], ball: null, castle: 0,
        mode: activity === "ball" ? (rnd() < 0.4 ? "kick" : "throw") : null, towel: TOWELS[Math.floor(rnd() * TOWELS.length)],
        spots: null, wentIn: false,
      };
      const total = comp.adults + comp.kids;
      for (let i = 0; i < total; i++) {
        const child = i >= comp.adults;
        const x0 = dir === 1 ? -OFF_PX - 20 - i * 26 : W + OFF_PX + 20 + i * 26;
        g.members.push(makeMember(g, child, i, x0));
      }
      // Each child has an adult who keeps near them: the first one.
      const first = g.members[0];
      for (const m of g.members) if (m.child) m.guard = first;
      first.wards = g.members.filter((m) => m.child);
      groups.push(g);
      report({ kind: "family", phase: "arrive", activity });
      return g;
    }

    // ---- moving -----------------------------------------------------------------------------------------

    // Does m, standing at (X, Z), cover Estelita on screen? Nearer the camera than her, and across her body.
    function covers(m, X, Z, dog) {
      if (!dog || !Number.isFinite(dog.x)) return false;
      const her = FM.space.toGround(dog.x, dog.y);
      if (Z > her.Z - 0.15) return false;
      const [x, y] = FM.space.fromGround(X, Z);
      const half = 0.22 * m.Hm * FM.space.ppm(y) + 0.5 * FM.space.ppm(dog.y);
      return Math.abs(x - dog.x) < half;
    }

    // One step toward (X, Z) at speed (m/s): a child keeps near an adult of theirs, nobody steps on Estelita, goes
    // through the piles or the umbrella's pole, or stands in front of her; the step never exceeds MAX_STEP_MS.
    // Returns true once there.
    function walk(m, g, X, Z, speed, dt, env, dog) {
      let tx = X;
      let tz = Math.max(Z, ZMIN());
      let sp = speed;
      if (m.child) {
        const a = nearestAdult(g, m);
        if (a && dist(a, m) > KEEP_M) {
          tx = a.X;
          tz = a.Z;
          sp = SPEED.follow;
        }
      }
      // Deeper water is slow going.
      if (m.depth > 0.3) sp = Math.min(sp, SPEED.wade);
      const dx = tx - m.X;
      const dz = tz - m.Z;
      const d = Math.hypot(dx, dz);
      const step = Math.min(d, sp * dt);
      let nx = d > 1e-9 ? m.X + (dx / d) * step : m.X;
      let nz = d > 1e-9 ? m.Z + (dz / d) * step : m.Z;
      // A child never goes past the knee band, whatever the waves bring.
      if (m.child && lastEnv) nz = Math.min(nz, Zof(worstFoam(lastEnv)) + CHILD_DEPTH / SLOPE);
      [nx, nz] = keepOut(m, nx, nz, dog);
      if (covers(m, nx, nz, dog)) {
        // In front of her: step aside along the beach, away from her, instead.
        const side = Math.sign(FM.space.fromGround(m.X, m.Z)[0] - dog.x) || 1;
        nx = m.X + side * SPEED.walk * dt;
        nz = m.Z;
      }
      const moved = Math.hypot(nx - m.X, nz - m.Z);
      const cap = MAX_STEP_MS * dt;
      if (moved > cap) {
        nx = m.X + ((nx - m.X) / moved) * cap;
        nz = m.Z + ((nz - m.Z) / moved) * cap;
      }
      const went = Math.min(moved, cap);
      if (went > 1e-6) turnTo(m, Math.atan2(-(nz - m.Z), nx - m.X), dt);
      m.X = nx;
      m.Z = nz;
      m.v = went / dt;
      m.dir = sideOf(m);
      setScreen(m);
      return Math.hypot(tx - m.X, tz - m.Z) < 0.05 && tx === X;
    }

    // Out of the circles of Estelita, the piles and the umbrella's pole.
    function keepOut(m, X, Z, dog) {
      const r = m.child ? 0.2 : FM.space.FOOTPRINT.person;
      const circles = [];
      if (dog && Number.isFinite(dog.x)) circles.push([FM.space.toGround(dog.x, dog.y), r + (dog.r || FM.space.FOOTPRINT.estelita) + 0.12]);
      if (FM.pier && FM.pier.near) for (const p of FM.pier.near()) circles.push([FM.space.toGround(p.x, p.y), r + p.r + 0.05]);
      if (FM.beach.UMBRELLA) circles.push([FM.space.toGround(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]), r + FM.space.FOOTPRINT.umbrellaPole + 0.05]);
      let nx = X;
      let nz = Z;
      for (const [c, need] of circles) {
        const d = Math.hypot(nx - c.X, nz - c.Z);
        if (d >= need) continue;
        let ux = d > 1e-6 ? (nx - c.X) / d : Math.sign(m.X - c.X) || 1;
        let uz = d > 1e-6 ? (nz - c.Z) / d : 0;
        // Head-on, they would be pushed straight back and stand there: they slide round it instead.
        if (Math.abs(uz) < 0.4) {
          uz = (Math.sign(m.Z - c.Z) || 1) * 0.6;
          const n = Math.hypot(ux, uz);
          ux /= n;
          uz /= n;
        }
        nx = c.X + ux * need;
        nz = Math.max(c.Z + uz * need, ZMIN());
      }
      return [nx, nz];
    }

    function turnTo(m, heading, dt) {
      const err = Math.atan2(Math.sin(heading - m.heading), Math.cos(heading - m.heading));
      m.heading += clamp(err, -6 * dt, 6 * dt);
    }

    // Facing a point on the ground (a turn on the spot).
    function face(m, X, Z, dt) {
      turnTo(m, Math.atan2(-(Z - m.Z), X - m.X), dt);
    }

    function nearestAdult(g, m) {
      let best = null;
      for (const a of adults(g)) if (!best || dist(a, m) < dist(best, m)) best = a;
      return best;
    }

    // ---- the ball ---------------------------------------------------------------------------------------

    // The side of the body a member's hand and foot are on (+1 to the right on screen).
    const sideOf = (m) => (Math.cos(m.heading) >= 0 ? 1 : -1);
    // A member's hand as a toss's end: the ground under it and its height.
    function handPoint(m) {
      const a = FM.ball.handAnchor(m);
      const ppm = FM.space.ppm(m.y);
      const g = FM.space.toGround(a.x, m.y);
      return { X: g.X, Z: g.Z, h: Math.max(0, (m.y - a.y) / ppm - FM.ball.R_M) };
    }
    function footPoint(m) {
      return FM.ball.footAnchor(m);
    }

    // A point past the one the ball was meant for, on dry sand inside the frame.
    function pastOf(to, from, env, meters) {
      const dx = to.X - from.X;
      const dz = to.Z - from.Z;
      const d = Math.hypot(dx, dz) || 1;
      return inBounds({ X: to.X + (dx / d) * meters, Z: to.Z + (dz / d) * meters * 0.4 }, env);
    }

    function inBounds(p, env) {
      const zTop = Zof(dryLine(env) + 4);
      const Z = clamp(p.Z, ZMIN() + 0.1, zTop);
      const row = FM.space.fromGround(0, Z)[1];
      const ppm = FM.space.ppm(row);
      const X = clamp(p.X, (EDGE_PX - FM.space.CENTER_X) / ppm, (W - EDGE_PX - FM.space.CENTER_X) / ppm);
      return { X, Z };
    }

    // Where the players stand: in a line along the water's edge, each child right beside the adult who keeps near
    // them (one on each side), closer than KEEP_M, so nobody has to go back to an adult and the game can start.
    function ballSpots(g, env) {
      const kids = g.members.filter((m) => m.child);
      const guard = g.members[0];
      const others = g.members.filter((m) => m !== guard && !m.child);
      const line = kids.length ? [kids[0], guard, ...kids.slice(1), ...others] : g.members.slice();
      const gapAfter = (i) => (line[i].child || line[i + 1].child ? KID_GAP_M : 2.4);
      const xs = [0];
      for (let i = 1; i < line.length; i++) xs.push(xs[i - 1] + gapAfter(i - 1));
      const span = xs[xs.length - 1];
      const Z = Zof(dryLine(env) + BALL_ROW);
      const row = FM.space.fromGround(0, Z)[1];
      const ppm = FM.space.ppm(row);
      const lo = (EDGE_PX - FM.space.CENTER_X) / ppm;
      const hi = (W - EDGE_PX - FM.space.CENTER_X) / ppm;
      const minX = FM.pier && FM.pier.METERS ? FM.pier.METERS.inner + 2 : lo;
      const cx = clamp(g.camp.X, Math.max(lo, minX) + span / 2, hi - span / 2);
      return g.members.map((m) => {
        const i = line.indexOf(m);
        return { X: cx - span / 2 + xs[i], Z: Z + (i % 2 ? BALL_DZ : 0) };
      });
    }

    function ballStep(g, dt, t, env, dog) {
      if (!g.spots) g.spots = ballSpots(g, env);
      const b = g.ball;
      let ready = true;
      g.members.forEach((m, i) => {
        if (b && b.chaser === m.id) {
          // Running for a missed ball: their foot to it.
          const at = ballGround(g, t);
          const d = Math.hypot(at.X - m.X, at.Z - m.Z) || 1;
          walk(m, g, at.X - ((at.X - m.X) / d) * m.footM, at.Z - ((at.Z - m.Z) / d) * m.footM, SPEED.run, dt, env, dog);
          if (d < m.footM * 2) face(m, at.X, at.Z, dt);
          ready = false;
          return;
        }
        const spot = g.spots[i];
        const dribbling = b && b.state === "foot" && b.by === m.id && b.back;
        const there = walk(m, g, spot.X, spot.Z, dribbling ? SPEED.walk * 0.8 : SPEED.walk, dt, env, dog);
        if (!there) ready = false;
        else {
          // Facing whoever has the ball (the holder faces the one they pass to).
          const holder = b && byId(g, b.by);
          const look = b && b.by === m.id && b.to ? byId(g, b.to) : holder && holder !== m ? holder : null;
          if (look) face(m, look.X, look.Z, dt);
        }
        if (dribbling && there) b.back = false;
      });
      if (!b) {
        if (ready) g.ball = { state: "held", by: g.members[0].id, since: t };
        return;
      }
      const holder = byId(g, b.by);
      const others = g.members.filter((m) => m !== holder);
      const pickTo = () => others[Math.floor(rnd() * others.length)];
      if (b.state === "held") {
        if (!ready || t - b.since < 1200) return;
        if (g.mode === "kick") {
          // Down to the foot first: a short drop from the hand.
          const to = footPoint(holder);
          g.ball = { ...FM.ball.toss(handPoint(holder), { X: to.X, Z: to.Z, h: 0 }, t, holder.id, { apex: 0.05, dur: 380 }), kind: "drop" };
          return;
        }
        const to = b.to ? byId(g, b.to) : pickTo();
        if (!b.to) {
          b.to = to.id; // turn to them first
          b.since = t;
          return;
        }
        if (t - b.since < 500) return;
        const miss = !to.child && !to.wards && rnd() < MISS;
        const end = miss ? { ...pastOf(to, holder, env, 1.8 + rnd() * 1.4), h: 0 } : handPoint(to);
        g.ball = { ...FM.ball.toss(handPoint(holder), end, t, holder.id, { apex: 1.1 }), kind: "throw", to: to.id, miss };
        return;
      }
      if (b.state === "flying") {
        if (t - b.since < b.dur) return;
        if (b.kind === "drop") g.ball = { state: "foot", by: b.by, since: t };
        else if (b.kind === "up") g.ball = { state: "held", by: b.by, since: t };
        else if (b.miss) {
          const from = { X: b.X, Z: b.Z };
          const end = pastOf(from, { X: b.X0, Z: b.Z0 }, env, 0.6 + rnd() * 0.8);
          g.ball = { ...FM.ball.roll(from, end, t, b.by, 1.6), to: b.to, miss: true, chaser: b.to };
        } else g.ball = { state: "held", by: b.to, since: t };
        return;
      }
      if (b.state === "rolling") {
        const at = ballGround(g, t);
        if (b.chaser) {
          const c = byId(g, b.chaser);
          const f = footPoint(c);
          if (Math.hypot(f.X - at.X, f.Z - at.Z) < 0.06) g.ball = { state: "foot", by: c.id, since: t, back: true };
          return;
        }
        if (t - b.since >= b.dur) g.ball = { state: "foot", by: b.to, since: t };
        return;
      }
      if (b.state === "foot") {
        if (b.back || !ready || t - b.since < 900) return;
        if (g.mode === "throw") {
          // Up from the foot to the hand.
          const from = footPoint(holder);
          g.ball = { ...FM.ball.toss({ X: from.X, Z: from.Z, h: 0 }, handPoint(holder), t, holder.id, { apex: 0.25, dur: 420 }), kind: "up" };
          return;
        }
        const to = pickTo();
        const miss = !to.child && !to.wards && rnd() < MISS;
        const from = footPoint(holder);
        const end = miss ? pastOf(footPoint(to), from, env, 1.6 + rnd() * 1.2) : footPoint(to);
        g.ball = { ...FM.ball.roll(from, end, t, holder.id, 3.2), to: to.id, miss, ...(miss && { chaser: to.id }) };
      }
    }

    // The ground point under the ball now.
    function ballGround(g, t) {
      const q = ballPose(g, t);
      return q ? FM.space.toGround(q.sx, q.sy) : { X: g.camp.X, Z: g.camp.Z };
    }

    function ballPose(g, t) {
      const b = g.ball;
      if (!b) return null;
      const person = byId(g, b.by);
      return FM.ball.pose(b, { person, t });
    }

    // ---- the sea and the sand ---------------------------------------------------------------------------

    function seaTargets(g, env) {
      const zMean = Zof(FM.beach.SHORE);
      const zChild = Zof(worstFoam(env));
      const minX = FM.pier && FM.pier.METERS ? FM.pier.METERS.inner + 2 : -Infinity;
      const row = FM.beach.SHORE;
      const ppm = FM.space.ppm(row);
      const lo = Math.max(minX, (EDGE_PX - FM.space.CENTER_X) / ppm);
      const hi = (W - EDGE_PX - FM.space.CENTER_X) / ppm;
      const baseX = clamp(g.camp.X, lo + 1, hi - 1);
      for (const m of g.members) {
        if (m.child) {
          m.target = { X: clamp(baseX + (rnd() - 0.5) * 1.6, lo, hi), Z: zChild + (0.08 + rnd() * (CHILD_DEPTH - 0.1)) / SLOPE };
        } else if (m.wards && m.wards.length) {
          m.target = null; // with the children (seaStep)
        } else {
          const depth = 0.35 + rnd() * (BANDS.chest - 0.35);
          m.target = { X: clamp(baseX + (rnd() - 0.5) * 4, lo, hi), Z: zMean + depth / SLOPE };
        }
      }
    }

    function wardsCenter(m) {
      const n = m.wards.length;
      return { X: m.wards.reduce((s, w) => s + w.X, 0) / n, Z: m.wards.reduce((s, w) => s + w.Z, 0) / n };
    }

    function seaStep(g, dt, t, env, dog) {
      if (!g.wentIn) {
        seaTargets(g, env);
        g.wentIn = true;
      }
      for (const m of g.members) {
        let there;
        if (m.wards && m.wards.length) {
          const c = wardsCenter(m);
          there = walk(m, g, c.X + 0.6, c.Z + 0.9, SPEED.walk, dt, env, dog);
        } else there = walk(m, g, m.target.X, m.target.Z, SPEED.walk, dt, env, dog);
        if (m.depth > 0.05) m.wet = 1;
        if (there && t > m.nextAct && m.depth > 0.05) {
          const r = rnd();
          const kind = !m.child && m.depth > 0.7 && m.depth < 1.2 && r < 0.3 ? "float" : r < 0.65 ? "jump" : "splash";
          m.act = { kind, start: t, dur: kind === "float" ? 4000 : kind === "jump" ? 700 : 1500 };
          m.nextAct = t + m.act.dur + 2500 + rnd() * 5000;
          // Now and then a step to another spot in the water.
          if (m.target && rnd() < 0.3) m.target = { X: m.target.X + (rnd() - 0.5) * 1.2, Z: m.target.Z + (rnd() - 0.5) * (m.child ? 0.4 : 1.2) };
        }
        if (there && !(m.act && t < m.act.start + m.act.dur)) face(m, m.X + Math.sin(t / 4000 + m.id) * 0.6, m.Z + 1, dt);
      }
    }

    function sandStep(g, dt, t, env, dog) {
      const kids = g.members.filter((m) => m.child);
      if (!g.spots) {
        const Z = Zof(dryLine(env) + SAND_ROW);
        g.spots = kids.map((m, i) => ({ X: g.camp.X + (i - (kids.length - 1) / 2) * 0.9, Z }));
        g.castleAt = { X: g.camp.X, Z: Z + CASTLE_DZ };
      }
      const receding = FM.beach.receding ? FM.beach.receding(t, env.waves) : false;
      kids.forEach((m, i) => {
        const spot = g.spots[i];
        if (!m.play && t > (m.nextPlay || 0) && rnd() < dt / 25) m.play = { state: "chase", since: t };
        if (m.play && m.play.state === "chase") {
          // Down to the foam while it goes back; when it comes in, they run from it.
          const foam = FM.beach.shoreline(t, env.waves, m.x);
          const at = Zof(foam + 10);
          // Never up the beach from their spot, into the walkers' free way (#654).
          walk(m, g, spot.X, Math.max(spot.Z, Math.min(at, Zof(worstFoam(env)) + 0.05)), SPEED.walk, dt, env, dog);
          if (!receding && foam > m.y - 14 && t - m.play.since > 800) m.play = { state: "flee", since: t };
          else if (t - m.play.since > 12000) m.play = { state: "flee", since: t };
          m.crouch = lerp(m.crouch, 0, 1 - Math.exp(-dt * 6));
        } else if (m.play && m.play.state === "flee") {
          // Up the beach and aside, never into the walkers' free way (#654).
          const aside = (i % 2 ? 1 : -1) * 0.6;
          const there = walk(m, g, spot.X + aside, Math.max(ZMIN(), spot.Z - FLEE_M), SPEED.run, dt, env, dog);
          if (there || t - m.play.since > 5000) {
            m.play = null;
            m.nextPlay = t + 15000 + rnd() * 20000;
          }
          m.crouch = lerp(m.crouch, 0, 1 - Math.exp(-dt * 6));
        } else {
          const there = walk(m, g, spot.X, spot.Z, SPEED.walk, dt, env, dog);
          if (there) face(m, g.castleAt.X, g.castleAt.Z, dt);
          m.crouch = lerp(m.crouch, there ? 1 : 0, 1 - Math.exp(-dt * 3));
          if (there && m.crouch > 0.8) g.castle = Math.min(1, g.castle + dt / 120);
        }
      });
      for (const m of adults(g)) {
        if (m.wards && m.wards.length) {
          const c = wardsCenter(m);
          // Beside them along the beach, a step away, not in the walkers' way behind them (#654).
          const there = walk(m, g, c.X + 1.1, Math.max(c.Z, g.spots.length ? g.spots[0].Z : c.Z), SPEED.walk, dt, env, dog);
          if (there) face(m, c.X, c.Z, dt);
          // Now and then they crouch to help with the castle.
          if (t > (m.nextHelp || 0)) {
            m.help = rnd() < 0.4 ? t + 6000 + rnd() * 6000 : 0;
            m.nextHelp = t + 15000 + rnd() * 15000;
          }
          m.crouch = lerp(m.crouch, there && t < (m.help || 0) ? 1 : 0, 1 - Math.exp(-dt * 3));
        } else {
          const i = g.members.indexOf(m);
          walk(m, g, g.camp.X + SLOTS[i][0], g.camp.Z + SLOTS[i][1], SPEED.walk, dt, env, dog);
        }
      }
    }

    // ---- the group's day ---------------------------------------------------------------------------------

    function toCamp(g, dt, env, dog, speed) {
      let all = true;
      g.members.forEach((m, i) => {
        if (!walk(m, g, g.camp.X + SLOTS[i][0], g.camp.Z + SLOTS[i][1], speed, dt, env, dog)) all = false;
      });
      return all;
    }

    function endActivity(g, t, wet) {
      if (g.leaving) return;
      g.leaving = true;
      g.wet = Boolean(wet);
      g.state = "gather";
      g.since = t;
      g.ball = null; // back in the bag
      for (const m of g.members) {
        m.act = null;
        m.play = null;
        m.holding = false;
      }
    }

    // Where the group waits for her on the way out: beside her, on the lane, behind her (never in front).
    function greetSpot(g, dog, env) {
      const her = FM.space.toGround(dog.x, dog.y);
      const row = clamp(dog.y - 6, dryLine(env) + 10, LANE_BOTTOM);
      const Z = Math.max(Zof(row), her.Z + 0.1);
      const cx = g.members.reduce((s, m) => s + m.X, 0) / g.members.length;
      let side = Math.sign(cx - her.X) || 1;
      const ppm = FM.space.ppm(FM.space.fromGround(0, Z)[1]);
      const inside = (X) => {
        const x = FM.space.CENTER_X + X * ppm;
        return x > EDGE_PX && x < W - EDGE_PX;
      };
      if (!inside(her.X + side * 1.3)) side = -side;
      return { X: her.X + side * 1.3, Z, side };
    }

    function stepGroup(g, dt, t, env, dog, ctx) {
      switch (g.state) {
        case "arrive":
          // Held on the way (someone stands on their spot), they settle where they are after a while.
          if (toCamp(g, dt, env, dog, SPEED.walk) || t - g.since > 40000) {
            g.state = "settle";
            g.since = t;
          }
          break;
        case "settle":
          toCamp(g, dt, env, dog, SPEED.walk);
          if (t - g.since > 2500) {
            g.state = g.activity;
            g.since = t;
            if (g.activity === "sea") report({ kind: "family", phase: "sea" });
            else if (g.activity === "ball") report({ kind: "family", phase: "ball" });
          }
          break;
        case "sea":
          seaStep(g, dt, t, env, dog);
          break;
        case "ball":
          ballStep(g, dt, t, env, dog);
          break;
        case "sand":
          sandStep(g, dt, t, env, dog);
          break;
        case "gather": {
          const all = toCamp(g, dt, env, dog, g.wet ? SPEED.run * 0.8 : SPEED.walk);
          for (const m of g.members) m.crouch = lerp(m.crouch, 0, 1 - Math.exp(-dt * 5));
          // One group greets her at a time: the next one waits, gathered, for its turn (a while at most).
          const turn = !groups.some((o) => o !== g && (o.state === "greet" || o.state === "waiting" || o.state === "petting"));
          if ((all && (turn || !g.greets)) || t - g.since > GATHER_MS) {
            const greet = g.greets && turn && !g.wet && !ctx.busy && dog && !dog.asleep;
            g.state = greet ? "greet" : "wave";
            g.since = t;
            if (greet) g.meet = greetSpot(g, dog, env);
          }
          break;
        }
        case "greet": {
          // On their way to her; she moving off a lot, they follow where she is now.
          const her = FM.space.toGround(dog.x, dog.y);
          if (Math.abs(her.X - (g.meet.X - g.meet.side * 1.3)) > 2.5) g.meet = greetSpot(g, dog, env);
          const lead = g.members[0];
          const there = walk(lead, g, g.meet.X, g.meet.Z, SPEED.walk, dt, env, dog);
          g.members.slice(1).forEach((m, i) => walk(m, g, g.meet.X + g.meet.side * (0.7 + 0.6 * i), g.meet.Z + 0.35 + 0.3 * (i % 2), SPEED.walk, dt, env, dog));
          if (there) {
            g.state = "waiting";
            g.since = t;
          } else if (ctx.busy || t - g.since > GREET_WAIT_MS) toWave(g, t);
          break;
        }
        case "waiting": {
          const lead = g.members[0];
          face(lead, FM.space.toGround(dog.x, dog.y).X, lead.Z, dt);
          const her = FM.space.toGround(dog.x, dog.y);
          if (ctx.busy) toWave(g, t);
          else if (dist(her, lead) < 1.25) {
            g.state = "petting";
            g.since = t;
            g.greeted = true;
            report({ kind: "family", phase: "greet" });
          } else if (t - g.since > GREET_WAIT_MS) toWave(g, t);
          break;
        }
        case "petting": {
          const lead = g.members[0];
          lead.crouch = lerp(lead.crouch, 1, 1 - Math.exp(-dt * 5));
          lead.pet = lerp(lead.pet, 1, 1 - Math.exp(-dt * 5));
          for (const m of g.members.slice(1)) gesture(m, t);
          if (t - g.since > PET_MS || ctx.busy) {
            g.state = "exit";
            g.since = t;
          }
          break;
        }
        case "wave":
          for (const m of g.members) {
            gesture(m, t);
            if (dog && Number.isFinite(dog.x)) {
              const her = FM.space.toGround(dog.x, dog.y);
              face(m, her.X, her.Z, dt);
            }
          }
          if (t - g.since > WAVE_MS) {
            g.state = "exit";
            g.since = t;
          }
          break;
        case "exit": {
          const cx = g.members.reduce((s, m) => s + m.x, 0) / g.members.length;
          if (!g.out) g.out = cx < W / 2 ? -1 : 1;
          // Held on their way out for long (the way round taken), they leave by the other side.
          if (t - g.since > 45000) {
            g.out = -g.out;
            g.since = t;
          }
          const side = g.out;
          for (const m of g.members) {
            m.crouch = lerp(m.crouch, 0, 1 - Math.exp(-dt * 5));
            m.pet = lerp(m.pet, 0, 1 - Math.exp(-dt * 5));
            const ppm = FM.space.ppm(m.y);
            const X = (side === 1 ? W + OFF_PX + 40 - FM.space.CENTER_X : -OFF_PX - 40 - FM.space.CENTER_X) / ppm;
            walk(m, g, X, m.Z, g.wet ? SPEED.run * 0.8 : SPEED.walk, dt, env, dog);
          }
          if (g.members.every((m) => m.x < -OFF_PX || m.x > W + OFF_PX)) g.gone = true;
          break;
        }
        default:
          break;
      }
    }

    function toWave(g, t) {
      g.state = "wave";
      g.since = t;
    }

    // A wave at her (FM.human.greeting): one short gesture each time they wave.
    function gesture(m, t) {
      const now = t / 1000;
      if (!m.gesture || now > m.gesture.start + m.gesture.duration + 3) m.gesture = FM.human.greeting(rnd, now);
      m.wave = FM.human.gestureAt(m.gesture, now).amount;
    }

    // ---- each frame ---------------------------------------------------------------------------------------

    // ctx: { date, weather, density, busy (a visit, the whole audience or a friend is with her), near (whoever is
    // next to her: [{ x, y }]), visitors (a viewer on their way to her: [{ x, y }]) }.
    function update(dt, t, env, dog, ctx) {
      const c = ctx || {};
      lastEnv = env;
      lastT = t;
      const plan = groupPlan(c.date, null, c.weather, env.period);
      const density = Number.isFinite(c.density) ? c.density : 1;
      if (plan.maxGroups > 0 && density > 0) {
        if (nextAt === null) nextAt = t + (5 + rnd() * 15) * 1000;
        if (t >= nextAt) started = true;
        const now = staying().length;
        const due = t >= nextAt;
        // A group on its way out is still on the beach: it counts against the most at a time until it is gone.
        const roomFor = groups.length < plan.maxGroups;
        if (started && roomFor && (now < plan.minGroups || due)) {
          const g = spawn(t, env, dog, c, pickActivity(plan), false);
          const wait = plan.rates[0] + rnd() * (plan.rates[1] - plan.rates[0]);
          nextAt = g ? t + (wait * 1000) / density : t + 5000;
        } else if (due) nextAt = t + ((plan.rates[0] + rnd() * (plan.rates[1] - plan.rates[0])) * 1000) / density;
      } else if (plan.maxGroups === 0) {
        nextAt = null;
        started = false;
      }
      for (const g of groups) {
        for (const m of g.members) {
          m.fromX = m.X;
          m.fromZ = m.Z;
          m.v = 0;
        }
        if (!g.forced && plan.leave && !g.leaving) endActivity(g, t, plan.wet);
        if (!g.forced && g.state === "sea" && !plan.sea && !g.leaving) endActivity(g, t, false);
        if (!g.leaving && t - g.start > g.stay - WRAP_UP_MS && ACTIVITIES.includes(g.state)) endActivity(g, t, false);
        stepGroup(g, dt, t, env, dog, c);
        // A visit coming in: whoever stands in its way, or next to her, steps aside.
        if (c.visitors && c.visitors.length) for (const m of g.members) stepAside(m, g, dt, env, dog, c.visitors);
        for (const m of g.members) {
          // However many steps the frame took, they never cover more than MAX_STEP_MS: nobody jumps.
          const d = Math.hypot(m.X - m.fromX, m.Z - m.fromZ);
          const cap = MAX_STEP_MS * dt;
          if (d > cap) {
            m.X = m.fromX + ((m.X - m.fromX) / d) * cap;
            m.Z = m.fromZ + ((m.Z - m.fromZ) / d) * cap;
            setScreen(m);
          }
          water(m, dt, t, env);
        }
      }
      for (let i = groups.length - 1; i >= 0; i--) {
        const g = groups[i];
        if (!g.gone) continue;
        groups.splice(i, 1);
        departed.push({ id: g.id, greets: g.greets, greeted: g.greeted, x: g.members.reduce((s, m) => s + m.x, 0) / g.members.length });
        if (departed.length > 1000) departed.shift();
      }
    }

    // The visit's way: from where the visitor is to her, a meter either side in depth, and CLEAR_M round her.
    function stepAside(m, g, dt, env, dog, visitors) {
      if (m.depth > 0.05 || !dog || !Number.isFinite(dog.x)) return;
      const her = FM.space.toGround(dog.x, dog.y);
      for (const v of visitors) {
        const p = FM.space.toGround(v.x, v.y);
        const lo = Math.min(p.X, her.X);
        const hi = Math.max(p.X, her.X);
        const inPath = m.X > lo - 0.5 && m.X < hi + 0.5 && Math.abs(m.Z - p.Z) < 1;
        const nearHer = dist(m, her) < CLEAR_M;
        if (!inPath && !nearHer) continue;
        // Up the beach toward the water's edge, or along it away from her when there is no room up there.
        const top = Zof(dryLine(env) + 6);
        const away = Math.sign(m.X - her.X) || 1;
        const goal = m.Z < top - 0.05 ? { X: m.X + (nearHer ? away * 0.5 : 0), Z: top } : { X: m.X + away * 1.5, Z: m.Z };
        walk(m, g, goal.X, goal.Z, SPEED.walk, dt, env, dog);
        return;
      }
    }

    // How the water covers them now: the depth where they stand, less a jump (more while floating).
    function water(m, dt, t, env) {
      m.depth = depthAt(m.x, m.y, t, env.waves);
      let lift = 0;
      if (m.act && t < m.act.start + m.act.dur) {
        const k = clamp((t - m.act.start) / m.act.dur, 0, 1);
        if (m.act.kind === "jump") lift = 0.28 * m.scale * Math.sin(Math.PI * k);
        else if (m.act.kind === "float") lift = Math.min(0, m.depth - 0.8 * m.Hm) * Math.sin(Math.PI * k);
        m.wave = m.act.kind === "splash" ? Math.abs(Math.sin(Math.PI * k)) : lerp(m.wave, 0, 1 - Math.exp(-dt * 4));
      } else if (m.act) {
        m.act = null;
        m.wave = 0;
      }
      if (m.depth <= 0.02) lift = Math.max(0, lift);
      m.lift = lift;
      m.cover = Math.max(0, m.depth - lift);
      if (m.depth <= 0.02 && m.wet > 0) m.wet = Math.max(0, m.wet - dt / 180);
      m.human.step(dt, m.v / FM.estelita.UNIT_M, m.v > 2 ? "jog" : "walk", 0);
    }

    // ---- what the beach and Estelita see ---------------------------------------------------------------

    // Their footprints on dry sand, for the walkers' way round them and the overlay's guards (scene/life.js): each
    // member as a person, and each castle once started as a static footprint walkers go round like a person (#654).
    // Screen x and y (life.js steers by them), the ground z and r in meters.
    function bodies() {
      const out = [];
      for (const g of groups) {
        for (const m of g.members) {
          if (m.depth > 0.05 || m.x < -40 || m.x > W + 40) continue;
          out.push({ id: `family:${m.id}`, kind: "person", x: m.x, y: m.y, z: m.Z, r: m.child ? CHILD_R : m.crouch > 0.3 ? FM.space.FOOTPRINT.personCrouching : FM.space.FOOTPRINT.person, static: true });
        }
        if (g.castle > 0.02 && g.castleAt) {
          const [x, y] = FM.space.fromGround(g.castleAt.X, g.castleAt.Z);
          out.push({ id: `family:castle:${g.id}`, kind: "castle", x, y, z: g.castleAt.Z, r: CASTLE_R_M, static: true });
        }
      }
      return out;
    }

    // The walkers' lane band in depth (ground Z, as scene/life.js laneBand): from LANE_BOTTOM to the dry line.
    function laneBand(env) {
      return [ZMIN(), Zof(dryLine(env) + 4)];
    }

    // The depth intervals [from, to] (ground Z) the groups cover across the frame: every body (members on the sand,
    // the castles) and every towel still laid.
    function covered() {
      const out = bodies().map((b) => [b.z - b.r, b.z + b.r]);
      for (const g of groups) if (g.state !== "exit") out.push([g.camp.Z + TOWEL_Z[0], g.camp.Z + TOWEL_Z[1]]);
      return out;
    }

    // A free way across (#654): the deepest strip of the lane band, at least LANE_M deep, that no group body, towel
    // or castle reaches anywhere across the frame (their X is not read), as { z0, z1 } in ground Z; the one nearer the
    // camera on a tie; null when there is none. extra: more [from, to] intervals, as a camp being chosen would add.
    function freeLane(extra, env) {
      const [lo, hi] = laneBand(env || lastEnv || { waves: 0 });
      const spans = covered()
        .concat(extra || [])
        .map(([a, b]) => [a - LANE_GAP_M, b + LANE_GAP_M])
        .sort((p, q) => p[0] - q[0]);
      let best = null;
      const consider = (z0, z1) => {
        if (z1 - z0 >= LANE_M - 1e-9 && (!best || z1 - z0 > best.z1 - best.z0 + 1e-9)) best = { z0, z1 };
      };
      let from = lo;
      for (const [a, b] of spans) {
        if (a > from) consider(from, Math.min(a, hi));
        from = Math.max(from, b);
        if (from >= hi) break;
      }
      if (from < hi) consider(from, hi);
      return best;
    }

    // What Estelita may look at: a group waiting to greet her (she goes to them), else the ball in the air or
    // rolling, or someone in the water, scored like the beach's other sights (lower is nearer).
    function interest(x, y) {
      for (const g of groups) {
        if (g.state !== "waiting" && g.state !== "petting") continue;
        const p = g.members[0];
        const s = FM.space.ppm(p.y);
        const face = -g.meet.side;
        return { kind: "greet", id: `family:${p.id}`, x: p.x, y: p.y, spot: [p.x + face * 0.62 * s, p.y + 6], petted: g.state === "petting" };
      }
      let best = null;
      for (const g of groups) {
        if (g.ball && (g.ball.state === "flying" || g.ball.state === "rolling")) {
          const q = ballPose(g, lastT);
          if (q) {
            const score = Math.abs(q.x - x) + Math.abs(q.sy - y) * 2 + 150;
            if (!best || score < best.score) best = { kind: "family", id: `family-ball:${g.id}`, x: q.x, y: q.sy, score };
          }
        }
        for (const m of g.members) {
          if (m.depth < 0.2) continue;
          const score = Math.abs(m.x - x) + Math.abs(m.y - y) * 2 + 250;
          if (!best || score < best.score) best = { kind: "family", id: `family:${m.id}`, x: m.x, y: m.y, score };
        }
      }
      return best;
    }

    // ---- drawing ---------------------------------------------------------------------------------------

    const tintOf = (light) => (c) => (light >= 0.99 ? c : FM.beach.mixColor(c, "#1a2238", (1 - light) * 0.55));

    // The towels on the sand: flat, under everyone.
    function drawGround(ctx, env) {
      const tint = tintOf(env.light);
      for (const g of groups) {
        if (g.state === "exit") continue;
        const { X, Z } = g.camp;
        const corners = [[-0.9, TOWEL_Z[0]], [0.9, TOWEL_Z[0]], [0.9, TOWEL_Z[1]], [-0.9, TOWEL_Z[1]]].map(([dx, dz]) => FM.space.fromGround(X + dx, Z + dz));
        ctx.fillStyle = tint(g.towel);
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.moveTo(corners[0][0], corners[0][1]);
        for (const p of corners.slice(1)) ctx.lineTo(p[0], p[1]);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    function drawShadows(ctx) {
      for (const g of groups) {
        for (const m of g.members) {
          if (m.depth > 0.02) continue;
          const ppm = FM.space.ppm(m.y);
          const dune = FM.beach.liftAt ? FM.beach.liftAt(m.x, m.y) : 0;
          ctx.fillStyle = "rgba(0,0,0,0.18)";
          ctx.beginPath();
          ctx.ellipse(m.x, m.y - dune, 0.12 * m.Hm * ppm * (1 - 0.3 * Math.min(1, m.lift * 3)), 0.03 * m.Hm * ppm, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // The figures, the castles and the balls as [row, draw] items for the beach's depth sort; `behind(row)` picks
    // the layer (scene/life.js draw).
    function items(ctx, t, env, behind) {
      const out = [];
      for (const g of groups) {
        for (const m of g.members) if (behind(m.y)) out.push([m.y, () => drawMember(ctx, m, t, env, g)]);
        if (g.castle > 0.02 && g.castleAt) {
          const [x, y] = FM.space.fromGround(g.castleAt.X, g.castleAt.Z);
          if (behind(y)) out.push([y, () => drawCastle(ctx, x, y, g.castle, env)]);
        }
        const b = g.ball;
        if (b && b.state !== "held") {
          const q = ballPose(g, t);
          if (q && behind(q.sy)) out.push([q.sy, () => FM.ball.paint(ctx, q, true, tintOf(env.light))]);
        }
      }
      return out;
    }

    function drawCastle(ctx, x, y, k, env) {
      const ppm = FM.space.ppm(y);
      const tint = tintOf(env.light);
      const w = 0.5 * ppm * (0.4 + 0.6 * k);
      const h = 0.25 * ppm * k;
      ctx.fillStyle = tint("#cdb38a");
      ctx.beginPath();
      ctx.ellipse(x, y, w, w * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tint("#d8c096");
      ctx.beginPath();
      ctx.moveTo(x - w * 0.6, y);
      ctx.lineTo(x - w * 0.45, y - h);
      ctx.lineTo(x + w * 0.45, y - h);
      ctx.lineTo(x + w * 0.6, y);
      ctx.closePath();
      ctx.fill();
      if (k > 0.5) ctx.fillRect(x - w * 0.15, y - h * 1.6, w * 0.3, h * 0.65);
    }

    function drawMember(ctx, m, t, env, g) {
      const ppm = FM.space.ppm(m.y);
      const s = FM.estelita.scaleAt(m.y);
      const dune = m.depth > 0.02 ? 0 : FM.beach.liftAt ? FM.beach.liftAt(m.x, m.y) : 0;
      const feet = m.y - dune - m.lift * ppm;
      const surface = m.y - m.depth * ppm;
      if (m.cover >= m.Hm * 0.97) return; // under the water
      const holding = Boolean(g.ball && g.ball.state === "held" && g.ball.by === m.id);
      ctx.save();
      if (m.cover > 0.01) {
        // Only what is above the water line shows.
        const top = Math.min(feet, surface) - 3 * ppm;
        ctx.beginPath();
        ctx.rect(m.x - 2 * ppm, top, 4 * ppm, surface - top);
        ctx.clip();
      }
      ctx.translate(m.x, feet);
      ctx.scale(s, s);
      m.human.draw(ctx, {
        heading: m.heading, light: env.light, crouch: m.crouch, wave: m.wave, gesture: m.gesture, pet: m.pet,
        waveT: t / 1000, time: t / 1000, ball: holding, throwK: 0,
      });
      ctx.restore();
      const hand = m.human.hand;
      if (hand) m.hand = [m.x + hand[0] * s, feet + hand[1] * s];
      if (m.depth > 0.02 && m.cover > 0.01) {
        // The water line round them, and a splash when they jump or splash.
        ctx.strokeStyle = `rgba(255,255,255,${(0.35 * env.light + 0.15).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, 0.03 * ppm);
        ctx.beginPath();
        ctx.ellipse(m.x, surface, 0.2 * m.Hm * ppm, 0.05 * m.Hm * ppm, 0, 0, Math.PI * 2);
        ctx.stroke();
        if (m.act && (m.act.kind === "splash" || m.act.kind === "jump")) {
          const k = clamp((t - m.act.start) / m.act.dur, 0, 1);
          ctx.fillStyle = "rgba(255,255,255,0.7)";
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI * (0.15 + 0.7 * (i / 4));
            const r = (0.2 + 0.4 * k) * ppm * m.scale;
            ctx.beginPath();
            ctx.arc(m.x + Math.cos(a) * r, surface + Math.sin(a) * r * (1 - k) * 0.8, Math.max(1, 0.025 * ppm), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (m.wet > 0.2) {
        // Just out of the water: a few drops still fall off them.
        ctx.fillStyle = `rgba(200,230,255,${(0.5 * m.wet).toFixed(3)})`;
        for (let i = 0; i < 2; i++) {
          const k = ((t / 700 + i * 0.5 + m.id * 0.13) % 1);
          ctx.beginPath();
          ctx.arc(m.x + (i ? 0.1 : -0.12) * ppm * m.scale, feet - (0.6 - 0.5 * k) * m.Hm * ppm, Math.max(0.8, 0.015 * ppm), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // ---- the API ---------------------------------------------------------------------------------------

    // What is on the beach, as plain data: for the tests, the dev center and the E2E (no names, no chat data).
    function state() {
      const pose = (g) => {
        const b = g.ball;
        if (!b) return null;
        const q = ballPose(g, lastT);
        const st = b.state === "flying" ? "arc" : b.state;
        return { state: st, by: b.by, shadow: st !== "held", ...(q && { x: q.x, y: q.y, sx: q.sx, sy: q.sy, r: q.r, lift: q.lift || 0 }) };
      };
      return {
        people: count(groups),
        groups: groups.map((g) => ({
          id: g.id, kind: g.kind, activity: g.activity, state: g.state, forced: g.forced, greets: g.greets, greeted: g.greeted,
          leaving: g.leaving, mode: g.mode, castle: g.castle,
          members: g.members.map((m) => ({
            id: m.id, child: m.child, x: m.x, y: m.y, X: m.X, Z: m.Z, heading: m.heading, hand: m.hand ? [...m.hand] : null, footM: m.footM,
            depth: m.depth, cover: m.cover, lift: m.lift, wet: m.wet, band: band(m.depth), act: m.act ? m.act.kind : null, Hm: m.Hm,
          })),
          ball: pose(g),
        })),
        departed: departed.slice(),
      };
    }

    return {
      update,
      // A group for an activity right away, whatever the date, hour and weather (the Laboratorio). With no room,
      // the oldest group asked for by hand leaves first (or the oldest one).
      spawn(activity, t, env, dog, ctx) {
        if (!ACTIVITIES.includes(activity)) return false;
        let g = spawn(t, env, dog, ctx || {}, activity, true);
        if (!g) {
          const stay = staying();
          const oldest = stay.filter((x) => x.forced)[0] || stay[0];
          if (oldest) endActivity(oldest, t, false);
          g = spawn(t, env, dog, ctx || {}, activity, true);
        }
        return Boolean(g);
      },
      bodies,
      freeLane: (extra) => freeLane(extra),
      interest,
      drawGround,
      drawShadows,
      items,
      clear() {
        groups.length = 0;
        nextAt = null;
        started = false;
      },
      // The arrivals start over (a density change).
      reschedule() {
        nextAt = null;
        started = false;
      },
      get state() {
        return state();
      },
      get groups() {
        return groups;
      },
    };
  }

  FM.families = {
    create, groupPlan, depthAt, band, childDepthOk, raining, argentina,
    ACTIVITIES, BANDS, CHILD_MAX_DEPTH, CHILD_SCALE, NEAR_ADULT_M, CLEAR_M, LANE_M, CASTLE_R_M, MAX_GROUPS, MAX_PEOPLE, MAX_STEP_MS, OFF_PX, SLOPE,
  };
})(typeof self !== "undefined" ? self : this);
