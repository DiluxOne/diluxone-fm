// Groups who come to spend a while at the beach (#577): families with children, couples and friends, 1 to 4 people
// each, in beachwear. Besides the passers-by of scene/life.js, they settle on a towel and do one thing together:
//
// - "sea": they walk into the water, which covers them by the depth where they stand (depthAt: knee, waist, chest);
//   they raise their arms wading in, jump a wave, splash or float on their back, and come out wet. Children stay at
//   knee depth at most, an adult near them.
// - "ball": two or more throw or kick a ball to each other at the water's edge; now and then one misses it and
//   runs for it. The ball is always in a hand, at a foot, rolling, or on an arc with its shadow (scene/ball.js).
//   A pass is thrown with the whole body (#668): each frame's update works out everyone's body and both hands
//   (moveBodies) before the ball changes hands (ballTurn), so it leaves the very hand that frame draws. Whoever it goes
//   to puts both hands up for it, and takes it or, now and then, misses it. A kick (#669) swings the leg through the
//   ball and leaves the toe of that frame, and whoever it goes to stops it with the foot.
// - "sand": the children dig a castle by the edge, with both hands, and run from the foam; the adults stay a step away
//   and now and then help.
// The castle's and the sea's bodies (#670) are poses of scene/body-moves.js too: here is only who does which and when.
// Whoever has nothing to do (#671) rests, or stands ready for the ball, never rigid, and now and then does a small
// gesture, one person of a group at a time (waiting).
//
// 2 to 4 minutes after settling the group gathers and leaves: about one in two stops by Estelita on the way (she
// comes and one of them pets her), the others wave and go. Every group ends past the frame's edge.
//
// Whether one may come is the real date, hour and weather (groupPlan): November to April by day; none from May to
// October, at dusk (the ones there finish and leave) or at night. The sea only with 22 °C or more, no rain and wind
// under 40 km/h; from 18 to 22 °C only the ball and the sand. Rain empties the beach. When one comes is the beach's
// turn (scene/beach-turn.js, #655), one group at a time with at most the people the settings allow: there is no clock
// here. Only the Laboratorio's buttons may bring more, up to MAX_GROUPS groups and MAX_PEOPLE people.
//
// scene/life.js owns one (create) and updates and draws it each frame; it works in Node for the tests. The groups
// keep clear of Estelita and whoever is next to her, the pier's piles and the umbrella, and never cover her; a
// viewer's visit is never held by them (life.js starts it as before), and whoever stands in its way steps aside as
// soon as it is planned and stays aside until it ends (makeWay, #656).
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const LANE_BOTTOM = 566; // as scene/life.js: feet never go lower (the overlay cards live below)
  const OFF_PX = 70; // past the frame's edge by this much, a group is gone
  const EDGE_PX = 110; // spots stay this far inside the frame
  const GROUP_MAX = 4; // the most people in a group, children included
  // By hand (the Laboratorio): the most groups on the beach at once, and the most of their people.
  const MAX_GROUPS = 3;
  const MAX_PEOPLE = 8;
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
  const STAY_S = [120, 240]; // from settling on the towel to gathering
  const SEA_C = 22;
  const GAMES_C = 18;
  const WIND_KMH = 40;
  const MONTHS = [11, 12, 1, 2, 3, 4];
  const ACTIVITIES = ["sea", "ball", "sand"];
  const MIN_SIZE = { sea: 1, ball: 2, sand: 2 }; // the fewest an activity takes (two players; a child and an adult)
  const GREET_WAIT_MS = 25000;
  const PET_MS = 3500;
  const WAVE_MS = 2200;
  const GATHER_MS = 30000;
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
  // Out of a visit's way (#656, makeWay): who steps aside goes WAY_M from its row in depth, ROOM_M at least where the
  // beach has no more. Once aside they move again only when it comes within ASIDE_KEEP_M of them, or Estelita within
  // HER_KEEP_M (CLEAR_M before), so nobody goes back and forth on the edge of the way. A child aside is at most
  // KID_ASIDE_M from an adult (under KEEP_M). Whoever cannot get there (HELD_MS with no way on) stays where they are,
  // for ASIDE_REST_MS at least.
  const WAY_M = 1;
  const ROOM_M = 0.7;
  const ASIDE_KEEP_M = 0.8;
  const HER_KEEP_M = 1.5;
  const CROSS_M = 3; // nobody crosses the way in front of a visitor nearer than this
  const KID_ASIDE_M = 2;
  const ASIDE_GAP_M = 0.6; // between two of them aside
  const HELD_MS = 700;
  const ASIDE_REST_MS = 5000;
  // A pass thrown with the body (#668): the wind-up starts so that the ball leaves about RELEASE_MS after choosing whom
  // it goes to (the game's own pace, as before the wind-up), and only once the thrower faces them within FACING rad.
  const RELEASE_MS = 1200;
  const FACING = 0.5;
  const CHILD_THROW_MS = { underarm: 840, overarm: 1360 }; // a child's quickest: the arm keeps under 0.12 H a frame
  // A catch, or a miss, from the hands starting up to the ball drawn in; it arrives at FM.bodyMoves.CONTACT of it.
  const REACH_MS = 700;
  // A kick (#669): whom it goes to is chosen CHOOSE_MS after the ball got to the foot, and the ball leaves at least
  // KICK_AFTER_MS later, at FM.bodyMoves.KICK_CONTACT of a swing of KICK_MS. The swing starts once the kicker faces them
  // within SQUARE rad and stands on both feet (STILL of a step at most), so the planted foot does not slide or turn. The
  // flick up is a swing too, the ball leaving FLICK_AFTER_MS after it got to the foot.
  const KICK_MS = 800;
  const CHOOSE_MS = 400;
  const KICK_AFTER_MS = 500;
  const FLICK_AFTER_MS = 900;
  const SLACK_MS = 100; // a start this late at most, by the frames, still leaves the ball on time (onTime)
  const SQUARE = 0.05;
  const STILL = 0.1;
  // The drop from the hands to the foot: HOLD_MS after it was picked up it leaves them and takes DROP_MS to the sand; the
  // move, of LET_GO_MS, starts DROP_LEAD_MS before, so both hands are in front by then.
  const HOLD_MS = 1200;
  const DROP_MS = 380;
  const LET_GO_MS = 1100;
  const DROP_LEAD_MS = 320;
  const MISS_GAP_M = 0.3; // a ball that is missed goes by at least this far from the hands, where there is room
  const LAST_MS = 100; // the ball goes to where the hands will be, and in its last moment to where they are
  // The bodies at the castle and in the sea (#670).
  const DIG_MS = 2400; // one cycle: into the sand, up with it, two pats
  const WADE_DEPTH_M = 0.1; // from this deep (a child, their share of it), whoever walks raises their arms
  const WADE_HOLD_MS = 400; // and keeps them up this long after a step, so a short stop does not drop them
  const FLOAT_DEPTH_M = 0.5; // a float starts only where the water stays this deep until it ends
  const FLOAT_TURN = 2.5; // rad/s: turning to lie along the beach
  const AFLOAT = 0.05; // how deep the water covers someone lying on it, in shares of their height
  // Waiting and resting (#671): from STILL_MS after their last step. A small gesture is due after DUE_MS of it, takes
  // GESTURE_MS, and in a group starts GESTURE_GAP_MS after the last one at least.
  const STILL_MS = 300;
  const DUE_MS = [3000, 7000];
  const GESTURE_MS = [1000, 1600];
  const GESTURE_GAP_MS = 1000;
  const LET_GO_S = 0.5; // a greeting's arm goes up once the rest has let go of it
  const ARM_DOWN_S = 0.3; // how long a greeting still goes on once they leave
  const WAVE_SPEED = 1.6; // per second, at most: that arm, all the way up or down
  const START_MS2 = 8; // m/s²: how fast they get going, and get faster
  const LOOK_RAD = 0.6; // how far the head goes to what they face, ahead of the body
  const JOG_MS = 1.3; // m/s: over a walk, they run (FM.human takes it from there)
  const ON_FOOT = 0.3; // crouching no more than this, someone may walk
  const CROUCH_SPEED = 2; // per second, at most: from standing to crouching, or up
  const TOWELS = ["#e4572e", "#2e86ab", "#f3c13a", "#7fb069", "#d17aa9", "#f28f3b", "#1f7a8c"];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (k) => k * k * (3 - 2 * k);
  const between = (rnd, [lo, hi]) => lo + rnd() * (hi - lo);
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

  // Whether a group may come and what it may do, for the scene's date and hour (FM.clock), its weather (null with no
  // reading) and the period of the day: { may, sea, leave, wet }. sea: they may go into the water; leave: the groups
  // on the beach finish and go (dusk, night, rain); wet: they come out and go now.
  function groupPlan(date, hour, weather, period) {
    const none = { may: false, sea: false, leave: false, wet: false };
    if (!date || typeof date.getTime !== "function" || !Number.isFinite(date.getTime())) return none;
    const w = weather || null;
    if (raining(w)) return { ...none, leave: true, wet: true };
    if (period !== "day") return { ...none, leave: true };
    if (!MONTHS.includes(argentina(date).month)) return none;
    const temp = w && typeof w.temperature === "number" && Number.isFinite(w.temperature) ? w.temperature : null;
    if (temp !== null && temp < GAMES_C) return none;
    const wind = w && Number.isFinite(w.windKmh) ? w.windKmh : 0;
    return { may: true, sea: (temp === null || temp >= SEA_C) && wind < WIND_KMH, leave: false, wet: false };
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
    const stayS = opts.stayS || STAY_S; // how long a group stays once settled, seconds [min, max] (shorter only in the tests)
    const groups = [];
    const departed = []; // the latest groups that left: { id, greeted, x }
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
      if (c.adults + c.kids === 1) c.kind = "solo";
      return c;
    }

    // What a group of `size` people at most does, of what the plan allows; null when there is nothing for them.
    function pickActivity(plan, size) {
      if (!plan.may) return null;
      const choices = [["sea", 0.5], ["ball", 0.3], ["sand", 0.2]].filter(([a]) => size >= MIN_SIZE[a] && (a !== "sea" || plan.sea));
      if (!choices.length) return null;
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
        heading: g.dir === 1 ? 0 : Math.PI, v: 0, vWas: 0, lookTo: 0, lookTurn: 0, depth: 0, cover: 0, lift: 0, wet: 0, act: null, nextAct: 0,
        crouch: 0, wave: 0, pet: 0, gesture: null, hand: null, hands: null, holding: false, target: null, aside: null,
        body: null, move: null, throw: null, throws: 0, kick: null, reach: null, digging: false, wadeUntil: 0,
        stance: null, walkedAt: 0, small: null, lastSmall: null, waited: 0, due: 0,
      };
      const seed = Math.imul(m.id, 2654435761);
      m.mover = FM.bodyMoves.create({ seed, child, shoulders: look.shoulders });
      m.phase = FM.bodyMoves.stream(seed)(); // where in a dig's cycle they are: two of them never dig in step
      m.own = FM.bodyMoves.stream(~seed); // which small gesture, and when
      m.due = between(m.own, DUE_MS);
      m.Hm = look.H * FM.estelita.UNIT_M;
      m.footM = FOOT_M * m.scale;
      setScreen(m);
      return m;
    }

    // A group of maxPeople at most comes in for an activity, or null when there is no room (people or spot). forced:
    // asked for by hand.
    function comeIn(t, env, dog, ctx, activity, forced, maxPeople) {
      const present = forced ? groups.filter((g) => !g.leaving) : groups;
      // A group asked for by hand leaves room for a smallest group (2) in each group slot still free, so the next
      // buttons fit in the 8 too.
      const reserve = forced ? 2 * Math.max(0, MAX_GROUPS - present.length - 1) : 0;
      const room = Math.max(MAX_PEOPLE - count(present) - reserve, Math.min(MIN_SIZE[activity], MAX_PEOPLE - count(present)));
      const comp = compose(activity, Math.min(room, maxPeople));
      if (!comp) return null;
      const camp = campSpot(env, dog, ctx, forced, comp.adults + comp.kids, activity);
      if (!camp) return null;
      const campX = FM.space.fromGround(camp.X, camp.Z)[0];
      const dir = campX < W / 2 ? 1 : -1; // from the nearer side
      const g = {
        id: nextId++, kind: comp.kind, activity, state: "arrive", since: t, settledAt: null, forced: Boolean(forced),
        greets: rnd() < 0.5, greeted: false, leaving: false, wet: false,
        stay: (stayS[0] + rnd() * (stayS[1] - stayS[0])) * 1000, camp, dir, members: [], ball: null, castle: 0, caught: null,
        mode: activity === "ball" ? (rnd() < 0.4 ? "kick" : "throw") : null, towel: TOWELS[Math.floor(rnd() * TOWELS.length)],
        spots: null, wentIn: false, ready: false, smallAt: -Infinity,
      };
      const total = comp.adults + comp.kids;
      for (let i = 0; i < total; i++) {
        const child = i >= comp.adults;
        const x0 = dir === 1 ? -OFF_PX - 20 - i * 26 : W + OFF_PX + 20 + i * 26;
        g.members.push(makeMember(g, child, i, x0));
      }
      for (const m of g.members) setHands(g, m, t);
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

    // One step of what the group is doing toward (X, Z), true once there. Whoever stepped aside for a visit (#656)
    // stays there meanwhile, but on the way out they keep walking out, on the row aside; and until then an adult does
    // not walk off from a child who stepped aside.
    function walk(m, g, X, Z, speed, dt, env, dog) {
      const out = g.state === "exit";
      if (m.aside) {
        if (!out) return false;
        const off = Math.abs(m.aside.Z - m.Z);
        return stepTo(m, g, off > 0.1 ? m.X + (Math.sign(X - m.X) || 1) * off : X, m.aside.Z, speed, dt, env, dog);
      }
      if (!out && m.wards && m.wards.some((w) => w.aside && dist(w.aside, { X, Z }) > KID_ASIDE_M)) return false;
      return stepTo(m, g, X, Z, speed, dt, env, dog);
    }

    // One step toward (X, Z) at speed (m/s): a child keeps near an adult of theirs, nobody steps on Estelita, goes
    // through the piles or the umbrella's pole, or stands in front of her; the step never exceeds MAX_STEP_MS. Whoever
    // floats, or is down on their knees, stays where they are until they are up. Returns true once there.
    function stepTo(m, g, X, Z, speed, dt, env, dog) {
      if (lying(m) > FM.bodyMoves.UPRIGHT || (m.act && m.act.kind === "float")) return false; // on their back: up first
      if (m.crouch > ON_FOOT && Math.hypot(X - m.X, Z - m.Z) > 0.05) return false;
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
      sp = Math.min(sp, m.vWas + START_MS2 * dt); // nobody is at a run in one frame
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
      // The last few centimeters are a short step, whichever way they face.
      if (went > 1e-6 && d > 0.05) {
        const way = Math.atan2(-(nz - m.Z), nx - m.X);
        m.faced = false;
        turnTo(m, way, dt);
        // From a standstill, their way well off where they face: they turn to it first, on the spot (#703).
        if (!m.underWay && Math.abs(offOf(m, way)) > FM.estelita.START_TURN) {
          m.v = 0;
          m.turning = true;
          return false;
        }
        m.underWay = true;
      }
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

    // Turns to a heading, on the spot no further than the feet on the ground allow before they step (#703).
    function turnTo(m, heading, dt, rate = 6) {
      const err = offOf(m, heading);
      const most = Math.min(rate * dt, m.human.room(err));
      m.heading += clamp(err, -most, most);
    }
    const offOf = (m, heading) => Math.atan2(Math.sin(heading - m.heading), Math.cos(heading - m.heading));

    // Crouching down (1) or getting up (0), at a rate per second, slower at both ends of it.
    function crouchTo(m, to, dt, rate) {
      m.crouch += clamp((to - m.crouch) * (1 - Math.exp(-dt * rate)), -CROUCH_SPEED * dt, CROUCH_SPEED * dt);
    }

    // Facing a point on the ground (a turn on the spot), in one go; then they stay while it is within a look (#703),
    // unless it has to be exact: whoever has the ball, whoever it goes to and whoever digs.
    function face(m, X, Z, dt, exact = false) {
      const off = offOf(m, Math.atan2(-(Z - m.Z), X - m.X));
      m.lookTo = clamp(off, -LOOK_RAD, LOOK_RAD); // the head first, and alone when it is enough
      const err = FM.estelita.turnOnce(m, off, exact);
      if (err) turnTo(m, m.heading + err, dt);
    }

    function nearestAdult(g, m) {
      let best = null;
      for (const a of adults(g)) if (!best || dist(a, m) < dist(best, m)) best = a;
      return best;
    }

    // ---- the ball ---------------------------------------------------------------------------------------

    // The side of the body a member's hand and foot are on (+1 to the right on screen).
    const sideOf = (m) => (Math.cos(m.heading) >= 0 ? 1 : -1);
    // A member's hand as a toss's end, so that the ball there is drawn centred on it: the ground under it and the
    // height of the ball's bottom over the sand, which the dune raises (FM.ball.pose).
    const handPoint = (m) => pointAt(m, FM.ball.handAnchor(m));
    function pointAt(m, { x, y }) {
      const { X, Z } = FM.space.toGround(x, m.y);
      const dune = FM.beach.liftAt ? FM.beach.liftAt(x, m.y) : 0;
      return { X, Z, h: Math.max(0, (m.y - dune - y - ballR(m)) / FM.space.ppm(m.y)) };
    }
    // The ball's radius on screen where a member stands, in pixels.
    const ballR = (m) => FM.ball.pose({ state: "held", since: 0 }, { person: m, t: 0 }).r;
    function footPoint(m) {
      return FM.ball.footAnchor(m);
    }
    const onSand = ({ X, Z }) => ({ X, Z, h: 0 }); // as a toss's end
    // The ball at a member's foot as their body sees it, in shares of their height (FM.bodyMoves' `at`).
    const ballAtFoot = (m) => ({ f: m.footM / m.Hm, l: 0, h: FM.ball.R_M / m.Hm });
    // The moves whose hands a ball in the air goes to: a catch as it arrives, and a flick up to their own.
    const CAUGHT = { move: "catch", k: FM.bodyMoves.CONTACT };
    const FLICKED = { move: "kick", k: 1, both: true };
    const NO_POSE = {};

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

    // Everyone to their spot, or after the ball, facing whoever has it; g.ready once they are all there.
    function ballWalk(g, dt, t, env, dog) {
      if (!g.spots) g.spots = ballSpots(g, env);
      const b = g.ball;
      let ready = true;
      g.members.forEach((m, i) => {
        if (b && b.chaser === m.id) {
          // Running for a missed ball: their foot to it.
          const at = ballGround(g, t);
          const d = Math.hypot(at.X - m.X, at.Z - m.Z) || 1;
          walk(m, g, at.X - ((at.X - m.X) / d) * m.footM, at.Z - ((at.Z - m.Z) / d) * m.footM, SPEED.run, dt, env, dog);
          if (d < m.footM * 2) face(m, at.X, at.Z, dt, true);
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
          // Not while they kick: they would turn on the planted foot after whoever runs for it.
          if (look && !m.kick) face(m, look.X, look.Z, dt, b.by === m.id || b.to === m.id);
          // The ball at their foot, to flick up: along the beach, where the toe meets it whatever their row.
          else if (g.mode === "throw" && b && b.state === "foot" && b.by === m.id && !b.back && !m.kick) face(m, m.X + sideOf(m), m.Z, dt, true);
        }
        if (dribbling && there) b.back = false;
      });
      g.ready = ready;
    }

    // Can the ball go on? Everyone at their spot, and nobody stepping aside for a visit (#656).
    const ballReady = (g) => g.state === "ball" && g.ready && !g.members.some((m) => m.aside);

    // The ball's own changes, once everyone's body is where this frame draws it: picked up, thrown, kicked, taken.
    function ballTurn(g, t, env) {
      const b = g.ball;
      const ready = ballReady(g);
      if (!b) {
        if (ready) g.ball = { state: "held", by: g.members[0].id, since: t };
        return;
      }
      const holder = byId(g, b.by);
      const others = g.members.filter((m) => m !== holder);
      const pickTo = () => others[Math.floor(rnd() * others.length)];
      if (b.state === "held") {
        if (holder.throw) {
          // Winding up: the ball leaves in the frame the throw reaches its release, from this frame's hand.
          if (holder.throw.k >= holder.throw.plan.release) release(g, holder, t, env);
          return;
        }
        if (!ready) return;
        if (g.mode === "kick") {
          // Down to the foot first: a short drop from the hands, once they have brought it in front.
          const held = t - b.since;
          if (!holder.reach) {
            if (held >= HOLD_MS - DROP_LEAD_MS) holder.reach = { move: "stop", both: true, at: onTime(b.since + HOLD_MS, DROP_LEAD_MS, t) + DROP_MS, ms: LET_GO_MS, point: ballAtFoot(holder) };
          } else if (t >= holder.reach.at - DROP_MS) {
            g.ball = { ...FM.ball.toss(handPoint(holder), onSand(footPoint(holder)), t, holder.id, { apex: 0.05, dur: DROP_MS }), kind: "drop" };
            holder.reach.at = t + DROP_MS;
          }
          return;
        }
        if (t - b.since < (b.to ? 0 : HOLD_MS)) return;
        if (!b.to) {
          b.to = pickTo().id; // turn to them first
          b.since = t;
          return;
        }
        startThrow(holder, byId(g, b.to), t - b.since);
        return;
      }
      if (b.state === "flying") {
        if (t - b.since < b.dur) {
          // It goes to the hands, or the foot, that wait for it, wherever they are by now.
          if (b.kind === "drop") g.ball = FM.ball.retarget(b, onSand(footPoint(holder)), t);
          else if (!b.miss) {
            const [to, move] = b.kind === "up" ? [holder, FLICKED] : [byId(g, b.to), CAUGHT];
            g.ball = FM.ball.retarget(b, b.since + b.dur - t > LAST_MS ? catchPoint(g, to, t, move) : handPoint(to), t);
          }
          return;
        }
        if (b.kind === "drop") g.ball = { state: "foot", by: b.by, since: t };
        else if (b.kind === "up") g.ball = { state: "held", by: b.by, since: t };
        else if (b.miss) {
          const from = { X: b.X, Z: b.Z };
          const end = pastOf(from, { X: b.X0, Z: b.Z0 }, env, 0.6 + rnd() * 0.8);
          g.ball = { ...FM.ball.roll(from, end, t, b.by, 1.6), to: b.to, miss: true, chaser: b.to };
        } else {
          g.ball = { state: "held", by: b.to, since: t };
          g.caught = { by: b.to, at: t };
        }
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
        else g.ball = FM.ball.retarget(b, footPoint(byId(g, b.to)), t);
        return;
      }
      if (b.state === "foot") {
        if (b.back || !ready) return;
        if (holder.kick) {
          // Swinging: the ball leaves in the frame the toe reaches it (moveBodies holds the swing there for it).
          if (!holder.kick.hit && holder.kick.k >= FM.bodyMoves.KICK_CONTACT) hitBall(g, holder, t, env);
          return;
        }
        const lead = FM.bodyMoves.KICK_CONTACT * KICK_MS; // the swing, until the toe is at the ball
        if (g.mode === "throw") {
          if (t - b.since >= FLICK_AFTER_MS - lead && Math.abs(Math.sin(holder.heading)) <= SQUARE) startKick(holder, true, onTime(b.since + FLICK_AFTER_MS, lead, t));
        } else if (!b.to) {
          // Turn to them first; kept, never drawn again, if the game stops before the kick.
          if (t - b.since >= CHOOSE_MS) Object.assign(b, { to: pickTo().id, chosen: t });
        } else if (t - b.chosen >= KICK_AFTER_MS - lead && offLine(holder, byId(g, b.to)) <= SQUARE) startKick(holder, false, onTime(b.chosen + KICK_AFTER_MS, lead, t));
      }
    }

    // How far m is from facing `to`, in radians.
    function offLine(m, to) {
      const err = Math.atan2(-(to.Z - m.Z), to.X - m.X) - m.heading;
      return Math.abs(Math.atan2(Math.sin(err), Math.cos(err)));
    }

    // When what takes `lead` ms to get to happens, if it starts at t: on time when that is a frame or so late (the move
    // then starts that much in), else after the whole of it.
    const onTime = (due, lead, t) => (t + lead - due > SLACK_MS ? t + lead : due);

    // The swing of a kick, or of a flick up to their own hands (both), once they stand still: the toe at the ball at `at`.
    function startKick(m, both, at) {
      if (m.human.legs(NO_POSE).moving <= STILL && m.human.settled) m.kick = { k: 0, at, both, hit: false, point: ballAtFoot(m) };
    }

    // The toe is at the ball: it rolls to the one chosen, or past them, or it goes up to their own hands.
    function hitBall(g, m, t, env) {
      const from = footPoint(m);
      Object.assign(m.kick, { hit: true, at: t });
      if (m.kick.both) {
        g.ball = { ...FM.ball.toss(onSand(from), catchPoint(g, m, t, FLICKED), t, m.id, { apex: 0.25, dur: 420 }), kind: "up" };
        return;
      }
      const to = byId(g, g.ball.to);
      const miss = !to.child && !to.wards && rnd() < MISS;
      const end = miss ? pastOf(footPoint(to), from, env, 1.6 + rnd() * 1.2) : footPoint(to);
      g.ball = { ...FM.ball.roll(from, end, t, m.id, 3.2), to: to.id, miss, ...(miss && { chaser: to.id }) };
      if (!miss) to.reach = { move: "stop", at: t + g.ball.dur, point: ballAtFoot(to) };
    }

    // The wind-up of a pass to `to`, chosen `age` ms ago: from their own stream (never the beach's), a child's shorter.
    function startThrow(m, to, age) {
      if (offLine(m, to) > FACING) return;
      const own = FM.bodyMoves.stream(Math.imul(m.id, 2654435761) ^ Math.imul(m.throws + 1, 40503));
      const plan = FM.human.throwPlan(own, { distM: dist(m, to), child: m.child });
      if (m.child) plan.durMs = Math.max(plan.durMs, CHILD_THROW_MS[plan.style]);
      if (age < RELEASE_MS - plan.release * plan.durMs) return;
      m.throws++;
      m.throw = { plan, k: 0, released: false };
    }

    // The ball leaves the thrower's hand for the other's, or past them.
    function release(g, m, t, env) {
      const to = byId(g, g.ball.to);
      const miss = !to.child && !to.wards && rnd() < MISS;
      const end = miss ? { ...pastOf(to, m, env, 1.8 + rnd() * 1.4), h: 0 } : catchPoint(g, to, t, CAUGHT);
      g.ball = { ...FM.ball.toss(handPoint(m), end, t, m.id, { apex: 1.1 }), kind: "throw", to: to.id, miss };
      m.throw.released = true;
      to.reach = miss ? { move: "miss", ...missed(g, g.ball, m, to, t) } : { move: "catch", at: t + g.ball.dur, point: null };
      to.move = to.reach.move;
    }

    // Where the ball will meet a member's hands: their hand once it is up for it, in the move they do (CAUGHT, FLICKED).
    function catchPoint(g, m, t, move) {
      const pose = poseOf(g, m, t);
      const [x, y] = handsOf(m, { ...pose, body: m.mover.goal(move) })[1];
      return pointAt(m, { x, y });
    }

    // How someone the ball goes past reaches for it: { at (ms, when it goes by), point: { f, l, h } in shares of their
    // height }, the place for both hands nearest to in front of the chest that the ball's path keeps MISS_GAP_M from on
    // screen, so it never seems to go through them; with none, the one it keeps farthest from.
    function missed(g, ball, from, to, t) {
      const { FRONT, MISS_F, MISS_H, CONTACT } = FM.bodyMoves;
      const path = [];
      for (let i = 0; i <= 60; i++) path.push(FM.ball.pose(ball, { t: ball.since + (ball.dur * i) / 60 }));
      const places = [];
      for (let f = MISS_F[0]; f <= MISS_F[1] + 1e-9; f += 0.05) {
        for (let h = MISS_H[0]; h <= MISS_H[1] + 1e-9; h += 0.03) places.push({ f, l: 0, h, off: Math.hypot(f - FRONT.f, h - FRONT.h) });
      }
      places.sort((a, b) => a.off - b.off);
      const pose = { ...poseOf(g, to, t), heading: Math.atan2(-(from.Z - to.Z), from.X - to.X) };
      const ppm = FM.space.ppm(to.y);
      let best = null;
      for (const { f, l, h } of places) {
        const point = { f, l, h };
        const tips = Object.values(handsOf(to, { ...pose, body: to.mover.goal({ move: "miss", k: CONTACT, at: point }) }));
        const gaps = path.map((q) => Math.min(...tips.map((p) => Math.hypot(p[0] - q.x, p[1] - q.y))) / ppm);
        const room = Math.min(...gaps);
        if (!best || room > best.room) best = { room, point, at: ball.since + (ball.dur * gaps.indexOf(room)) / 60 };
        if (room >= MISS_GAP_M) break;
      }
      return { at: best.at, point: best.point };
    }

    // ---- the bodies (#668) ------------------------------------------------------------------------------

    // What each member's body does this frame, and where that puts both their hands. elapsed: seconds on the clock since
    // the last frame, dt or more.
    function moveBodies(g, dt, elapsed, t) {
      const ready = ballReady(g);
      for (const m of g.members) {
        const w = m.throw;
        if (w) {
          // Before the ball leaves, a game that stops takes the wind-up back down at the same pace; after it, the throw
          // runs to its end whatever the group does.
          w.k = clamp(w.k + ((w.released || ready ? 1 : -1) * dt * 1000) / w.plan.durMs, 0, 1);
          if (w.k === (w.released ? 1 : 0)) m.throw = null;
        }
        const walking = m.v > 0.05; // on their own feet: no kick or stop holds one of them in place
        if (m.kick) swing(g, m, t, ready, walking);
        // About to drop the ball: a game that stops keeps it in the hands, and they wait in front to let it go.
        const holding = Boolean(m.reach && m.reach.both && g.ball && g.ball.state === "held");
        if (holding && !ready) m.reach = null;
        let reach = m.reach && FM.bodyMoves.CONTACT + (t - m.reach.at) / (m.reach.ms || REACH_MS); // how far into a catch, a miss or a stop
        if (holding && m.reach) reach = Math.min(reach, FM.bodyMoves.CONTACT - DROP_MS / LET_GO_MS);
        if (m.reach && reach >= 1) m.reach = null;
        // The foot goes out for the ball only in its last moment.
        const reaching = m.reach && !(m.reach.move === "stop" && (reach < 0 || walking)) ? m.reach : null;
        if (walking) m.walkedAt = t;
        const doing = m.throw ? { move: "throw", k: m.throw.k } : m.kick ? { move: "kick", k: m.kick.k, at: m.kick.point, both: m.kick.both } : reaching ? { move: reaching.move, k: reach, at: reaching.point, both: reaching.both } : seaOrSand(g, m, t);
        const now = doing || waiting(g, m, t, elapsed);
        if (doing) m.stance = m.small = null; // cut: it is still due
        m.move = now.move;
        m.body = m.mover.step(elapsed, { k: 0, at: null, ...now, t, crouch: m.crouch });
        // Lying back, their feet leave the bottom: the body comes up to the surface as it lies down.
        const up = lying(m);
        if (up > 0) {
          m.lift = Math.max(m.lift, up * Math.max(0, m.depth - AFLOAT * m.Hm));
          m.cover = Math.max(0, m.depth - m.lift);
        }
        setHands(g, m, t);
      }
    }

    // A kick's swing goes on by the clock, as the ball does. Until the toe is at the ball it waits there for it (ballTurn,
    // this same frame) and a game that stops drops it, the ball at the foot; then it runs to its end, unless they walk.
    function swing(g, m, t, ready, walking) {
      const w = m.kick;
      if (w.hit ? walking || m.aside : !ready) {
        m.kick = null;
        return;
      }
      const { KICK_CONTACT } = FM.bodyMoves;
      // The very contact from its time on, whatever the rounding.
      w.k = t >= w.at && !w.hit ? KICK_CONTACT : clamp(KICK_CONTACT + (t - w.at) / KICK_MS, 0, 1);
      // The hands wait up for the ball they flicked, however long the frames take.
      if (w.k === 1 && !(g.ball && g.ball.kind === "up")) m.kick = null;
    }

    // How far onto their back a member's body is, 0..1.
    const lying = (m) => (m.body ? m.body.lie * m.body.amount : 0);

    // Has m the ball: in the hand, at the foot, or between the two?
    const holds = (g, m) => Boolean(g.ball) && g.ball.by === m.id && (g.ball.state === "held" || g.ball.state === "foot" || g.ball.kind === "drop" || g.ball.kind === "up");

    // How someone with nothing to do stands (#671): ready for the ball at their spot of the game, at rest anywhere else;
    // null while they walk, greet, pet or crouch, when the figure's own pose shows, and until they are up from floating.
    function stanceOf(g, m, t) {
      const greeting = m.wave > 0 || (m.gesture && t / 1000 < m.gesture.start + m.gesture.duration);
      if (t - m.walkedAt < STILL_MS || greeting || m.pet > 0.02 || m.crouch > 0.02 || lying(m) > FM.bodyMoves.UPRIGHT) return null;
      return g.state === "ball" && !m.aside && !holds(g, m) ? "ready" : "rest";
    }

    // What someone with nothing to do does (#671): { move, k }. Now and then, once it is due, a small gesture out of their
    // own stream (never the beach's), never the same one twice in a row.
    function waiting(g, m, t, elapsed) {
      m.stance = stanceOf(g, m, t);
      if (!m.stance) {
        m.small = null; // cut: it is still due
        return { move: null };
      }
      if (m.small && t - m.small.start >= m.small.dur) {
        m.small = null;
        m.waited = 0;
        m.due = between(m.own, DUE_MS);
      }
      if (!m.small) {
        m.waited += elapsed * 1000;
        if (gestureTurn(g, m, t)) {
          const inHand = holds(g, m) && g.ball.state === "held"; // with the other one, then
          const others = FM.bodyMoves[inHand ? "ONE_HANDED" : "GESTURES"].filter((move) => move !== m.lastSmall);
          m.lastSmall = others[Math.floor(m.own() * others.length)];
          m.small = { move: m.lastSmall, start: t, dur: between(m.own, GESTURE_MS), ...(inHand && { side: -1 }) };
          g.smallAt = t;
        }
      }
      return m.small ? { move: m.small.move, k: (t - m.small.start) / m.small.dur, side: m.small.side } : { move: m.stance };
    }

    // Is it m's turn for a small gesture? One at a time in a group, whoever has been due longest first; never whoever has
    // the ball or whom it is going to, unless the game is stopped with the ball at rest.
    function gestureTurn(g, m, t) {
      const b = g.ball;
      const moving = b && (b.state === "flying" || b.state === "rolling") && t - b.since < b.dur; // rolled to its end, it lies there
      const playing = b && (ballReady(g) || moving);
      const overdue = (o) => (o.stance && !(playing && (holds(g, o) || b.to === o.id)) ? o.waited - o.due : -Infinity);
      const mine = overdue(m);
      return mine >= 0 && t - g.smallAt >= GESTURE_GAP_MS && g.members.every((o) => o === m || (!o.small && overdue(o) <= mine));
    }

    // What someone does with their body in the sea or at the castle (#670): { move, k, at }, or null for nothing.
    function seaOrSand(g, m, t) {
      const water = { f: 0, l: 0, h: m.depth / m.Hm }; // its surface, from the ground under them
      if (m.act) return { move: m.act.kind, k: clamp((t - m.act.start) / m.act.dur, 0, 1), at: water };
      const inWater = m.depth > WADE_DEPTH_M * m.scale;
      if (inWater && m.v > 0.05) m.wadeUntil = t + WADE_HOLD_MS;
      if (inWater && t < m.wadeUntil) return { move: "wade", k: clamp(m.depth / (0.15 * m.Hm), 0, 1), at: water };
      if (!m.digging) return null;
      // The castle's near side: its drawn base and its height there. Each one at their own moment of the cycle.
      const { w, h } = castleSize(g.castle);
      return { move: "dig", k: (t / DIG_MS + m.phase) % 1, at: { f: (dist(m, g.castleAt) - 0.6 * w) / m.Hm, l: 0, h: h / m.Hm } };
    }

    // How a member is drawn: where (their feet on screen and the figure's scale) and the figure's options but the
    // light. The drawing and the hands both take it from here, so they never differ.
    function placeOf(m) {
      const dune = m.depth > 0.02 ? 0 : FM.beach.liftAt ? FM.beach.liftAt(m.x, m.y) : 0;
      return { s: FM.estelita.scaleAt(m.y), feet: m.y - dune - m.lift * FM.space.ppm(m.y) };
    }
    function poseOf(g, m, t) {
      const { s } = placeOf(m);
      return {
        heading: m.heading, lookTurn: m.lookTurn, crouch: m.crouch, wave: m.wave, gesture: m.gesture, pet: m.pet, waveT: t / 1000, time: t / 1000,
        ball: Boolean(g.ball && g.ball.state === "held" && g.ball.by === m.id), ballR: ballR(m) / s,
        throwPlan: m.throw ? m.throw.plan : null, throwK: m.throw ? m.throw.k : 0, body: m.body,
      };
    }

    // Both hands on screen for a pose of theirs, { 1: [x, y], -1: [x, y] }.
    function handsOf(m, pose) {
      const { s, feet } = placeOf(m);
      const tips = m.human.handPoints(pose);
      return { 1: [m.x + tips[1][0] * s, feet + tips[1][1] * s], "-1": [m.x + tips[-1][0] * s, feet + tips[-1][1] * s] };
    }
    function setHands(g, m, t) {
      m.hands = handsOf(m, poseOf(g, m, t));
      m.hand = m.hands[1]; // the ball's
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
          const kind = !m.child && m.depth > 0.7 && m.depth < 1.2 && r < 0.3 && staysDeep(m, t, env) ? "float" : r < 0.65 ? "jump" : "splash";
          m.act = { kind, start: t, dur: kind === "float" ? FM.bodyMoves.FLOAT_MS : kind === "jump" ? 700 : 1500 };
          m.nextAct = t + m.act.dur + 2500 + rnd() * 5000;
          // Now and then a step to another spot in the water.
          if (m.target && rnd() < 0.3) m.target = { X: m.target.X + (rnd() - 0.5) * 1.2, Z: m.target.Z + (rnd() - 0.5) * (m.child ? 0.4 : 1.2) };
        }
        // Whoever floats lies along the beach, by the nearer turn: the whole of them shows over the water.
        if (m.act && m.act.kind === "float") turnTo(m, sideOf(m) === 1 ? 0 : Math.PI, dt, FLOAT_TURN);
        if (there && !(m.act && t < m.act.start + m.act.dur)) face(m, m.X + Math.sin(t / 4000 + m.id) * 0.6, m.Z + 1, dt);
      }
    }

    // Will the water stay deep enough under m for a whole float? The waves go in and out by the clock alone (depthAt).
    function staysDeep(m, t, env) {
      for (let ms = 0; ms <= FM.bodyMoves.FLOAT_MS + 500; ms += 250) if (depthAt(m.x, m.y, t + ms, env.waves) < FLOAT_DEPTH_M) return false;
      return true;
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
          crouchTo(m, 0, dt, 6);
        } else if (m.play && m.play.state === "flee") {
          // Up the beach and aside, never into the walkers' free way (#654).
          const aside = (i % 2 ? 1 : -1) * 0.6;
          const there = walk(m, g, spot.X + aside, Math.max(ZMIN(), spot.Z - FLEE_M), SPEED.run, dt, env, dog);
          if (there || t - m.play.since > 5000) {
            m.play = null;
            m.nextPlay = t + 15000 + rnd() * 20000;
          }
          crouchTo(m, 0, dt, 6);
        } else {
          const there = walk(m, g, spot.X, spot.Z, SPEED.walk, dt, env, dog);
          if (there) face(m, g.castleAt.X, g.castleAt.Z, dt, true);
          crouchTo(m, there ? 1 : 0, dt, 3);
          m.digging = there; // both hands from the start, down to the sand with them
          if (there && m.crouch > 0.8) g.castle = Math.min(1, g.castle + dt / 120);
        }
      });
      for (const m of adults(g)) {
        if (m.wards && m.wards.length) {
          const c = wardsCenter(m);
          // Beside them along the beach, a step away, not in the walkers' way behind them (#654).
          const there = walk(m, g, c.X + 1.1, Math.max(c.Z, g.spots.length ? g.spots[0].Z : c.Z), SPEED.walk, dt, env, dog);
          // Now and then they crouch to help with the castle.
          if (t > (m.nextHelp || 0)) {
            m.help = rnd() < 0.4 ? t + 6000 + rnd() * 6000 : 0;
            m.nextHelp = t + 15000 + rnd() * 15000;
          }
          if (!there && m.help) m.help += dt * 1000; // the time on the way there is not help
          const helping = there && !m.small && t < (m.help || 0); // once a small gesture is over
          const look = helping ? g.castleAt : c;
          if (there) face(m, look.X, look.Z, dt, helping);
          crouchTo(m, helping ? 1 : 0, dt, 3);
          m.digging = helping;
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
      // Back in the bag, once a throw under way has come down with the ball still in the hand.
      if (!g.members.some((m) => m.throw && !m.throw.released)) g.ball = null;
      for (const m of g.members) m.reach = null;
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
            g.since = g.settledAt = t;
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
          ballWalk(g, dt, t, env, dog);
          break;
        case "sand":
          sandStep(g, dt, t, env, dog);
          break;
        case "gather": {
          const all = toCamp(g, dt, env, dog, g.wet ? SPEED.run * 0.8 : SPEED.walk);
          for (const m of g.members) crouchTo(m, 0, dt, 5);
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
          crouchTo(lead, 1, dt, 5);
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
          // By the nearer side; during a visit, by the one that does not take them past Estelita.
          if (!g.out) g.out = cx < (ctx.visiting && dog ? dog.x : W / 2) ? -1 : 1;
          // Held on their way out for long (the way round taken), they leave by the other side.
          if (t - g.since > 45000) {
            g.out = -g.out;
            g.since = t;
          }
          const side = g.out;
          for (const m of g.members) {
            crouchTo(m, 0, dt, 5);
            m.pet = lerp(m.pet, 0, 1 - Math.exp(-dt * 5));
            // Whoever still waves takes the arm down first.
            if (m.gesture) m.gesture.duration = Math.min(m.gesture.duration, g.since / 1000 - m.gesture.start + ARM_DOWN_S);
            if (m.wave > 0) continue;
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
      if (m.gesture && now <= m.gesture.start + m.gesture.duration + 3) return;
      m.gesture = FM.human.greeting(rnd, now);
      if (m.body && m.body.amount > 0) m.gesture.start = Math.max(m.gesture.start, now + LET_GO_S);
    }

    // ---- each frame ---------------------------------------------------------------------------------------

    // ctx: { date, weather, busy (a visit, the whole audience or a friend is with her), near (whoever is
    // next to her: [{ x, y }]), visitors (a viewer on their way to her, where the next one in the line comes in, marked
    // coming, the audience's spot and the owner of a friend asked for while they arrive: [{ x, y, coming }]), visiting
    // (true until the visit is over) }.
    function update(dt, t, env, dog, ctx) {
      const c = ctx || {};
      lastEnv = env;
      // The ball flies by the clock (t), while a frame that took long moves the beach less than that (dt, scene/main.js):
      // the hands go up by the clock too, so they are there when the ball arrives.
      const elapsed = Math.max(dt, lastT ? (t - lastT) / 1000 : 0);
      lastT = t;
      const plan = groupPlan(c.date, null, c.weather, env.period);
      for (const g of groups) {
        for (const m of g.members) {
          m.fromX = m.X;
          m.fromZ = m.Z;
          m.vWas = m.v;
          m.turning = false; // on the spot, to their way
          m.lookTo = 0;
          m.v = 0;
          m.digging = false;
        }
        if (!g.forced && plan.leave && !g.leaving) endActivity(g, t, plan.wet);
        if (!g.forced && g.state === "sea" && !plan.sea && !g.leaving) endActivity(g, t, false);
        if (!g.leaving && ACTIVITIES.includes(g.state) && t - g.settledAt >= g.stay) endActivity(g, t, false);
        stepGroup(g, dt, t, env, dog, c);
        // A visit planned or on: whoever stands in its way, or next to her, steps aside and stays there until it ends.
        makeWay(g, dt, t, env, dog, c);
        for (const m of g.members) {
          // A greeting's arm goes up and comes down with no haste, wherever the group is by then.
          if (m.gesture) m.wave += clamp(FM.human.gestureAt(m.gesture, t / 1000).amount - m.wave, -WAVE_SPEED * dt, WAVE_SPEED * dt);
          // However many steps the frame took, they never cover more than MAX_STEP_MS: nobody jumps.
          const d = Math.hypot(m.X - m.fromX, m.Z - m.fromZ);
          const cap = MAX_STEP_MS * dt;
          if (d > cap) {
            m.X = m.fromX + ((m.X - m.fromX) / d) * cap;
            m.Z = m.fromZ + ((m.Z - m.fromZ) / d) * cap;
            setScreen(m);
          }
          water(m, dt, t, env);
          m.lookTurn = lerp(m.lookTurn, m.lookTo, 1 - Math.exp(-dt * 4));
        }
        moveBodies(g, dt, elapsed, t);
        if (g.state === "ball") ballTurn(g, t, env);
        else if (g.ball && !g.members.some((m) => m.throw)) g.ball = null;
      }
      for (let i = groups.length - 1; i >= 0; i--) {
        const g = groups[i];
        if (!g.gone) continue;
        groups.splice(i, 1);
        departed.push({ id: g.id, greets: g.greets, greeted: g.greeted, x: g.members.reduce((s, m) => s + m.x, 0) / g.members.length });
        if (departed.length > 1000) departed.shift();
      }
    }

    // ---- out of a visit's way (#656) ----------------------------------------------------------------------

    // Whoever is in a visit's way gets a place aside (m.aside) and walks to it, then waits there facing her until the
    // visit is over, when what they were doing takes them back.
    function makeWay(g, dt, t, env, dog, c) {
      const visitors = c.visitors || [];
      if (!(c.visiting || visitors.length) || !dog || !Number.isFinite(dog.x)) {
        for (const m of g.members) m.aside = null;
        return;
      }
      const her = FM.space.toGround(dog.x, dog.y);
      const ways = visitors.map((v) => ({ ...FM.space.toGround(v.x, v.y), coming: Boolean(v.coming) }));
      if (ways.length) for (const m of g.members) {
        if (m.depth > 0.05 || ballComing(g, m) || (m.aside && t < m.aside.rest)) continue;
        const to = placeAside(m, g, her, ways, env, dog);
        if (to && !(m.aside && dist(to, m.aside) < 0.1)) sendAside(m, to, t);
      }
      keepTogether(g, her, t, dog);
      if (g.state === "exit") return; // walk takes them out along the row aside
      for (const m of g.members) {
        if (!m.aside) continue;
        if (stepTo(m, g, m.aside.X, m.aside.Z, SPEED.walk, dt, env, dog)) face(m, her.X, her.Z, dt);
        const left = dist(m, m.aside);
        // Pushed off it as Estelita goes by, they stay where that leaves them: no walking back to be pushed again.
        if (m.aside.left < 0.05 && left >= 0.05) sendAside(m, m, t, m.aside.rest);
        else if (left < 0.05 || left < m.aside.left - 0.02 || m.turning) Object.assign(m.aside, { left, since: t });
        else if (t - m.aside.since > HELD_MS) sendAside(m, m, t, t + ASIDE_REST_MS);
      }
    }

    // Their place aside: left and since tell whether they are still getting nearer to it.
    function sendAside(m, to, t, rest = 0) {
      m.aside = { X: to.X, Z: to.Z, left: Infinity, since: t, rest };
    }

    // Is the ball on its way to their hand or foot (a moment)? They take it first, so it never jumps to them.
    function ballComing(g, m) {
      const b = g.ball;
      if (!b || b.chaser) return false;
      if (b.state === "rolling") return b.to === m.id;
      return b.state === "flying" && (b.kind === "throw" ? b.to : b.by) === m.id;
    }

    // Where they step aside to, { X, Z }, or null when they are out of the way: from each visitor to her, WAY_M either
    // side of the visitor's row, and CLEAR_M round her (on their way out of the beach they only change row).
    function placeAside(m, g, her, ways, env, dog) {
      const between = ways.filter((p) => m.X > Math.min(p.X, her.X) - 0.5 && m.X < Math.max(p.X, her.X) + 0.5);
      const inWay = between.some((p) => Math.abs(m.Z - p.Z) < (m.aside ? ASIDE_KEEP_M : WAY_M));
      const nearHer = g.state !== "exit" && dist(m, her) < (m.aside ? HER_KEEP_M : CLEAR_M);
      if (!inWay && !nearHer) return null;
      const away = Math.sign(m.X - her.X) || 1;
      let { X, Z } = m.aside || m;
      if (inWay) {
        // In depth to the side with room for them: toward the water's edge when WAY_M fits there, else toward the
        // camera. Already aside they keep to their side; they cross to the other only when theirs has no room left
        // and every visitor is still CROSS_M away or yet to come in.
        const rows = between.map((p) => p.Z);
        const [lo, hi] = [Math.min(...rows), Math.max(...rows)];
        const up = { Z: Math.min(hi + WAY_M, Zof(dryLine(env) + SAND_ROW)) };
        const down = { Z: Math.max(lo - WAY_M, ZMIN()) };
        up.room = up.Z - hi;
        down.room = lo - down.Z;
        let side = [up, down].find((s) => s.room > WAY_M - 1e-6) || (up.room >= down.room ? up : down);
        if (m.aside) {
          const mine = Math.abs(up.Z - Z) < Math.abs(down.Z - Z) ? up : down;
          if (mine.room >= ROOM_M || side.room < ROOM_M || between.some((p) => !p.coming && Math.abs(p.X - m.X) < CROSS_M)) side = mine;
        }
        Z = side.Z;
        // No side has room: along the beach, away from her.
        if (side.room < ROOM_M && !m.aside) X += away * 1.5;
      }
      // And along the beach until they are CLEAR_M from her.
      if (nearHer) X = her.X + away * Math.max(Math.abs(X - her.X), Math.sqrt(Math.max(0, CLEAR_M ** 2 - (Z - her.Z) ** 2)));
      while (g.members.some((o) => o !== m && o.aside && dist(o.aside, { X, Z }) < ASIDE_GAP_M)) X += away * ASIDE_GAP_M;
      return standing(m, X, Z, away, dog);
    }

    // A place someone can stand on: in the frame when they are in it, never in front of Estelita, and clear of her,
    // the piles and the umbrella.
    function standing(m, X, Z, away, dog) {
      let x = X;
      if (m.x > 0 && m.x < W) {
        const ppm = FM.space.ppm(FM.space.fromGround(0, Z)[1]);
        x = clamp(X, (EDGE_PX / 2 - FM.space.CENTER_X) / ppm, (W - EDGE_PX / 2 - FM.space.CENTER_X) / ppm);
      }
      for (let i = 0; i < 20 && covers(m, x, Z, dog); i++) x += away * 0.15;
      const [nx, nz] = keepOut(m, x, Z, dog);
      return { X: nx, Z: nz };
    }

    // A child and their adult step aside together when only one of them would leave them too far apart.
    function keepTogether(g, her, t, dog) {
      const kids = g.members.filter((m) => m.child);
      kids.forEach((m, i) => {
        const a = nearestAdult(g, m);
        if (!a || !(m.aside || a.aside) || dist(m.aside || m, a.aside || a) <= KID_ASIDE_M) return;
        const [lead, other] = a.aside ? [a, m] : [m, a];
        const away = Math.sign(lead.aside.X - her.X) || 1;
        sendAside(other, standing(other, lead.aside.X + away * 0.8 * (1 + (other.child ? i : 0)), lead.aside.Z, away, dog), t);
      });
    }

    // How the water covers them now: the depth where they stand, less a jump (and less how far up a float takes them,
    // once their body is worked out: moveBodies).
    function water(m, dt, t, env) {
      m.depth = depthAt(m.x, m.y, t, env.waves);
      let lift = 0;
      if (m.act && t < m.act.start + m.act.dur) {
        const k = clamp((t - m.act.start) / m.act.dur, 0, 1);
        if (m.act.kind === "jump") lift = 0.28 * m.scale * Math.sin(Math.PI * k);
      } else m.act = null;
      m.lift = lift;
      m.cover = Math.max(0, m.depth - lift);
      if (m.depth <= 0.02 && m.wet > 0) m.wet = Math.max(0, m.wet - dt / 180);
      if (m.v === 0) m.underWay = false;
      const air = lift > 0 || lying(m) > FM.bodyMoves.UPRIGHT;
      m.human.step(dt, m.v / FM.estelita.UNIT_M, m.v > JOG_MS ? "jog" : "walk", { heading: m.heading, x: m.x, y: m.y, s: FM.estelita.scaleAt(m.y), crouch: m.crouch, busy: Boolean(m.throw || m.kick), air });
    }

    // Where their feet are, as scene/life.js feet() tells it (#703); in the air, jumping or afloat, neither is down.
    function feet() {
      return groups.flatMap((g) => g.members.flatMap((m) => {
        const all = FM.human.feetOnSand(m.human, `family:${m.id}`, m, FM.estelita.scaleAt(m.y), { crouch: m.crouch, throwPlan: m.throw ? m.throw.plan : null, throwK: m.throw ? m.throw.k : 0, body: m.body });
        return m.lift > 0 ? all.map((ft) => ({ ...ft, down: false })) : all;
      }));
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

    // The drawn castle, k (0..1) made: half its base's width and its walls' height, in meters.
    const castleSize = (k) => ({ w: 0.5 * (0.4 + 0.6 * k), h: 0.25 * k });

    function drawCastle(ctx, x, y, k, env) {
      const ppm = FM.space.ppm(y);
      const tint = tintOf(env.light);
      const size = castleSize(k);
      const w = size.w * ppm;
      const h = size.h * ppm;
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
      const { s, feet } = placeOf(m);
      const surface = m.y - m.depth * ppm;
      if (m.cover >= m.Hm * 0.97) return; // under the water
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
      m.human.draw(ctx, { ...poseOf(g, m, t), light: env.light });
      ctx.restore();
      if (m.depth > 0.02 && m.cover > 0.01) {
        // The water line round them, and a splash when they jump or splash.
        ctx.strokeStyle = `rgba(255,255,255,${(0.35 * env.light + 0.15).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, 0.03 * ppm);
        ctx.beginPath(); // as long as whoever lies on the water
        ctx.ellipse(m.x, surface, lerp(0.2, 0.52, lying(m)) * m.Hm * ppm, 0.05 * m.Hm * ppm, 0, 0, Math.PI * 2);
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
          leaving: g.leaving, mode: g.mode, castle: g.castle, caught: g.caught ? { ...g.caught } : null, // the last good catch
          members: g.members.map((m) => ({
            id: m.id, child: m.child, x: m.x, y: m.y, X: m.X, Z: m.Z, heading: m.heading, hand: [...m.hand], hands: { 1: [...m.hands[1]], "-1": [...m.hands[-1]] }, move: m.move, footM: m.footM,
            depth: m.depth, cover: m.cover, lift: m.lift, wet: m.wet, band: band(m.depth), act: m.act ? m.act.kind : null, Hm: m.Hm,
            aside: m.aside ? { X: m.aside.X, Z: m.aside.Z } : null, // out of a visit's way (#656)
          })),
          ball: pose(g),
        })),
        departed: departed.slice(),
      };
    }

    return {
      update,
      // A group comes in: 1 to maxPeople (4 at most) of them, for an activity or, with none given, one that the plan
      // (groupPlan) and their number allow. Returns the group, or null when none can come. forced: by hand (the
      // Laboratorio), whatever the date, hour and weather; with no room, the oldest group asked for by hand leaves first
      // (or the oldest one).
      spawn(t, env, dog, ctx, activity, forced, options) {
        const c = ctx || {};
        const max = Number(options && options.maxPeople);
        const size = Number.isFinite(max) ? clamp(Math.floor(max), 1, GROUP_MAX) : GROUP_MAX;
        const what = activity || pickActivity(groupPlan(c.date, null, c.weather, env.period), size);
        if (!ACTIVITIES.includes(what)) return null;
        const g = comeIn(t, env, dog, c, what, forced, size);
        if (g || !forced) return g;
        const stay = staying();
        const oldest = stay.filter((x) => x.forced)[0] || stay[0];
        if (oldest) endActivity(oldest, t, false);
        return comeIn(t, env, dog, c, what, forced, size);
      },
      bodies,
      feet,
      freeLane: (extra) => freeLane(extra),
      interest,
      drawGround,
      drawShadows,
      items,
      clear() {
        groups.length = 0;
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
