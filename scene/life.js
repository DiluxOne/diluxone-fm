// Life on the beach: gulls, sanderlings running with the foam, other dogs, people walking by, people fishing on
// the pier day and night. Everything is random (who, when, which side, how long), kept above the overlay cards, and
// quieter at night. People, dogs, Estelita's friend and the beach groups come one happening at a time, with a calm
// between two (#655): scene/beach-turn.js says when and which kind, and this file who may come and how. The birds and
// those fishing on the pier keep their own times. Viewers' visits, a friend asked for and the dev API are outside that
// turn: they come at once, and a visit (or that friend) pauses it until it is over (#656).
//
// Estelita and the beach talk through two calls: life.interest(x, y) tells her what is worth looking at
// (someone waiting to greet her, a dog, a bird), and life.update(..., dog) lets people and birds react to her.
//
// Viewers' visits (FM.life.interaction(m), from the controller's "interaction" message), one at a time; the next
// ones wait in a short line, and a visit wakes her up:
// - { kind: "greet" | "play" | "treat" | "pet", name, look? }: someone walks in with a name tag (and the
//   look they described) and greets Estelita, plays fetch with her, gives her a treat or rubs her belly.
// - { kind: "greet_group", people: [{ name, look? }, …4] }: a few come together and stand in a loose arc; she
//   goes from one to the next, some pet her, the others wave or clap; they leave together.
// - { kind: "crowd_greet", names: [≤3], count }: too many to come in; she runs toward the camera, looks at it,
//   wags and barks, and the strip says "Estelita saluda a Rogelio, Ana, Leo y 34 más" (options.announce).
// - { kind: "play_friend", name, friend?: { name, breed, color } }: someone brings their dog and the two play
//   for a long while (scene/friends.js). Friends also come on their own now and then by day.
//
// Dev API (for the dev center; no UI here), on the live beach:
// - FM.life.trigger(kind): kind is one of FM.life.TRIGGERS: "seagulls", "shorebirds", "dog", "person",
//   "person_toward", "person_greets", "jogger", "leash", "mate", "chair", "fisherman", "catch", "friend", and a beach
//   group that goes into the sea, plays ball or plays on the sand right away ("family_sea", "family_ball",
//   "family_sand", scene/families.js, whatever the date, hour and weather). Returns false for an unknown kind.
//   "fisherman" brings one more to the pier; "catch" gives someone fishing a bite. "person_toward" (development
//   only, #554) is a walker on Estelita's own row, to watch them meet.
// - FM.life.trigger("interaction", { kind, name }): a viewer's visit, kind one of FM.life.VISITS.
// - FM.life.setDensity(d): Laboratorio's override, 0 (nobody comes) .. 1 (normal) .. 2 (half the calm between two
//   happenings, one more flock at a time); null hands the beach back to the saved density.
// - FM.life.setBeach({ density, peopleMax, friends, friendPauseMin }): "Estelita y la playa" (#530): the saved density,
//   the most people at once (1 to 4, walkers and beach groups, whatever the density), whether friends come on their
//   own, and the least minutes between them (3 to 60; 6 is today's, and the other periods scale with it). Values are
//   clamped.
// - FM.life.clear(): everyone leaves the beach at once.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const FRAME_H = 720;
  // The watchdog's report: at most FREED_MAX resets at a time, each in a band of the frame in fifths ("left" is the
  // pier's first piles), x on screen (#391).
  const FREED_MAX = 8;
  const BANDS = ["left", "center-left", "center", "center-right", "right"];
  const bandOf = (x) => BANDS[clampIndex(Math.floor(((Number.isFinite(x) ? x : W / 2) / W) * BANDS.length))];
  const clampIndex = (i) => Math.min(BANDS.length - 1, Math.max(0, i));
  const LANE_BOTTOM = 566; // feet never go lower: the overlay cards live below
  // Everyone is sized in meters through the shared perspective (scene/space.js) and drawn in Estelita's
  // units: people with FM.human, dogs on Estelita's own rig (FM.estelita.createRig), birds at life size.
  const WALK_MS = [0.85, 1.35]; // m/s
  const JOG_MS = [2.3, 3.0];
  const DOG_WALK_MS = [0.8, 1.3];
  const DOG_RUN_MS = [2.4, 3.2];
  const DOG_TROT_MS = 2.0; // a loose dog hurrying on for a friend's dog (#368)
  const WEDGED_MS = 8000; // that dog this long within WEDGED_M of one place: the friend waits for it no more
  const WEDGED_M = 0.5;
  const BIRD_DRAWN = { gulls: 28, sanderlings: 15 }; // height of the bird drawings, in their own units

  // Seconds between the birds' arrivals, per kind and time of day (null: never), and the flocks at a time. Everyone
  // else comes when scene/beach-turn.js says (#655).
  const RATES = {
    dawn: { gulls: [40, 90], sanderlings: [40, 90] },
    day: { gulls: [30, 80], sanderlings: [45, 110] },
    dusk: { gulls: [60, 140], sanderlings: [90, 200] },
    night: { gulls: null, sanderlings: null },
  };
  const CAPS = { gulls: 1, sanderlings: 1 };
  // The turn runs at the beach's density times these: few people at night, and almost nobody in the rain (#655).
  const NIGHT_DENSITY = 0.2;
  const RAIN_DENSITY = 1 / 6;
  const GREET_EVERY_MS = 50000; // the least time between two passers-by who stop to greet her
  const LEASH_M = 1.8; // a leash, in meters
  const TRIGGERS = ["seagulls", "shorebirds", "dog", "person", "person_toward", "person_greets", "jogger", "leash", "mate", "chair", "fisherman", "catch", "friend", "family_sea", "family_ball", "family_sand"];
  // Minutes between friends who come to play on their own; never at night. The saved pause (#530) scales them: at
  // BEACH.friendPauseMin they are these, at twice it twice these.
  const FRIEND_MINUTES = { dawn: [12, 25], day: [6, 14], dusk: [10, 20], night: null };
  // "Estelita y la playa" (#530): the defaults, equal to the controller's, and the ranges Administración allows.
  const BEACH = { density: 1, peopleMax: 3, friends: true, friendPauseMin: 6 };
  const BEACH_RANGES = { density: [0, 2], peopleMax: [1, 4], friendPauseMin: [3, 60] };
  const VISITS = ["greet", "play", "treat", "pet"];
  const GROUP_MAX = 4;
  // Where each member of a group stands: meters along the beach from her, on the side they came from, and in
  // depth (negative is toward the camera; the foam is behind her). A loose arc, a step and more apart.
  // Next to each other in the arc, a box's depth apart; two apart along the beach, wider than two drawn bodies, one
  // crouching toward her (#609, scene/body-space.js).
  const ARC = [[1.6, 0.3], [2.3, -0.9], [3.4, 0.4], [4.1, -1.1]];
  const VISITS_WAITING = 3; // the scene's own short line; the controller keeps the long one
  const THROWS = 3;
  const AIM_MS = 1500; // a thrower still turning to the landing spot after this turns the rest quicker (#553)
  const AIM_OFF = (20 * Math.PI) / 180; // ... and winds up once standing and facing it this closely
  const PICK_REACH_M = 0.5; // how far from their feet a crouched person's hand reaches a ball on the sand
  // Held still (giveWay's speed factor under HELD): a detour round a static obstacle after DETOUR_MS, and
  // turning back after GIVE_UP_MS (SHADE_GIVE_UP_MS under the umbrella).
  const HELD = 0.05;
  const DETOUR_MS = 2000;
  // With the slow-down before it and the turn itself, nobody stands still more than 10 s (at 9.5 s a walker
  // slowing to a stop behind a queue stood 10.4 s, #391).
  const GIVE_UP_MS = 8500;
  const SHADE_GIVE_UP_MS = 4000; // under the umbrella's canopy nobody stands still for long
  // Held by someone who is not going anywhere (Estelita asleep or resting, a friend's owner standing, a dog at
  // rest) or who waits on it in turn: nobody waits on them. With no way round, a free walker turns back after
  // STILL_GIVE_UP_MS (#391).
  const STILL_GIVE_UP_MS = 6000;
  // Head-on with someone who cannot turn back (a visit, a friend's owner on their way to the ball) and who waits on
  // it in turn: a free walker gives way after YIELD_MS, since the other's wait holds a game on air (#609).
  const YIELD_MS = 2000;
  const STILL_SPEED = 15; // px/s: Estelita or anyone slower than this stands still
  // Boxed in under the canopy (held both ways, turning back gets them nowhere), a walker held SHADE_SQUEEZE_MS
  // squeezes past whoever holds them for SQUEEZE_MS, as a held visit does: they step aside, only the pole stops it.
  const SHADE_SQUEEZE_MS = 1500;
  const SQUEEZE_MS = 2000;
  // Boxed in out of the shade too (#554): held again within BOXED_MS of turning back, and held by a friend's owner or
  // dog at play within BOXED_MS (they never turn back; the owner on one side, their dog on the other),
  // turning back once more gets a walker with no dog nowhere: it squeezes past after SHADE_SQUEEZE_MS, as under the
  // canopy. Boxed in by passers-by alone, or walking a dog, it turns.
  const BOXED_MS = 20000;
  // Creeping at the edge of a hold (in and out of it frame by frame, held by someone who waits on it in turn), a
  // friend's owner that has not covered FREED_M in CREEP_MS is held for good: it gives up as if held all along,
  // and squeezes past (#368). A free walker creeping so for its give-up time turns back: each small step started its
  // wait over, and it stood by the piles half a minute (#391).
  const FREED_M = 0.5;
  const CREEP_MS = 20000;
  const STATIC_GAP = 0.05; // m kept from the umbrella's pole and the piles, passing them
  const STALL_MS = 0.05; // m/s: slower than this, facing its way, a walker is not getting anywhere
  // A person who sees someone in the way swerves to a free lane beside them, still walking: they look SWERVE_S
  // of closing ahead (time to finish the lane change at their pace), and their row moves at most ROW_MS in depth.
  // #554: SWERVE_S is a walker's own look-ahead now (traits: lookAhead), drawn round it.
  const LANE_DRAWS = 6; // a walker's lane is drawn at most this many times, to keep clear of her (#429)
  const HER_CREEP = 0.3; // the speed factor round Estelita with no free lane: slowed, never held (#429)
  const ROW_MS = 0.9; // m/s in depth: a row never jumps, however far the lane
  // #554: a passer-by changes lane by walking there: its body turns toward the lane at most SWERVE_MAX_RAD off its
  // way (aiming SWERVE_LOOK_M ahead along the beach, so it eases onto the row), and the ground is covered where it
  // faces (walkHeading). Only nearly stopped (under SIDESTEP_K of its pace) does it step aside in depth on the spot.
  const SWERVE_MAX_RAD = 0.44; // about 25°
  const SWERVE_LOOK_M = 0.4;
  const SIDESTEP_K = 0.5;
  const STANDING = 4; // units/s (3 cm/s): slower than this they turn on the spot (#703)
  const DOG_SIDESTEP_K = 0.25; // a loose dog creeping round her (HER_CREEP) walks there
  // A free lane seen from afar: the walker goes round at FREE_LANE_K of its pace at least, never braking hard.
  const FREE_LANE_K = 0.7;
  // Passing her awake within NOTICE_M (m), a person looks at her, the head at most LOOK_MAX (rad) off the body.
  const NOTICE_M = 2.5;
  const LOOK_MAX = 1.1;
  // The swash reaching a walker's feet (#310): more than STEP_UP_M seaward of the row they must keep, they walk
  // up the beach, turned STEP_UP_RAD off the shore line toward the camera, at a walk up to a quick step.
  const STEP_UP_M = 0.25;
  const STEP_UP_RAD = 0.95;
  const QUICK_STEP_MS = 1.6;
  // The watchdog (#368): anyone whose state says it walks or plays and who has not moved STUCK_PX in STUCK_MS is
  // moved to a free spot on dry sand (at least EDGE_PX inside the screen) and its state set to idle.
  const STUCK_MS = 60000;
  const STUCK_PX = 6;
  const PAUSE_MS = 5000; // a stop this short (a play bow, a beat before the throw) is still part of walking or playing
  const EDGE_PX = 90;
  const GOING_M = 0.5; // Estelita this far from the spot the beach gives her is on her way there
  // The drawn bodies (#609, scene/body-space.js): someone standing in the space a crouching person keeps steps out
  // of it (unpile) at most PUSH_MS, a walk, never a jump. A pile (a person whose footprint is PILE_M or more into two
  // other people's at once, which walking past each other never brings about) is pushed apart in separate(),
  // together with those steps, at most PUSH_MS a body in a frame, until their footprints no longer touch: it comes
  // apart in steps, and nobody is thrown across the sand. A touch between two, as when walkers meet, is still undone
  // at once.
  const PUSH_MS = 1.0;
  const PILE_M = 0.1;
  const STEP_INTO_M = 0.03; // m a sidestep on the spot may graze someone (separate() keeps that gap anyway)
  const CROWD_SOON_M = 0.6; // m outside CROWD_M: a walker this close to her counts toward the crowd for the others
  // A free way past the beach groups (#654, scene/families.js freeLane): a walker held by a group's body or castle
  // stands still FAMILY_GIVE_UP_MS at most before it takes the detour, and then turns back; with no free way across
  // it turns back at once. A walker due with no free way waits out of frame LANE_WAIT_MS at most for one, then gives
  // up without coming in.
  const FAMILY_GIVE_UP_MS = 2000;
  const LANE_WAIT_MS = 20000;
  const PILE_EDGE_PX = 180; // by the pier, left of this x on screen there is little room: nobody meets her there
  let live = null; // the beach on screen, for FM.life.trigger() and friends

  // "Leo, Caro y Meli".
  const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names[0] || "");
  const cleanName = (n) => (typeof n === "string" ? n.replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 20).trim() : "");
  const lookOf = (l) => (l && typeof l === "object" && !Array.isArray(l) ? l : undefined);

  // A visit as the scene plays it, or null (scene/messages.js has already checked the details).
  function visitItem(m) {
    if (VISITS.includes(m.kind)) {
      const name = cleanName(m.name);
      return name ? { kind: m.kind, name, look: lookOf(m.look) } : null;
    }
    if (m.kind === "greet_group" && Array.isArray(m.people)) {
      const people = m.people.map((x) => ({ name: cleanName(x && x.name), look: lookOf(x && x.look) })).filter((x) => x.name).slice(0, GROUP_MAX);
      return people.length ? { kind: m.kind, people } : null;
    }
    if (m.kind === "play_friend") {
      const f = m.friend && typeof m.friend === "object" ? m.friend : {};
      const friend = { name: cleanName(f.name) || null, breed: f.breed || null, color: f.color || null };
      return { kind: m.kind, name: cleanName(m.name), friend };
    }
    if (m.kind === "crowd_greet" && Array.isArray(m.names)) {
      const names = m.names.map(cleanName).filter(Boolean).slice(0, 3);
      return { kind: m.kind, names, count: Number.isInteger(m.count) && m.count > 0 ? m.count : 0 };
    }
    return null;
  }

  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
  // What happens on the beach, for the dev center's activity feed (scene/activity.js).
  const report = (event) => FM.activity && FM.activity.emit(event);
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // A name tag whose bottom edge is at (cx, bottom), at the on-air type scale's tag size (#441): a pill-shaped
  // background sized to the text, kept inside the frame on every side. Never mid-screen text.
  function nameTag(ctx, text, cx, bottom, env) {
    const size = (FM.typeScale && FM.typeScale.tag) || 18;
    const h = Math.round(size * 1.35);
    const pad = Math.round(size * 0.45);
    ctx.save();
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 2 * pad;
    const x = clamp(cx - w / 2, 4, W - w - 4);
    const y = clamp(bottom - h, 4, FRAME_H - h - 4);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = env.light > 0.5 ? "rgba(255,255,255,0.85)" : "rgba(20,26,44,0.8)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.fillStyle = env.light > 0.5 ? "#1f2a3a" : "#f1ece2";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + pad, y + h / 2);
    ctx.restore();
  }

  // Screen pixels per shared unit on ground row y, and units for a speed in meters per second.
  function scaleAt(y) {
    return FM.estelita.scaleAt(y);
  }
  function units(meters) {
    return meters / FM.estelita.UNIT_M;
  }

  // The highest the foam gets for these waves (the swash at its top, plus its ripple): people walk and stand
  // above it, on dry sand that does not move. The foam itself moves all the time; nobody is carried by it.
  function dryLine(env) {
    return FM.beach.SHORE + 10 + 46 * env.waves + 8;
  }

  // Where a fetch ball may land, on screen (scene/ball.js aimThrow): inside the side margins, on sand the foam
  // never reaches, and far enough above the lane's bottom for a dog's mouth to reach it from any side.
  function throwBounds(env) {
    const top = dryLine(env) + 6;
    return { left: 110, right: W - 110, top, bottom: Math.min(LANE_BOTTOM - 4, Math.max(top + 10, LANE_BOTTOM - 30)) };
  }

  // The dune lifts whoever stands on it and leans them a little toward its uphill side: [pixels up, radians].
  function onDune(x, y) {
    const b = FM.beach;
    return b && b.liftAt ? [b.liftAt(x, y), 0.3 * b.slopeAt(x, y)] : [0, 0];
  }

  // The weather now (scene/sky-weather.js), or the one a test passes in env.weather.
  function weatherOf(env) {
    if (env.weather) return env.weather;
    return FM.weather && FM.weather.current ? FM.weather.current() : null;
  }
  // Any rain, drizzle, snow or storm: Estelita shelters under the umbrella unless the chat takes her out, and the
  // beach empties.
  function raining(w) {
    return Boolean(w && ((w.precipitation || 0) > 0.03 || w.drizzle || (w.snow || 0) > 0.03 || w.storm));
  }
  // Thunder and lightning: she still goes out when the chat asks, for less time (#631).
  const stormy = (w) => Boolean(w && (w.storm === true || w.storm > 0.5));
  // In the rain she goes out when the chat asks (#618): a voted state that takes her out keeps her out OUTING_MS,
  // visits in line follow one another while the outing is younger than OUTING_MAX_MS, and back under the umbrella
  // she rests REST_MS before the next one. In a storm (#631) the same, with STORM_OUTING_MS and STORM_OUTING_MAX_MS.
  const OUTDOOR = ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"];
  const OUTING_MS = [60000, 90000];
  const OUTING_MAX_MS = 180000;
  const STORM_OUTING_MS = [25000, 35000];
  const STORM_OUTING_MAX_MS = 90000;
  const REST_MS = 32000; // 30 s at least, counted from when she has settled in the shade
  const BACK_MAX_MS = 45000; // not back in the shade by then (held by someone): the rest counts from here anyway
  const ASK_MS = 300000; // an outing asked while she rests waits this long at most (the next pass asks again)
  const cold = (w) => Boolean(w && typeof w.temperature === "number" && w.temperature < 14);

  // A small seeded random (mulberry32), for a part of the beach that keeps its own stream.
  function streamOf(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let k = s;
      k = Math.imul(k ^ (k >>> 15), k | 1);
      k ^= k + Math.imul(k ^ (k >>> 7), k | 61);
      return ((k ^ (k >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Night tints everything toward the blue of the sky.
  function tint(color, light) {
    return light >= 0.99 ? color : FM.beach.mixColor(color, "#1a2238", (1 - light) * 0.55);
  }

  // The speed factor eased (#554): slowing down follows giveWay at once (it keeps them out of anyone's footprint,
  // and vx eases the legs); walking on again it gathers pace over a fraction of a second, never in a jump. Held by
  // the pole or the piles, it goes round them (holdOn's detour) at once. Whatever holds it as it changes becomes
  // slowBy, so once the pole lets go, a person who still holds it eases its pace back as ever.
  function easeSlow(e, k, dt) {
    const was = e.slowK === null || e.slowK === undefined ? 1 : e.slowK;
    if (k <= was || e.slowBy === "static") {
      if (k !== was) e.slowBy = e.heldBy;
      e.slowK = k;
    } else e.slowK = k - (k - was) * Math.exp(-dt * 4);
    return e.slowK;
  }

  function create(options) {
    const opts = options || {};
    const rnd = opts.random || Math.random;
    const sfx = opts.sfx || null;
    const entities = [];
    const next = {};
    let lastGreet = -120000;
    let nextId = 1;
    let density = 1; // what the beach runs at: Laboratorio's override while held, else the saved one
    let override = null; // Laboratorio's density (dev only), null when released
    const beach = { ...BEACH }; // the saved "Estelita y la playa" (#530)
    const pending = [];
    let turn = null; // whose turn it is (scene/beach-turn.js, #655), made on the first frame; without it nobody comes
    let turnPaused = false; // a visit has the beach: the turn waits for it (#656)
    const laneWait = []; // the walkers due with no free way past the beach groups (#654): { id, kind, since } each
    const visits = []; // viewers waiting for their visit
    let ball = null; // the ball of a game of fetch (scene/ball.js), when it is not in a hand
    let ballT = 0; // the clock as of the last update (the ball's pose reads it)
    let group = null; // a group visit on the beach
    let crowd = null; // a greeting to the whole audience, on the beach
    let friend = null; // a dog friend playing with her (scene/friends.js)
    let pendingFriend = null; // what the dev center asked for the next "friend" trigger
    const announce = opts.announce || null;
    // Groups who spend a while at the beach in summer (scene/families.js, #577).
    const families = FM.families ? FM.families.create({ random: rnd, report }) : null;

    function laneY(t, env, x, near, random = rnd) {
      const foam = FM.beach.shoreline(t, env.waves, x);
      return clamp(foam + (near ? 18 + random() * 40 : 30 + random() * 70), foam + 16, LANE_BOTTOM);
    }

    // People come in on dry sand: never seaward of the row they must keep (the swash's top, dryLine + 6).
    function dryRow(env, y) {
      return clamp(y, dryLine(env) + 6, LANE_BOTTOM);
    }

    function count(kind) {
      return entities.filter((e) => e.kind === kind && !e.leashed).length;
    }

    // ---- spawning -------------------------------------------------------------------------------------

    // Someone walks in: `forced` is their style (else a passer-by's, drawn), `greets` whether they stop for her, and
    // `id` the one they were given while they waited for a free way. `toward` (the dev center's person_toward, #554): on
    // her own row, with no redraw away from her, inside the groups' free way all the same. Returns the ids of who came
    // (their dog too).
    function spawnPerson(t, env, dogInfo, forced, greets, id = nextId++, toward = false) {
      const dir = rnd() < 0.5 ? 1 : -1;
      const night = env.period === "night";
      const r = rnd();
      const style = forced || (night ? "walk" : r < 0.22 ? "jog" : r < 0.37 ? "mate" : r < 0.5 ? "chair" : "walk");
      const x = dir === 1 ? -70 : W + 70;
      const ms = style === "jog" ? JOG_MS : WALK_MS;
      // Never on a lane through where Estelita lies, when another is free: up to LANE_DRAWS draws, then the free
      // row of the lane band nearest the last draw; with none free, the last draw stays (#429). The draws after the
      // first come from a stream of their own (gestureRandom's), so the beach's other chances stay as they were.
      let lane = dryRow(env, laneY(t, env, 640, style === "jog"));
      const onHer = toward && dogInfo && Number.isFinite(dogInfo.y);
      if (onHer) lane = dryRow(env, dogInfo.y);
      let redraw = null;
      for (let i = 1; !onHer && i < LANE_DRAWS && throughHer(lane, style === "leash", dogInfo); i++) {
        redraw = redraw || gestureRandom({ id }, t);
        lane = dryRow(env, laneY(t, env, 640, style === "jog", redraw));
      }
      if (!onHer && throughHer(lane, style === "leash", dogInfo)) lane = freeRow(env, lane, style === "leash", dogInfo);
      // Past the beach groups, inside their free way across (#654): the row of it nearest the one drawn, clear of her
      // when one is.
      const way = wayRows(env, style === "leash");
      if (way && (lane < way[0] || lane > way[1])) {
        let best = clamp(lane, way[0], way[1]);
        if (throughHer(best, style === "leash", dogInfo)) {
          for (let row = way[0]; row <= way[1]; row += 2) if (!throughHer(row, style === "leash", dogInfo) && (throughHer(best, style === "leash", dogInfo) || Math.abs(row - lane) < Math.abs(best - lane))) best = row;
        }
        lane = best;
      }
      const person = {
        kind: "person", id, x, y: 0, lane, dir, style,
        speed: units((ms[0] + rnd() * (ms[1] - ms[0])) * (raining(weatherOf(env)) ? 1.45 : 1)), vx: 0, heading: dir === 1 ? 0 : Math.PI, drift: rnd() * 10,
        // Cold or wet: long sleeves and long pants (randomLook's night dress).
        human: FM.human.create(FM.human.randomLook(rnd, night || cold(weatherOf(env)) || raining(weatherOf(env)), raining(weatherOf(env)))),
        prop: style === "mate" || style === "chair" ? style : night ? "flashlight" : null,
        wave: 0, crouch: 0, pet: 0, sit: 0, greet: null, face: null,
        sitAt: style === "chair" && rnd() < 0.6 ? 300 + rnd() * 680 : null, sitUntil: 0,
      };
      person.vx = person.speed;
      person.y = person.lane;
      person.x = entryX(dir, person.y, FM.space.FOOTPRINT.person);
      if (greets) person.greet = { state: "walking", stopGap: 90 + rnd() * 80, since: 0 };
      entities.push(person);
      report({ kind: "person", style, dir, greets: Boolean(person.greet) });
      if (style !== "leash") return [person.id];
      const dog = makeDog(t, env, { owner: person });
      entities.push(dog);
      return [person.id, dog.id];
    }

    // Is there no free way across the beach past its groups (#654)? Only with a group on the beach.
    function noWay() {
      return Boolean(families) && families.groups.length > 0 && !families.freeLane();
    }

    // The rows of the beach groups' free way across (#654, families.freeLane) a walker's footprint fits in, its dog's
    // on the leash a row nearer the camera too, on dry sand: [top, bottom], or null with no group on the beach or no way.
    function wayRows(env, leash) {
      if (!families || !families.groups.length) return null;
      const way = families.freeLane();
      if (!way) return null;
      const r = FM.space.FOOTPRINT.person + 0.05;
      const top = Math.max(FM.space.fromGround(0, way.z1 - r)[1], dryLine(env) + 6);
      const bottom = Math.min(FM.space.fromGround(0, way.z0 + r)[1] - (leash ? 8 : 0), LANE_BOTTOM);
      return top <= bottom ? [top, bottom] : null;
    }

    // Does a walker's lane at row y (and its leashed dog's, a row nearer the camera) run within a footprint of
    // Estelita at her X, with the room giveWay keeps round her? The dog is not drawn yet: the largest breed's.
    function throughHer(y, leash, dogInfo) {
      if (!dogInfo || !Number.isFinite(dogInfo.x) || !Number.isFinite(dogInfo.y)) return false;
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      const r = leash ? Math.max(FM.space.FOOTPRINT.person, ...Object.values(FM.estelita.BREEDS).map((b) => b.withers * 0.7)) : FM.space.FOOTPRINT.person;
      const need = r + (dogInfo.r || FM.space.FOOTPRINT.estelita) + 0.2;
      const rows = leash ? [y, Math.min(y + 8, LANE_BOTTOM)] : [y];
      return rows.some((row) => Math.abs(FM.space.toGround(dogInfo.x, row).Z - her.Z) < need);
    }

    // The row of the lane band (dry sand to LANE_BOTTOM) nearest y that runs clear of her, else y.
    function freeRow(env, y, leash, dogInfo) {
      const top = Math.min(dryLine(env) + 6, LANE_BOTTOM);
      let best = y;
      for (let row = top; row <= LANE_BOTTOM; row += 2) {
        if (!throughHer(row, leash, dogInfo) && (best === y || Math.abs(row - y) < Math.abs(best - y))) best = row;
      }
      return best;
    }

    // A viewer's visit: they come in from the side nearer Estelita, on her row, with nothing in their hands but
    // what the visit needs.
    function spawnVisit(item, t, env, dogInfo) {
      if (item.kind === "play_friend") {
        spawnFriend(item, t, env, dogInfo);
        return;
      }
      if (item.kind === "crowd_greet") {
        crowd = { names: item.names, count: item.count, state: "run", since: t };
        report({ kind: "visit", visit: item.kind, name: crowdText(crowd), phase: "arriving" });
        return;
      }
      const { dir, lane } = visitEntry(item, t, env, dogInfo);
      if (item.kind === "greet_group") {
        group = { members: [], state: "walking", since: t, turn: 0, turnSince: 0 };
        item.people.slice(0, GROUP_MAX).forEach((who, i) => {
          const p = makeVisitor({ kind: "greet", name: who.name, look: who.look }, dir, lane, t);
          p.visit.group = group;
          p.visit.slot = i;
          group.members.push(p);
        });
        report({ kind: "visit", visit: item.kind, name: joinNames(item.people.map((x) => x.name)), phase: "arriving" });
        return;
      }
      makeVisitor(item, dir, lane, t);
      report({ kind: "visit", visit: item.kind, name: item.name, phase: "arriving" });
    }

    // A person with their dog on the leash, to play with her (from the chat, or on their own).
    function spawnFriend(item, t, env, dogInfo) {
      const f = (item && item.friend) || {};
      friend = FM.friends.createSession({
        // Asked for (from the chat, the dev center or the "playing_with_friend" state) it wakes her up; a friend
        // who comes on their own lets her sleep.
        rnd, report, underShade, pickFor, crouchGate, crouchFree, byPiles, stayingPut, breed: f.breed, color: f.color, name: f.name, owner: item && item.name, wake: Boolean(item),
        temperament: f.temperament, plan: f.plan,
      });
      friend.startedAt = t;
      const { dir, lane } = visitEntry({ kind: "play_friend" }, t, env, dogInfo);
      const owner = makeVisitor({ kind: "greet", name: item && item.name ? item.name : "" }, dir, lane, t);
      delete owner.visit;
      owner.style = "leash";
      owner.friendSession = friend;
      const dog = makeDog(t, env, { owner, breed: friend.breed, breedKey: friend.breedKey });
      dog.friendSession = friend;
      entities.push(dog);
      friend.owner = owner;
      friend.dog = dog;
      report({ kind: "friend", phase: "arriving", name: friend.name, breed: friend.breedKey, temperament: friend.temperament });
      return [owner.id, dog.id];
    }

    // Where a visit comes in: the way they walk (dir) and the row (lane). The one place it is computed, so the way the
    // beach groups clear (familyContext, #656) is the way the visitor takes; it draws nothing at random.
    function visitEntry(item, t, env, dogInfo) {
      const friendly = item.kind === "play_friend"; // with their dog: they stop further from her, a row nearer the camera
      const reach = friendly ? 3.6 : item.kind === "greet_group" ? ARC[Math.min(item.people.length, ARC.length) - 1][0] + 0.3 : 1.9;
      const foam = FM.beach.shoreline(t, env.waves, dogInfo.x);
      const lane = dryRow(env, clamp(dogInfo.y + (friendly ? 12 : -4), foam + (friendly ? 24 : 20), LANE_BOTTOM));
      return { dir: visitSide(dogInfo, reach), lane };
    }

    // They come in from the side nearer Estelita, unless they would stand under the umbrella's pole.
    function visitSide(dogInfo, reach) {
      // Where they stop must be on screen with room, and not under the umbrella's pole.
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      const pole = FM.beach.UMBRELLA ? FM.space.toGround(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]) : null;
      const good = (d) => {
        const x = FM.space.fromGround(her.X - d * reach, her.Z)[0];
        const clear = !pole || Math.abs(her.X - d * Math.min(reach, 1.9) - pole.X) >= 1.2;
        return x > 90 && x < W - 90 && clear;
      };
      // By the pier's piles (or the left edge), they come in on the side away from them, so they meet her further
      // into the beach (#609).
      const piles = FM.pier && FM.pier.near ? FM.pier.near() : [];
      if (byPiles(her)) {
        const pile = piles.length ? piles.map((p) => FM.space.toGround(p.x, p.y)).sort((a, b) => Math.abs(a.X - her.X) - Math.abs(b.X - her.X))[0] : { X: -Infinity };
        const away = pile.X <= her.X ? -1 : 1;
        if (good(away) || !good(-away)) return away;
      }
      const dir = dogInfo.x < W / 2 ? 1 : -1;
      return good(dir) || !good(-dir) ? dir : -dir;
    }

    // A visitor with nothing in their hands but what the visit needs, dressed as they said (if they did).
    function makeVisitor(visit, dir, lane, t) {
      const person = {
        kind: "person", id: nextId++, x: 0, y: lane, lane, dir, style: "walk",
        speed: units(WALK_MS[1]), vx: 0, heading: dir === 1 ? 0 : Math.PI, drift: rnd() * 10,
        // In the rain a visitor (or a friend's owner) comes in a hood: hands free for the ball, the treat, petting.
        human: FM.human.create(rainy ? { ...FM.human.lookFrom(visit.look, rnd, false), hat: "hood", umbrella: null } : FM.human.lookFrom(visit.look, rnd, false)),
        prop: null, wave: 0, crouch: 0, pet: 0, sit: 0, greet: null, face: null, sitAt: null, sitUntil: 0,
        offer: 0, ball: visit.kind === "play", throwK: 0,
        visit: { kind: visit.kind, name: visit.name, state: "walking", since: t, throws: 0 },
      };
      person.vx = person.speed;
      person.x = entryX(dir, lane, FM.space.FOOTPRINT.person);
      lastGreet = t;
      entities.push(person);
      return person;
    }

    // Off-screen start for someone arriving from one side: further out if that spot is taken.
    const outside = (dir) => (dir === 1 ? -80 : W + 80);
    function entryX(dir, y, r) {
      let x = outside(dir);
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
      const breedKey = (extra && extra.breedKey) || pick(rnd, Object.keys(FM.estelita.BREEDS));
      const breed = (extra && extra.breed) || FM.estelita.BREEDS[breedKey];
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

    // The row from y toward y1, moving at most ROW_MS in ground depth this frame.
    function rowStep(y, y1, dt) {
      const Z = FM.space.toGround(0, y).Z;
      const Z1 = FM.space.toGround(0, y1).Z;
      const max = ROW_MS * dt;
      return Math.abs(Z1 - Z) <= max ? y1 : FM.space.fromGround(0, Z + Math.sign(Z1 - Z) * max)[1];
    }

    // Would a sidestep on the spot to row y1 take p more than STEP_INTO_M into someone, its own dog included? A
    // step aside never walks into a body standing beside it: separate() pushed them apart again every frame, against
    // a taut leash it could not, and the pair drifted across the sand shoving whoever stood there (#554).
    function stepsInto(p, y1) {
      const at = FM.space.toGround(p.x, p.y);
      const to = { X: at.X, Z: FM.space.toGround(p.x, y1).Z };
      const r = radius(p);
      const others = entities.filter((o) => o !== p && (o.kind === "person" || o.kind === "dog"));
      const near = others.map((o) => ({ g: FM.space.toGround(o.x, o.y), r: radius(o) }));
      if (lastDog && Number.isFinite(lastDog.x)) near.push({ g: FM.space.toGround(lastDog.x, lastDog.y), r: lastDog.r || FM.space.FOOTPRINT.estelita });
      return near.some(({ g, r: or }) => {
        const d1 = Math.hypot(to.X - g.X, to.Z - g.Z);
        return d1 < r + or - STEP_INTO_M && d1 < Math.hypot(at.X - g.X, at.Z - g.Z);
      });
    }

    // Did a step from `from` ({ x, y } on screen) take p into the space a crouching person keeps (#609)? A walker
    // stops at its edge: running up to it, a jogger slowed too late and ran 0.8 m on into it (#554).
    function intoSpace(p, from) {
      return entities.some((c) => c !== p && keeps(c) && !(keeps(p) && goesFirst(p, c)) && FM.bodySpace.inKeep(c, p) && !FM.bodySpace.inKeep(c, { kind: p.kind, x: from.x, y: from.y, heading: p.heading, crouch: p.crouch }));
    }

    function radius(e) {
      if (e.kind === "person") return e.sit > 0.5 ? FM.space.FOOTPRINT.personSitting : e.crouch > 0.3 ? FM.space.FOOTPRINT.personCrouching : FM.space.FOOTPRINT.person;
      return e.breed.withers * 0.7;
    }

    // ---- the drawn bodies (#609) ---------------------------------------------------------------------------

    // Does p keep the space of a crouch (crouched, or about to crouch)? Someone in a beach chair does not lean.
    function keeps(p) {
      return p.kind === "person" && !(p.sit > 0.5) && (Boolean(p.crouchWant) || p.crouch > FM.bodySpace.CROUCHING);
    }

    // Of two who would crouch in each other's way, o goes first: further down already, or the smaller id.
    function goesFirst(o, p) {
      return o.crouch > p.crouch + 1e-6 || (Math.abs(o.crouch - p.crouch) <= 1e-6 && o.id < p.id);
    }

    // May p crouch where it stands? Nobody's drawn body is in the space it would keep (someone in a chair does not
    // count; someone who would crouch too and comes after p steps out instead).
    function crouchFree(p) {
      const others = [];
      for (const o of entities) {
        if (o === p || o.kind !== "person" || o.sit > 0.5) continue;
        if (keeps(o) && !goesFirst(o, p)) continue;
        others.push(o);
      }
      return FM.bodySpace.freeToCrouch(p, [p.x, p.y], p.heading, others);
    }

    // The crouch p may go down to: target while its space is free, 0 (waiting standing) while someone is in it.
    // soon: p is about to crouch (a leash to clip on): walkers keep the space already.
    function crouchGate(p, target, soon) {
      p.crouchWant = target > 0 || Boolean(soon);
      if (!(target > 0)) return 0;
      return crouchFree(p) ? target : 0;
    }

    // Whoever stands in the space a crouching person keeps (or right behind their back) steps out of it, the shortest
    // way that stays on the lane band and on screen, at most PUSH_MS: a pile comes apart walking, never with a jump.
    // Returns what it moved each one, in ground meters, for separate() to go on from.
    function unpile(dt, env) {
      const max = PUSH_MS * dt;
      const pushed = new Map(); // what it moved each one this frame, in ground meters (separate goes on from it)
      const [zLo, zHi] = laneBand(env);
      for (const c of entities) {
        if (!keeps(c)) continue;
        for (const o of entities) {
          if (o === c || o.kind !== "person" || o.sit > 0.5) continue;
          if (keeps(o) && goesFirst(o, c)) continue; // o keeps its crouch; c waits standing (crouchGate)
          const g = FM.space.toGround(o.x, o.y);
          // A step along the beach only where o's body faces and while it walks (#554): nobody is pushed backwards
          // along their walk nor slides standing; a step in depth is a sidestep, as separate() takes it.
          const fx = Math.cos(o.heading || 0);
          const walking = (o.vx || 0) >= 0.5;
          const way = FM.bodySpace.wayOut(c, o).find(([dX, dZ]) => {
            if (Math.abs(dX) > 1e-9 && (!walking || fx * Math.sign(dX) <= 0.5)) return false;
            const Z = g.Z + dZ;
            const sx = FM.space.fromGround(g.X + dX, Math.max(1, Z))[0];
            return Z >= zLo - 0.02 && Z <= zHi + 0.02 && sx > 20 && sx < W - 20;
          });
          if (!way) continue;
          const [dX, dZ] = way;
          const done = pushed.get(o) || [0, 0];
          const left = max - Math.hypot(done[0], done[1]);
          if (left <= 0) continue;
          const f = Math.min(1, left / (Math.hypot(dX, dZ) || 1));
          pushed.set(o, [done[0] + dX * f, done[1] + dZ * f]);
          const [x, y] = FM.space.fromGround(g.X + dX * f, Math.max(1, g.Z + dZ * f));
          o.x = x;
          o.y = y;
          o.lane = y;
          if (o.avoidY !== undefined) o.avoidY = y;
        }
      }
      return pushed;
    }

    // The people within `within` m of her (CROWD_M by default).
    function crowdOf(dogInfo, within = FM.bodySpace.CROWD_M) {
      if (!dogInfo || !Number.isFinite(dogInfo.x)) return [];
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      return entities.filter((e) => {
        if (e.kind !== "person") return false;
        const g = FM.space.toGround(e.x, e.y);
        return Math.hypot(g.X - her.X, g.Z - her.Z) < within;
      });
    }

    // Is a ground point by the pier's piles on the sand (within PILE_MEET_M of one's side) or by the screen's left
    // edge? Visits and friends meet her further into the beach (#609).
    function byPiles(g) {
      const [x] = FM.space.fromGround(g.X, Math.max(1, g.Z));
      if (x < PILE_EDGE_PX) return true;
      if (!FM.pier || !FM.pier.near) return false;
      return FM.pier.near().some((p) => {
        const q = FM.space.toGround(p.x, p.y);
        return Math.hypot(g.X - q.X, g.Z - q.Z) - p.r < FM.bodySpace.PILE_MEET_M;
      });
    }

    // Footprints of everyone but Estelita, for her steering. A walker (someone who wants to walk) carries its
    // dir, so whoever meets it head-on knows which side to keep to; the umbrella and the piles are static.
    function obstacles() {
      const out = [];
      for (const e of entities) {
        if (e.kind === "person" || e.kind === "dog") out.push({ id: e.id, x: e.x, y: e.y, r: radius(e), owner: e.owner, dir: e.dir, walker: (e.want || 0) > 0, vx: e.vx || 0, keep: keeps(e) });
      }
      const u = umbrella();
      if (u) out.push({ ...u, static: true });
      // The pier's piles on the sand: everyone walks between them, under the deck.
      if (FM.pier && FM.pier.near) for (const p of FM.pier.near()) out.push({ ...p, static: true });
      // The beach groups on the sand: walkers go round them as round anything that stays put.
      if (families) out.push(...families.bodies());
      return out;
    }

    // Whoever stays put on the sand, for a friend's thrown ball (scene/friends.js): someone seated in a beach chair
    // and the beach groups. Their footprints, screen x and y with r in meters.
    function stayingPut() {
      const out = [];
      for (const e of entities) if (e.kind === "person" && !e.friendSession && e.sit > 0.5) out.push({ x: e.x, y: e.y, r: radius(e) });
      if (families) out.push(...families.bodies());
      return out;
    }

    // The umbrella's pole: a footprint like anyone's (walkers pass beside it, under the edge of the canopy).
    function umbrella() {
      const at = FM.beach.UMBRELLA;
      return at ? { id: "umbrella", x: at[0], y: at[1], r: FM.space.FOOTPRINT.umbrellaPole } : null;
    }

    // Under the canopy's shade: nobody stops there (they stop before it or once past it).
    function underShade(e) {
      const at = FM.beach.UMBRELLA;
      if (!at) return false;
      const a = FM.space.toGround(e.x, e.y);
      const b = FM.space.toGround(at[0], at[1]);
      return Math.hypot(a.X - b.X, a.Z - b.Z) < FM.space.FOOTPRINT.umbrellaShade + radius(e);
    }

    // The lane band in depth (ground Z): from LANE_BOTTOM (nearest the camera) to the dry line.
    function laneBand(env) {
      return [FM.space.toGround(0, LANE_BOTTOM).Z, FM.space.toGround(0, dryLine(env) + 4).Z];
    }

    // Looking ahead along its walk: if someone stands in the way, drift to a free lane beside them and slow
    // down until there is room. A walker coming the other way is passed keeping to one's right (dir 1 toward
    // the camera, dir -1 toward the sea), so the two never mirror each other. The umbrella's pole and the piles
    // are static: held by one for a while, the walker takes a detour (holdOn). Returns the speed factor and
    // leaves in e.heldBy what limits it most ("walker", "static" or "body").
    // A person (#313) looks further ahead, as far as their closing speed takes them in their own look-ahead (traits,
    // #554), and swerves to a
    // lane beside whoever is in the way that is inside the lane band and free (laneFree) without slowing down,
    // keeping it until past them (e.swerve); only with no free lane do they slow to a stop as above.
    function giveWay(e, dt, t, env, dogInfo, ignoreEstelita) {
      const me = FM.space.toGround(e.x, e.y);
      const r = radius(e);
      let slow = 1;
      let shiftZ = null;
      let heldBy = null;
      let what = null;
      // Held too long and unable to turn back (a visit on its way), it squeezes past whoever is in the way: they
      // step aside (separate). Only the umbrella and the piles still stop it. A dog on the leash squeezes with
      // its person.
      const lead = e.leashed && e.owner ? e.owner : e;
      const waited = !lead.free && lead.blockedSince !== null && lead.blockedSince !== undefined && t - lead.blockedSince > giveUpAfter(lead);
      const squeeze = waited || lead.squeezeUntil > t;
      const bodies = frameBodies.filter((o) => o.id !== e.id && !(e.owner && o.id === e.owner.id) && !(e.kind === "person" && o.owner === e) && !(squeeze && !o.static && !o.keep));
      // A friend's owner and dog on their way home, squeezing past after the long wait: she steps aside too
      // (separate). She stands seeing her friend off, and would wait there for them as they wait for her (#368).
      // With no way round her for a while, a walker squeezes past her too, as it would past anyone (#429).
      // Two people already close round her (#609): a walker passing by keeps CROWD_M from her, slowing or stopping
      // short like for anyone (the "crowd" holds it: it never squeezes past, and turns back after its wait).
      // Those about to come within CROWD_M count too (CROWD_SOON_M): two walkers closing on her from both sides with
      // one person there already each saw room for one more, and both came in (#554).
      const crowded = e.kind === "person" && !ignoreEstelita && !group && !herCrowd.includes(e) && herSoon.filter((o) => o !== e).length >= FM.bodySpace.CROWD_MAX;
      if (crowded) bodies.push({ id: "crowd", x: dogInfo.x, y: dogInfo.y, r: Math.max(dogInfo.r || FM.space.FOOTPRINT.estelita, FM.bodySpace.CROWD_M + 0.05 - r - 0.2) });
      else if (!ignoreEstelita && !(waited && lead.friendState === "leaving") && !(lead.squeezeHer > t)) bodies.push({ id: "estelita", x: dogInfo.x, y: dogInfo.y, r: dogInfo.r || FM.space.FOOTPRINT.estelita });
      const [zLo, zHi] = laneBand(env);
      const up = e.climb && e.y < Math.min(dryLine(env) + 6, LANE_BOTTOM);
      // Walkers and runners passing by swerve; a visit or a friend's owner walks to their spot by her, as before.
      const swerves = e.kind === "person" && !e.visit && !e.friendSession && !e.detour;
      // A passer-by looks ahead and walks round as #554 has it; a visit and a friend's owner (or dog) as before.
      const fresh = !lead.visit && !lead.friendSession;
      const tr = fresh ? traits(e) : { lookAhead: 2.5, margin: 0 };
      // Round Estelita everyone walking past swerves, a visit or a friend's owner on the way out and a walker on a
      // detour too, and a person with a dog on the leash goes round her with it as one: the lane must be free for
      // both, and they look ahead from whichever is nearer her (#429).
      const walkDog = e.kind === "person" ? dogOf(e) : null;
      // Passing her by: not a greeting, a visit or a friend's owner (or their dog) on the way to her.
      const passing = !(lead.greet && lead.greet.state !== "done") && !(lead.visit && lead.visit.state !== "leaving") && !(lead.friendSession && lead.friendState !== "leaving");
      const dogG = walkDog ? FM.space.toGround(walkDog.x, walkDog.y) : null;
      const pace = Math.max(e.vx || 0, e.want || 0) * FM.estelita.UNIT_M; // m/s
      let keep = null; // the lane already taken, while whoever it goes round is not yet past
      let chosen = null;
      for (const o of bodies) {
        const g = FM.space.toGround(o.x, o.y);
        const her = o.id === "estelita" && e.kind === "person";
        const pair = her && walkDog ? walkDog : null;
        // Round her with a dog: the pair's widest footprint; the nearer of the two to her looks ahead, and both
        // must be past her (and clear of her in depth) for her to hold them no more.
        const ahead = pair ? Math.min((g.X - me.X) * e.dir, (g.X - dogG.X) * e.dir) : (g.X - me.X) * e.dir;
        const behind = pair ? Math.max((g.X - me.X) * e.dir, (g.X - dogG.X) * e.dir) : ahead;
        const side = pair && Math.abs(g.Z - dogG.Z) < Math.abs(g.Z - me.Z) ? g.Z - dogG.Z : g.Z - me.Z;
        const rr = pair ? Math.max(r, radius(pair)) : r;
        const turns = swerves || her;
        // The umbrella's pole and the piles can be passed close.
        let need = rr + o.r + (o.static ? STATIC_GAP : 0.2);
        // A crouching person's space (#609): along the beach, the drawn bodies stay apart and nobody stops right
        // behind their back (needX); in depth, a box's depth apart (needZ).
        let needZ = need;
        if (o.keep) {
          const B = FM.bodySpace;
          const half = e.kind === "person" ? B.HALF_X.person : rr;
          need = Math.max(need, half + B.HALF_X.person + B.LEAN_M + B.MARGIN_M + 0.1, B.BEHIND_M + 0.15);
          needZ = Math.max(rr + o.r + 0.2, (e.kind === "person" ? B.DEPTH_M / 2 : rr) + B.DEPTH_M / 2 + B.MARGIN_M + 0.05);
        }
        // Round her while a beach group camps (#654), a passer-by keeps to the groups' free way across: with her in the
        // middle of it, they pass her a little closer, never touching her, rather than out of it among the group (#554).
        const strip = her && passing && swerves ? campWay : null;
        if (strip) {
          // The room beside her on the side already taken, else on the wider one.
          const [near, far] = [g.Z - strip.z0, strip.z1 - g.Z];
          const room = e.swerve && e.swerve.id === o.id ? (e.swerve.side > 0 ? far : near) : Math.max(near, far);
          needZ = clamp(room - 0.08, Math.min(needZ, rr + o.r), needZ);
        }
        const headOn = o.walker && o.dir === -e.dir;
        const closing = Math.max(0.05, pace + (headOn ? (o.vx || 0) * FM.estelita.UNIT_M : 0));
        const reach = need + 2.2 + (turns ? closing * tr.lookAhead + tr.margin : 0);
        const seen = Boolean(e.swerve && e.swerve.id === o.id); // the lane round them taken already
        if (turns && seen && behind > -need && ahead <= reach) keep = e.swerve;
        // Only what is still ahead holds a walker: level with it or past, walking on only opens the gap. That
        // covers the pole and the piles, two people whose dogs' leashes cross, and a body just behind (#391).
        if (behind <= 0 || ahead > reach || Math.abs(side) >= needZ) continue;
        // Stepping up out of the swash (turned STEP_UP_RAD toward the camera) and held there a while, it walks
        // away from whatever stands seaward enough of it: that holds it no more (#368).
        if (up && t - (e.upHeldSince ?? t) > DETOUR_MS && ahead * Math.cos(STEP_UP_RAD) <= side * Math.sin(STEP_UP_RAD)) continue;
        const nearer = g.Z - needZ - 0.05;
        const farther = g.Z + needZ + 0.05;
        let k = Math.max(0, (ahead - need) / 1.4); // stop short rather than tread into them
        let lane = null;
        if (turns) {
          // The lane already taken round them if it is still free, else their right side when head-on (the side
          // with more room otherwise), else the other.
          const first = headOn ? (e.dir === 1 ? nearer : farther) : Math.abs(nearer - me.Z) <= Math.abs(farther - me.Z) ? nearer : farther;
          const lanes = [first, first === nearer ? farther : nearer];
          // Whoever it goes round may have moved since: a lane that no longer clears them is taken afresh on the same
          // side. Two walkers met head-on, each on a lane a hand too near the other's row, stood for good (#554).
          if (seen) lanes.unshift(Math.abs(e.swerve.Z - g.Z) >= needZ ? e.swerve.Z : e.swerve.side > 0 ? farther : nearer);
          // The ones inside the groups' free way first (a stable sort); with none of them free, any, as without a group.
          if (strip) lanes.sort((a, b) => (a < strip.z0 || a > strip.z1) - (b < strip.z0 || b > strip.z1));
          const X1 = g.X + e.dir * need;
          lane = lanes.find((Z) => Z >= zLo && Z <= zHi && laneFree(e, Z, me.X, X1, bodies, o) && (!pair || laneFree(pair, Z, dogG.X, X1, bodies, o))) ?? null;
        }
        if (lane !== null) {
          // Free: walk on, unless the depth still to clear cannot be covered before contact, at the pace in depth of
          // walking turned SWERVE_MAX_RAD toward the lane.
          const lateral = (needZ - Math.abs(side)) / (fresh ? Math.max(0.15, pace * Math.sin(SWERVE_MAX_RAD)) : 0.6);
          const contact = Math.max(0, ahead - (o.keep ? need : rr + o.r)) / closing;
          k = lateral <= contact ? 1 : Math.max(k, contact / lateral);
          // Seen from afar, the lane round her is walked at most a little slower (#554): she stays put, and walking
          // there turned toward the lane clears her in time. Round people (who move too) the closing speed rules.
          if (fresh && o.id === "estelita" && passing && (seen || ahead >= need + 1)) k = Math.max(k, FREE_LANE_K);
          if (o.id === "estelita" && passing) k = Math.max(k, HER_CREEP); // round her, slowed but never stopped (#429)
          shiftZ = lane;
          chosen = { id: o.id, Z: lane, side: lane >= g.Z ? 1 : -1 };
          if (k >= 1) continue;
        } else {
          if (ahead > need + 2.2) continue; // nowhere to go yet: only slow down when close, as before
          if (o.id === "estelita" && passing) {
            // No free lane round her (others on both, or the band's edge): the nearest way round, slowed but never
            // stopped; pressing on her, they part (separate) and walk on (#429).
            // A dog on the leash keeps to its person's side of her: the other way, the rope would go round her.
            const sides = [nearer, farther].sort((a, b) => Math.abs(a - me.Z) - Math.abs(b - me.Z));
            const lead = e.leashed && e.owner ? FM.space.toGround(e.owner.x, e.owner.y).Z : null;
            // Stopped by the pole or a pile, a dog on the leash goes round that first: sent round her from there, it
            // never left the pole and held its person at the rope's end (#554).
            if (!(e.leashed && heldBy === "static" && slow < HELD)) shiftZ = clamp(lead === null ? sides[0] : lead >= g.Z ? farther : nearer, zLo, zHi);
            k = Math.max(k, HER_CREEP);
          } else if (headOn) shiftZ = clamp(e.dir === 1 ? nearer : farther, zLo, zHi);
          else if (o.static && e.detour) shiftZ = e.detour.Z;
          // A loose dog already level with the pole or a pile (closer along the beach than the room it needs) goes
          // round on the side it is on: sent to the other one, a dog running along the foam went through it (#674).
          else if (o.static && e.kind === "dog" && !e.owner && ahead < need) shiftZ = side >= 0 ? nearer : farther;
          // A dog on the leash goes round the pole or the piles on its person's side: the other way, the rope
          // would wrap round it and hold them both. A big dog with no room on that side (its person passed between
          // the pole and the band's edge, where it does not fit) takes the other: held there, it stood for good.
          else if (o.static && e.leashed && e.owner) {
            const own = FM.space.toGround(e.owner.x, e.owner.y).Z >= g.Z ? farther : nearer;
            const other = own === farther ? nearer : farther;
            const fits = (Z) => Z >= zLo && Z <= zHi;
            shiftZ = fits(own) || !fits(other) ? clamp(own, zLo, zHi) : other;
          }
          else {
            // Go around on the side with more room (people keep to the lane band above the overlay cards).
            const nearerY = FM.space.fromGround(me.X, Math.max(1, nearer))[1];
            shiftZ = nearerY <= LANE_BOTTOM && (side >= 0 || FM.space.fromGround(me.X, farther)[1] < FM.beach.shoreline(t, env.waves, e.x) + 14) ? nearer : farther;
          }
        }
        if (k < slow || heldBy === null) {
          heldBy = headOn ? "walker" : o.static ? "static" : "body";
          what = o;
        }
        slow = Math.min(slow, k);
      }
      // Their own dog on the leash never makes them swerve, but stopped short of someone ahead it holds them
      // too: they wait behind it rather than walk into it and push it into whoever holds it. (A friend's owner
      // walks to their spot by her as the friend's session leads them.)
      const pet = e.kind === "person" && !squeeze && !e.friendSession ? dogOf(e) : null;
      if (pet && pet.heldBy) {
        const g = FM.space.toGround(pet.x, pet.y);
        const ahead = (g.X - me.X) * e.dir;
        const need = r + radius(pet) + 0.2;
        const k = Math.max(0, (ahead - need) / 1.4);
        if (ahead > -0.2 && ahead <= need + 2.2 && Math.abs(g.Z - me.Z) < need && k < slow) {
          slow = k;
          heldBy = "body";
          what = { id: pet.id, x: pet.x, y: pet.y, r: radius(pet) };
        }
      }
      if (!up || slow >= HELD) e.upHeldSince = null;
      else if (e.upHeldSince === null || e.upHeldSince === undefined) e.upHeldSince = t;
      e.swerve = chosen || keep;
      // A free lane wins over the fallback's drift round someone else; beside them, stay in it until past.
      if (chosen || (shiftZ === null && keep)) shiftZ = e.swerve.Z;
      if (e.detour) shiftZ = e.detour.Z;
      e.heldBy = heldBy;
      e.heldWhat = what;
      if (fresh) slow = easeSlow(e, slow, dt);
      if (shiftZ !== null) e.avoidY = FM.space.fromGround(me.X, Math.max(1, shiftZ))[1];
      else if (e.avoidY !== undefined && Math.abs(e.y - e.lane) > 0.5) e.avoidY = e.lane;
      else e.avoidY = undefined;
      return slow;
    }

    // Is the lane at depth Z free from X0 to X1 along the beach (ground meters)? Nobody among bodies but the
    // one it goes round (skip) may stand within a footprint of that stretch, as detourPast's room check.
    function laneFree(e, Z, X0, X1, bodies, skip) {
      const r = radius(e);
      const lo = Math.min(X0, X1);
      const hi = Math.max(X0, X1);
      for (const b of bodies) {
        if (b === skip) continue;
        const q = FM.space.toGround(b.x, b.y);
        const dx = Math.max(0, lo - q.X, q.X - hi);
        if (Math.hypot(dx, q.Z - Z) - b.r - r < 0.05) return false;
      }
      return true;
    }

    // Held still by what giveWay found ahead (or not getting anywhere): a static obstacle for more than 2 s gives
    // a detour past it on the free side; held by anything for about 10 s (4 s under the umbrella), the walker
    // turns back and leaves. Visits and a friend's owner on their way in cannot: the walker coming the other way
    // that holds them turns back instead. Returns true when it turned.
    function holdOn(e, k, t, env, free) {
      const me = FM.space.toGround(e.x, e.y);
      if (e.detour && (me.X - e.detour.X) * e.dir >= 0) e.detour = null; // past it
      // Facing its way (or stepping up from the swash, turned STEP_UP_RAD off it) and not getting anywhere (a taut
      // leash, a push back) holds it as much as a body ahead.
      // Turned toward a lane (#554) it still faces its way.
      const off = Math.abs(Math.atan2(Math.sin(e.heading - (e.dir === 1 ? 0 : Math.PI)), Math.cos(e.heading - (e.dir === 1 ? 0 : Math.PI))));
      const facing = e.climb ? Math.cos(off) > Math.cos(STEP_UP_RAD) - 0.01 : Math.cos(Math.max(0, off - (e.visit || e.friendSession || (e.owner && e.owner.friendSession) ? 0 : SWERVE_MAX_RAD))) > 0.95;
      const last = e.lastGround;
      e.lastGround = { X: me.X, Z: me.Z, t };
      const stalled = facing && last && t > last.t && Math.hypot(me.X - last.X, me.Z - last.Z) < (STALL_MS * (t - last.t)) / 1000;
      if (e.creep && Math.hypot(me.X - e.creep.X, me.Z - e.creep.Z) > FREED_M) e.creep = null;
      if (!e.creep && (e.friendSession || free) && (k < HELD || stalled)) e.creep = { t, X: me.X, Z: me.Z };
      const creeping = Boolean(e.creep) && t - e.creep.t > (free ? giveUpAfter(e) : CREEP_MS);
      if (k >= HELD && !stalled && !creeping) {
        e.blockedSince = e.herSince = null;
        return false;
      }
      if (e.blockedSince === null || e.blockedSince === undefined) {
        e.blockedSince = t;
        e.stillHold = false;
        e.yields = false;
      }
      // Held at any time of this wait by someone it is no use waiting on (Estelita asleep, a friend's owner
      // standing, a walker held by it in turn), it turns back sooner: held in turn by another, it still waited (#391).
      const useless = noUseWaiting(e);
      if (!e.stillHold && useless) e.stillHold = true;
      // Just turned back (it gave way a moment ago), it does not turn round again so soon: no back and forth.
      if (useless === "yield" && !(t - e.turnedAt < GIVE_UP_MS)) e.yields = true;
      if (creeping) e.blockedSince = Math.min(e.blockedSince, e.creep.t);
      const held = t - e.blockedSince;
      let what = e.heldBy === "static" ? e.heldWhat : null;
      if (!what && underShade(e)) what = umbrella(); // stopped under the canopy: the umbrella is what to go round
      // Still held on its detour: someone stood there, so look again.
      if (what && held > DETOUR_MS && (!e.detour || t - e.detour.at > DETOUR_MS)) e.detour = detourPast(e, what, env, t);
      // Under the canopy, or boxed in after turning back, a free walker held by people does not wait them out: it squeezes past (giveWay).
      const by = e.heldWhat ? entities.find((o) => o.id === e.heldWhat.id) : null;
      const playing = (o) => Boolean(o.friendSession) && !o.leashed && (o.kind !== "person" || o.friendState === "standing");
      if (by && playing(by)) e.stayHeldAt = t;
      const boxed = underShade(e) || (!dogOf(e) && t - e.turnedAt < BOXED_MS && t - e.stayHeldAt < BOXED_MS);
      if (free && e.kind === "person" && boxed && held > SHADE_SQUEEZE_MS && !(e.squeezeUntil > t)) e.squeezeUntil = t + SQUEEZE_MS;
      // Held by Estelita (or its dog on the leash is) with no free lane round her: a walker never turns back for
      // her, and the wait on her never counts toward giving up on someone else. After DETOUR_MS it squeezes past
      // her (giveWay), as past anyone (#429).
      if (heldByHer(e)) {
        if (e.herSince === null || e.herSince === undefined) e.herSince = t;
        if (t - e.herSince > DETOUR_MS && !(e.squeezeHer > t)) e.squeezeHer = t + SQUEEZE_MS;
        e.blockedSince = t;
        e.creep = null;
        return false;
      }
      e.herSince = null;
      // Held by a beach group's body or castle (#654): with no free way across, a free walker turns back at once (once
      // only); else it stands FAMILY_GIVE_UP_MS at most, takes the detour, and held again so long, turns back.
      if (free && e.kind === "person" && byGroup(e)) {
        if (!e.wayTurned && noWay()) {
          e.wayTurned = true;
          turnBack(e, t);
          return true;
        }
        if (held <= FAMILY_GIVE_UP_MS) return false;
        if (!e.groupDetour && e.heldWhat) {
          e.groupDetour = true;
          e.detour = detourPast(e, e.heldWhat, env, t);
          e.blockedSince = t;
          return false;
        }
        turnBack(e, t);
        return true;
      }
      if (held <= giveUpAfter(e)) return false;
      if (free) {
        turnBack(e, t);
        return true;
      }
      // A visit (or a friend's owner) cannot turn back: whoever comes the other way and holds it does, if they
      // are free to.
      let other = e.heldWhat && entities.find((o) => o.id === e.heldWhat.id);
      if (other && other.leashed) other = other.owner; // a dog on the leash goes where its person goes
      const canTurn = (o) => o && o.free && (o.want || 0) > 0 && !(t - o.turnedAt < GIVE_UP_MS) && !heldByHer(o);
      if (canTurn(other) && other.dir === -e.dir) turnBack(other, t);
      else if (e.heldBy === "static" || !other) {
        // Held by the pole or the piles with its way round taken: the nearest free walker boxing it in leaves.
        // Nobody by it, and its dog on the leash held at the rope's end (behind the pole, boxed in by others): the
        // nearest free walker boxing the dog in leaves.
        const nearest = (b) => entities.filter((o) => o.kind === "person" && o !== e && canTurn(o) && ground(o, b) < 1.5).sort((p, q) => ground(p, b) - ground(q, b))[0];
        const pet = e.kind === "person" ? dogOf(e) : null;
        const near = nearest(e) || (pet && nearest(pet));
        if (near) turnBack(near, t);
      }
      return false;
    }

    // Is a beach group's body (a member or a castle) still ahead of a walker on its way, in the frame (#654)?
    function groupAhead(e) {
      if (!families || !families.groups.length) return false;
      return families.bodies().some((b) => (b.x - e.x) * e.dir > 0 && b.x > 0 && b.x < W);
    }

    // Is it a beach group (a member or a castle, scene/families.js) that holds it (#654)?
    function byGroup(e) {
      return Boolean(e.heldWhat) && typeof e.heldWhat.id === "string" && e.heldWhat.id.startsWith("family:");
    }

    // Is it Estelita that holds it, or its dog on the leash? One that cannot turn back (a visit, a friend's owner)
    // held itself by someone else (not her, nor its own dog) is held by that one: its dog's hold on her does not
    // stop its wait from counting, or a friend's owner on the way out, a walker's dog pressed against them, waited
    // there for good while their dog was held by her (#554).
    function heldByHer(e) {
      const pet = e.kind === "person" ? dogOf(e) : null;
      const by = e.heldWhat ? e.heldWhat.id : null;
      if (by === "estelita") return true;
      if (by === "crowd") return false; // the people round her hold it: it turns back after its wait, its dog beside her or not
      if (!e.free && by !== null && by !== undefined && !(pet && by === pet.id)) return false;
      return Boolean(pet && pet.heldWhat && pet.heldWhat.id === "estelita");
    }

    // Distance on the ground between two bodies, in meters.
    function ground(a, b) {
      const p = FM.space.toGround(a.x, a.y);
      const q = FM.space.toGround(b.x, b.y);
      return Math.hypot(p.X - q.X, p.Z - q.Z);
    }

    function giveUpAfter(e) {
      return underShade(e) ? SHADE_GIVE_UP_MS : e.free && e.yields ? YIELD_MS : e.free && e.stillHold ? STILL_GIVE_UP_MS : GIVE_UP_MS;
    }

    // Is it no use waiting on what holds it (or holds its own dog on the leash)? Someone standing still (Estelita
    // not moving, a person or a dog not walking anywhere), or someone who waits on it in turn (head-on, each held
    // by the other). The piles and the pole are not: a detour goes round them (holdOn).
    function noUseWaiting(e) {
      const pet = e.kind === "person" ? dogOf(e) : null;
      const held = (x) => Boolean(x) && (x.heldBy === "body" || x.heldBy === "walker") && Boolean(x.heldWhat);
      // Its dog on the leash held (the person stalled at the end of the rope, or waiting behind it): what holds
      // the dog is what they wait on.
      const w = held(pet) && (!e.heldWhat || e.heldWhat.id === pet.id) ? pet.heldWhat : held(e) ? e.heldWhat : null;
      if (!w) return false;
      if (w.id === "estelita") return false; // nobody turns back for her: they go round her (#429)
      const o = entities.find((q) => q.id === w.id);
      if (!o) return false;
      const mine = [e.id, pet && pet.id, e.leashed && e.owner ? e.owner.id : null];
      if (o.heldWhat && mine.includes(o.heldWhat.id)) {
        // Each waits on the other: one of them turns back sooner, the one that began waiting first (it would turn
        // first anyway), or on the same frame the one with the smaller id. Both turning, both stood for nothing.
        const lead = o.leashed && o.owner ? o.owner : o;
        const since = e.blockedSince ?? Infinity;
        const theirs = lead.blockedSince ?? Infinity;
        // Someone who cannot turn back (a visit, a friend's owner): it gives way, and soon ("yield", YIELD_MS).
        const bound = lead.kind === "person" && (Boolean(lead.friendSession) || (Boolean(lead.visit) && lead.visit.state !== "leaving"));
        if (bound) return "yield";
        if (!lead.free) return true;
        return since < theirs || (since === theirs && e.id < lead.id);
      }
      return !((o.want || 0) > 0) && Math.abs(o.vx || 0) < STILL_SPEED;
    }

    // Turns on the spot (steer) and walks out of the frame on its side: a leaver.
    function turnBack(e, t) {
      e.dir = -e.dir;
      e.turnedAt = t;
      e.detour = null;
      e.blockedSince = null;
      e.creep = null;
      e.turnedBack = (e.turnedBack || 0) + 1;
      if (e.kind === "person") e.sitAt = null;
      if (e.greet) e.greet.state = "done"; // on the way to greet her, they give it up
    }

    // A point past the obstacle, on the side in depth that is inside the lane band and has nobody on it (the
    // side with more room when both are free).
    function detourPast(e, o, env, t) {
      const me = FM.space.toGround(e.x, e.y);
      const g = FM.space.toGround(o.x, o.y);
      const r = radius(e);
      const need = r + o.r + STATIC_GAP + 0.05;
      const X = g.X + e.dir * (need + 0.3);
      const [zLo, zHi] = laneBand(env);
      // Room on a side: below 0 when someone is there (they may move on), -2 outside the band (never frees up).
      const room = (Z) => {
        if (Z < zLo || Z > zHi) return -2;
        let gap = Math.min(Z - zLo, zHi - Z) + 1;
        for (const b of frameBodies) {
          if (b.id === e.id || b.id === o.id || (e.owner && b.id === e.owner.id) || b.owner === e) continue;
          const q = FM.space.toGround(b.x, b.y);
          const d = Math.hypot(q.X - X, q.Z - Z) - b.r - r;
          if (d < 0) return -1;
          gap = Math.min(gap, d);
        }
        return gap;
      };
      const nearer = g.Z - need;
      const farther = g.Z + need;
      const a = room(nearer);
      const b = room(farther);
      if (a === -2 && b === -2) return { X, Z: clamp(me.Z, zLo, zHi), at: t };
      // Already beside it along the beach, the other side is across its row, through the pole: it keeps to its own
      // side and waits there for whoever stands on it to move on.
      const own = me.Z >= g.Z ? b : a;
      if (Math.abs(me.X - g.X) < need && own !== -2) return { X, Z: me.Z >= g.Z ? farther : nearer, at: t };
      return { X, Z: a > b || (a === b && Math.abs(nearer - me.Z) < Math.abs(farther - me.Z)) ? nearer : farther, at: t };
    }

    // Any footprints that still touch are pushed apart on the ground. Each body has a weight along the beach
    // and one in depth: a person is never pushed along their walk (their legs would tread one way while the
    // body slides the other) and only steps a little aside in depth; dogs and Estelita give way to people,
    // a dog standing still barely moves, someone on a chair never does.
    // Two bodies of separate(), in either order.
    function pairKey(a, b) {
      const id = (x) => (x.e ? x.e.id : x.estelita ? "estelita" : "umbrella");
      return [id(a), id(b)].sort().join(":");
    }

    function separate(dogInfo, dt, pushed) {
      const most = PUSH_MS * (dt || 1 / 30);
      const bodies = [];
      for (const e of entities) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        if (e.kind === "person") bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: e.sit > 0.5 ? 0 : 0.3, dog: dogOf(e) });
        else if ((e.vx || 0) < 5) bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: 0.25 });
        else bodies.push({ e, x: e.x, y: e.y, r: radius(e), wx: 0, wz: 0.8 }); // walking: steps aside, never back
        // A friend at play is not walking anywhere: like her, it steps aside any way, along the beach too. Pressed
        // between a person at the end of a taut leash and another dog, stepping only in depth it was squeezed into
        // the dog.
        if (e.kind === "dog" && e.friendSession && !e.leashed) bodies[bodies.length - 1].wx = 0.8;
        // Already stepped out of a crouching person's space this frame (unpile): that counts toward PUSH_MS.
        const done = pushed && pushed.get(e);
        if (done) Object.assign(bodies[bodies.length - 1], { cx: done[0], cz: done[1] });
      }
      const u = umbrella();
      if (u) bodies.push({ x: u.x, y: u.y, r: u.r, wx: 0, wz: 0, fixed: true }); // it never moves; whoever touches it steps away
      const we = dogInfo.asleep ? 0.4 : 1.4;
      bodies.push({ estelita: true, x: dogInfo.x, y: dogInfo.y, r: dogInfo.r || FM.space.FOOTPRINT.estelita, wx: we, wz: we });
      const move = (body, g, mx, mz, piled) => {
        if (!mx && !mz) return;
        // All of this frame's pushes on a body out of a pile add up to at most `most` (PUSH_MS).
        if (piled) {
          const cx = (body.cx || 0) + mx;
          const cz = (body.cz || 0) + mz;
          const len = Math.hypot(cx, cz);
          const f = len > most ? most / len : 1;
          mx = cx * f - (body.cx || 0);
          mz = cz * f - (body.cz || 0);
          body.cx = cx * f;
          body.cz = cz * f;
          if (!mx && !mz) return;
        }
        const to = FM.space.fromGround(g.X + mx, Math.max(1, g.Z + mz));
        if (body.estelita) dogInfo.nudge(to[0] - body.x, to[1] - body.y);
        else {
          body.e.x = to[0];
          body.e.y = to[1];
        }
        body.x = to[0];
        body.y = to[1];
      };
      // A push in depth mz (meters, seaward > 0) for body at ground g: people and leashed dogs, who walk up out of
      // the swash (swashAt), are never pushed further into it than STEP_UP_M seaward of the row they keep (dry line
      // + 6), where they would have to climb out, nor further than they already are. A loose dog may play in it.
      const row = lastEnv ? Math.min(dryLine(lastEnv) + 6, LANE_BOTTOM) : null;
      const seaward = (body, g, mz) => {
        if (mz <= 0 || row === null || !body.e || (body.e.kind !== "person" && !body.e.leashed)) return mz;
        const limit = Math.max(g.Z, FM.space.toGround(body.x, row).Z + STEP_UP_M);
        return Math.max(0, Math.min(mz, limit - g.Z));
      };
      // A person PILE_M into two others at once: the three of them are a pile.
      const people = bodies.filter((b) => b.e && b.e.kind === "person");
      for (const a of people) {
        const ga = FM.space.toGround(a.x, a.y);
        const into = people.filter((b) => {
          if (b === a) return false;
          const gb = FM.space.toGround(b.x, b.y);
          return a.r + b.r + 0.03 - Math.hypot(ga.X - gb.X, ga.Z - gb.Z) > PILE_M;
        });
        if (into.length >= 2) for (const b of into) piles.add(pairKey(a, b));
      }
      const stillPiled = new Set(); // the piles that still touch after this frame's pushes
      for (let pass = 0; pass < 5; pass++) {
        // A push in depth may have stretched a leash: the person steps toward their dog's row (the dog stays).
        // At the end of a taut leash they cannot step aside this pass: whoever is in the way does (the umbrella
        // never moves, so from it they still step away).
        for (const body of bodies) {
          body.dz = body.wz;
          if (!body.dog) continue;
          setRow(body.e, leashRow(body.e, body.dog, body.e.y));
          body.x = body.e.x;
          body.y = body.e.y;
          if (ropeOf(body.e, body.dog) > LEASH_M - 0.05) body.dz = 0;
        }
        for (let i = 0; i < bodies.length; i++) {
          for (let j = i + 1; j < bodies.length; j++) {
            const a = bodies[i];
            const b = bodies[j];
            const ga = FM.space.toGround(a.x, a.y);
            const gb = FM.space.toGround(b.x, b.y);
            const az = b.fixed ? a.wz : a.dz;
            const bz = a.fixed ? b.wz : b.dz;
            let nx = gb.X - ga.X;
            let nz = gb.Z - ga.Z;
            const d = Math.hypot(nx, nz) || 1e-6;
            const overlap = a.r + b.r + 0.03 - d;
            if (overlap <= 0) continue;
            nx /= d;
            nz /= d;
            // Push b along +n and a along −n, each by its weights, so that together they open the gap.
            let denom = (a.wx + b.wx) * nx * nx + (az + bz) * nz * nz;
            if (denom < 1e-4 || ((a.fixed || b.fixed) && !a.wx && !b.wx)) {
              // Only depth can move (two people in line, someone against the pole): step aside in depth.
              nz = nz >= 0 ? 1 : -1;
              nx = 0;
              denom = az + bz;
              if (denom === 0) continue;
            }
            const k = Math.min(overlap / denom, 1.5 / Math.max(0.1, az + bz + a.wx + b.wx));
            // Never deep into the swash: a push in depth stops where they would have to climb out (seaward), and
            // the other one steps aside for the rest (unless it cannot move in depth either). Pressed together there, a cluster would otherwise drift
            // to the sea, its leashes stretching.
            let za = -k * az * nz;
            let zb = k * bz * nz;
            const cutA = za - seaward(a, ga, za);
            const cutB = zb - seaward(b, gb, zb);
            if (cutA && bz) zb = seaward(b, gb, zb - cutA);
            if (cutB && az) za = seaward(a, ga, za - cutB);
            const key = pairKey(a, b);
            const piled = piles.has(key);
            if (piled) stillPiled.add(key);
            move(a, ga, -k * a.wx * nx, seaward(a, ga, za), piled);
            move(b, gb, k * b.wx * nx, zb, piled);
          }
        }
      }
      piles = stillPiled;
      // The last pass may have pushed an owner and their dog apart: the person steps back toward the dog's row,
      // never into the umbrella's pole (the pass just stepped them out of it).
      for (const body of bodies) {
        if (!body.dog) continue;
        const y = leashRow(body.e, body.dog, body.e.y);
        if (y === body.e.y) continue;
        const was = { x: body.e.x, y: body.e.y };
        setRow(body.e, y);
        if (u && ground(body.e, u) < u.r + body.r) Object.assign(body.e, was);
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
      const wet = raining(weatherOf(env)) ? 6 : 1; // in the rain almost no bird comes
      next[kind] = r && density > 0 ? t + ((r[0] + rnd() * (r[1] - r[0])) * 1000 * wet) / density : t + 60000;
    }

    function runTriggers(t, env, dogInfo) {
      for (const kind of pending) {
        if (kind === "seagulls") spawnBirds("gulls", t, env, dogInfo);
        else if (kind === "shorebirds") spawnBirds("sanderlings", t, env, dogInfo);
        else if (kind === "dog") entities.push(makeDog(t, env));
        else if (kind === "person") spawnPerson(t, env, dogInfo, "walk", false);
        else if (kind === "person_toward") spawnPerson(t, env, dogInfo, "walk", false, undefined, true);
        else if (kind === "person_greets") {
          lastGreet = -1e9;
          spawnPerson(t, env, dogInfo, "walk", true);
        } else if (kind === "jogger") spawnPerson(t, env, dogInfo, "jog", false);
        else if (kind === "leash" || kind === "mate" || kind === "chair") spawnPerson(t, env, dogInfo, kind, false);
        else if (kind === "fisherman") forceFisherman(t, env);
        else if (kind === "catch") forceCatch(t, env);
        else if (kind === "friend" && !friend) spawnFriend(pendingFriend || { friend: {} }, t, env, dogInfo);
        else if (kind.startsWith("family_") && families) families.spawn(t, env, dogInfo, familyContext(t, env, dogInfo), kind.slice(7), true);
      }
      pending.length = 0;
    }

    // ---- whose turn it is (scene/beach-turn.js, #655) --------------------------------------------------

    // The friends who come on their own: the minutes between them in this period, or null (switched off, or at night).
    function friendMinutes(env) {
      const base = beach.friends ? FRIEND_MINUTES[env.period] : null;
      return base && base.map((m) => (m * beach.friendPauseMin) / BEACH.friendPauseMin);
    }

    // Is the beach a visit's (#656)? One in the line, the whole audience, a visitor until they are out of the frame, or
    // a friend asked for (the turn's own friend is a happening like any other). Read from what is there on every
    // frame, never kept as a count, so whatever ends the visit ends this too.
    const visited = () => Boolean(visits.length || crowd || (friend && !friend.ofTurn) || entities.some((e) => e.visit));

    // The kinds of happening that may come now.
    function allowedKinds(t, env, dogInfo, ctx) {
      const wet = raining(weatherOf(env));
      const out = ["passer", "walker_dog"];
      if (!dogInfo.asleep && t - lastGreet > GREET_EVERY_MS && !entities.some((e) => e.greet || e.visit)) out.push("greeter");
      // One loose dog at a time, a friend's dog included (#368).
      const loose = count("dog") > 0;
      if (!friend && !loose) {
        // Nor does it come with no free way past the beach groups (#654): it does not wait for one as people do.
        if (!noWay()) out.push("loose_dog");
        if (friendMinutes(env) && t > next.friend && !wet && !visited() && env.estelita !== "sleeping" && !dogInfo.asleep) out.push("friend");
      }
      if (families && !families.groups.length && FM.families.groupPlan(ctx.date, null, ctx.weather, env.period).may) out.push("group");
      return out;
    }

    // Brings a kind in: the ids of who came, or null when it cannot come now (a group with no spot for its towel).
    function bring(kind, t, env, dogInfo, ctx) {
      if (kind === "loose_dog") {
        const dog = makeDog(t, env);
        entities.push(dog);
        return [dog.id];
      }
      if (kind === "friend") {
        next.friend = undefined; // the pause to the next one runs from now
        const ids = spawnFriend(null, t, env, dogInfo);
        friend.ofTurn = true;
        return ids;
      }
      if (kind === "group") {
        const g = families.spawn(t, env, dogInfo, ctx, null, false, { maxPeople: beach.peopleMax });
        return g && [groupId(g)];
      }
      // With no free way past the beach groups, the walker waits out of frame for one (#654).
      if (noWay()) {
        const id = nextId++;
        laneWait.push({ id, kind, since: t });
        return [id];
      }
      return spawnWalker(kind, t, env, dogInfo);
    }

    const spawnWalker = (kind, t, env, dogInfo, id) => spawnPerson(t, env, dogInfo, kind === "walker_dog" ? "leash" : kind === "greeter" ? "walk" : null, kind === "greeter", id);
    const groupId = (g) => `group:${g.id}`;

    // Is any of these still on the beach (or waiting out of frame to come in)?
    const stillHere = (ids) => ids.some((id) => laneWait.some((w) => w.id === id) || entities.some((e) => e.id === id) || Boolean(families && families.groups.some((g) => groupId(g) === id)));

    function takeTurn(t, env, dogInfo) {
      // A visit has the beach: nobody else is due until it is over, and then after a fresh calm (#656). The turn still
      // ticks, so whoever was already there leaves.
      if (visited() !== turnPaused) {
        turnPaused = !turnPaused;
        if (turnPaused) turn.pause(t);
        else turn.resume(t);
      }
      const ctx = familyContext(t, env, dogInfo);
      const busy = density * (env.period === "night" ? NIGHT_DENSITY : 1) * (raining(weatherOf(env)) ? RAIN_DENSITY : 1);
      let allowed = allowedKinds(t, env, dogInfo, ctx);
      for (;;) {
        const { due, kind } = turn.tick(t, { allowed, density: busy, inFrame: stillHere });
        if (!due) return;
        const ids = bring(kind, t, env, dogInfo, ctx);
        if (ids) {
          turn.start(kind, ids, t);
          return;
        }
        allowed = allowed.filter((k) => k !== kind); // it cannot come now: another kind, in this same frame
      }
    }

    // ---- update ---------------------------------------------------------------------------------------

    let frameBodies = []; // everyone's footprint this frame, computed once
    let herCrowd = []; // the people within CROWD_M of her this frame (#609)
    let herSoon = []; // the people within CROWD_M + CROWD_SOON_M of her this frame (#554)
    let campWay = null; // the beach groups' free way across this frame (#654), null with no group on the beach
    let piles = new Set(); // pairs of bodies piled on one spot, pushed apart in steps until they no longer touch
    let lastDog = null;
    let lastEnv = null; // the beach's env as of the last update (her interests read the weather from it) // Estelita as of the last update (for the ball in her mouth)
    let rainy = false; // raining as of this update: visitors and a friend's owner come in a hood

    // ---- outings in the rain (#618) and the storm (#631) ----------------------------------------------

    // open: she is out; since/until: when it opened and when a voted state's time is up; max: how long visits in
    // line may follow one another; storm: the outing is held to the storm's times; restUntil: no outing before
    // then (Infinity while she trots back); reason: "state" or "visit".
    const outing = { open: false, since: 0, until: 0, max: OUTING_MAX_MS, storm: false, restUntil: 0, reason: null, state: null, closedAt: 0 };
    let outingAsk = null; // { state, at }: a voted outing waiting for the rest to end

    // A voted state's time out (an outing for a visit has none of its own: it lasts what the visits last).
    const outingEnd = () => outing.until;
    // Can she go out now (a visit at the front of the line, or one following another)?
    function canGoOut(t) {
      return outing.open ? t - outing.since < outing.max : t >= outing.restUntil;
    }
    const drawMs = (ms) => ms[0] + rnd() * (ms[1] - ms[0]);
    // A voted state's outing lasts a draw of OUTING_MS (STORM_OUTING_MS in a storm); a visit's has none of its own.
    function openOuting(t, reason, state, storm) {
      const until = reason === "state" ? t + drawMs(storm ? STORM_OUTING_MS : OUTING_MS) : t;
      Object.assign(outing, { open: true, since: t, until, max: storm ? STORM_OUTING_MAX_MS : OUTING_MAX_MS, storm, reason, state: state || null });
    }
    // A visit still with her (not yet walking away), a crowd or a group.
    function visitUnderWay() {
      if (crowd || group) return true;
      if (friend && !friend.byState && !friend.leaveEarly) return true;
      // Saying goodbye still counts: the visitor stands right by her until they turn to go, and heading for the
      // umbrella then wedged her against them (the beach's unstick hop, #631 C6).
      return entities.some((e) => e.visit && e.visit.state !== "leaving");
    }
    function updateOuting(t, env, dogInfo, wet, storm) {
      if (outingAsk && (!wet || t - outingAsk.at > ASK_MS)) outingAsk = null; // dry: she just does it
      if (!storm && !outing.open && outing.restUntil !== Infinity) outing.storm = false; // a new storm sends her running in
      if (outing.open) {
        // A storm that starts while she is out cuts the outing once to the storm's times: it ends as a storm's
        // outing does (the visit under way to its end, then a trot back), never a run back at once (#631).
        if (storm && !outing.storm) {
          outing.storm = true;
          if (outing.reason === "state") outing.until = Math.min(outing.until, outing.since + drawMs(STORM_OUTING_MS));
          outing.max = Math.min(outing.max, STORM_OUTING_MAX_MS);
        }
        const done = !visitUnderWay() && t >= outingEnd() && !(visits.length && t - outing.since < outing.max);
        if (!wet || done) {
          outing.open = false;
          outing.closedAt = t;
          outing.restUntil = wet ? Infinity : 0; // back in the shade, the rest starts
        }
      } else if (outing.restUntil === Infinity) {
        const at = FM.beach.UMBRELLA;
        const pole = at && FM.space.toGround(at[0], at[1]);
        const me = FM.space.toGround(dogInfo.x, dogInfo.y);
        const back = !pole || (Math.hypot(me.X - pole.X, me.Z - pole.Z) < FM.space.FOOTPRINT.umbrellaShade && (dogInfo.speed || 0) < 5);
        if (back || !wet || t - outing.closedAt > BACK_MAX_MS) outing.restUntil = wet ? t + REST_MS : 0;
      }
      if (outingAsk && !outing.open && t >= outing.restUntil) {
        openOuting(t, "state", outingAsk.state, storm);
        outingAsk = null;
      }
    }

    // What the beach groups need from the rest of the beach: the scene's date (FM.clock, so the dev center's forced
    // hour applies) and weather, whether a visit, the whole audience or a friend is with her (busy), who is next to
    // her, and the way to leave free (visitors, #656): the viewers on their way to her, where the next in the line comes
    // in, the audience's spot and the owner of a friend asked for while they arrive; visiting until the visit is over.
    // A visit never waits on them (update, as before).
    function familyContext(t, env, dogInfo) {
      const near = [];
      const visitors = [];
      for (const e of entities) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        if (e.visit && e.visit.state !== "leaving") visitors.push({ x: e.x, y: e.y });
        if (dogInfo && Number.isFinite(dogInfo.x) && ground(e, dogInfo) < 2.5) near.push({ x: e.x, y: e.y });
      }
      const busy = Boolean(crowd || friend || group || visitors.length || visits.length);
      const first = visits[0];
      if (crowd || (first && first.kind === "crowd_greet")) visitors.push({ x: crowdSpot()[0], y: crowdSpot()[1] });
      if (first && first.kind !== "crowd_greet") {
        const { dir, lane } = visitEntry(first, t, env, dogInfo);
        visitors.push({ x: outside(dir), y: lane, coming: true });
      }
      if (friend && !friend.ofTurn && friend.phase === "arriving") visitors.push({ x: friend.owner.x, y: friend.owner.y });
      return {
        date: FM.clock && FM.clock.now ? FM.clock.now() : null,
        weather: weatherOf(env),
        busy,
        near,
        visitors,
        visiting: visited(),
      };
    }

    function update(dt, t, env, dogInfo) {
      if (pending.length) runTriggers(t, env, dogInfo);
      const wet = raining(weatherOf(env));
      const storm = wet && stormy(weatherOf(env));
      rainy = wet;
      updateOuting(t, env, dogInfo, wet, storm);
      // A visit comes on a dry day; in the rain or a storm it opens an outing (or follows the one under way) (#618, #631).
      if (visits.length && !entities.some((e) => e.visit) && !crowd && !friend && (!wet || canGoOut(t))) {
        if (wet && !outing.open) openOuting(t, "visit", null, storm);
        spawnVisit(visits.shift(), t, env, dogInfo);
      }
      // In the rain a friend plays only while the outing lasts: a voted one its time, one from a visit up to the cap.
      if (wet && friend && (!outing.open || (friend.byState && t >= outing.until) || t - outing.since >= outing.max)) friend.leaveEarly = true;
      // Someone waiting for a visit: the friend wraps up after a minute of play.
      if (friend && visits.length && t - friend.startedAt > 60000) friend.leaveEarly = true;
      if (friend) {
        // Another loose dog on the beach: the friend waits on its leash (one loose dog at a time) and that dog
        // hurries on. Held in place WEDGED_MS on its way (by the friend's own group, say), it is waited for no more.
        const others = entities.filter((e) => e.kind === "dog" && !e.leashed && !e.friendSession);
        for (const e of others) hurryOff(e, t);
        friend.otherLoose = others.some((e) => t - e.hurry.t < WEDGED_MS);
        friend.update(dt, t, env, dogInfo);
        if (friend.done) {
          report({ kind: "friend", phase: "gone", name: friend.name });
          friend = null;
        }
      }
      // "playing_with_friend": a friend comes right away and they keep playing while the state holds.
      if (env.estelita === "playing_with_friend" && !friend && !entities.some((e) => e.visit) && !crowd && (!wet || (outing.open && t < outingEnd()))) {
        spawnFriend({ friend: { plan: [] } }, t, env, dogInfo);
        friend.byState = true;
      }
      if (friend) friend.holding = env.estelita === "playing_with_friend";
      // The pause to the next friend who comes on their own; once it is over, one may come (allowedKinds).
      const minutes = friendMinutes(env);
      if (next.friend === undefined || (!minutes && !friend)) next.friend = t + (minutes ? (minutes[0] + rnd() * (minutes[1] - minutes[0])) * 60000 : 600000);
      if (group) updateGroup(t, dogInfo);
      if (crowd) updateCrowd(t, dogInfo);
      ballT = t;
      if (ball) updateBall(dt, t, dogInfo);
      // The turn draws from a stream of its own, so the beach's other chances do not move with it (#655).
      if (!turn && FM.beachTurn) {
        const half = () => Math.floor(rnd() * 65536);
        turn = FM.beachTurn.create({ random: streamOf(half() * 65536 + half()) });
      }
      if (turn) takeTurn(t, env, dogInfo);
      for (const kind of ["gulls", "sanderlings"]) {
        if (next[kind] === undefined) {
          // First arrivals come soon, but not all at once.
          next[kind] = t + (kind === "gulls" ? 12000 : 20000) * (0.5 + rnd());
          continue;
        }
        if (t < next[kind]) continue;
        schedule(kind, t, env);
        // The busiest density adds a flock.
        if (!RATES[env.period][kind] || density <= 0 || count(kind) >= CAPS[kind] + (density > 1.5 ? 1 : 0)) continue;
        spawnBirds(kind, t, env, dogInfo);
      }

      updatePier(dt, t, env);
      if (families) families.update(dt, t, env, dogInfo, familyContext(t, env, dogInfo));
      // The walkers waiting out of frame (#654): the first comes in once there is a free way and no visit has the
      // beach (#656), and whoever waited LANE_WAIT_MS gives up without coming in.
      while (laneWait.length && t - laneWait[0].since > LANE_WAIT_MS) laneWait.shift();
      if (laneWait.length && !noWay() && !visited()) {
        const { id, kind } = laneWait.shift();
        spawnWalker(kind, t, env, dogInfo, id);
      }
      frameBodies = obstacles();
      herCrowd = crowdOf(dogInfo);
      herSoon = crowdOf(dogInfo, FM.bodySpace.CROWD_M + CROWD_SOON_M);
      campWay = families && families.groups.length ? families.freeLane() : null;
      lastDog = dogInfo;
      lastEnv = env;

      for (const e of entities) {
        if (e.kind === "person") updatePerson(e, dt, t, env, dogInfo);
        else if (e.kind === "dog") updateDog(e, dt, t, env, dogInfo);
        else updateBirds(e, dt, t, env, dogInfo);
      }
      for (let i = entities.length - 1; i >= 0; i--) if (entities[i].gone) entities.splice(i, 1);
      const pushed = unpile(dt, env);
      if (dogInfo.nudge) separate(dogInfo, dt, pushed);
      if (friend) friend.settleBall(t, env, dogInfo); // the friends' fetch ball, once everyone has moved
      watchdog(t, env, dogInfo);
    }

    // ---- the watchdog ---------------------------------------------------------------------------------

    let stuck = 0; // how many the watchdog has freed since the page loaded
    // The resets since the scene's last report, the latest FREED_MAX: { who, band } each, a kind of body and a
    // coarse band of the frame where it stood (#391). Never a name, a position or anything from the chat.
    let resets = [];
    let herStill = null; // where and since when Estelita has stood, on her way somewhere

    // Still within STUCK_PX of where it stood (anchor, kept on `holder`) while it moves, for STUCK_MS: stuck. A
    // pause shorter than PAUSE_MS (a play bow) does not start the time over; a longer one does.
    function stands(holder, key, x, y, moves, t) {
      const a = holder[key];
      if (!a || Math.hypot(x - a.x, y - a.y) > STUCK_PX) {
        holder[key] = { x, y, t, paused: moves ? null : t };
        return false;
      }
      if (!moves) {
        // Paused, its place is where it pauses (keeping the time): moving on from there, it counts from there.
        if (a.paused === null) a.paused = t;
        a.x = x;
        a.y = y;
        return false;
      }
      if (a.paused !== null && t - a.paused >= PAUSE_MS) a.t = t;
      a.paused = null;
      return t - a.t >= STUCK_MS;
    }

    // A free spot on dry sand near (x, y) for a footprint of radius r (meters): inside the screen by EDGE_PX,
    // between the dry line and LANE_BOTTOM, clear of everyone (but those in skip), the piles and the umbrella's
    // shade. Rings outward from where it stands, a step away at least; null when there is none.
    function freeSpot(x, y, r, env, skip, dogInfo) {
      const top = Math.min(dryLine(env) + 6, LANE_BOTTOM);
      const from = FM.space.toGround(clamp(x, EDGE_PX, W - EDGE_PX), clamp(y, top, LANE_BOTTOM));
      const taken = [];
      for (const e of entities) {
        if ((e.kind === "person" || e.kind === "dog") && !skip.includes(e)) taken.push({ g: FM.space.toGround(e.x, e.y), r: radius(e) + 0.15 });
      }
      if (!skip.includes("estelita")) taken.push({ g: FM.space.toGround(dogInfo.x, dogInfo.y), r: (dogInfo.r || FM.space.FOOTPRINT.estelita) + 0.15 });
      if (FM.pier && FM.pier.near) for (const p of FM.pier.near()) taken.push({ g: FM.space.toGround(p.x, p.y), r: p.r + STATIC_GAP + 0.1 });
      if (FM.beach.UMBRELLA) taken.push({ g: FM.space.toGround(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]), r: FM.space.FOOTPRINT.umbrellaShade });
      for (let ring = 1; ring <= 16; ring++) {
        const n = 6 * ring;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const [sx, sy] = FM.space.fromGround(from.X + Math.cos(a) * ring * 0.4, Math.max(1, from.Z + Math.sin(a) * ring * 0.4));
          if (sx < EDGE_PX || sx > W - EDGE_PX || sy < top || sy > LANE_BOTTOM) continue;
          const g = FM.space.toGround(sx, sy);
          if (taken.every((o) => Math.hypot(g.X - o.g.X, g.Z - o.g.Z) >= o.r + r)) return [sx, sy];
        }
      }
      return null;
    }

    // A walker (and its dog on the leash) or a dog put down at a free spot: the holds it carried are dropped,
    // and it walks on from there.
    function putAt(e, spot) {
      e.x = spot[0];
      e.y = spot[1];
      e.lane = spot[1];
      for (const k of ["blockedSince", "blockedAt", "creep", "detour", "swerve", "upHeldSince", "heldBy", "heldWhat", "herSince", "slowK", "slowBy"]) e[k] = null;
      e.avoidY = undefined;
      e.climb = false;
      e.squeezeUntil = 0;
      e.squeezeHer = 0;
      e.stuckAt = null;
    }

    // Anyone stuck is freed; each one is reported as a count and a kind of body, never a name.
    function watchdog(t, env, dogInfo) {
      for (const e of entities) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        const playing = e.kind === "dog" && e.friendSession && !e.leashed;
        const moves = (playing ? (e.goalFar || 0) > 0.25 : (e.want || 0) > 0) && e.x > -40 && e.x < W + 40; // on screen, or a step off it
        if (!stands(e, "stuckAt", e.x, e.y, moves, t)) continue;
        const lead = e.leashed && e.owner ? e.owner : e;
        const pet = lead.kind === "person" ? dogOf(lead) : null;
        const spot = freeSpot(lead.x, lead.y, radius(lead), env, [lead, pet], dogInfo);
        if (!spot) continue;
        const from = lead.x; // where it stood (the one moved), for the report
        putAt(lead, spot);
        if (pet) {
          // Its dog a step ahead of it, at the nearest free spot there.
          const near = freeSpot(lead.x + lead.dir * units(0.9) * scaleAt(lead.y), lead.y + 4, radius(pet), env, [pet, lead], dogInfo);
          putAt(pet, near && ropeOf({ x: near[0], y: near[1] }, lead) < LEASH_M - 0.2 ? near : [lead.x, Math.min(lead.y + 2, LANE_BOTTOM)]);
        }
        if (playing && friend) friend.unstick(t);
        freed(playing ? "friend" : lead.kind, from);
      }
      // Estelita, on her way to where the beach sends her (a friend's game, a visit, the ball).
      const it = interest(dogInfo.x, dogInfo.y);
      const going = Boolean(it && it.kind === "visit" && it.spot && it.id !== "crowd") && ground(dogInfo, { x: it.spot[0], y: it.spot[1] }) > GOING_M;
      const holder = { stuckAt: herStill };
      const hers = stands(holder, "stuckAt", dogInfo.x, dogInfo.y, going, t);
      herStill = holder.stuckAt;
      if (!hers || !dogInfo.nudge) return;
      const spot = freeSpot(dogInfo.x, dogInfo.y, dogInfo.r || FM.space.FOOTPRINT.estelita, env, ["estelita"], dogInfo);
      if (!spot) return;
      const from = dogInfo.x;
      dogInfo.nudge(spot[0] - dogInfo.x, spot[1] - dogInfo.y);
      herStill = null;
      if (friend) friend.unstick(t); // the game rests a while: she lies down by her friend
      freed("estelita", from);
    }

    function freed(who, x) {
      stuck++;
      resets.push({ who, band: bandOf(x) });
      if (resets.length > FREED_MAX) resets = resets.slice(-FREED_MAX);
      report({ kind: "stuck", who });
    }

    // The shortest way from facing one way to facing another.
    function off(from, to) {
      return Math.atan2(Math.sin(to - from), Math.cos(to - from));
    }

    // Turn a heading toward a target at a limited rate; returns the turning rate used. Standing (#703), it turns only as
    // far as the feet on the sand allow before one of them steps (room), and once facing the target it stays while the
    // target is within a look (FM.estelita.turnOnce), unless it has to be exact.
    function steer(e, target, rate, dt, { exact = false } = {}) {
      const standing = e.vx < STANDING;
      if (!standing) e.faced = false;
      const err = standing ? FM.estelita.turnOnce(e, off(e.heading, target), exact) : off(e.heading, target);
      const most = Math.min(rate * dt, (e.rig || e.human).room(err));
      const step = clamp(err * Math.min(1, dt * 8), -most, most);
      e.heading += step;
      return step / dt;
    }

    // Standing, with their way well off where they face: they turn to it first, on the spot, and then walk (#703).
    const turnsFirst = (e, way) => e.vx < STANDING && Math.abs(off(e.heading, way)) > FM.estelita.START_TURN;

    // Where a person's legs are, as their figure asks it (FM.human step).
    const legsAt = (p) => ({ heading: p.heading, x: p.x, y: p.y, s: scaleAt(p.y), crouch: p.crouch || 0, busy: p.throwK > 0 });

    // Each walker's own ways (#554), from a stream of its own seeded by its id, so the beach's seeded luck never
    // moves: its turning rate (rad/s; people 2.4, dogs 3.2, a jogger a little slower, up to a tenth less), how far
    // ahead it looks (seconds of closing; joggers further), an extra margin of look-ahead (m) and whether it greets
    // Estelita in passing.
    function traits(e) {
      if (e.traits) return e.traits;
      let x = (Math.imul(e.id || 0, 2246822519) ^ 0x5bd1e995) >>> 0;
      const r = () => {
        x = (x + 0x6d2b79f5) >>> 0;
        let z = x;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
      };
      const jog = e.style === "jog";
      e.traits = {
        turn: (e.kind === "dog" ? 3.2 : 2.4) * (jog ? 0.92 : 1) * (0.9 + 0.1 * r()),
        lookAhead: jog ? 3.5 + r() : 2.5 + r(),
        margin: 0.3 * r(),
        greets: r() < 0.25,
      };
      e.turnRate = e.traits.turn;
      return e.traits;
    }

    // The way a passer-by faces to reach row y (screen) from where it stands: its way along the beach, turned toward
    // the row (aiming SWERVE_LOOK_M ahead) at most SWERVE_MAX_RAD (#554).
    function wayTo(e, y) {
      const travel = e.dir === 1 ? 0 : Math.PI;
      if (y === undefined || y === null || !Number.isFinite(y)) return travel;
      const dz = FM.space.toGround(e.x, y).Z - FM.space.toGround(e.x, e.y).Z; // seaward > 0
      const a = clamp(Math.atan2(-dz, SWERVE_LOOK_M), -SWERVE_MAX_RAD, SWERVE_MAX_RAD); // toward the camera > 0
      return e.dir === 1 ? a : Math.PI - a;
    }

    // How much a walker facing heading walks on its way travel (0..1): fully within a swerve's turn of it
    // (SWERVE_MAX_RAD), not at all turned away; turning back on the spot it walks once facing its way again.
    function facingWay(heading, travel) {
      const off = Math.abs(Math.atan2(Math.sin(heading - travel), Math.cos(heading - travel)));
      return clamp((Math.cos(Math.max(0, off - SWERVE_MAX_RAD)) - 0.6) / 0.4, 0, 1);
    }

    // Gestures draw from their own little stream (by person, time and count), so acting out a greeting never
    // shifts the beach's seeded luck (who comes next, where they walk).
    function gestureRandom(p, t) {
      let x = (Math.imul(p.id, 2654435761) ^ Math.imul(Math.floor(t), 40503) ^ Math.imul((p.gestureCount = (p.gestureCount || 0) + 1), 97)) >>> 0;
      return () => {
        x = (x + 0x6d2b79f5) >>> 0;
        let z = x;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
      };
    }

    // A greeting acted out as short gestures (FM.human.greeting): key names what they greet for right now (null
    // when they are not greeting). A new key starts a new gesture (after the one still going, if any); with again,
    // a long wait brings another one after a 4–8 s pause, never a continuous waving. Returns the arm's wave target
    // (0 for a nod, which only moves the head).
    function greetWave(p, t, key, again) {
      const now = t / 1000;
      let stream = null;
      const rnd = () => (stream = stream || gestureRandom(p, t))();
      if (key !== (p.greetKey || null)) {
        p.greetKey = key;
        p.regreetAt = null;
        if (key) {
          const g = p.gesture;
          p.gesture = FM.human.greeting(rnd, g ? Math.max(now, g.start + g.duration + 0.4) : now);
        }
      }
      if (p.gesture && now >= p.gesture.start + p.gesture.duration) {
        p.lastGesture = p.gesture; // the arm still coming down keeps its own swing
        p.gesture = null;
        if (key && again) p.regreetAt = now + 4 + rnd() * 4;
      }
      if (key && again && !p.gesture && p.regreetAt !== null && p.regreetAt !== undefined && now >= p.regreetAt) {
        p.gesture = FM.human.greeting(rnd, now);
        p.regreetAt = null;
      }
      return key && p.gesture && p.gesture.kind !== "nod" ? FM.human.gestureAt(p.gesture, now).amount : 0;
    }

    // Ground distance (in units) from a ground point to where e stands now.
    function covered(from, e) {
      const g = FM.space.toGround(e.x, e.y);
      return Math.hypot(g.X - from.X, g.Z - from.Z) / FM.estelita.UNIT_M;
    }

    // The swash at e's feet: the dry line rising past its row (it would push them), or e more than STEP_UP_M
    // seaward of the dry row in ground depth. Either way they walk up the beach (walkHeading), never slide.
    function swashAt(e, env) {
      const dry = dryLine(env);
      const rising = e.dryWas !== undefined && dry > e.dryWas + 1e-9;
      e.dryWas = dry;
      const row = Math.min(dry + 6, LANE_BOTTOM);
      return (rising && e.y < dry + 4) || FM.space.toGround(e.x, e.y).Z - FM.space.toGround(e.x, row).Z > STEP_UP_M;
    }

    // The way up the beach for a walker going dir: their way, turned toward the camera.
    function upHeading(dir) {
      return dir === 1 ? STEP_UP_RAD : Math.PI - STEP_UP_RAD;
    }

    // One step of a walk along e's heading at speed (units/s), within the lane and the leash (other: the
    // other end of the rope, or null). Returns the ground covered, in units.
    // Only while facing within STEP_UP_RAD of its way: turning further (back the other way) it stops and turns.
    // depthFree: the rope bounds the step along the beach only (a dog on the leash: its person steps toward its row,
    // separate).
    function walkHeading(e, other, speed, dt, depthFree) {
      const from = FM.space.toGround(e.x, e.y);
      const ahead = clamp((Math.cos(e.heading - (e.dir === 1 ? 0 : Math.PI)) - 0.5) / (Math.cos(STEP_UP_RAD) - 0.5), 0, 1);
      const d = speed * ahead * ahead * FM.estelita.UNIT_M * dt;
      const Z = Math.max(FM.space.toGround(0, LANE_BOTTOM).Z, from.Z - Math.sin(e.heading) * d);
      const X = from.X + Math.cos(e.heading) * d;
      e.x = leashX(e, other, FM.space.fromGround(X, from.Z)[0]);
      const y = FM.space.fromGround(X, Z)[1];
      setRow(e, depthFree ? y : leashRow(e, other, y));
      return covered(from, e);
    }

    // A person stepping up the beach away from the swash (and turning back to their way): they walk where they
    // face, at least a walking pace and at most a quick step, the legs fed the ground actually covered.
    function climbPerson(p, dt, env, k) {
      const pace = clamp(Math.max(p.vx, units(WALK_MS[0])), 0, units(QUICK_STEP_MS)) * k * clamp(1 - 2 * p.sit, 0, 1);
      const done = walkHeading(p, dogOf(p), pace, dt);
      p.vx = done / dt;
      p.human.step(dt, p.vx, p.style, legsAt(p));
    }

    function updatePerson(p, dt, t, env, dogInfo) {
      const s = scaleAt(p.y);
      let speed = p.visit ? updateVisit(p, dt, t, env, dogInfo) : p.friendSession ? p.friendSession.updateOwner(p, dt, t, env, dogInfo) : p.speed;
      // A hand going down to the fetch ball (pickFor) comes back up with it gently, never in one frame.
      if (!p.pick) p.pickAdj = p.reachingFor = null;
      if (p.pick) p.pickAt = p.pick;
      p.pickK = lerp(p.pickK || 0, p.pick ? 1 : 0, 1 - Math.exp(-dt * 5));
      const g = p.greet;
      const dogThere = g && Math.hypot(dogInfo.x - greetSpot(p)[0], (dogInfo.y - greetSpot(p)[1]) * 2) < 28;
      if (g) {
        const gap = (dogInfo.x - p.x) * p.dir;
        if (g.state === "walking" && gap > 0 && gap < g.stopGap + 160 && !dogInfo.asleep) g.state = "slowing";
        if (g.state === "slowing") {
          speed = p.speed * clamp((gap - g.stopGap) / 90, 0.25, 1);
          // Not under the umbrella: then they just say hi in passing and walk on.
          if (gap <= g.stopGap + 2 && underShade(p)) g.state = "done";
          else if (gap <= g.stopGap + 2) {
            g.state = "waiting";
            g.since = t;
            lastGreet = t;
            report({ kind: "greet", phase: "waiting" });
          }
        }
        if (g.state === "waiting" || g.state === "petting" || g.state === "bye") speed = 0;
        if (g.state === "waiting") {
          p.face = Math.atan2((dogInfo.y - p.y) / FM.estelita.K, dogInfo.x - p.x);
          if (dogThere && dogInfo.still === "sit") {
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
        const key = g.state === "waiting" && !dogThere ? "waiting" : g.state === "bye" ? "bye" : null;
        p.wave = lerp(p.wave, greetWave(p, t, key, key === "waiting"), 1 - Math.exp(-dt * 5));
        p.crouch = lerp(p.crouch, crouchGate(p, g.state === "petting" ? crouchFor(p) : 0), 1 - Math.exp(-dt * 3));
        if (g.state === "petting") p.pet += dt * 1.3;
      }
      // A hand on her: only when crouched to pet her (or holding out a treat) and she is within reach.
      const petting = (p.visit && p.visit.state === "with" && p.visit.kind !== "treat") || (g && g.state === "petting");
      p.touch = (petting && p.crouch > 0.3) || p.offer > 0.5 ? touchFor(p) : null;
      // Is Estelita close and awake? (A seated person may wave at her.)
      const gp = FM.space.toGround(p.x, p.y);
      const gd = FM.space.toGround(dogInfo.x, dogInfo.y);
      p.dogNear = !dogInfo.asleep && Math.hypot(gp.X - gd.X, gp.Z - gd.Z) < 4;
      notice(p, dt, t, dogInfo, Math.hypot(gp.X - gd.X, gp.Z - gd.Z));
      // Chair: stop, sit a while with the mate, go on.
      if (p.sitAt !== null && Math.abs(p.x - p.sitAt) < 6 && !p.sitUntil) {
        if (underShade(p)) p.sitAt += p.dir * 40; // not under the umbrella: a little further on
        else {
          p.sitUntil = t + 40000 + rnd() * 50000;
          if (p.prop === "chair") p.chair = { settleAt: null, standAt: null }; // set up once they stand still (#309)
        }
      }
      const seated = Boolean(p.sitUntil) && t < p.sitUntil;
      // The beach chair (#309): set on the sand once they stand still and opened before they sit; on leaving,
      // they stand up, fold it and pick it up before they walk on with it. Someone placed already seated (no
      // chair record) has it open.
      if (p.prop === "chair" && !p.chair && p.sit > 0.5) p.chair = { settleAt: -Infinity, standAt: null };
      if (p.chair && p.chair.settleAt === null && p.vx === 0) p.chair.settleAt = t;
      let chair = p.prop === "chair" ? FM.human.chairPose(p.chair, t) : null;
      if (seated) speed = 0;
      p.sit = lerp(p.sit, seated && (!chair || chair.canSit) ? 1 : 0, 1 - Math.exp(-dt * 1.5));
      if (p.sitUntil && !seated && p.chair) {
        if (p.chair.standAt === null && chair.state === "open" && p.sit < 0.05) p.chair.standAt = t;
        chair = FM.human.chairPose(p.chair, t);
        if (p.chair.standAt !== null && chair.canWalk) p.chair = null; // back in the hand: off they go
        else speed = 0;
      }
      if (p.sitUntil && !seated && !p.chair) p.sitAt = null;

      p.want = speed; // a walker while above 0
      const withHer = (g && g.state !== "done") || (p.visit && p.visit.state !== "leaving") || (p.friendSession && p.friendState !== "leaving");
      let k = 1;
      if (speed > 0) {
        k = giveWay(p, dt, t, env, dogInfo, withHer);
        // Visits and a friend's owner on their way in never turn back: held, they wait for her where they are.
        p.free = (!p.visit || p.visit.state === "leaving") && !p.friendSession;
        // No free way past the beach groups and one of them still ahead (#654): a free walker turns back and leaves.
        // Once only: between two groups, it never turns to and fro.
        if (p.free && !p.wayTurned && !(t - p.turnedAt < GIVE_UP_MS) && groupAhead(p) && noWay()) {
          p.wayTurned = true;
          turnBack(p, t);
        }
        speed = holdOn(p, k, t, env, p.free) ? 0 : speed * k;
        if (!p.free && t - (p.blockedSince ?? t) > GIVE_UP_MS && p.x > 80 && p.x < W - 80 && !underShade(p)) {
          if (p.visit && p.visit.state === "walking") {
            Object.assign(p.visit, { state: "waiting", since: t });
            if (!p.visit.group) report({ kind: "visit", visit: p.visit.kind, name: p.visit.name, phase: "waiting" });
          } else if (p.friendState === "walking") p.friendState = "standing";
        }
      } else p.blockedSince = p.creep = null;
      // One heading drives the whole body. To face the dog (or turn back to their way) they turn on the spot in steps
      // (#703, FM.human footSteps), and they only walk once they face where they go: never sideways or backwards. A
      // way to walk, a throw, a ball to pick up and a crouch need the very facing; anything else within a look leaves the
      // feet where they are.
      const travel = p.dir === 1 ? 0 : Math.PI;
      // A passer-by walks to the row it keeps (a lane round someone, its own lane): it faces a little toward it
      // (#554). A visit or a friend's owner walks to their spot by her as before.
      const passer = !p.visit && !p.friendSession;
      const rowGoal = clamp(p.avoidY !== undefined ? p.avoidY : p.lane, dryLine(env) + 4, LANE_BOTTOM);
      const way = passer ? wayTo(p, rowGoal) : travel;
      const goal = p.face !== null ? p.face : way;
      // The swash at their feet: they walk up the beach, diagonally on their way, and turn back to it once dry.
      if (swashAt(p, env)) {
        p.climb = true;
        if (p.sitUntil > t) p.sitUntil = t; // in a chair: they get up first (climbPerson waits for it)
      }
      const up = p.climb && p.y < Math.min(dryLine(env) + 6, LANE_BOTTOM);
      steer(p, up ? upHeading(p.dir) : goal, passer ? traits(p).turn : 2.4, dt, { exact: up || p.want > 0 || Boolean(p.throwPlan || p.pick || (p.crouchWant && p.crouch < 0.05)) });
      if (p.climb) {
        // A beach chair still on the sand is folded and picked up first: it never slides along with them (#309).
        const chairDown = p.chair && !FM.human.chairPose(p.chair, t).canWalk;
        // Held by someone ahead (giveWay's k, which a stop leaves at 0 with speed 0), they climb no faster: at a
        // full step they walked into another's dog (#554).
        climbPerson(p, dt, env, chairDown ? 0 : speed > 0 || p.want > 0 ? k : 1);
        if (!up && Math.cos(p.heading - goal) > 0.995) {
          p.climb = false;
          p.lane = clamp(p.y, dryLine(env) + 6, LANE_BOTTOM);
        }
        if ((p.dir === 1 && p.x > W + 90) || (p.dir === -1 && p.x < -90)) p.gone = true;
        return;
      }
      const aligned = passer ? facingWay(p.heading, travel) : clamp((Math.cos(p.heading - travel) - 0.6) / 0.4, 0, 1); // walks only once facing its way
      speed *= turnsFirst(p, goal) ? 0 : aligned * aligned;
      const dog = dogOf(p);
      speed = leashed(p, dog, speed, dt * s);
      p.vx = lerp(p.vx, speed, 1 - Math.exp(-dt * 3));
      if (speed === 0 && p.vx < 8) p.vx = 0; // come to a full stop
      const from = FM.space.toGround(p.x, p.y);
      if (passer) {
        const at = { x: p.x, y: p.y };
        walkHeading(p, dog, p.vx * aligned * aligned, dt); // only ever where the body faces
        if (intoSpace(p, at)) Object.assign(p, at, { vx: 0 });
      } else p.x = leashX(p, dog, p.x + p.dir * p.vx * aligned * aligned * dt * s);
      p.lane += Math.sin(t / 4000 + p.drift) * dt * 2 * clamp(p.vx / p.speed, 0, 1); // wanders only while walking
      if (dog && ropeOf(p, dog) > LEASH_M - 0.2) p.lane = lerp(p.lane, dog.y - 8, 1 - Math.exp(-dt * 2)); // taut: toward the dog's row
      p.lane = clamp(p.lane, dryLine(env) + 6, LANE_BOTTOM);
      // Their row comes from where they walk and whom they step around, never from where the foam is (the rising
      // swash is walked away from, above). A passer-by walks there (above); nearly stopped it steps aside on the
      // spot, never in a jump (rowStep). A friend's owner, who does not swerve, keeps up with the friends' play.
      const eased = lerp(p.y, p.avoidY !== undefined ? p.avoidY : p.lane, 1 - Math.exp(-dt * 1.6));
      const sidestep = !passer || p.vx < SIDESTEP_K * p.speed;
      let row = !sidestep ? p.y : p.friendSession ? eased : rowStep(p.y, eased, dt);
      if (passer && sidestep && row !== p.y && stepsInto(p, row)) row = p.y;
      setRow(p, leashRow(p, dog, clamp(row, dryLine(env) + 4, LANE_BOTTOM)));
      // The legs keep pace with the ground covered, small corrections in depth included.
      p.human.step(dt, Math.max(p.vx, covered(from, p) / dt), p.style, legsAt(p));
      if ((p.dir === 1 && p.x > W + 90) || (p.dir === -1 && p.x < -90)) p.gone = true;
    }

    // A passer-by notices her (#554): within NOTICE_M of her awake, their head turns to her (lookTurn, never more
    // than LOOK_MAX off their body), and back once past; some (their own trait) give her a short wave or a nod as
    // they pass. A visit, a greeting or a friend's owner has its own ways with her.
    function notice(p, dt, t, dogInfo, dist) {
      const passer = !p.visit && !p.friendSession && !(p.greet && p.greet.state !== "done") && !(p.sit > 0.5);
      const near = passer && !dogInfo.asleep && dist < NOTICE_M && Number.isFinite(dogInfo.x);
      let to = 0;
      if (near) {
        const toHer = Math.atan2((dogInfo.y - p.y) / FM.estelita.K, dogInfo.x - p.x);
        to = clamp(off(p.heading, toHer), -LOOK_MAX, LOOK_MAX);
      } else if (!passer && p.face !== null && !(p.sit > 0.5)) {
        // Whom they face: the head first, and the head alone when that is enough (#703).
        to = clamp(off(p.heading, p.face), -LOOK_MAX, LOOK_MAX);
      }
      p.lookTurn = lerp(p.lookTurn || 0, to, 1 - Math.exp(-dt * 4));
      if (!passer) return;
      // The wave once per pass, as a greeting's short gesture (greetWave: its own little stream).
      const key = near && traits(p).greets && (!p.waved || p.gesture) ? "pass" : null;
      const wave = greetWave(p, t, key, false);
      if (p.gesture) p.waved = true;
      p.wave = lerp(p.wave || 0, wave, 1 - Math.exp(-dt * 5));
    }

    // The nearest walker passing by her (a person or a loose dog that wants to walk, not one coming to her), within
    // NOTICE_M on the ground and not yet a step past her: { x, y, id, dir } on screen, or null. Her head turns to it,
    // and walking she pauses a moment for one coming straight at her.
    function nearestPasser(x, y) {
      // With a friend, a visit or a group on the beach she has someone of her own: they come first.
      if (friend || group || crowd || entities.some((e) => e.visit)) return null;
      const at = FM.space.toGround(x, y);
      let best = null;
      let bestD = NOTICE_M;
      for (const e of entities) {
        if ((e.kind !== "person" && !(e.kind === "dog" && !e.leashed && !e.friendSession)) || !((e.want || 0) > 0)) continue;
        if (e.visit || e.friendSession || (e.greet && e.greet.state !== "done")) continue;
        const g = FM.space.toGround(e.x, e.y);
        const d = Math.hypot(g.X - at.X, g.Z - at.Z);
        if (d < bestD && (at.X - g.X) * e.dir > -1) {
          best = { x: e.x, y: e.y, id: e.id, dir: e.dir };
          bestD = d;
        }
      }
      return best;
    }

    // ---- visits ---------------------------------------------------------------------------------------

    // A visit, step by step. Returns the walking speed (0 while they are with her).
    function updateVisit(p, dt, t, env, dogInfo) {
      const v = p.visit;
      if (v.group) return updateMember(p, dt, t, env, dogInfo);
      const go = (state) => {
        v.state = state;
        v.since = t;
        report({ kind: "visit", visit: v.kind, name: v.name, phase: state });
      };
      const me = FM.space.toGround(p.x, p.y);
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      const spot = greetSpot(p);
      const there = Math.hypot(dogInfo.x - spot[0], (dogInfo.y - spot[1]) * 2) < 30 && dogInfo.speed < 40;
      const elapsed = t - v.since;
      let speed = 0;
      let wave = 0;
      let crouch = 0;
      let offer = 0;

      if (v.state === "walking") {
        // Toward her on her row; stop a couple of meters short, on screen.
        speed = p.speed;
        p.lane = lerp(p.lane, clamp(dogInfo.y - 4, dryLine(env) + 6, LANE_BOTTOM), 1 - Math.exp(-dt));
        const ahead = (her.X - me.X) * p.dir;
        const onScreen = p.x > 70 && p.x < W - 70;
        // Never into the piles' corner (#609): they wait for her where it begins, she comes to them.
        const corner = onScreen && ahead < 3.5 && !byPiles(me) && byPiles(FM.space.toGround(p.x + p.dir * units(0.3) * scaleAt(p.y), p.y));
        if (onScreen && (ahead < 1.9 || corner) && !underShade(p)) go("waiting");
        else if (ahead < 3.5) speed *= clamp((ahead - 1.9) / 1.6, 0.3, 1);
      }
      if (v.state !== "walking" && v.state !== "leaving" && v.state !== "collect") p.face = Math.atan2((dogInfo.y - p.y) / FM.estelita.K, dogInfo.x - p.x);
      p.pick = null;

      if (v.state === "waiting") {
        wave = v.kind === "greet" || v.kind === "play" ? 1 : 0.4;
        // They crouch once she has settled in front of them (sitting, or lying down for a belly rub), not while she
        // is still coming in standing, nose first.
        const settled = v.kind === "play" || v.kind === "treat" || dogInfo.still === (v.kind === "pet" ? "down" : "sit");
        if (there && settled) go(v.kind === "play" ? "throw" : "with");
        else if (elapsed > 25000) go("bye");
      } else if (v.state === "with") {
        crouch = crouchFor(p);
        if (v.kind !== "treat") p.pet += dt * (v.kind === "pet" ? 2.2 : 1.3);
        if (v.kind === "treat") {
          // Hand out low until she sits, then the treat is hers.
          if (!v.given && dogInfo.still === "sit" && elapsed > 1500) {
            v.given = t;
            report({ kind: "visit", visit: v.kind, name: v.name, phase: "treat_given" });
          }
          offer = v.given ? Math.max(0, 1 - (t - v.given) / 600) : 1;
          if ((v.given && t - v.given > 3500) || elapsed > 14000) go("bye");
        } else if (elapsed > (v.kind === "pet" ? 9000 : v.kind === "play" ? 3500 : 7000)) go("bye");
      } else if (v.state === "throw") {
        // Throw past her, along the beach, with the whole body (#553): the landing spot and the plan first (the
        // style from its distance, the person's own timing); then they aim (back on their feet and turned to the
        // spot), then the swing, the ball leaving the hand at the plan's release with the hand's movement.
        if (!v.plan) {
          v.target = throwTarget(p, env, dogInfo);
          v.plan = FM.human.throwPlan(gestureRandom(p, t), { distM: Math.hypot(v.target.X - me.X, v.target.Z - me.Z) });
          v.step = "aim";
          v.stepSince = t;
        }
        const [tx, ty] = FM.space.fromGround(v.target.X, v.target.Z);
        p.face = Math.atan2((ty - p.y) / FM.estelita.K, tx - p.x);
        if (v.step === "aim") {
          const off = Math.abs(Math.atan2(Math.sin(p.face - p.heading), Math.cos(p.face - p.heading)));
          const waited = t - v.stepSince;
          // Still turning after a while: the rest of the turn, quicker (still smooth); never a wait for ever.
          if (waited > AIM_MS) steer(p, p.face, 6, dt, { exact: true });
          if ((p.crouch < 0.05 && off < AIM_OFF) || waited > AIM_MS * 2) {
            v.step = "swing";
            v.stepSince = t;
          }
        }
        p.throwPlan = v.plan;
        p.throwK = v.step === "swing" ? Math.min(1, (t - v.stepSince) / v.plan.durMs) : 0;
        if (p.ball && p.throwK >= v.plan.release) {
          p.ball = false;
          throwBall(p, t, v.target);
        }
        if (p.throwK >= 1) {
          p.throwK = 0;
          p.throwPlan = null;
          v.plan = v.target = v.step = null;
          go("fetch");
        }
      } else if (v.state === "fetch") {
        // She brings it back and drops it at their feet; they pick it up and go again. If she leaves it on the
        // sand, they go and get it themselves: it never comes back to their hand on its own.
        if (ball && ball.state === "carried" && there) {
          ball = FM.ball.drop(ball, dogInfo, p, t);
          go("pickup");
        } else if (elapsed > 22000 && ball && ball.state === "ground") go("collect");
        else if (!ball) go("bye");
      } else if (v.state === "collect") {
        // Walking to where the ball lies, until it is within reach of their hand.
        const q = ball && ballPose();
        const g = q && FM.ball.groundOf(q);
        if (!g) go("bye");
        else if (Math.hypot(g.X - me.X, g.Z - me.Z) < PICK_REACH_M * 0.8) go("pickup");
        else {
          if (!v.dir) v.dir = p.dir;
          p.face = null;
          p.dir = Math.sign(FM.space.fromGround(g.X, g.Z)[0] - p.x) || p.dir;
          p.lane = clamp(FM.space.fromGround(g.X, g.Z)[1] - 2, dryLine(env) + 6, LANE_BOTTOM);
          speed = p.speed * clamp(Math.abs(g.X - me.X) / 1.2, 0.3, 1);
        }
      } else if (v.state === "pickup") {
        // Crouched, the hand goes down to the ball where it lies; it is theirs again when the hand is on it.
        const at = ball && ballPose();
        if (at) {
          const g = FM.ball.groundOf(at);
          if (ball.state === "ground" && Math.hypot(g.X - me.X, g.Z - me.Z) > PICK_REACH_M) go("collect");
          else {
            crouch = 1;
            p.face = Math.atan2((at.sy - p.y) / FM.estelita.K, at.x - p.x);
            if (ball.state === "ground") p.pick = pickFor(p, at);
          }
        } else if (!v.gotAt) v.gotAt = t;
        if (v.gotAt && t - v.gotAt > 700) {
          v.gotAt = 0;
          if (v.dir) {
            p.dir = v.dir; // back to facing the way they came along
            v.dir = 0;
          }
          if (v.throws < THROWS) go("throw");
          else {
            go("with"); // a good girl: a quick pat before going
          }
        }
      } else if (v.state === "bye") {
        wave = 1;
        if (elapsed > 1600) {
          go("leaving");
          p.face = null;
          p.dir = -p.dir; // back the way they came
        }
      } else if (v.state === "leaving") {
        speed = p.speed;
      }
      // Waiting and bye are acted out as short gestures (another one now and then in a long wait).
      const key = v.state === "waiting" || v.state === "bye" ? v.state : null;
      wave *= greetWave(p, t, key, key === "waiting");
      p.wave = lerp(p.wave, wave, 1 - Math.exp(-dt * 5));
      p.crouch = lerp(p.crouch, crouchGate(p, crouch), 1 - Math.exp(-dt * 3));
      p.offer = lerp(p.offer, offer, 1 - Math.exp(-dt * 6));
      return speed;
    }

    // ---- group visits ---------------------------------------------------------------------------------

    // Where a member stands: their place in a loose arc around her, on the side they came from, on dry sand.
    function slotOf(p, t, env, dogInfo) {
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      const [along, depth] = ARC[p.visit.slot % ARC.length];
      const X = her.X - p.dir * along;
      const [sx, sy] = FM.space.fromGround(X, Math.max(1, her.Z + depth));
      const y = clamp(sy, dryLine(env) + 6, LANE_BOTTOM);
      return { X: FM.space.toGround(sx, y).X, y };
    }

    // The group as a whole: everyone in place, then she goes from one to the next, then they all say bye.
    function updateGroup(t, dogInfo) {
      const G = group;
      const go = (state) => {
        G.state = state;
        G.since = t;
        report({ kind: "visit", visit: "greet_group", name: joinNames(G.members.map((p) => p.visit.name)), phase: state });
      };
      const here = G.members.filter((p) => !p.gone);
      if (!here.length) {
        group = null;
        return;
      }
      if (G.state === "walking" && (here.every((p) => p.visit.state === "waiting") || t - G.since > 30000)) {
        go("with");
        G.turn = 0;
        G.turnSince = t;
        G.petFrom = 0;
      } else if (G.state === "with") {
        // Her turn with one of them: go there, a few seconds of petting, the next one.
        const p = G.members[G.turn];
        const spot = greetSpot(p);
        const there = Math.hypot(dogInfo.x - spot[0], (dogInfo.y - spot[1]) * 2) < 30 && dogInfo.speed < 40;
        if (there && dogInfo.still === "sit" && !G.petFrom) G.petFrom = t;
        if ((G.petFrom && t - G.petFrom > 3500) || t - G.turnSince > 9000 || p.gone) {
          G.turn++;
          G.turnSince = t;
          G.petFrom = 0;
          if (G.turn >= G.members.length) go("bye");
        }
      } else if (G.state === "bye" && t - G.since > 1800) {
        go("leaving");
        for (const p of here) {
          p.visit.state = "leaving";
          p.face = null;
          p.dir = -p.dir;
        }
      }
      if (G.state === "leaving" && here.every((p) => p.x < -60 || p.x > W + 60)) for (const p of here) p.gone = true;
    }

    function updateMember(p, dt, t, env, dogInfo) {
      const v = p.visit;
      const G = v.group;
      let speed = 0;
      let wave = 0;
      let crouch = 0;
      let clap = 0;
      let key = null; // what they greet her for right now (a new one starts a new gesture)
      let level = 1;
      if (v.state === "walking" && G.state !== "walking") v.state = "waiting"; // late: stop where they are
      if (v.state === "walking") {
        // To their place in the arc: walk along the beach, step in depth on the way.
        const slot = slotOf(p, t, env, dogInfo);
        p.lane = lerp(p.lane, slot.y, 1 - Math.exp(-dt * 1.2));
        const ahead = (slot.X - FM.space.toGround(p.x, p.y).X) * p.dir;
        speed = p.speed * clamp(ahead / 1.2, 0.25, 1);
        if (ahead < 0.05 && p.x > 40 && p.x < W - 40) {
          v.state = "waiting";
          v.since = t;
        }
      } else if (v.state !== "leaving") {
        p.face = Math.atan2((dogInfo.y - p.y) / FM.estelita.K, dogInfo.x - p.x);
        const mine = G.state === "with" && G.members[G.turn] === p;
        v.state = mine && G.petFrom ? "with" : "waiting";
        if (v.state === "with") {
          crouch = crouchFor(p);
          p.pet += dt * 1.3;
        } else if (G.state === "with" || G.state === "bye") {
          // The others cheer: some wave, some clap.
          if (G.state === "bye") key = "bye";
          else if (v.slot % 2 === 0) key = `cheer:${G.turn}`;
          else clap = 1;
        } else {
          key = "arrive";
          level = 0.5;
        }
      } else speed = p.speed;
      wave = level * greetWave(p, t, key, false);
      p.wave = lerp(p.wave, wave, 1 - Math.exp(-dt * 5));
      p.crouch = lerp(p.crouch, crouchGate(p, crouch), 1 - Math.exp(-dt * 3));
      p.clap = lerp(p.clap || 0, clap, 1 - Math.exp(-dt * 5));
      return speed;
    }

    // ---- the whole audience at once -------------------------------------------------------------------

    function crowdText(c) {
      const names = c.names.slice(0, 3);
      if (!names.length) return "Estelita saluda a todos";
      if (c.count > 0) return `Estelita saluda a ${names.join(", ")} y ${c.count} más`;
      return `Estelita saluda a ${joinNames(names)}`;
    }

    // She runs to the front, looks at the camera, wags and barks; the strip names a few and counts the rest.
    function updateCrowd(t, dogInfo) {
      const c = crowd;
      const spot = crowdSpot();
      const there = Math.hypot(dogInfo.x - spot[0], (dogInfo.y - spot[1]) * 2) < 30 && dogInfo.speed < 40;
      if (c.state === "run" && (there || t - c.since > 9000)) {
        c.state = "greet";
        c.since = t;
        if (FM.estelita && FM.estelita.act) {
          FM.estelita.act("look_at_camera");
          FM.estelita.act("bark");
        }
        if (announce) announce(crowdText(c));
        report({ kind: "visit", visit: "crowd_greet", name: crowdText(c), phase: "greet" });
      } else if (c.state === "greet" && !c.barked && t - c.since > 2200) {
        c.barked = true;
        if (FM.estelita && FM.estelita.act) FM.estelita.act("bark");
      } else if (c.state === "greet" && t - c.since > 6500) {
        crowd = null;
        report({ kind: "visit", visit: "crowd_greet", name: crowdText(c), phase: "done" });
      }
    }

    // Rain: she goes under the umbrella and lies down there, dry, looking out (asleep, if it is time to sleep).
    // It comes before everything else she might do; when it clears, she goes back to it.
    function shelterFor(env) {
      const at = FM.beach.UMBRELLA;
      if (!env || !at || !raining(weatherOf(env))) return null;
      if (outing.open) return null; // out in the rain or a storm because the chat asked (#618, #631)
      // A storm sends her running to the shade; back from a storm's outing she trots, as in the rain (#631).
      const run = stormy(weatherOf(env)) && !outing.storm;
      const pole = FM.space.toGround(at[0], at[1]);
      const spot = FM.space.fromGround(pole.X - 0.25, Math.max(1, pole.Z - 0.45)); // in the shade, beside the pole
      return {
        kind: "visit", id: "shelter", shelter: true, x: at[0], y: at[1] + 60, spot, gait: run ? "run" : "trot", wake: true,
        still: env.estelita === "sleeping" ? "rest" : "down", face: Math.PI - 0.5,
      };
    }

    // Front and center, just above the overlay cards.
    function crowdSpot() {
      return [W / 2, LANE_BOTTOM - 8];
    }

    // Where the ball will land: a few meters past Estelita, on the sand: on screen, on dry sand above the overlay
    // cards, within a person's throw (scene/ball.js aimThrow).
    function throwTarget(p, env, dogInfo) {
      const me = FM.space.toGround(p.x, p.y);
      const her = FM.space.toGround(dogInfo.x, dogInfo.y);
      const way = Math.sign(her.X - me.X) || p.dir;
      const X = her.X + way * (2 + rnd() * 2);
      const Z = clamp(her.Z + (rnd() - 0.5) * 3, 1, 1e3);
      return FM.ball.aimThrow(me, { X, Z }, throwBounds(env));
    }

    // The ball leaves the hand where it is on screen, moving on the way the hand moved over the last frame.
    function throwBall(p, t, target) {
      const launch = p.hand && p.handPrev ? { x: p.hand[0] - p.handPrev[0], y: p.hand[1] - p.handPrev[1] } : null;
      ball = FM.ball.release(p, target, t, p.id, launch);
      if (sfx && sfx.whoosh) sfx.whoosh();
    }

    function updateBall(dt, t, dogInfo) {
      const visitor = entities.find((e) => e.id === ball.by);
      if (!visitor) {
        ball = null;
        return;
      }
      ball = FM.ball.step(ball, t);
      if (ball.state !== "ground") return;
      const at = ballPose();
      if (visitor.visit.state === "fetch") {
        // She picks it up when her mouth is on it.
        const was = ball;
        ball = FM.ball.take(ball, dogInfo, at, t);
        if (ball !== was) report({ kind: "visit", visit: "play", name: visitor.visit.name, phase: "fetched" });
      } else if (visitor.visit.state === "pickup" && !FM.ball.lift(ball, visitor, at)) {
        // Back in their hand: their hand is on it.
        ball = null;
        visitor.ball = true;
        visitor.visit.throws++;
      }
    }

    // Where the hand goes to pick up the ball at `at` (its pose on screen), in the figure's own frame (forward,
    // lateral, up), corrected frame by frame by how far the drawn hand still is from it, so it ends on it.
    function pickFor(p, at) {
      const s = scaleAt(p.y);
      const lift = onDune(p.x, p.y)[0];
      const adj = p.pickAdj || [0, 0];
      if (p.hand && p.crouch > 0.97) {
        adj[0] = clamp(adj[0] + (at.x - p.hand[0]) * 0.2, -20, 20);
        adj[1] = clamp(adj[1] + (at.y - p.hand[1]) * 0.2, -20, 20);
      }
      p.pickAdj = adj;
      p.reachingFor = p.crouch > 0.97 ? [at.x, at.y] : null; // where the hand is going (scene/ball.js, before it is drawn)
      const u = (at.x + adj[0] - p.x) / s;
      // Its height above the sand under their feet (raised by the dune by `lift`): counted from the flat row, the dune
      // under them would read as height and push the reach that far ahead of the ball, out of the hand's reach (#553).
      const h = (at.sy - lift - at.y) / s;
      const z = ((at.y + adj[1] - (p.y - lift)) / s + h) / FM.estelita.K;
      const c = Math.cos(p.heading);
      const sn = Math.sin(p.heading);
      return [u * c + z * sn, -u * sn + z * c, h];
    }

    // Where the ball is on screen: its centre, its shadow on the sand and its radius (scene/ball.js).
    function ballPose() {
      const person = entities.find((e) => e.id === ball.by);
      if (!person || (ball.state === "carried" && !lastDog)) return null;
      return FM.ball.pose(ball, { dog: lastDog, person, t: ballT });
    }

    // What Estelita does for the visitor: watch them come (waking up if asleep), go sit or lie down in front
    // of them, run after the ball and bring it back.
    function visitInterest(p, x, y) {
      const v = p.visit;
      const base = { kind: "visit", id: p.id, person: p.id, x: p.x, y: p.y, wake: true, gait: "trot" };
      if (v.state === "leaving") return null;
      if (v.state === "walking") return { ...base, spot: [x, y], still: "sit" };
      // The wind-up (#553): ready, she looks at the ball in their hand until it leaves.
      if (v.state === "throw" && p.ball && p.hand) return { ...base, id: "ball", x: p.hand[0], y: p.hand[1], spot: greetSpot(p), still: "alert" };
      if (v.state === "throw" || v.state === "fetch" || v.state === "pickup" || v.state === "collect") {
        if (ball && (ball.state === "flying" || (ball.state === "ground" && v.state === "fetch"))) {
          // Run to where it lands (the spot on the sand under it while it flies), and pick it up with her mouth.
          const at = ballPose();
          const [bx, by] = at ? [at.x, at.sy] : [p.x, p.y];
          const landing = FM.space.fromGround(ball.X, ball.Z);
          const spot = FM.estelita.pickupSpot(x, y, landing, scaleAt(landing[1]));
          return { ...base, id: "ball", x: bx, y: by, spot, gait: "run", still: "stand", face: null, ...(ball.state === "ground" && at && { pickup: [at.x, at.y] }) };
        }
        // Back to them at a run, ball in her mouth.
        return { ...base, spot: greetSpot(p), still: "stand", gait: ball && ball.state === "carried" ? "run" : "trot" };
      }
      // A belly rub: she lies down across in front of them, looking at the sea, her flank and belly toward the
      // hand (and the hand on it in plain view of the camera).
      if (v.kind === "pet") return { ...base, spot: greetSpot(p, 0.86), still: "down", face: -Math.PI / 2, petted: Boolean(p.touch) };
      // A treat goes to her mouth, a little further out than the top of her head.
      return { ...base, spot: greetSpot(p, v.kind === "treat" ? 0.94 : 0.82), still: "sit", petted: Boolean(p.touch && !(p.offer > 0.05)) };
    }

    function drawBall(ctx, env) {
      const q = ball && ballPose();
      if (q) FM.ball.paint(ctx, q, ball.state !== "carried", (c) => tint(c, env.light));
    }

    // The tag over the visitor's head while they are with her.
    function drawTag(ctx, p, env) {
      const v = p.visit;
      if (v.state === "walking" || v.state === "leaving") return;
      const s = scaleAt(p.y);
      const H = p.human.look.H;
      nameTag(ctx, v.name, p.x, p.y - H * s * (1.08 - 0.32 * p.crouch) - 6, env);
    }

    // ---- leashes ------------------------------------------------------------------------------------------

    // A leash is a rope of LEASH_M, and it is the person who keeps it so: walking on, they slow down as it
    // tightens and stop when it is taut with the dog behind them (stopped to sniff, or stopped short of someone),
    // until it catches up. The dog is never pulled backward: the rope's limit only ever holds the person.
    function dogOf(p) {
      return entities.find((e) => e.kind === "dog" && e.leashed && e.owner === p) || null;
    }

    function ropeOf(p, d) {
      const a = FM.space.toGround(p.x, p.y);
      const b = FM.space.toGround(d.x, d.y);
      return Math.hypot(a.X - b.X, a.Z - b.Z);
    }

    // The speed they aim for, judged by where this frame's step at their pace (vx·reach px) would take them: they
    // start slowing with slack left and aim at 0 short of the length, so the lag in vx still ends within it.
    function leashed(p, d, speed, reach) {
      if (!d || speed <= 0) return speed;
      const a = FM.space.toGround(p.x + p.dir * p.vx * reach, p.y);
      const b = FM.space.toGround(d.x, d.y);
      if ((b.X - a.X) * p.dir > 0.3) return speed; // the dog is ahead: walking on only slackens the leash
      return speed * clamp((LEASH_M - 0.3 - Math.hypot(a.X - b.X, a.Z - b.Z)) / (0.35 * LEASH_M), 0, 1);
    }

    // The end of the rope along the beach: a step to x that would take them past LEASH_M from the dog stops
    // there (and the legs stop with it). A leash already longer (a push) is never made longer.
    function leashX(p, d, x) {
      if (!d || x === p.x) return x;
      const a = FM.space.toGround(p.x, p.y);
      const b = FM.space.toGround(d.x, d.y);
      const to = FM.space.toGround(x, p.y);
      const reach = Math.sqrt(Math.max(0, LEASH_M * LEASH_M - (a.Z - b.Z) ** 2));
      const limit = Math.max(reach, Math.abs(a.X - b.X));
      if (Math.abs(to.X - b.X) <= limit) return x;
      // Cut short, they stop where they stand: a last part-step with the legs already stopped read as a slide.
      p.vx = 0;
      return p.x;
    }

    // The same limit in depth: a new row y that would take them past LEASH_M from the dog is cut short at the
    // rope's end, and a row already too far is brought back toward the dog's.
    function leashRow(p, d, y) {
      if (!d) return y;
      const b = FM.space.toGround(d.x, d.y);
      const to = FM.space.toGround(p.x, y);
      const X = FM.space.toGround(p.x, p.y).X;
      const reach = Math.sqrt(Math.max(0, LEASH_M * LEASH_M - (X - b.X) ** 2));
      if (Math.abs(to.Z - b.Z) <= reach) return y;
      return FM.space.fromGround(X, Math.max(1, b.Z + Math.sign(to.Z - b.Z) * reach))[1];
    }

    // Where Estelita sits to be petted: close in front of the person, within reach of a hand (sitting or lying
    // she takes little room, so the footprints stay apart). The distance is a share of her withers, so her snout
    // stays in front of them whatever her size.
    function greetSpot(p, withers) {
      const s = scaleAt(p.y);
      const face = p.face !== null && p.face !== undefined ? Math.sign(Math.cos(p.face)) || p.dir : p.dir;
      return [p.x + face * units((withers || 0.82) * FM.space.SIZE.estelitaWithers) * s, p.y + 6];
    }

    function barkVoice(d) {
      return d.breed.withers > 0.58 ? "big" : d.breed.withers < 0.36 ? "small" : "medium";
    }

    // A loose dog in a friend's way (#368): it trots on the way it goes, with no stop to meet Estelita, so the
    // friend's wait on its leash stays short. Held on its way, it gets past or turns back like any walker.
    // hurry: where it last moved from and when (WEDGED_MS without moving and the friend no longer waits).
    function hurryOff(d, t) {
      const g = FM.space.toGround(d.x, d.y);
      if (d.hurry) {
        if (Math.hypot(g.X - d.hurry.X, g.Z - d.hurry.Z) > WEDGED_M) d.hurry = { X: g.X, Z: g.Z, t };
        return;
      }
      d.hurry = { X: g.X, Z: g.Z, t };
      d.speed = Math.max(d.speed, units(DOG_TROT_MS));
      d.met = true;
      d.pauseUntil = 0;
    }

    function updateDog(d, dt, t, env, dogInfo) {
      if (d.friendSession && !d.leashed) {
        d.want = 0; // at play: not a walker
        d.friendSession.updateDog(d, dt, t, env, dogInfo);
        return;
      }
      const s = scaleAt(d.y);
      const from = FM.space.toGround(d.x, d.y);
      let speed = d.speed;
      let give = 1; // giveWay's speed factor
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
        // The swash at its feet too: it walks up the beach with its owner (below), never slides.
        if (swashAt(d, env)) d.climb = true;
        if (d.friendSession && !d.climb) setRow(d, lerp(d.y || d.lane, d.avoidY !== undefined ? d.avoidY : d.lane, 1 - Math.exp(-dt * 2)));
        d.sniff = o.vx < 5;
        d.want = speed;
        // It steps round whoever is in its way (giveWay's avoidY) and stops short of them rather than tread into
        // them. Its person, waiting for it, is held too (holdOn): they turn back, or squeeze past with it.
        // Its person going round Estelita, it goes round her with them, on their side: it walks their lane, clear
        // of her, and she holds it no more (it would stop short of her, or take the other side, #429).
        const round = o.swerve && o.swerve.id === "estelita" ? o.swerve : null;
        give = giveWay(d, dt, t, env, dogInfo, Boolean(round));
        if (round) d.avoidY = FM.space.fromGround(FM.space.toGround(d.x, d.y).X, Math.max(1, round.Z))[1];
        speed *= give;
        d.vx = Math.min(d.vx, o.speed * 1.8 * give); // nor coasts into them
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
        if (d.running && d.vx > 5) d.lane = clamp(lerp(d.lane, FM.beach.shoreline(t, env.waves, d.x) + 30, 1 - Math.exp(-dt)), 0, LANE_BOTTOM); // runs along the shore
        if (d.vx < 5) d.lane = d.y; // stopped: stays put
        d.want = speed;
        if (speed > 0 || d.vx > 0) {
          const k = giveWay(d, dt, t, env, dogInfo, false);
          d.free = true;
          if (speed > 0) speed = holdOn(d, k, t, env, true) ? 0 : speed * k;
          d.vx = Math.min(d.vx, d.speed * k); // stopping to meet her, it does not coast into anyone
        }
        if (!(d.want > 0)) d.blockedSince = d.creep = null;
        if ((d.dir === 1 && d.x > W + 110) || (d.dir === -1 && d.x < -110)) d.gone = true;
      }
      // Meeting Estelita it turns to her; otherwise it faces the way it goes.
      // It walks to the row it keeps (a lane round someone, its person's), facing a little toward it (#554).
      const toHer = Math.atan2((dogInfo.y - d.y) / FM.estelita.K, dogInfo.x - d.x);
      const rowGoal = clamp(d.avoidY !== undefined ? d.avoidY : d.lane, 0, LANE_BOTTOM);
      const way = d.friendSession ? (d.dir === 1 ? 0 : Math.PI) : wayTo(d, rowGoal);
      const target = t < d.pauseUntil ? toHer : way;
      const up = d.climb && d.y < Math.min(dryLine(env) + 6, LANE_BOTTOM);
      d.omega = steer(d, up ? upHeading(d.dir) : target, d.friendSession ? 3.2 : traits(d).turn, dt, { exact: up || d.want > 0 });
      if (Math.hypot(dogInfo.x - d.x, dogInfo.y - d.y) < 420) look = Math.atan2(Math.sin(toHer - d.heading), Math.cos(toHer - d.heading));
      if (d.climb) {
        // Up the beach with its owner: it walks where it faces, at least a walk and at most a quick step, its
        // gait fed the ground covered; the rope bounds it like its owner (leashX, leashRow).
        const pace = clamp(Math.max(speed, d.vx, units(DOG_WALK_MS[0])), 0, units(QUICK_STEP_MS)) * give;
        d.vx = walkHeading(d, d.owner, pace, dt) / dt;
        if (!up && Math.cos(d.heading - target) > 0.995) d.climb = false;
        d.rig.update(dt, t, { speed: d.vx / d.rig.scale, x: d.x, y: d.y, omega: 0, heading: d.heading, look, sniff: false, excite: d.excite, bpm: env.bpm });
        return;
      }
      const aligned = d.friendSession ? clamp((Math.cos(d.heading - (d.dir === 1 ? 0 : Math.PI)) - 0.6) / 0.4, 0, 1) : facingWay(d.heading, d.dir === 1 ? 0 : Math.PI);
      speed *= turnsFirst(d, target) ? 0 : aligned * aligned; // walks only where it faces
      d.vx = lerp(d.vx, speed, 1 - Math.exp(-dt * 4));
      if (speed === 0 && d.vx < 6) d.vx = 0;
      // On the leash the rope bounds the step too: coasting on from a step up the beach (its vx still the climb's),
      // with its person held back, it ran past the rope's length (#391). The ground is covered where it faces; nearly
      // stopped, it steps aside in depth on the spot (#554).
      if (d.friendSession) {
        // A friend's dog on the leash, coming or going: as before #554.
        d.x = leashX(d, d.owner, d.x + d.dir * d.vx * aligned * aligned * dt * s);
      } else walkHeading(d, d.owner, d.vx * aligned * aligned, dt, true);
      // That step moves at most ROW_MS in depth, as a person's (rowStep): to a far row it jumped 0.2 m in a frame,
      // into Estelita (#554).
      if (!d.friendSession && d.vx < (d.owner ? SIDESTEP_K : DOG_SIDESTEP_K) * d.speed) setRow(d, rowStep(d.y || d.lane, lerp(d.y || d.lane, rowGoal, 1 - Math.exp(-dt * 2)), dt));
      const gait = Math.max(d.vx, covered(from, d) / dt); // small corrections in depth are stepped too
      d.rig.update(dt, t, { speed: gait / d.rig.scale, x: d.x, y: d.y, omega: d.omega, heading: d.heading, look, sniff: d.sniff, excite: d.excite, bpm: env.bpm });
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
            // The water at its feet: a hop with a flap up the beach, then it stands there.
            if (!b.hop && foam + 6 > b.y) b.hop = { from: b.y, to: foam + 28 + rnd() * 18, k: 0 };
            if (b.hop) {
              b.hop.k = Math.min(1, b.hop.k + dt / 0.5);
              b.y = lerp(b.hop.from, b.hop.to, b.hop.k);
              b.lift = Math.sin(Math.PI * b.hop.k) * 10;
              if (b.hop.k >= 1) {
                b.hop = null;
                b.lift = 0;
              }
            }
            b.peck = b.speed || b.hop ? 0 : Math.max(0, Math.sin(t / 380 + b.offset)) ** 6;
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

    // The people fishing live on the pier (scene/pier.js), which walks them on and off it; here we only decide how
    // many (scene/pier-crowd.js, by the real period and weather) and when one comes or goes (#576). Those who were
    // already there when the scene loaded are placed at once at their spots; the rest walk in one at a time, every
    // 3 to 8 minutes, toward a number re-drawn every 20 to 40 minutes. A storm sends everyone off at once, and the
    // rain sends off all but 1 or 2.
    const pierCrowd = { placed: false, wanted: 0, nextStep: 0, redrawAt: 0 };
    // The pier draws from its own stream, so the people fishing never reshuffle the rest of a seeded beach.
    const pierRnd = opts.pierRandom || (opts.random ? streamOf(0x576) : Math.random);
    const minutesMs = (lo, hi) => (lo + pierRnd() * (hi - lo)) * 60000;
    const RAINCOATS = ["#e0b43a", "#2f5d8a", "#c0392b", "#3c6e47"];

    // Long sleeves and a cap or a beanie; a hood and a raincoat in the rain (never an umbrella: the rod is in
    // their hands); a beanie and a scarf in the cold.
    function fisherLook(w) {
      const PC = FM.pierCrowd;
      const look = { ...FM.human.randomLook(pierRnd, true), shorts: false, sleeves: "long", shoes: "sneakers", hat: pierRnd() < 0.6 ? "cap" : "beanie", umbrella: null };
      if (PC && PC.cold(w)) Object.assign(look, WARM);
      if (PC && PC.wet(w)) Object.assign(look, rainGear());
      return FM.human.create(look);
    }
    const WARM = { hat: "beanie", warm: true };
    const rainGear = () => ({ hat: "hood", raincoat: true, umbrella: null, top: RAINCOATS[Math.floor(pierRnd() * RAINCOATS.length)] });

    function bringFisherman(t, w) {
      if (!FM.pier.fishermen.arrive(t, fisherLook(w), pierRnd)) return false;
      report({ kind: "fisherman" });
      return true;
    }

    function updatePier(dt, t, env) {
      const pier = FM.pier;
      if (!pier || !pier.fishermen) return;
      const F = pier.fishermen;
      const PC = FM.pierCrowd;
      if (PC) {
        const w = weatherOf(env);
        const [lo, hi] = PC.range(env.period, w, density, env.hour);
        const draw = () => PC.target(env.period, w, env.hour, pierRnd, density);
        if (!pierCrowd.placed) {
          pierCrowd.placed = true;
          pierCrowd.wanted = draw();
          for (let i = 0; i < pierCrowd.wanted; i++) F.place(t, fisherLook(w), pierRnd);
          pierCrowd.redrawAt = t + minutesMs(20, 40);
          pierCrowd.nextStep = t + minutesMs(3, 8);
        }
        if (hi === 0) {
          pierCrowd.wanted = 0;
          catches.asked = false;
          if (F.staying()) F.leaveAll(t);
        } else {
          if (t >= pierCrowd.redrawAt || pierCrowd.wanted < lo || pierCrowd.wanted > hi) {
            pierCrowd.wanted = draw();
            pierCrowd.redrawAt = t + minutesMs(20, 40);
          }
          // In the rain those over the rain's few reel in and go now; whoever stays puts on a hood and a raincoat.
          if (PC.wet(w)) {
            while (F.staying() > hi && F.leave(t, pierRnd));
            F.dress((L) => !L.raincoat, rainGear);
          } else if (PC.cold(w)) F.dress((L) => !L.warm && !L.raincoat, WARM);
          if (t >= pierCrowd.nextStep) {
            pierCrowd.nextStep = t + minutesMs(3, 8);
            const n = F.staying();
            if (n < pierCrowd.wanted) bringFisherman(t, w);
            else if (n > pierCrowd.wanted) F.leave(t, pierRnd);
          }
        }
      }
      F.update(dt, t);
      updateCatches(t);
    }

    // Catches, for the whole pier: while someone fishes, the next comes 10 to 25 minutes after the last, to one of
    // those with a line in the water. Estelita glances toward the pier now and then while someone fishes, and
    // right away on a catch.
    const PIER_LOOK = Math.atan2(-1, -2.2); // up and to the left of the frame, where the pier is
    const catches = { next: null, asked: false, glanceAt: 0 };
    function updateCatches(t) {
      const F = FM.pier.fishermen;
      if (!F.fishing()) {
        catches.next = null;
        return;
      }
      if (catches.next === null) catches.next = t + minutesMs(10, 25);
      if ((t >= catches.next || catches.asked) && F.catchFish(t, pierRnd)) {
        catches.next = t + minutesMs(10, 25);
        catches.asked = false;
        report({ kind: "catch" });
        glance(t, 4000);
      } else if (t >= catches.glanceAt) glance(t, 2500);
    }
    function glance(t, ms) {
      catches.glanceAt = t + minutesMs(2, 5);
      if (FM.estelita && typeof FM.estelita.glance === "function") FM.estelita.glance(PIER_LOOK, ms);
    }

    // The dev center's catch: someone fishing feels a bite now (one walks in first if the pier is empty).
    function forceCatch(t, env) {
      if (!FM.pier || !FM.pier.fishermen) return false;
      if (!FM.pier.fishermen.staying()) forceFisherman(t, env);
      catches.asked = true;
      return true;
    }

    // The dev center's button: one more walks in now (up to what the pier holds).
    function forceFisherman(t, env) {
      if (!FM.pier || !FM.pier.fishermen) return false;
      if (FM.pierCrowd && FM.pierCrowd.stormy(weatherOf(env))) return false; // nobody walks out into a storm
      pierCrowd.placed = true;
      const ok = bringFisherman(t, weatherOf(env));
      pierCrowd.wanted = Math.max(pierCrowd.wanted, FM.pier.fishermen.staying());
      return ok;
    }

    // ---- what Estelita notices ------------------------------------------------------------------------

    function interest(x, y) {
      const shelter = shelterFor(lastEnv);
      if (shelter) return shelter;
      if (crowd) return { kind: "visit", id: "crowd", x: W / 2, y: 720, spot: crowdSpot(), gait: "run", still: "stand", face: Math.PI / 2, wake: true };
      if (friend) {
        const it = friend.interest();
        if (it) return it;
      }
      if (group && group.state !== "leaving") {
        const G = group;
        const p = G.members[Math.min(G.turn, G.members.length - 1)];
        const base = { kind: "visit", id: p.id, person: p.id, x: p.x, y: p.y, wake: true, gait: "trot" };
        if (G.state === "walking" || G.state === "bye") return { ...base, spot: [x, y], still: "sit" };
        return { ...base, spot: greetSpot(p), still: "sit", petted: Boolean(p.touch) };
      }
      for (const e of entities) {
        if (e.kind === "person" && e.visit) {
          const it = visitInterest(e, x, y);
          if (it) return it;
        }
      }
      let best = null;
      let bestScore = Infinity;
      // A beach group waiting for her on its way out, the ball of their game or someone in the water: she looks,
      // and goes to whoever waits to greet her, after the walkers who do.
      const fam = families ? families.interest(x, y) : null;
      for (const e of entities) {
        if (e.kind === "person" && e.greet && (e.greet.state === "waiting" || e.greet.state === "petting")) {
          const spot = greetSpot(e);
          return { kind: "greet", id: e.id, x: e.x, y: e.y, spot, petted: Boolean(e.touch) };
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
      if (fam && (fam.kind === "greet" || fam.score < bestScore)) {
        const { score, ...it } = fam;
        return it;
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
        if (families) families.drawShadows(ctx);
        return;
      }
      if (layer === "back") {
        if (families) families.drawGround(ctx, env); // the towels, flat on the sand under everyone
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
      if (FM.pier && FM.pier.near) for (const pile of FM.pier.near()) if (behind(pile.y)) items.push([pile.y, () => pile.draw(ctx)]);
      if (families) items.push(...families.items(ctx, t, env, behind));
      const bp = ball && ball.state !== "carried" ? ballPose() : null;
      if (bp && behind(bp.sy)) items.push([bp.sy, () => drawBall(ctx, env)]);
      items.sort((a, b) => a[0] - b[0]);
      for (const item of items) item[1]();
      if (layer === "front") {
        if (ball && ball.state === "carried" && lastDog) drawBall(ctx, env);
        for (const e of entities) if (e.kind === "person" && e.visit) drawTag(ctx, e, env);
        if (friend) {
          friend.draw(ctx, env, lastDog, (c) => tint(c, env.light));
          // Name tags while they play: the dog's name, and who brought it (from the chat).
          if (friend.phase !== "arriving" && friend.dog && friend.dog.head) {
            if (friend.name) nameTag(ctx, friend.name, friend.dog.head[0], friend.dog.head[1] - 12, env);
            if (friend.ownerName && friend.owner) {
              const o = friend.owner;
              nameTag(ctx, friend.ownerName, o.x, o.y - o.human.look.H * scaleAt(o.y) * (1.08 - 0.32 * o.crouch) - 6, env);
            }
          }
        }
      }
    }

    function drawPersonShadow(ctx, p) {
      const s = scaleAt(p.y);
      const H = p.human.look.H;
      const [lift] = onDune(p.x, p.y);
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - lift, 0.12 * H * s, 0.03 * H * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawPerson(ctx, p, t, env) {
      const s = scaleAt(p.y);
      const H = p.human.look.H;
      const [lift, lean] = onDune(p.x, p.y);
      ctx.save();
      ctx.translate(p.x, p.y - lift);
      ctx.rotate(lean);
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
      const chair = p.prop === "chair" ? FM.human.chairPose(p.chair, t) : null;
      p.human.draw(ctx, {
        chairInHand: chair ? chair.inHand : undefined, chairOpen: chair ? chair.open : undefined,
        heading: p.heading, lookTurn: p.lookTurn || 0, light: env.light, crouch: p.crouch, wave: p.wave, gesture: p.gesture || p.lastGesture || null, sit: p.sit, pet: p.pet,
        waveT: t / 1000, time: t / 1000, prop: p.prop, holdOut: p.style === "leash" && (!p.friendSession || p.friendState !== "standing"), dogNear: p.dogNear,
        offer: p.offer || 0, ball: Boolean(p.ball), throwK: p.throwK || 0, throwPlan: p.throwPlan || null, clap: p.clap || 0,
        reach: p.touch ? p.touch.local : null, pick: p.pickK > 0.01 && p.pickAt ? p.pickAt : null, pickK: p.pickK || 0,
      });
      ctx.restore();
      const hand = p.human.hand;
      if (hand) {
        p.handPrev = p.hand; // where it was a frame ago: its movement goes with a thrown ball
        p.hand = [p.x + hand[0] * s, p.y - lift + hand[1] * s];
      }
      // The dog is loose: the leash stays in the owner's hand, hanging in a loose loop.
      if (p.leash && p.leash.held && !p.leash.onDog && p.hand) {
        const [hx, hy] = p.hand;
        const len = FM.space.ppm(p.y) * 0.55;
        ctx.strokeStyle = tint("#c0392b", env.light);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.bezierCurveTo(hx + 2, hy + len * 0.8, hx - len * 0.35, hy + len * 0.9, hx - len * 0.2, hy + len * 0.5);
        ctx.stroke();
      }
    }

    // Where Estelita's head is, in the person's own frame (f forward, l lateral, h up, in units): the petting
    // hand goes there.
    // A point on her (from estelita's body points: on screen and the ground under it) in the person's own frame
    // (f forward, l lateral, h up, in units).
    function toLocal(p, s, pt) {
      const dx = (pt.gx - p.x) / s;
      const dz = (pt.gy - p.y) / s / FM.estelita.K;
      const h = (pt.gy - pt.y) / scaleAt(lastDog.y);
      const c = Math.cos(p.heading);
      const sn = Math.sin(p.heading);
      return [dx * c + dz * sn, -dx * sn + dz * c, Math.max(0, h)];
    }

    // Where the hand goes on her right now: the top of the head stroking back to the nape for a greeting, the
    // belly for a belly rub, the mouth for a treat; it follows her as she moves. Null when she is out of reach
    // (the hand lifts).
    function touchFor(p) {
      const body = lastDog && lastDog.body;
      if (!body) return null;
      const u = (1 - Math.cos((p.pet || 0) * Math.PI * 2)) / 2; // the stroke: 0 at the head, 1 at the nape
      const kind = p.visit ? p.visit.kind : "greet";
      let pt;
      if (p.offer > 0.05) pt = body.mouth;
      else if (kind === "pet") {
        const w = 0.6 * Math.sin((p.pet || 0) * Math.PI * 2);
        pt = { x: body.belly.x + w * 6, y: body.belly.y, gx: body.belly.gx + w * 6, gy: body.belly.gy };
      } else pt = { x: lerp(body.headTop.x, body.nape.x, u), y: lerp(body.headTop.y, body.nape.y, u), gx: lerp(body.headTop.gx, body.nape.gx, u), gy: lerp(body.headTop.gy, body.nape.gy, u) };
      const s = scaleAt(p.y);
      const local = toLocal(p, s, pt);
      // Out of reach (she moved away): no contact; the shoulder is about 0.45 H up when crouched, 0.8 H standing.
      const H = p.human.look.H;
      const low = clamp((0.32 * H - local[2]) / (0.25 * H), 0, 1) * p.crouch; // leaning over something low
      const shoulderH = (lerp(0.8, 0.46, p.crouch) - 0.12 * low) * H;
      const shoulderF = (0.06 + 0.1 * low) * H;
      if (local[0] < 0 || Math.hypot(local[0] - shoulderF, local[1], local[2] - shoulderH) > 0.37 * H) return null;
      return { local, screen: [pt.x, pt.y] };
    }

    // How low to crouch for a point that high: a head held up needs a half crouch, a belly on the sand a full one.
    function crouchFor(p) {
      const body = lastDog && lastDog.body;
      if (!body) return 1;
      const kind = p.visit ? p.visit.kind : "greet";
      const pt = kind === "pet" ? body.belly : body.headTop;
      const h = (pt.gy - pt.y) / FM.space.ppm(lastDog.y);
      return clamp((1.2 - h) / 0.45, 0.6, 1);
    }

    function drawDog(ctx, d, t, env) {
      const collar = d.rig.draw(ctx, d.x, d.y, scaleAt(d.y), env.light);
      d.head = [collar[0], collar[1] - 0.06 * FM.space.ppm(d.y)];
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
        ctx.translate(b.x, b.y - (b.lift || 0));
        ctx.scale(s * b.dir, s);
        if (gulls) drawGull(ctx, b, flying || Boolean(b.hop), L);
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

    // What Estelita may go to on a whim (#556): the nearest gull on the sand and someone passing by (screen px).
    function sights(x, y) {
      let gull = null;
      let person = null;
      let bg = Infinity;
      let bp = Infinity;
      for (const e of entities) {
        if (e.kind === "gulls") {
          for (const b of e.birds) {
            const d = Math.abs(b.x - x) + Math.abs(b.y - y) * 2;
            if (b.state === "ground" && d < bg && b.x > 60 && b.x < W - 60) {
              gull = [b.x, b.y];
              bg = d;
            }
          }
        } else if (e.kind === "person" && !e.visit && !e.greet && e.x > 40 && e.x < W - 40) {
          const d = Math.abs(e.x - x);
          if (d < bp) {
            person = [e.x, e.y];
            bp = d;
          }
        }
      }
      return { gull, person };
    }

    // Where the drawn bodies are (#609), read-only, for the dev center's checks and the tests: no names.
    function bodies() {
      const out = [];
      for (const e of entities) {
        if (e.kind === "person") out.push({ id: e.id, kind: "person", x: e.x, y: e.y, heading: e.heading, crouch: e.crouch || 0, sit: e.sit || 0, walking: (e.want || 0) > 0 });
        else if (e.kind === "dog") out.push({ id: e.id, kind: "dog", x: e.x, y: e.y, heading: e.heading, crouch: 0, sit: 0, walking: (e.want || 0) > 0 });
      }
      if (lastDog) out.push({ id: "estelita", kind: "estelita", x: lastDog.x, y: lastDog.y, heading: lastDog.heading || 0, crouch: 0, sit: 0, walking: false });
      return out;
    }

    // Where the paws and the feet of whoever is on the sand are, read-only (#703): [{ id, X, Z, down }] in meters on the
    // ground, down while on it. A stable id for each, no names; the people on the pier's deck are not on the sand.
    function feet() {
      return entities.flatMap((e) => {
        const s = scaleAt(e.y);
        if (e.kind === "dog") return e.rig.feet(`dog:${e.id}`, e.x, e.y, s);
        return e.kind === "person" ? FM.human.feetOnSand(e.human, `person:${e.id}`, e, s, { crouch: e.crouch, sit: e.sit, throwK: e.throwK || 0, throwPlan: e.throwPlan || null }) : [];
      }).concat(families ? families.feet() : []);
    }

    const api = {
      update, draw, interest, nearestPasser, obstacles, entities, sights, bodies, feet,
      // The beach groups' free way across (scene/families.js freeLane, #654): { z0, z1 } in ground Z, or null.
      freeLane: () => (families ? families.freeLane() : null),
      // The beach's turn (scene/beach-turn.js) as plain data: the kind on the beach or null, whether a visit pauses it
      // (#656) and until when the calm lasts (ms; null outside a calm, Infinity at density 0). Null before the first frame.
      get turn() {
        if (!turn) return null;
        const { on, calmUntil } = turn.state();
        return { on: on ? on.kind : null, paused: turnPaused, calmUntil };
      },
      // Walkers due that wait out of frame for a free way across (#654), a count.
      get waitingWalkers() {
        return laneWait.length;
      },
      // How many the watchdog freed since the page loaded (a count; the scene reports it to the controller).
      get stuck() {
        return stuck;
      },
      // The resets since the last call ({ who, band }, at most FREED_MAX), drained: the scene's report sends them once.
      freed() {
        const out = resets;
        resets = [];
        return out;
      },
      // Is it raining enough for her to shelter (dev center and tests)?
      get sheltering() {
        return Boolean(shelterFor(lastEnv));
      },
      // The rain's outing (#618): { open, since, until, restUntil, reason, state, asked }, for tests and the dev center.
      get outingState() {
        return { open: outing.open, since: outing.since, until: outing.until, restUntil: outing.restUntil, reason: outing.reason, state: outing.state, asked: outingAsk ? outingAsk.state : null };
      },
      // The chat voted a state that takes her out while it rains or storms (the controller's estelita_outing):
      // she goes out for OUTING_MS (STORM_OUTING_MS in a storm) once she has rested. Only a state of OUTDOOR; anything else is ignored.
      outing(state) {
        if (!OUTDOOR.includes(state)) return false;
        outingAsk = { state, at: ballT };
        return true;
      },
      // "friend" takes optional { friend: { temperament, breed, color, name, plan } } (dev center and tests).
      trigger(kind, options) {
        if (kind === "interaction") return api.interaction(options || {});
        if (kind === "friend") pendingFriend = options && options.friend ? { friend: options.friend } : null;
        // A play routine right now: with the friend on the beach, or one comes for it.
        if (kind === "friend_routine") {
          const routine = options && options.routine;
          if (!FM.friends.ROUTINES[routine]) return false;
          if (friend) friend.playNow(routine);
          else pendingFriend = { friend: { plan: [routine] } };
          if (!friend) pending.push("friend");
          return true;
        }
        if (!TRIGGERS.includes(kind)) return false;
        pending.push(kind);
        return true;
      },
      // A viewer's visit; when the line is full the oldest waiting one gives up.
      interaction(m) {
        const item = visitItem(m || {});
        if (!item) return false;
        visits.push(item);
        while (visits.length > VISITS_WAITING) visits.shift();
        const who = item.name || (item.people ? joinNames(item.people.map((x) => x.name)) : "Toda la tribuna");
        report({ kind: "visit", visit: item.kind, name: who, phase: "queued" });
        return true;
      },
      // Who is greeting with a gesture right now (for the tests and the dev center): no names, no chat data.
      get gestures() {
        return entities.filter((e) => e.kind === "person" && e.gesture).map((e) => ({ id: e.id, kind: e.gesture.kind, start: e.gesture.start, duration: e.gesture.duration, phase: e.gesture.phase, speed: e.gesture.speed }));
      },
      get visiting() {
        if (crowd) return { kind: "crowd_greet", names: crowd.names, count: crowd.count, state: crowd.state, text: crowdText(crowd) };
        if (group) return { kind: "greet_group", names: group.members.map((p) => p.visit.name), state: group.state, turn: group.turn };
        const e = entities.find((x) => x.visit);
        if (!e) return null;
        const v = e.visit;
        return { kind: v.kind, name: v.name, state: v.state, throws: v.throws, hood: e.human.look.hat === "hood", step: v.step || null, style: v.plan ? v.plan.style : null, throwK: e.throwK || 0 };
      },
      get ball() {
        if (!ball) return null;
        const pose = ballPose();
        return { state: ball.state, ...(pose && { x: pose.x, y: pose.y, shadowY: pose.sy, r: pose.r }) };
      },
      // The dog friend playing with her: { name, breed, temperament, phase, routine, plan, ball, fetches, stick, x, y }
      // (fetches: how many balls each of them brought back, { her, friend }, #555; stick: the tug's stick, #589; x, y:
      // where the friend dog is on screen, for the dev center's E2E, #606).
      get friend() {
        if (!friend) return null;
        const b = friend.ballPose();
        const ball = b && { state: b.state, carrier: b.carrier, back: b.back, x: b.x, y: b.y, shadowY: b.sy, r: b.r };
        // The tug's stick as last drawn (#589): who holds it, the routine's stage, its ends and the mouths (px).
        const sp = friend.stick && friend.stickPose;
        const stick = sp ? { held: friend.stick, mode: (friend.routine && friend.routine.mode) || null, a: [...sp.a], b: [...sp.b], mouths: { her: [...sp.mouths.her], friend: [...sp.mouths.friend] }, ppm: sp.ppm, thick: sp.thick, color: sp.color } : null;
        const at = friend.dog ? { x: friend.dog.x, y: friend.dog.y } : { x: null, y: null };
        return { name: friend.name, breed: friend.breedKey, temperament: friend.temperament, phase: friend.phase, leash: friend.leash.state, routine: friend.routine && friend.routine.name, plan: [...friend.plan], ball, fetches: { ...friend.fetches }, stick, pose: friend.pose(), ...at };
      },
      // The beach groups (scene/families.js): { people, groups: [{ activity, state, members, ball, … }], departed }.
      get families() {
        return families ? families.state : null;
      },
      // How many walk by on their own, 0 to 2 (1 is normal), for the dev center's debug view.
      get density() {
        return density;
      },
      // Laboratorio's override (dev only); null releases it, back to the saved density.
      setDensity(d) {
        override = d === null || d === undefined ? null : clamp(Number(d) || 0, 0, 2);
        applyDensity();
      },
      get beach() {
        return { ...beach };
      },
      // The saved "Estelita y la playa" (#530), each value clamped to its range; a bad one keeps the current value.
      setBeach(b) {
        if (!b || typeof b !== "object") return;
        const was = { friends: beach.friends, friendPauseMin: beach.friendPauseMin };
        for (const key of ["density", "peopleMax", "friendPauseMin"]) {
          const v = Number(b[key]);
          if (typeof b[key] === "number" && Number.isFinite(v)) beach[key] = clamp(key === "density" ? v : Math.round(v), ...BEACH_RANGES[key]);
        }
        if (typeof b.friends === "boolean") beach.friends = b.friends;
        // The next friend comes on the new pause; the same settings again (a reconnect's hello) keep its time.
        if (beach.friends !== was.friends || beach.friendPauseMin !== was.friendPauseMin) delete next.friend;
        applyDensity();
      },
      clear() {
        entities.length = 0;
        visits.length = 0;
        ball = null;
        group = null;
        crowd = null;
        friend = null;
        if (families) families.clear();
        laneWait.length = 0;
        Object.assign(outing, { open: false, max: OUTING_MAX_MS, storm: false, restUntil: 0, reason: null, state: null });
        outingAsk = null;
        if (FM.pier) FM.pier.fishermen.clear();
        report({ kind: "clear" });
      },
    };
    function applyDensity() {
      const d = override === null ? beach.density : override;
      if (d === density) return;
      density = d;
      for (const kind of Object.keys(next)) if (kind !== "friend") delete next[kind];
    }
    live = api;
    return api;
  }

  FM.life = {
    create, RATES, CAPS, BEACH, BEACH_RANGES, LANE_BOTTOM, TRIGGERS, VISITS, LEASH_M, OUTDOOR, OUTING_MS, OUTING_MAX_MS, STORM_OUTING_MS, STORM_OUTING_MAX_MS, REST_MS, dryLine, throwBounds, nameTag, easeSlow,
    trigger: (kind, options) => Boolean(live && live.trigger(kind, options)),
    interaction: (m) => Boolean(live && live.interaction(m)),
    // The chat asked for a state that takes her out in the rain (#618): an outing from under the umbrella.
    outing: (state) => Boolean(live && live.outing(state)),
    get outingState() {
      return live ? live.outingState : null;
    },
    // Who is visiting Estelita right now ({ kind, name, state, throws, hood }), for the dev center.
    get visiting() {
      return live ? live.visiting : null;
    },
    get friend() {
      return live ? live.friend : null;
    },
    // The fetch ball when it is not in a hand ({ state, x, y, shadowY, r }), for the dev center.
    get ball() {
      return live ? live.ball : null;
    },
    // The drawn bodies on the beach (#609): [{ id, kind, x, y, heading, crouch, sit, walking }], no names.
    bodies: () => (live ? live.bodies() : []),
    // Every paw and foot on the sand but Estelita's (#703): [{ id, X, Z, down }].
    feet: () => (live ? live.feet() : []),
    // The beach groups on the beach right now (scene/families.js), for the dev center and the tests.
    get families() {
      return live ? live.families : null;
    },
    // Whose turn it is on the beach ({ on, paused, calmUntil }), for the dev center's debug view and the tests (#656).
    get turn() {
      return live ? live.turn : null;
    },
    // How many walkers and dogs the watchdog freed since the page loaded (#368).
    get stuck() {
      return live ? live.stuck : 0;
    },
    // The resets since the last call, each a kind of body and a band of the frame (#391), drained.
    freed: () => (live ? live.freed() : []),
    // Who is greeting with a gesture right now: [{ id, kind, start, duration, phase, speed }].
    get gestures() {
      return live ? live.gestures : [];
    },
    get density() {
      return live ? live.density : null;
    },
    setDensity: (d) => live && live.setDensity(d),
    get beach() {
      return live ? live.beach : null;
    },
    setBeach: (b) => live && live.setBeach(b),
    clear: () => live && live.clear(),
  };
})(typeof self !== "undefined" ? self : this);
