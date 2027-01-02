// Estelita's dog friends. Someone comes with their dog, lets it loose near her, and the two play for a long
// while, one routine after another: a game of tag along the shore (play bow, run, face to face, roles swap), play bows
// and fake lunges, play-wrestling on their feet with open mouths, tug-of-war with a stick, running the foam
// together, a ball the person throws for both, resting side by side panting. Then the friend goes home on the
// leash. The friend's temperament (shy, playful, hyper, puppy) changes the speed, the mix and the rests.
//
// Only friendly play, ever: the routines below are the whole repertoire, and none has the dogs on top of
// each other or one nosing the other's rear (a quick nose-to-nose hello is the only greeting). The chaser
// runs beside and behind the runner, never onto it. tests/friends.test.js checks both the list and the
// geometry frame by frame.
//
// life.js owns the bodies (the person and the dog are ordinary beach entities) and asks a session, every
// frame, where each dog goes and how: FM.friends.createSession(options) returns { update, updateOwner,
// updateDog, interest, draw, … }.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const W = 1280;
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

  const GAIT_MS = { walk: 1.0, trot: 1.9, run: 4.2 }; // the friend's speeds, m/s, before its temperament
  const CHASE_X = [300, 980]; // screen x range of the chase legs: the shore's strip, short of the umbrella on the right
  const EDGE_X = 130; // px: the game's spots stay this far inside the screen's left and right edges
  const PILE_CLEAR_M = 0.9; // m from a pier pile's side to any spot of the game (#368)
  const STEP_BACK_MS = 1.2; // m/s: the friend steps back from her body this fast (#368)
  // #646: facing her way, the friend's nose (NOSE_AHEAD_M ahead of its middle) never stays this near her rear
  // (REAR_BACK withers behind hers): it sidesteps across her body, at most STEP_BACK_MS.
  const REAR_CLEAR_M = 0.45;
  const NOSE_AHEAD_M = 0.4;
  const REAR_BACK = 0.56;
  const BALL_TURN_MS = 1500; // the ball on the sand between them: each lets the other have a go this long (#368)
  // Still on the sand after this many turns (neither mouth gets down to it: on the dune's slope by the pier, at the
  // screen's edge): the owner goes over and picks it up themselves, and the game goes on (#391).
  const BALL_LEFT_MS = 4 * BALL_TURN_MS;
  const SPOT_MS = 6000; // standing short of a spot of the game this long, they move on (#368)
  const ROUND_AFTER_MS = 1500; // the friend held by its owner this long short of its spot steps round them (#553)
  const ROUND_MS = 1200; // ... this long at a time, ROUND_TURN off its way
  const ROUND_TURN = 1.4;
  const ROUND_FAR_M = 0.5; // m: closer to its spot than this, the game's own small steps (a lunge, a shift) are not a way to walk
  const ROUND_NEAR_M = 1.6; // m: its owner this close is what holds it
  const ROUND_EDGE_PX = 12; // px: this close to the lane's bottom there is no way round below
  const SPOT_NEAR_M = 0.5; // m: Estelita this close to her spot has reached it
  const SPOT_MOVED_M = 0.3; // m: moved this much, they are still getting somewhere
  const OWNER_CLEAR_M = 0.8; // m: the bows' spots stay this far from the friend's owner (its footprint and the friend's body)
  const CHASE_GAP = 0.85; // m from the spot where they face each other to each dog
  const STICK_M = 0.7; // m: the tug's stick, its fixed real length (#589)
  const STICK_THICK_M = 0.05; // m: thick enough to read as wood
  // Its colour comes from the light alone, darkening toward a deep brown, never toward the night's blue: under a
  // cloudy sky the blue mix turned it grey (#589).
  const STICK_BROWN = "#6a4628";
  const STICK_DUSK = "#2e1d0f";
  const STICK_GRAB = 0.05; // the pull starts with the mouths within this share of the stick's length ...
  const STICK_SETTLE_MS = 300; // ... for this long
  const STICK_DRIFT = 0.1; // the mouths further apart than the stick by this share: the pull ends (win_and_run)
  const STICK_STEP_MS = 0.6; // m/s: the friend's last steps that put its mouth on its end of the stick
  // #606: the small moves of bows and wrestle (goals marked step: true) are walked to within this much of the
  // spot, not stopped 0.25 m short of it as a run is: a lunge or a shift shorter than that was never walked.
  const STEP_NEAR_M = 0.06;
  const FAR_M = 0.25; // m: any other goal this close is reached
  const LUNGE_M = 0.55; // m: a fake lunge of bows, toward the other dog and back
  const BOW_GAP = 0.85; // m from the middle of bows to each dog's spot
  const WRESTLE_ARC = 0.7; // rad: the friend shifts this far either way round her front
  const WRESTLE_CHORD_M = 0.42; // m: each shift moves the friend at least this much
  const WRESTLE_STEP_M = [0.15, 0.25]; // m: her small step now and then, kept within WRESTLE_ROAM_M of the start
  const WRESTLE_ROAM_M = 0.5;
  const WRESTLE_SHIFT_PX = 12; // a shift of the friend shorter than this on screen does not read: she steps too
  const LYING = ["sit", "down", "rest"]; // Estelita's low stills: she gets up only to go somewhere
  // The rest (#611): short and alive. Each dog lies on its own spot on open sand, this far from every pile's side,
  // REST_MARGIN_M clear of the other's drawn outline; every FIDGET_MS one of them does something a viewer sees
  // (FIDGETS, each FIDGET_DUR_MS long); the last REST_RISE_MS they get up and shake or stretch.
  const REST_PILE_M = 1.5;
  const REST_MARGIN_M = 0.3;
  const REST_SLACK_M = 0.3; // a dog stops this short of its spot at most (or a nudge moves it): the spots keep it
  const REST_HALF = 0.8; // a lying dog's drawn half length (nose or rear to its middle), in withers
  const REST_RISE_MS = 2400;
  const FIDGET_MS = [2000, 4000];
  const FIDGET_DUR_MS = [1000, 2500];
  const FIDGETS = ["look_sea", "look_other", "look_owner", "ear_flick", "tail_thump", "paw_stretch", "roll_side"];
  const LOOK_MIN = 0.5; // rad: a look closer than this to straight ahead would not read; another fidget then
  // The owner's beats (#611): every BEAT_MS, while they hold neither the ball nor the leash, they do something a
  // viewer sees: a step of BEAT_STEP_M, never farther than BEAT_ANCHOR_M from where they first stood; a look at the
  // sea; crouching by their dog while it rests; or a glance at the dogs with a short gesture (FM.human.greeting).
  const BEAT_MS = [4000, 7000];
  const BEAT_STEP_M = [0.5, 1.5];
  const BEAT_ANCHOR_M = 1.5;
  const BEAT_CROUCH_M = 2.5; // their dog this close: they crouch by it
  const BEAT_CLEAR_M = 2.0; // a step never ends this close to either dog
  // ballEdge: how much the temper tilts Estelita's chance to get the thrown ball (#555): a puppy gets there later,
  // a hyper dog earlier.
  const TEMPERAMENTS = {
    playful: { speed: 1, ballEdge: 0, weights: { chase: 3, bows: 2, wrestle: 2, tug: 2, foam: 2, ball: 2 }, routines: [3, 5], rest: [12, 16] },
    shy: { speed: 0.85, ballEdge: 0, weights: { chase: 1, bows: 3, wrestle: 0.5, tug: 1, foam: 2, ball: 1.5 }, routines: [2, 4], rest: [14, 18] },
    hyper: { speed: 1.1, ballEdge: -0.08, weights: { chase: 4, bows: 1, wrestle: 2, tug: 2, foam: 3, ball: 3 }, routines: [4, 6], rest: [10, 13] },
    puppy: { speed: 0.8, ballEdge: 0.08, size: 0.6, weights: { chase: 2, bows: 4, wrestle: 2, tug: 3, foam: 1, ball: 1 }, routines: [3, 4], rest: [12, 17] },
  };
  // The thrown ball's favourite (#555): "her" or "friend", about even, tilted by the friend's temper, and never the
  // same one more than 2 throws in a row (history: the winners so far, oldest first). Pure: the session draws it
  // from its own stream at each throw.
  const BALL_STREAK = 2;
  function drawFavourite(rnd, history, temper) {
    const last = history.slice(-BALL_STREAK);
    if (last.length === BALL_STREAK && last.every((w) => w === last[0])) return last[0] === "her" ? "friend" : "her";
    const edge = (TEMPERAMENTS[temper] && TEMPERAMENTS[temper].ballEdge) || 0;
    return rnd() < 0.5 + edge ? "her" : "friend";
  }
  // The one who is not the favourite trots while it is not this much (m) farther from the ball than the favourite,
  // and waits BALL_WAIT_M beside it, off the favourite's way, until the favourite has it (#555).
  const BALL_MARGIN_M = 0.6;
  const BALL_WAIT_M = 1.8;
  const TUG_RUN_MAX_MS = 7000; // a tug's run with the stick lasts this long at most before they pull again
  const TUG_GRAB_MAX_MS = 6000; // ... and its grab this long: mouths that never settle on the stick end it in a run (#553)
  const BALL_AT_M = 0.9; // the favourite this close to the ball is at it: the turns of #368 may start
  const BALL_AWAY_M = 0.15; // m past BALL_AT_M: the favourite has left the ball again (#646)
  const ALONG_M = 1.2; // m from the one bringing the ball back the other one keeps (#646: beside it when ahead)
  const DUNE_CLEAR_M = 0.6; // m past the dune's foot the thrown ball lands, at the least
  // The repertoire: how long each routine lasts (s) and the moves in it.
  const ROUTINES = {
    hello: { seconds: [5, 7], moves: ["approach", "nose_to_nose", "play_bow"] },
    chase: { seconds: [60, 120], moves: ["run_after", "swap_roles", "zoomies"] },
    bows: { seconds: [40, 75], moves: ["play_bow", "fake_lunge", "bounce_back"] },
    wrestle: { seconds: [45, 90], moves: ["face_off", "circle", "mouth_play", "paw_tap"] },
    tug: { seconds: [40, 75], moves: ["grab_stick", "pull", "win_and_run", "chase_the_stick"] },
    foam: { seconds: [50, 100], moves: ["run_to_foam", "run_from_foam"] },
    ball: { seconds: [60, 120], moves: ["throw", "race", "carry_back", "chase_the_carrier", "drop"] },
    rest: { seconds: [10, 18], moves: ["lie_down", "pant", "fidget", "rise"] }, // short and alive (#611)
  };
  // Coat colors a viewer can ask for ("un golden", "una perrita negra").
  const COATS = { black: "#221e1b", brown: "#7a4a2a", chocolate: "#4a2f1c", golden: "#d49a55", cream: "#e8d3a8", white: "#efeae2", grey: "#8a8a86" };
  const BREEDS = ["lab", "chocolate", "golden", "shepherd", "street", "white", "terrier", "dachshund"];

  const pickWeighted = (rnd, weights) => {
    const entries = Object.entries(weights);
    let r = rnd() * entries.reduce((a, [, w]) => a + w, 0);
    for (const [k, w] of entries) if ((r -= w) <= 0) return k;
    return entries[entries.length - 1][0];
  };

  // options: { rnd, report, temperament?, breed?, color?, name?, owner? (the requester's name), wake (a viewer's
  // request wakes her up; the automatic ones do not), plan? }
  // The friend's leash, as a small state machine. "arriving": clipped on the dog while they walk in. At the
  // spot the owner stops and bends down to "unclipping"; the leash comes off and stays in their hand ("free").
  // To go, the owner "calling" with an arm gesture until the dog is back, bends down to "clipping" it on, and
  // they walk off ("away"). Pure: leashStep(lg, { t, standing, leaving, dist }) returns the next state; the
  // flags crouch, wave, onDog and held say what to draw (onDog: the leash joins the dog and the hand; held:
  // the owner has it in hand, hanging when the dog is loose).
  const UNCLIP_MS = 1600;
  const PICK_REACH_M = 0.5; // how far from their feet a crouched person's hand reaches a ball on the sand
  const REACH_SHORT_MS = 2000; // crouched this long and the hand still short of the ball: they step closer (#368)
  const REACH_SHORTER = 0.75; // ... to this much of the distance they crouched at
  // Still short after that (the drawn hand cannot get down to a ball at their toes, or one straight up the beach
  // from them): they step to the ball's own row, REACH_SIDE_M beside it along the beach, where the hand reaches
  // it, and the other side the next time (#391).
  const REACH_SIDE_M = 0.28;
  // Crouched within reach of it this many tries and the drawn hand still not on it (on the dune's slope by the
  // pier, the sand under the ball sits higher or lower than under their feet): the hand closes on it there (#391).
  const REACH_TRIES = 4;
  const REACH_SLACK_M = 0.08; // m: crouched, a nudge this far from the ball does not stand them up
  const STEP_IN_M = 1.0; // the ball this close: the owner steps straight to it, not along the beach (#368)
  const STEP_IN_MS = 0.6; // m/s: that step
  const STEP_STALL_MS = 1500; // stepping in to it and no closer this long: they reach for it from there (#606)
  // Walking along the beach to a ball up or down it from them and not WALK_GAIN_M closer in WALK_STALL_MS (their lane
  // held below its row, a body in the way): they step straight to it instead, as from a step or two (#556).
  const WALK_STALL_MS = 3000;
  const WALK_GAIN_M = 0.25;
  const CLIP_MS = 1500;
  const IDLE_MS = [5000, 10000]; // the owner watching bows or wrestle changes posture this often (#606)
  const IDLE_KINDS = ["shift", "clap", "wave"];
  const IDLE_FOR_MS = { shift: 1600, clap: 1200, wave: 1500 };
  const SHIFT_M = 0.1; // the weight shift's step to the side, and back
  const SHIFT_MS = 0.3; // m/s: that step
  const CALL_MS = 1200; // the arm gesture lasts at least this long
  const CLIP_DIST = 1.1; // m between owner and dog to clip it on
  const LEASH_FLAGS = {
    arriving: { crouch: 0, wave: 0, onDog: true },
    unclipping: { crouch: 1, wave: 0, onDog: true },
    free: { crouch: 0, wave: 0, onDog: false },
    calling: { crouch: 0, wave: 1, onDog: false },
    clipping: { crouch: 1, wave: 0, onDog: false },
    away: { crouch: 0, wave: 0, onDog: true },
  };
  function leashFlags(state, since) {
    return { state, since, held: true, ...LEASH_FLAGS[state] };
  }
  function createLeash() {
    return leashFlags("arriving", 0);
  }
  // free: nobody is in the space the owner keeps to crouch (#609; true when not told).
  function leashStep(lg, { t, standing, leaving, dist, free = true }) {
    switch (lg.state) {
      case "arriving":
        return standing && free ? leashFlags("unclipping", t) : lg;
      case "unclipping":
        return t - lg.since >= UNCLIP_MS ? leashFlags("free", t) : lg;
      case "free":
        return leaving ? leashFlags("calling", t) : lg;
      case "calling":
        return dist <= CLIP_DIST && t - lg.since >= CALL_MS && free ? leashFlags("clipping", t) : lg;
      case "clipping":
        return t - lg.since >= CLIP_MS ? leashFlags("away", t) : lg;
      default:
        return lg;
    }
  }

  // The stick's brown under a light of 0 (night) to 1 (noon): it keeps its hue and its contrast with the sand.
  function stickColor(light) {
    const l = clamp(Number.isFinite(light) ? light : 1, 0, 1);
    return FM.beach.mixColor(STICK_BROWN, STICK_DUSK, clamp((1 - l) * 1.25, 0, 1));
  }

  function createSession(options) {
    const rnd = options.rnd || Math.random;
    const report = options.report || (() => {});
    const temper = TEMPERAMENTS[options.temperament] ? options.temperament : pickWeighted(rnd, { playful: 4, shy: 2, hyper: 2, puppy: 2 });
    const T = TEMPERAMENTS[temper];
    const breedKey = BREEDS.includes(options.breed) ? options.breed : BREEDS[Math.floor(rnd() * BREEDS.length)];
    const base = FM.estelita.BREEDS[breedKey];
    const breed = { ...base, ...(COATS[options.color] && { coat: COATS[options.color] }), ...(T.size && { withers: base.withers * T.size }) };
    const K = FM.estelita.K;
    // Nose to nose: her half length and the friend's (a puppy or a terrier comes closer than a shepherd).
    const NOSE_TO_NOSE = 0.74 * FM.space.SIZE.estelitaWithers + 0.75 * breed.withers;
    // Lying side by side at rest: their middles this far apart, so neither outline is drawn over the other (#611).
    const REST_GAP_M = REST_HALF * (FM.space.SIZE.estelitaWithers + breed.withers) + REST_MARGIN_M;

    const s = {
      temperament: temper, breedKey, name: options.name || null, ownerName: options.owner || null, wake: Boolean(options.wake),
      phase: "arriving", leash: createLeash(), routine: null, done: false, plan: [], owner: null, dog: null, ball: null, stick: null, leaveEarly: false,
      fav: null, ballWins: [], fetches: { her: 0, friend: 0 },
      moveT: 1, // ms the dogs have moved (each frame's dt, which scene/main.js caps), never 0: the ball's turns count on it
    };
    // options.plan (dev center and tests): the routines to play, in order.
    const asked = Array.isArray(options.plan) ? options.plan.filter((r) => ROUTINES[r] && r !== "hello") : [];
    const n = asked.length ? 0 : T.routines[0] + Math.floor(rnd() * (T.routines[1] - T.routines[0] + 1));
    s.plan.push(...asked);
    let last = null;
    for (let i = 0, energetic = 0; i < n; i++) {
      if (energetic >= 2) {
        s.plan.push("rest");
        energetic = 0;
      }
      const weights = { ...T.weights };
      if (last) delete weights[last];
      last = pickWeighted(rnd, weights);
      s.plan.push(last);
      energetic++;
    }

    // ---- geometry on the sand ------------------------------------------------------------------------------
    const G = (x, y) => FM.space.toGround(x, y);
    const P = (X, Z) => FM.space.fromGround(X, Math.max(1, Z));
    const dist = (a, b) => Math.hypot(a.X - b.X, a.Z - b.Z);
    // A spot on dry sand, on screen (off its edge bands), above the overlay cards, clear of the pier's piles.
    function onSand(X, Z, t, env) {
      const [x0] = P(X, Z);
      const x = clamp(x0, EDGE_X, W - EDGE_X);
      const foam = FM.beach.shoreline(t, env.waves, x);
      const y = clamp(P(X, Z)[1], foam + 22, FM.life.LANE_BOTTOM - 4);
      const g = G(x, y);
      const p = clearOfPiles(g);
      if (p === g) return g;
      const [px, py] = P(p.X, p.Z);
      const fx = clamp(px, EDGE_X, W - EDGE_X);
      // Kept on the sand again, it may fall back by a pile: then it moves along the shore, away from it.
      return clearOfPiles(G(fx, clamp(py, FM.beach.shoreline(t, env.waves, fx) + 22, FM.life.LANE_BOTTOM - 4)), true);
    }
    // The piles standing on the sand by the left edge are no place for the game either (#368): a spot by one is
    // pushed out to a dog's length from it, so neither dog waits there behind a pile for the other.
    // alongShore: out along X only (to the right, into the frame, from a pile left of it), its Z kept.
    function clearOfPiles(p, alongShore = false) {
      const piles = FM.pier && FM.pier.near ? FM.pier.near() : [];
      for (const pile of piles) {
        const c = G(pile.x, pile.y);
        const reach = pile.r + PILE_CLEAR_M;
        const d = dist(p, c);
        if (d >= reach) continue;
        if (alongShore) p = { X: c.X + Math.sqrt(reach * reach - (p.Z - c.Z) ** 2) * (P(p.X, p.Z)[0] < pile.x && pile.x > EDGE_X * 2 ? -1 : 1), Z: p.Z };
        else p = { X: c.X + ((p.X - c.X) / (d || 1)) * reach, Z: c.Z + ((p.Z - c.Z) / (d || 1)) * reach };
      }
      return p;
    }
    // A spot for her out of the piles' corner: toward the friend, step by step, until it is clear of it (#609).
    function awayFromPiles(her, fr) {
      let p = her;
      for (let i = 0; i < 12 && options.byPiles(p); i++) p = toward(p, fr, Math.min(0.4, Math.max(0.05, dist(p, fr) - NOSE_TO_NOSE)));
      return p;
    }
    // Nor anyone who stays put on the sand (options.stayingPut: someone in a beach chair, a beach group), for the
    // thrown ball: on their feet no mouth gets to it, and both dogs stood by it, still, until the game ran out. A
    // spot by one is pushed out to a dog's length from their body.
    function clearOfStill(p) {
      const still = options.stayingPut ? options.stayingPut() : [];
      for (const b of still) {
        const c = G(b.x, b.y);
        const reach = b.r + PILE_CLEAR_M;
        const d = dist(p, c);
        if (d < reach) p = { X: c.X + ((p.X - c.X) / (d || 1)) * reach, Z: c.Z + ((p.Z - c.Z) / (d || 1)) * reach };
      }
      return p;
    }
    // Someone staying put whose body a spot is on (within a dog's length of it), else null.
    function stillAt(p) {
      const still = options.stayingPut ? options.stayingPut() : [];
      for (const b of still) {
        const c = G(b.x, b.y);
        if (dist(p, c) < b.r + PILE_CLEAR_M - 0.01) return { c, reach: b.r + PILE_CLEAR_M };
      }
      return null;
    }
    // Where the thrown ball lands: clear of the umbrella, the people who stay put, the piles and the dune, within the
    // throw (aim). The throw's bounds can pull a spot pushed off someone back onto them (by the edge of the frame or
    // the dry sand's row): then the spot goes round them, the nearest place around their body that the throw keeps
    // clear of it.
    function throwSpot(g, aim) {
      const place = (p) => aim(clearOfDune(clearOfPiles(clearOfStill(clearOfUmbrella(p)))));
      const spot = place(g);
      const on = stillAt(spot);
      if (!on) return spot;
      let best = null;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const q = place({ X: on.c.X + Math.cos(a) * (on.reach + 0.1), Z: on.c.Z + Math.sin(a) * (on.reach + 0.1) });
        if (!stillAt(q) && (!best || dist(q, spot) < dist(best, spot))) best = q;
      }
      return best || spot;
    }
    // Nor the dune by the pier, for the thrown ball (#555): on its slope her mouth does not get down to it (she stands
    // higher than it lies), so a ball there only ever went to the friend. A spot on it moves along the shore to just
    // past its foot, on the beach's side.
    function clearOfDune(p) {
      const D = FM.beach.DUNE;
      if (!D || !FM.beach.heightAt || FM.beach.heightAt(p.X, p.Z) <= 0) return p;
      const dz = (p.Z - D.Z) / D.rz;
      return { X: D.X + D.rx * Math.sqrt(Math.max(0, 1 - dz * dz)) + DUNE_CLEAR_M, Z: p.Z };
    }
    // The umbrella's pole and shade are no place for the game: a point inside them is pushed out to their edge.
    function clearOfUmbrella(p) {
      const at = FM.beach.UMBRELLA;
      if (!at) return p;
      const u = G(at[0], at[1]);
      const reach = FM.space.FOOTPRINT.umbrellaShade + 0.9;
      const d = dist(p, u);
      return d >= reach ? p : { X: u.X + ((p.X - u.X) / (d || 1)) * reach, Z: u.Z + ((p.Z - u.Z) / (d || 1)) * reach };
    }
    // A spot on the strip of sand along the foam at screen x, dz meters across it (toward the camera is +).
    function shoreSpot(x, t, env, dz = 0) {
      const cx = clamp(x, CHASE_X[0], CHASE_X[1]);
      const g = G(cx, FM.beach.shoreline(t, env.waves, cx) + 50);
      return clearOfUmbrella(onSand(g.X, g.Z + dz, t, env));
    }
    const toward = (a, b, d) => {
      const l = dist(a, b) || 1;
      return { X: a.X + ((b.X - a.X) / l) * d, Z: a.Z + ((b.Z - a.Z) / l) * d };
    };
    // o ahead of the carrier c on its way to `to` (#646): a spot ALONG_M toward o lies on the carrier's own way there,
    // so o would lead it with the carrier's nose at its rear.
    function onItsWay(c, o, to) {
      const l = dist(c, to);
      return l >= 0.3 && (o.X - c.X) * (to.X - c.X) + (o.Z - c.Z) * (to.Z - c.Z) > 0;
    }
    // ALONG_M beside the carrier c, square to its way to `to`, on the side o is on (the other side when that one is
    // off the sand; toward o when neither is on it).
    function beside(c, o, to, t, env) {
      const l = dist(c, to);
      const ux = (to.X - c.X) / l;
      const uz = (to.Z - c.Z) / l;
      const side = Math.sign((o.X - c.X) * -uz + (o.Z - c.Z) * ux) || 1;
      for (const sd of [side, -side]) {
        const p = { X: c.X - uz * sd * ALONG_M, Z: c.Z + ux * sd * ALONG_M };
        const q = onSand(p.X, p.Z, t, env);
        if (dist(q, p) < 0.3) return q;
      }
      return toward(c, o, ALONG_M);
    }
    const faceFrom = (a, b) => Math.atan2((P(b.X, b.Z)[1] - P(a.X, a.Z)[1]) / K, P(b.X, b.Z)[0] - P(a.X, a.Z)[0]);

    // The rest's spots (#611): a middle on open sand, each dog REST_GAP_M / 2 from it along the shore, both on
    // screen inside the EDGE_X bands, REST_PILE_M from every pile's side and out of the umbrella's shade. The
    // nearest such middle to where they are; none (a beach with no room), the play spot as before.
    function restSpots(t, env, her, fr) {
      const piles = FM.pier && FM.pier.near ? FM.pier.near() : [];
      const shade = FM.beach.UMBRELLA ? G(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]) : null;
      const left = her.X <= fr.X;
      const ok = (p) => {
        const [x, y] = P(p.X, p.Z);
        if (x < EDGE_X + 20 || x > W - EDGE_X - 20) return false;
        if (y < FM.beach.shoreline(t, env.waves, x) + 22 || y > FM.life.LANE_BOTTOM - 4) return false;
        if (piles.some((pile) => dist(p, G(pile.x, pile.y)) - pile.r < REST_PILE_M + REST_SLACK_M)) return false;
        return !shade || dist(p, shade) >= FM.space.FOOTPRINT.umbrellaShade + 0.9;
      };
      const pair = (c) => {
        const a = { X: c.X - REST_GAP_M / 2, Z: c.Z };
        const b = { X: c.X + REST_GAP_M / 2, Z: c.Z };
        return left ? { her: a, friend: b } : { her: b, friend: a };
      };
      const c0 = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
      for (let i = 0; i <= 64; i++) {
        const dx = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.25;
        for (const dz of [0, 0.5, -0.5, 1, -1]) {
          const at = pair({ X: c0.X + dx, Z: c0.Z + dz });
          if (ok(at.her) && ok(at.friend)) return at;
        }
      }
      return pair(c0);
    }

    // The fidgets and the owner's beats draw from a stream of their own (by the dog, the time and a count, as
    // scene/life.js's gestureRandom does), so the beach's seeded luck (who comes, what they play) stays as it was.
    let beats = 0;
    function beatRandom(t) {
      let x = (Math.imul((s.dog && s.dog.id) || 1, 2654435761) ^ Math.imul(Math.floor(t), 40503) ^ Math.imul(++beats, 97)) >>> 0;
      return () => {
        x = (x + 0x6d2b79f5) >>> 0;
        let z = x;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
      };
    }

    // The dogs' footprints, her own and the friend's: closer than this their bodies overlap (keepApart's gap).
    const footGap = () => FM.space.FOOTPRINT.estelita + breed.withers * 0.7;
    // A goal of the game `far` meters away is reached: a step's own threshold for the small moves, FAR_M for the
    // rest (the walk and moveOn's "short of the spot" agree on it).
    const arrivedAt = (g, far) => far <= (g && g.step ? STEP_NEAR_M : FAR_M);

    function start(name, t) {
      const [lo, hi] = name === "rest" ? T.rest : ROUTINES[name].seconds;
      s.routine = { name, t0: t, until: t + (lo + rnd() * (hi - lo)) * 1000 };
      s.stick = null;
      report({ kind: "friend", phase: "routine", routine: name, name: s.name });
    }

    // The tug's grab (#589): the pair's middle on the sand, each dog on the side it already is, the centres as far
    // apart as two half lengths plus the stick (corrected each frame from the measured mouths).
    function grabStick(r, t, env, her, fr) {
      r.mode = "grab";
      r.nearSince = 0;
      r.grabSince = t;
      r.side = her.X < fr.X ? 1 : -1;
      r.off0 = NOSE_TO_NOSE + STICK_M;
      if (!r.off) r.off = r.off0;
      r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
    }
    // A mouth point on the ground (at its dog's row), and its height above it in metres.
    function mouthGround(dog) {
      const m = FM.ball.mouthAnchor(dog);
      return G(m.x, m.row);
    }
    function mouthHeight(dog) {
      const m = FM.ball.mouthAnchor(dog);
      return (m.row - m.y) / FM.space.ppm(m.row);
    }
    // The distance between the two mouth points, in metres: along the ground and up, since a small dog's mouth is
    // lower than hers and the stick joins the two (#589). Null before both are drawn.
    function measureMouths(dogInfo, fr) {
      if (!dogInfo || !dogInfo.body || !dogInfo.body.mouth || !fr || !fr.body || !fr.body.mouth) return null;
      return Math.hypot(dist(mouthGround(dogInfo), mouthGround(fr)), mouthHeight(dogInfo) - mouthHeight(fr));
    }
    // How far apart along the ground the mouths must be for the stick's length between them.
    function stickReach(dogInfo, fr) {
      const dh = mouthHeight(dogInfo) - mouthHeight(fr);
      return Math.sqrt(Math.max(STICK_M * STICK_M - dh * dh, (0.5 * STICK_M) ** 2));
    }

    // ---- what each dog does, frame by frame ----------------------------------------------------------------
    // Returns { friend: goal, her: goal }; a goal is { at: ground point, gait, still, face (angle, "other" or
    // null), mouth }.
    function plan(t, env, her, fr, owner) {
      const r = s.routine;
      const other = "other";
      if (s.phase === "hello") {
        // Nose to nose, a sniff, a bow: the only greeting, out of the umbrella's shade like every game (#554). By the
        // pier's piles she steps out from them first, toward the friend, and they meet further into the beach (#609).
        if (!r.at) {
          const spot = clearOfUmbrella(her);
          r.at = options.byPiles && options.byPiles(spot) ? awayFromPiles(spot, fr) : spot;
        }
        const meet = toward(r.at, fr, NOSE_TO_NOSE);
        return { friend: { at: meet, gait: "trot", still: t - r.t0 > 3500 ? "bow" : "stand", face: other }, her: { at: r.at, gait: "trot", still: "stand", face: other } };
      }
      if (s.phase === "leaving") {
        const front = toward(owner, fr, 0.8);
        return { friend: { at: front, gait: "trot", still: "stand", face: null }, her: { at: clearOfUmbrella(her), gait: "trot", still: "stand", face: other } };
      }
      const k = (t - r.t0) / 1000;
      switch (r.name) {
        case "chase": {
          // A game of tag along the shore, in legs. It opens with a play bow (down on the elbows, tails up, mouths
          // open), then one dog runs a leg parallel to the water with the other close behind, bouncing from side
          // to side. At the end of the leg they stop face to face for a moment, the roles swap and they are off
          // again the other way; every other stop begins with another bow. Always on the shore's strip.
          if (!r.stage) {
            const mid = (P(her.X, her.Z)[0] + P(fr.X, fr.Z)[0]) / 2;
            Object.assign(r, { stage: "bow", stageAt: t, dir: mid < W / 2 ? 1 : -1, lead: rnd() < 0.5 ? "her" : "friend", legs: 0, c: shoreSpot(mid, t, env) });
            report({ kind: "friend", phase: "bow", name: s.name });
          }
          const el = (t - r.stageAt) / 1000;
          const leader = r.lead === "her" ? her : fr;
          const pair = (lead, chase) => (r.lead === "her" ? { her: lead, friend: chase } : { friend: lead, her: chase });
          if (r.stage !== "run") {
            // Face to face along the shore, the one who leads next on the side it will run to.
            const bowing = r.stage === "bow";
            const face = (dx) => ({ at: clearOfUmbrella(onSand(r.c.X + dx, r.c.Z, t, env)), gait: "trot", still: bowing ? "bow" : "stand", face: other, mouth: 0.8 });
            if (el > (bowing ? 1.9 : 1.4)) {
              if (!bowing) {
                r.lead = r.lead === "her" ? "friend" : "her";
                r.dir = -r.dir;
                report({ kind: "friend", phase: "swap", runner: r.lead });
              }
              if (!bowing && r.legs % 2 === 0) {
                r.stage = "bow";
                report({ kind: "friend", phase: "bow", name: s.name });
              } else {
                const from = P(r.c.X + r.dir * CHASE_GAP, r.c.Z)[0];
                r.runTo = clamp(from + r.dir * (300 + rnd() * 160), CHASE_X[0], CHASE_X[1]);
                if (Math.abs(r.runTo - from) < 140) {
                  r.dir = -r.dir;
                  r.runTo = clamp(from + r.dir * 300, CHASE_X[0], CHASE_X[1]);
                }
                r.stage = "run";
                r.legs++;
              }
              r.stageAt = t;
            }
            return pair(face(r.dir * CHASE_GAP), face(-r.dir * CHASE_GAP));
          }
          // Running: the leader weaves a little (the bounce), the chaser stays a few steps behind it, a bit up the
          // beach from the line, never onto it.
          const lx = P(leader.X, leader.Z)[0];
          const weave = Math.sin(el * 2.8) * 0.3;
          const run = (x, dz) => ({ at: shoreSpot(x, t, env, dz), gait: "run", still: "alert", face: null, mouth: 0.7 });
          if (Math.abs(lx - r.runTo) < 40 || el > 9) {
            r.stage = "stop";
            r.stageAt = t;
            r.c = { X: leader.X - r.dir * CHASE_GAP, Z: leader.Z };
          }
          return pair(run(r.runTo, weave), run(lx - r.dir * 85, 0.7 - weave * 0.3));
        }
        case "bows": {
          // Play bows and fake lunges, by turns: each 3.2 s one dog bows on its spot while the other makes a
          // quick lunge toward it and bounces back to its own spot (#606: steps the dogs really walk).
          if (!r.c) {
            r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
            // Neither spot on the owner standing by them: the pair moves off along the beach (#589, seen in the
            // six-hour run: the friend held short of its spot by its own person, for good).
            if (owner && Math.abs(r.c.Z - owner.Z) < OWNER_CLEAR_M && Math.abs(r.c.X - owner.X) < BOW_GAP + OWNER_CLEAR_M) {
              const away = r.c.X >= owner.X ? 1 : -1;
              r.c = onSand(owner.X + away * (BOW_GAP + OWNER_CLEAR_M), r.c.Z, t, env);
            }
          }
          const a = { X: r.c.X - BOW_GAP, Z: r.c.Z };
          const b = { X: r.c.X + BOW_GAP, Z: r.c.Z };
          if (r.herLeft === undefined) r.herLeft = her.X < fr.X;
          const mineH = r.herLeft ? a : b;
          const mineF = r.herLeft ? b : a;
          const cycle = Math.floor(k / 3.2);
          const u = k % 3.2;
          const bowing = cycle % 2 ? "her" : "friend";
          const lunging = u >= 1.0 && u < 1.7;
          // The lunge stops short of the other dog by both footprints, so they never overlap.
          const lunge = (spot, to) => toward(spot, to, Math.max(0, Math.min(LUNGE_M, dist(spot, to) - footGap() - 0.1)));
          const g = (who, spot, to) => {
            const mine = who === bowing;
            return { at: !mine && lunging ? lunge(spot, to) : spot, step: true, gait: "trot", still: mine ? (u < 1.3 ? "bow" : "alert") : "stand", face: other, mouth: lunging ? 0.6 : 0 };
          };
          return { her: g("her", mineH, mineF), friend: g("friend", mineF, mineH) };
        }
        case "wrestle": {
          // Face to face, heads together, play-biting with open mouths. She holds her ground and turns to
          // follow; the friend shifts around her front from side to side (never behind her).
          // The friend's spot at angle th round her front, at `at`, and how far the sand (its edges, the foam, the
          // piles) pushes the arc's ends and middle in: by the screen's edge, a shift there would not move it.
          const arcSpot = (at, th) => ({ X: at.X + Math.cos(th) * NOSE_TO_NOSE, Z: at.Z + Math.sin(th) * NOSE_TO_NOSE * 0.7 });
          const arcPush = (at) => {
            const push = { X: 0, Z: 0 };
            for (const th of [r.th0 - WRESTLE_ARC, r.th0, r.th0 + WRESTLE_ARC]) {
              const p = arcSpot(at, th);
              const q = onSand(p.X, p.Z, t, env);
              push.X += q.X - p.X;
              push.Z += q.Z - p.Z;
            }
            return push;
          };
          if (!r.at) {
            r.th0 = Math.atan2(fr.Z - her.Z, fr.X - her.X);
            // Where she stands, moved off the sand's edge until the whole arc fits on the sand.
            let at = { X: her.X, Z: her.Z };
            for (let i = 0; i < 4; i++) {
              const push = arcPush(at);
              if (Math.hypot(push.X, push.Z) < 0.02) break;
              at = { X: at.X + push.X, Z: at.Z + push.Z };
            }
            r.at = at;
            r.at0 = at;
            r.th = r.th0;
            r.dir = rnd() < 0.5 ? -1 : 1;
            r.next = t;
            // Each shift a fixed share of the arc, enough for a chord of WRESTLE_CHORD_M round her front (#606).
            r.shift = Math.min(WRESTLE_ARC, 2 * Math.asin(Math.min(1, WRESTLE_CHORD_M / (2 * 0.7 * NOSE_TO_NOSE))));
          }
          if (t > r.next) {
            // Side to side round her front: the other way at the end of the arc.
            if (Math.abs(r.th + r.dir * r.shift - r.th0) > WRESTLE_ARC) r.dir = -r.dir;
            const was = arcSpot(r.at, r.th);
            r.th = clamp(r.th + r.dir * r.shift, r.th0 - WRESTLE_ARC, r.th0 + WRESTLE_ARC);
            // Across the screen's depth (the friend level with her, the arc running up and down) a shift is
            // foreshortened to a few pixels: she takes her small step with it then, so the game still reads.
            const now = arcSpot(r.at, r.th);
            const flat = Math.hypot(P(now.X, now.Z)[0] - P(was.X, was.Z)[0], P(now.X, now.Z)[1] - P(was.X, was.Z)[1]) < WRESTLE_SHIFT_PX;
            r.next = t + 2200 + rnd() * 2300;
            r.paw = rnd() < 0.3 ? t + 900 : 0;
            // Now and then she takes a small step too, toward the friend's side, or back toward where the game
            // began once she is half her room away from it; never where the arc would leave the sand.
            if (rnd() < 1 / 3 || flat) {
              const home = dist(r.at, r.at0) > WRESTLE_ROAM_M / 2;
              const a = home ? Math.atan2(r.at0.Z - r.at.Z, r.at0.X - r.at.X) : r.th + (rnd() - 0.5) * 0.8;
              const d = WRESTLE_STEP_M[0] + rnd() * (WRESTLE_STEP_M[1] - WRESTLE_STEP_M[0]);
              const to = { X: r.at.X + Math.cos(a) * d, Z: r.at.Z + Math.sin(a) * d };
              const step = dist(to, r.at0) <= WRESTLE_ROAM_M ? to : toward(r.at0, to, WRESTLE_ROAM_M);
              const push = arcPush(step);
              if (Math.hypot(push.X, push.Z) < 0.05) r.at = step;
            }
          }
          const spot = arcSpot(r.at, r.th);
          const f = onSand(spot.X, spot.Z, t, env);
          return {
            friend: { at: f, step: true, gait: "walk", still: r.paw && t < r.paw ? "bow" : "stand", face: other, mouth: 1 },
            her: { at: r.at, step: true, gait: "stroll", still: "stand", face: other, mouth: 1 },
          };
        }
        case "tug": {
          // Head to head first, the stick's length between the mouths (grab), then both pull; now and then one wins
          // and runs off with it, the other chases (#589). Drifting further apart than the stick ends the pull too.
          if (!r.mode) grabStick(r, t, env, her, fr);
          const gap = s.mouthGap;
          if (r.mode === "grab") {
            const near = gap !== null && s.settled && Math.abs(gap - STICK_M) <= STICK_GRAB * STICK_M;
            if (!near) r.nearSince = 0;
            else if (!r.nearSince) r.nearSince = t;
            if (near && t - r.nearSince >= STICK_SETTLE_MS) {
              r.mode = "pull";
              r.until2 = t + 4000 + rnd() * 3000;
            }
          }
          const drifted = r.mode === "pull" && gap !== null && gap > (1 + STICK_DRIFT) * STICK_M;
          // A grab whose mouths never settle on the stick's length (a head turned away, a friend parked at its spot's
          // limit) would hold both dogs still: after TUG_GRAB_MAX_MS the one carrying the stick runs off with it.
          // Only with the mouths measured (both dogs drawn): without that nothing says they do not settle.
          const stalled = r.mode === "grab" && gap !== null && t - r.grabSince > TUG_GRAB_MAX_MS;
          if ((r.mode === "pull" && (t > r.until2 || drifted)) || stalled) {
            const carrier = stalled && s.stick !== "between" ? s.stick : null;
            r.mode = "run";
            r.runSince = t;
            r.winner = carrier || (rnd() < 0.5 ? "her" : "friend");
            const w = r.winner === "her" ? her : fr;
            const side = rnd() < 0.5 ? -1 : 1;
            const run = 2.5 + rnd() * 1.5;
            const dz = (rnd() - 0.5) * 1.5;
            r.wp = onSand(w.X + side * run, w.Z + dz, t, env);
            // By the screen's edge the run would end where it stands (the sand's edge): it runs the other way (#606).
            if (dist(w, r.wp) < 1.5) r.wp = onSand(w.X - side * run, w.Z + dz, t, env);
            report({ kind: "friend", phase: "stick", winner: r.winner });
          } else if (r.mode === "run") {
            const w = r.winner === "her" ? her : fr;
            // Back to the grab once the winner is at its spot with the other beside it, or once the run has lasted
            // TUG_RUN_MAX_MS: someone on the sand may keep either from its spot, and both would stand still.
            if ((dist(w, r.wp) < 0.6 && dist(her, fr) < 1.6) || t - r.runSince > TUG_RUN_MAX_MS) grabStick(r, t, env, her, fr);
          }
          // Walking in to the grab, one dog carries it (she brings it, or the last winner keeps it) until the mouths
          // are close enough to hold it both, the next frame too: never a stick between two dogs further apart than it.
          const holdable = gap !== null && gap + s.mouthsPart <= (1 + STICK_DRIFT) * STICK_M;
          s.stick = r.mode === "run" || (r.mode === "grab" && !holdable) ? r.winner || "her" : "between";
          if (r.mode !== "run") {
            // Each on the side it already is, so nobody walks round the other; the friend's spot is taken from
            // where she stands, its offset corrected from the measured mouths while both stand (each breed's snout
            // differs). They pull in place: a sway of her spot had her stepping, and the mouths drifted apart.
            if (gap !== null && s.settled) r.off = clamp(r.off + (STICK_M - gap) * 0.2, r.off0 - STICK_M, r.off0 + STICK_M);
            const mouth = r.mode === "pull" ? 0.3 : 0.5;
            return {
              friend: { at: { X: her.X + r.side * r.off, Z: her.Z }, gait: "walk", still: "stand", face: other, mouth, grip: true },
              her: { at: { X: r.c.X - r.side * r.off0 * 0.5, Z: r.c.Z }, gait: "stroll", still: "stand", face: other, mouth },
            };
          }
          const w = r.winner === "her" ? her : fr;
          const back = toward(w, r.winner === "her" ? fr : her, 1.2);
          const after = { X: back.X - (back.Z - w.Z) * 0.6, Z: back.Z + (back.X - w.X) * 0.6 }; // beside, never at its tail
          const win = { at: r.wp, gait: "trot", still: "stand", face: null };
          const chase = { at: after, gait: "trot", still: "alert", face: other };
          return r.winner === "her" ? { her: win, friend: chase } : { friend: win, her: chase };
        }
        case "foam": {
          // Running the foam together along the shore, parallel to it: one leads, the other chases close behind,
          // they turn back at the ends and swap. They only step up the beach as far as the water comes.
          if (!r.x) {
            r.x = clamp((P(her.X, her.Z)[0] + P(fr.X, fr.Z)[0]) / 2, 320, W - 320);
            r.dir = rnd() < 0.5 ? -1 : 1;
            r.lead = "friend";
          }
          const back = FM.beach.receding(t, env.waves) ? 18 : 45;
          const y = (x) => FM.beach.shoreline(t, env.waves, x) + back;
          const at = (x) => onSand(G(x, y(x)).X, G(x, y(x)).Z, t, env);
          const leadX = r.x;
          const chaseX = r.x - r.dir * 80;
          const leader = r.lead === "friend" ? fr : her;
          if (Math.abs(P(leader.X, leader.Z)[0] - leadX) < 40) {
            r.x += r.dir * (180 + rnd() * 160);
            if (r.x < 320 || r.x > W - 320) {
              r.dir = -r.dir;
              r.x = clamp(r.x, 320, W - 320);
              r.lead = r.lead === "friend" ? "her" : "friend";
            }
          }
          const lead = { at: at(leadX), gait: "run", still: "alert", face: null };
          const chase = { at: at(chaseX), gait: "run", still: "alert", face: null };
          return r.lead === "friend" ? { her: chase, friend: lead } : { her: lead, friend: chase };
        }
        case "ball": {
          // The person throws; both go for it; whoever's mouth takes it brings it back with the other
          // one alongside and drops it at the person's feet, and the person picks it up (scene/ball.js). The
          // throw's favourite (s.fav, #555) runs for it; the other one trots while it is not well behind, and
          // waits BALL_WAIT_M beside the ball, facing it, until the favourite has it.
          const b = s.ball;
          if (!b) {
            const wait = (who) => ({ at: who, gait: "run", still: "alert", face: other });
            return { her: wait(her), friend: wait(fr) };
          }
          if (!b.back && b.state !== "carried") {
            // To where it lands, stopping short of it by the mouth's reach; on the sand, the head goes down to it.
            const ballAt = { X: b.X, Z: b.Z };
            const go = { at: ballAt, approach: true, pickup: b.state === "ground", gait: "run", still: "stand", face: null };
            const fav = s.fav === "friend" ? "friend" : "her";
            const favAt = fav === "her" ? her : fr;
            const otherAt = fav === "her" ? fr : her;
            const pair = (f, o) => (fav === "her" ? { her: f, friend: o } : { friend: f, her: o });
            const behind = dist(otherAt, ballAt) - dist(favAt, ballAt);
            // Its waiting spot: beside the ball, across the favourite's way to it, on its own side; kept once the
            // favourite is close, so it does not swing round the ball while the favourite reaches down to it.
            if (r.waitFor !== s.throws || b.state !== "ground" || dist(favAt, ballAt) > 2 * BALL_WAIT_M) {
              r.waitSpot = waitSpot(ballAt, favAt, otherAt, t, env);
              r.waitFor = s.throws;
            }
            const spot = r.waitSpot;
            const held = { at: spot, approach: true, pickup: false, wait: true, gait: behind < BALL_MARGIN_M ? "trot" : "run", still: "alert", face: faceFrom(spot, ballAt) };
            // Both at it on the sand and neither mouth gets it (each in the other's way): they take turns, BALL_TURN_MS
            // each, until one picks it up (#368). The turns start once the favourite is at it (or it lies there a
            // while without it), and the favourite's first one is twice as long: her head down and her last steps
            // to it take her a couple of seconds.
            // They count on the dogs' own clock (s.moveT): on a loaded machine the frames come slow and each moves
            // them at most 0.1 s, so turns counted on the scene's clock ran out before her head got down to it.
            if (r.groundFor !== s.throws || b.state !== "ground") {
              r.groundFor = s.throws;
              r.groundAt = 0;
              r.onGround = 0;
              r.nearAt = false;
              r.restarted = false;
            }
            if (b.state === "ground") {
              if (!r.groundAt) r.groundAt = s.moveT;
              // At it as it lands, but still running on past it (#646): the favourite's first turn starts over, once,
              // so the turn does not run out while it comes back to the ball.
              if (r.nearAt && !r.restarted && s.moveT - r.onGround < 2 * BALL_TURN_MS && dist(favAt, ballAt) > BALL_AT_M + BALL_AWAY_M) {
                r.restarted = true;
                r.nearAt = false;
                r.onGround = 0;
                r.groundAt = s.moveT;
              }
              if (!r.onGround && dist(favAt, ballAt) < BALL_AT_M) {
                r.onGround = s.moveT;
                r.nearAt = true;
              } else if (!r.onGround && s.moveT - r.groundAt > 2 * BALL_TURN_MS) r.onGround = s.moveT;
            }
            const at = r.onGround ? s.moveT - r.onGround : 0;
            const turn = at < 2 * BALL_TURN_MS ? 0 : 1 + Math.floor((at - 2 * BALL_TURN_MS) / BALL_TURN_MS);
            const wait = (who) => ({ at: who, gait: "trot", still: "stand", face: other });
            if (turn === 0) return pair(go, held);
            return turn % 2 ? pair(wait(favAt), go) : pair(go, wait(otherAt));
          }
          const carrier = b.carrier === "her" ? her : fr;
          // Dropped at the owner's feet: it steps back a little, out of the owner's way, for the next throw.
          const back = { at: b.back ? toward(owner, s.ballFront, 1.6) : s.ballFront, gait: "trot", still: "stand", face: null };
          // The other one alongside, ALONG_M from the carrier toward where it is. Ahead of the carrier on its way to
          // where it drops the ball, that spot lay on the carrier's own way (#646): the friend ran in her wake with its
          // nose at her rear, or ran into it bringing the ball. Then it runs out to the carrier's side, square to its
          // way, on the side it is already on.
          const mate = b.carrier === "her" ? fr : her;
          const ahead = onItsWay(carrier, mate, back.at);
          const along = { at: ahead ? beside(carrier, mate, back.at, t, env) : toward(carrier, mate, ALONG_M), gait: ahead ? "run" : "trot", still: "alert", face: other };
          return b.carrier === "her" ? { her: back, friend: along } : { friend: back, her: along };
        }
        case "rest":
        default: {
          // A short rest (#611): each to its own spot on open sand, apart, and down ("settle"); lying there
          // panting, one of them doing something every few seconds ("lying"); up again, Estelita shaking the sand
          // off and the friend stretching in a bow ("rise"), then the next game. Both lie the same way, turned to
          // the camera along the shore, so each one's outline reads on its own.
          if (!r.stage) {
            Object.assign(r, restSpots(t, env, her, fr), { stage: "settle", fidget: null });
            r.face = her.X <= fr.X ? 0.95 : Math.PI - 0.95;
          }
          if (r.stage !== "rise" && t > r.until - REST_RISE_MS) {
            r.stage = "rise";
            r.fidget = null;
            r.riseAt = t;
          } else if (r.stage === "settle" && s.herStill === "down" && s.dog && s.dog.rig.still === "down") {
            r.stage = "lying";
            r.nextFidget = t + 600 + beatRandom(t)() * 900;
          }
          if (r.stage === "rise") {
            return {
              her: { at: her, gait: "trot", still: "stand", face: r.face, shake: r.riseAt },
              friend: { at: fr, gait: "trot", still: t - r.riseAt > 700 ? "bow" : "stand", face: r.face },
            };
          }
          if (r.stage === "lying" && t >= r.nextFidget) {
            const R = beatRandom(t);
            const who = R() < 0.5 ? "her" : "friend";
            let kind = FIDGETS[Math.floor(R() * FIDGETS.length)];
            const from = who === "her" ? r.her : r.friend;
            const look = kind === "look_sea" ? -Math.PI / 2 : kind === "look_other" ? faceFrom(from, who === "her" ? r.friend : r.her) : kind === "look_owner" ? faceFrom(from, owner) : null;
            if (look !== null && Math.abs(angleTo(r.face, look)) < LOOK_MIN) kind = "ear_flick";
            r.fidget = { who, kind, t0: t, dur: FIDGET_DUR_MS[0] + R() * (FIDGET_DUR_MS[1] - FIDGET_DUR_MS[0]), ...(kind.startsWith("look") && { look }) };
            r.nextFidget = t + FIDGET_MS[0] + R() * (FIDGET_MS[1] - FIDGET_MS[0]);
          }
          const f = r.fidget && t < r.fidget.t0 + r.fidget.dur ? r.fidget : null;
          const lie = (who) => ({ at: r[who], gait: "trot", still: "down", face: r.face, look: f && f.who === who && f.look !== undefined ? f.look : r.face, fidget: f && f.who === who ? f : null });
          return { her: lie("her"), friend: lie("friend") };
        }
      }
    }

    // Where the one who is not the favourite waits for the ball (#555): BALL_WAIT_M from it, on the sand, on its own
    // side of it (so it never walks over the ball to get there) and off the favourite's way to it (at least 60°
    // round the ball from the favourite). Round the ball from there, 30° at a time, where the sand is too narrow;
    // none that far out or that far round (the ball by the screen's edge): the one farthest round from the
    // favourite's way.
    function waitSpot(ballAt, favAt, otherAt, t, env) {
      const af = Math.atan2(favAt.Z - ballAt.Z, favAt.X - ballAt.X);
      const diff = angleTo(af, Math.atan2(otherAt.Z - ballAt.Z, otherAt.X - ballAt.X));
      const from = Math.max(Math.PI / 3, Math.abs(diff));
      let far = null;
      let round = null;
      for (const side of [Math.sign(diff) || 1, -(Math.sign(diff) || 1)]) {
        for (let off = side > 0 === diff >= 0 ? from : Math.PI / 3; off <= Math.PI + 1e-6; off += Math.PI / 6) {
          const a = af + side * off;
          const p = clearOfUmbrella(onSand(ballAt.X + Math.cos(a) * BALL_WAIT_M, ballAt.Z + Math.sin(a) * BALL_WAIT_M, t, env));
          const away = Math.abs(angleTo(af, Math.atan2(p.Z - ballAt.Z, p.X - ballAt.X)));
          if (!round || away > round.away) round = { p, away };
          if (away < Math.PI / 3) continue;
          if (dist(p, ballAt) >= 0.8 * BALL_WAIT_M) return p;
          if (!far || dist(p, ballAt) > dist(far, ballAt)) far = p;
        }
      }
      return far || round.p;
    }

    // ---- the ball of the "ball" routine ----------------------------------------------------------------------
    // The same ball as a visitor's (scene/ball.js): s.ball is null while it is in the owner's hand (s.held) and
    // changes anchor only on contact: thrown from the hand, taken by the first mouth reaching down to it, dropped at the
    // owner's feet (back), lifted by the owner's hand on it. Runs after everyone has moved this frame, so the
    // mouths and the hand are where they are drawn.
    // The ball in hand a moment, then the owner's throw (#553): the same whole-body throw as a visitor's
    // (FM.human.throwPlan), its plan drawn from a stream of its own so the beach's luck stays the same, and the
    // ball let go at the plan's release, mid-swing. The hand lets go RELEASE_MS after the ball is back in it, as
    // it always did (the game keeps its rhythm): the swing starts as long before that as the plan's release.
    // Their target is 4 to 7 m off: the plan is made for the middle.
    const RELEASE_MS = 900 + 0.62 * 900;
    const OWNER_THROW_M = 5.5;
    function ownStream(seed) {
      let x = seed >>> 0;
      return () => {
        x = (x + 0x6d2b79f5) >>> 0;
        let z = x;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
      };
    }
    const throwStart = () => s.heldSince + Math.max(0, RELEASE_MS - s.throwPlan.release * s.throwPlan.durMs);
    function holdBall(t) {
      s.held = true;
      s.heldSince = t;
      s.throwPlan = FM.human.throwPlan(ownStream(Math.imul((s.throws || 0) + 1, 2654435761) ^ Math.floor(t)), { distM: OWNER_THROW_M });
    }
    // How far into the throw the owner is (0 before it and once it is over), the ball still in hand until the release.
    function ownerThrowK(t) {
      const plan = s.throwPlan;
      if (!plan) return 0;
      const k = (t - throwStart()) / plan.durMs;
      if (k <= 0 || k >= 1) return 0;
      return s.held ? Math.min(k, plan.release) : k;
    }
    const DROP_AT_M = 0.65; // a carried ball is dropped with the mouth this close to the owner's feet
    const CARRY_HELD_MS = 3000; // a carrier this long within CARRY_MOVED_PX of one place drops the ball there (#606)
    const CARRY_MOVED_PX = 6;
    function settleBall(t, env, dogInfo) {
      const r = s.routine;
      const owner = s.owner;
      const fr = s.dog;
      s.herInfo = dogInfo;
      s.ballT = t;
      if (!r || r.name !== "ball" || s.phase !== "play" || !owner || !fr) {
        s.ball = null;
        s.held = false;
        return;
      }
      if (!s.ball && !s.held) holdBall(t); // out of the pocket as the game starts
      if (s.held) {
        if (t - throwStart() >= s.throwPlan.release * s.throwPlan.durMs && owner.friendState === "standing") {
          const ow = G(owner.x, owner.y);
          const her = G(dogInfo.x, dogInfo.y);
          const away = toward(ow, { X: (her.X + G(fr.x, fr.y).X) / 2, Z: (her.Z + G(fr.x, fr.y).Z) / 2 }, 4 + rnd() * 3);
          // On screen, on dry sand, within a person's throw (scene/ball.js aimThrow), out of the umbrella's shade.
          const bounds = FM.life.throwBounds(env);
          const aim = (g) => FM.ball.aimThrow(ow, g, bounds);
          const target = throwSpot(aim({ X: away.X + (rnd() - 0.5) * 2, Z: away.Z + (rnd() - 0.5) * 2 }), aim);
          const launch = owner.hand && owner.handPrev ? { x: owner.hand[0] - owner.handPrev[0], y: owner.hand[1] - owner.handPrev[1] } : null;
          s.ball = FM.ball.release(owner, target, t, "owner", launch);
          s.fav = drawFavourite(rnd, s.ballWins, temper);
          s.held = false;
          s.throws = (s.throws || 0) + 1;
          report({ kind: "friend", phase: "throw" });
        }
        return;
      }
      let b = FM.ball.step(s.ball, t);
      const mouthOf = (who) => (who === "her" ? dogInfo : fr);
      if (b.state === "ground") {
        const at = FM.ball.pose(b, { dog: b.carrier ? mouthOf(b.carrier) : dogInfo, person: owner, t });
        if (!b.back) {
          // The favourite's mouth first. Only a dog reaching down for it takes it (the favourite, or the one whose
          // turn it is): one waiting for the favourite, or passing by, only crosses it on screen (#555).
          for (const who of s.fav === "friend" ? ["friend", "her"] : ["her", "friend"]) {
            if (!goals || !goals[who] || !goals[who].pickup) continue;
            const took = FM.ball.take(b, mouthOf(who), at, t);
            if (took !== b) {
              b = { ...took, carrier: who };
              // Back to the owner, in front of them on the side it came from.
              s.ballFront = toward(G(owner.x, owner.y), FM.ball.groundOf(at), 0.9);
              s.ballWins.push(who);
              s.fetches[who]++;
              report({ kind: "friend", phase: "fetched", by: who });
              break;
            }
          }
          // (Counted from when the favourite got to it, #555: the turns start there; on the dogs' clock, as they are.)
          if (b.state === "ground" && !b.carrier && r.groundAt && s.moveT - Math.max(r.groundAt, r.onGround || 0) > BALL_LEFT_MS) {
            b = { ...b, back: true };
            s.ballFront = FM.ball.groundOf(at);
          }
        } else if (s.handOn || !FM.ball.lift(b, owner, at)) {
          s.handOn = false;
          s.ball = null;
          holdBall(t);
          return;
        }
      } else if (b.state === "carried") {
        const c = mouthOf(b.carrier);
        const slow = b.carrier === "her" ? c.speed < 40 : (c.vx || 0) < 40;
        const ow = G(owner.x, owner.y);
        const there = slow && dist(G(c.x, c.y), s.ballFront) < 0.3;
        const mouth = dist(FM.ball.groundOf(FM.ball.mouthAnchor(c)), ow);
        // Its mouth within reach of the owner's hand: it drops it there (or, after a while near them, where it
        // is: the owner steps over to it). Not yet: a step closer.
        const tired = t - b.since > 6000 && (b.carrier === "her" ? c.speed : c.vx || 0) < 120 && mouth < 1.5;
        // Held still on its way back (someone standing in its way): it drops it there, and the owner comes for it (#606).
        const w = s.carryStill;
        if (!w || w.ball !== b.since || Math.hypot(c.x - w.x, c.y - w.y) > CARRY_MOVED_PX) s.carryStill = { ball: b.since, x: c.x, y: c.y, t };
        const held = s.carryStill.t < t - CARRY_HELD_MS;
        if ((slow && mouth < DROP_AT_M) || tired || held) b = { ...FM.ball.drop(b, c, owner, t), back: true };
        else if (there && dist(s.ballFront, ow) > 0.7) s.ballFront = toward(s.ballFront, ow, 0.1);
      }
      s.ball = b;
    }
    // Where the ball is on screen: { state, carrier, x, y, sx, sy, r }, or null while it is in a hand.
    function ballPose() {
      const b = s.ball;
      if (!b || !s.owner) return null;
      const dog = b.carrier === "friend" ? s.dog : s.herInfo;
      if (!dog) return null;
      return { state: b.state, carrier: b.carrier || null, back: Boolean(b.back), ...FM.ball.pose(b, { dog, person: s.owner, t: s.ballT }) };
    }

    // ---- the session -----------------------------------------------------------------------------------------
    let goals = null;
    function update(dt, t, env, dogInfo) {
      const owner = s.owner;
      const fr = s.dog;
      if (!owner || !fr) return;
      if (owner.gone) {
        s.done = true;
        return;
      }
      s.moveT += Math.max(0, dt) * 1000;
      const her = G(dogInfo.x, dogInfo.y);
      s.herStill = dogInfo.still;
      s.herAt = her;
      const me = G(fr.x, fr.y);
      const ow = G(owner.x, owner.y);
      const before = s.leash.state;
      // Another loose dog on the beach: the friend stays on its leash until it has gone (one loose dog at a time).
      // The leash goes on or off with a crouch: only once nobody is in the space the owner keeps (#609).
      const free = !options.crouchFree || options.crouchFree(owner);
      s.leash = leashStep(s.leash, { t, standing: owner.friendState === "standing" && !s.otherLoose, leaving: s.phase === "leaving", dist: dist(me, ow), free });
      owner.leash = s.leash;
      if (s.leash.state !== before && s.leash.state === "free") {
        fr.leashed = false;
        fr.owner = null;
        s.phase = "hello";
        start("hello", t);
        report({ kind: "friend", phase: "unleashed", name: s.name, temperament: temper });
      } else if (s.leash.state !== before && s.leash.state === "away") {
        fr.leashed = true;
        fr.owner = owner;
        owner.friendState = "leaving";
        owner.dir = -owner.dir;
        owner.face = null;
      } else if (s.phase === "hello" && t > s.routine.until) {
        s.phase = "play";
        start(s.plan.shift(), t);
      } else if (s.phase === "play" && (t > s.routine.until || s.next) && !s.ball) {
        // (A ball still out comes back to the owner's hand first: it never goes back on its own.)
        // While the "playing_with_friend" state holds, they never run out of games.
        if (!s.plan.length && s.holding && !s.leaveEarly) s.plan.push(pickWeighted(rnd, s.routine.name === "rest" ? T.weights : { ...T.weights, rest: 1.5 }));
        if (s.next) {
          start(s.next, t);
          s.next = null;
        } else if (s.plan.length && !s.leaveEarly) start(s.plan.shift(), t);
        else {
          s.phase = "leaving";
          s.routine = { name: "leaving", t0: t, until: Infinity };
          s.ball = null;
          s.stick = null;
          report({ kind: "friend", phase: "leaving", name: s.name });
        }
      }
      // Brought by the state and the state changed: wrap up.
      if (s.byState && !s.holding) s.leaveEarly = true;
      // Asleep (the automatic ones only come while she is awake) or someone waiting for a visit: wrap up.
      if (s.phase === "play" && !s.wake && dogInfo.asleep) s.leaveEarly = true;
      if (s.leaveEarly && s.phase === "play" && s.routine.name !== "rest") s.routine.until = Math.min(s.routine.until, t);
      const mouthsWere = s.mouthGap;
      s.mouthGap = measureMouths(dogInfo, fr);
      // How much further apart they went in this frame.
      s.mouthsPart = s.mouthGap !== null && Number.isFinite(mouthsWere) ? Math.max(0, s.mouthGap - mouthsWere) : 0;
      // Both standing (the friend not walking, she not walking): the mouths can be read. Not whether the friend is
      // within its spot's reach: its last steps onto its end of the stick take it there, and the spot follows.
      // And the friend turned to her, its mouth toward hers: read mid-turn, the gap would misplace its spot.
      const facing = Math.cos(angleTo(fr.heading || 0, Math.atan2((dogInfo.y - fr.y) / K, dogInfo.x - fr.x))) > 0.9;
      s.settled = (fr.vx || 0) < 6 && (dogInfo.speed || 0) < 3 && facing;
      goals = s.phase === "arriving" ? null : plan(t, env, her, me, ow);
    }

    // Where the owner crouches beside a ball they could not reach (ground meters): on its row, REACH_SIDE_M along
    // the beach on the side chosen when the try began (s.reachSide). Taken from where they stand at each frame, a
    // step over the ball's own X turned it round, and they paced across it for good (#391).
    function sideOf(g) {
      return { X: g.X + (s.reachSide || 1) * REACH_SIDE_M, Z: g.Z };
    }

    // The person: walks in with the dog on the leash, stops a few meters from her, watches (and throws the
    // ball), and walks back the way they came with the dog on the leash.
    function updateOwner(p, dt, t, env, dogInfo) {
      const her = G(dogInfo.x, dogInfo.y);
      const me = G(p.x, p.y);
      let speed = 0;
      if (!p.friendState) p.friendState = "walking";
      p.pick = null;
      s.ownerT = t;
      if (p.friendState === "walking") {
        speed = p.speed;
        const ahead = (her.X - me.X) * p.dir;
        // Never into the corner by the pier's piles (#609): they stop where it begins.
        const corner = ahead < 5 && options.byPiles && !options.byPiles(me) && options.byPiles(G(p.x + p.dir * 0.3 * FM.space.ppm(p.y), p.y));
        if ((ahead < 3.6 || corner) && p.x > 80 && p.x < W - 80 && !(options.underShade && options.underShade(p))) p.friendState = "standing";
        else if (ahead < 5) speed *= clamp((ahead - 3.6) / 1.4, 0.3, 1);
      } else if (p.friendState === "standing") {
        const fr = s.dog;
        const mid = fr ? { X: (her.X + G(fr.x, fr.y).X) / 2, Z: (her.Z + G(fr.x, fr.y).Z) / 2 } : her;
        p.face = faceFrom(me, mid);
        p.ball = Boolean(s.held);
        p.throwPlan = s.throwPlan || null;
        p.throwK = ownerThrowK(t);
        // The ball dropped at their feet: they crouch, the hand down to it (or a few steps to it first).
        const q = ballPose();
        let down = s.leash.crouch;
        if (q && q.back) {
          const g = FM.ball.groundOf(q);
          // Crouched a while and the hand still short of it (a ball right at the edge of their reach): a step closer.
          // Once down they stay down while a body by them nudges them a little (REACH_SLACK_M).
          const reach = PICK_REACH_M * (s.reachShort ? REACH_SHORTER : 1);
          const beside = s.reachShort > 1 ? sideOf(g) : null;
          const off = beside ? dist(beside, me) : dist(g, me) - reach;
          // A step or two from it and no closer for STEP_STALL_MS (the wet sand by the foam, a body in the way
          // pushes them back as they step): they crouch where they are, and the hand closes on it (#606).
          const aim = beside ? off : dist(g, me);
          if (q.state !== "ground" || s.ownerDown || (aim >= STEP_IN_M && !s.direct)) s.stepIn = null;
          else if (!s.stepIn || aim < s.stepIn.d - 0.05) s.stepIn = { d: aim, t };
          else if (t - s.stepIn.t > STEP_STALL_MS) s.stalled = true;
          s.ownerDown = q.state === "ground" && (s.stalled || off <= (beside ? 0.04 : 0) + (s.ownerDown ? REACH_SLACK_M : 0));
          // On their way to it and held short of it (a body by the ball pushing them back, now that they step about
          // during the visit, #611): after REACH_SHORT_MS without getting 0.05 m closer (a creep counts for nothing), the next try, as when crouched short.
          if (q.state === "ground" && !s.ownerDown && aim >= STEP_IN_M) {
            if (!s.heldShort || aim < s.heldShort.d - 0.05) s.heldShort = { d: aim, t };
            else if (t - s.heldShort.t > REACH_SHORT_MS) {
              s.reachShort = (s.reachShort || 0) + 1;
              if (s.reachShort >= REACH_TRIES) s.handOn = true;
              s.reachSide = s.reachShort > 2 ? -(s.reachSide || 1) : Math.sign(me.X - g.X) || 1;
              s.heldShort = null;
            }
          } else s.heldShort = null;
          if (q.state === "ground" && !s.ownerDown && beside) {
            // Beside the ball, on its row: a few short steps there, facing it.
            const to = toward(me, beside, Math.min(STEP_IN_MS * dt, off));
            const [x, y] = P(to.X, to.Z);
            const [bx, by] = P(g.X, g.Z);
            p.x = x;
            p.y = Math.min(y, FM.life.LANE_BOTTOM);
            p.lane = p.y;
            p.avoidY = undefined;
            p.face = Math.atan2((by - p.y) / K, bx - p.x);
            speed = 0;
          } else if (q.state === "ground" && !s.ownerDown) {
            if (!s.ownerDir) s.ownerDir = p.dir;
            const [bx, by] = P(g.X, g.Z);
            const row = Math.min(by - 2, FM.life.LANE_BOTTOM);
            const d = dist(g, me);
            if (d >= STEP_IN_M && !s.direct) {
              if (!s.walkIn || d < s.walkIn.d - WALK_GAIN_M) s.walkIn = { d, t };
              else if (t - s.walkIn.t > WALK_STALL_MS) s.direct = true;
            }
            if (d < STEP_IN_M || s.direct) {
              // A step or two from it: they step straight to it, facing it, slowly (#368). Walking along the beach
              // there, a ball up or down the beach from them only turned them from side to side, and a body a
              // few meters along held them short of it.
              const to = toward(me, g, Math.min(STEP_IN_MS * dt, d - reach * 0.8));
              const [x, y] = P(to.X, to.Z);
              p.x = x;
              p.y = Math.min(y, FM.life.LANE_BOTTOM);
              p.lane = p.y;
              p.avoidY = undefined; // a row kept from their walk would pull them back
              p.face = Math.atan2((by - p.y) / K, bx - p.x);
              speed = 0;
            } else {
              p.face = null;
              p.dir = Math.sign(bx - p.x) || p.dir;
              p.lane = row;
              speed = p.speed * clamp(Math.abs(g.X - me.X) / 1.2, 0.3, 1);
            }
          } else {
            down = 1;
            p.face = Math.atan2((q.sy - p.y) / K, q.x - p.x);
            if (s.stalled && q.state === "ground" && p.crouch > 0.97) s.handOn = true;
            if (q.state === "ground" && options.pickFor) p.pick = options.pickFor(p, q);
            if (q.state !== "ground" || p.crouch < 0.97) s.pickSince = 0;
            else if (!s.pickSince) s.pickSince = t;
            else if (t - s.pickSince > REACH_SHORT_MS) {
              // Still short: closer the first time, then beside it along the beach, a side each time (#391).
              s.reachShort = (s.reachShort || 0) + 1;
              if (s.reachShort >= REACH_TRIES) s.handOn = true;
              // The side they stand on first, then the other one each time.
              const g = FM.ball.groundOf(q);
              s.reachSide = s.reachShort > 2 ? -(s.reachSide || 1) : Math.sign(me.X - g.X) || 1;
              s.ownerDown = false;
              s.pickSince = 0;
              p.pickAdj = null; // the hand's correction starts over from the new place
            }
          }
        } else {
          s.pickSince = 0;
          s.reachShort = 0;
          s.handOn = false;
          s.ownerDown = false;
          s.stalled = false;
          s.stepIn = null;
          s.walkIn = null;
          s.direct = false;
          s.heldShort = null;
          if (s.ownerDir) {
            p.dir = s.ownerDir;
            s.ownerDir = 0;
          }
        }
        // Not handling the ball or the leash: the owner's beat (#611), and in bows or wrestle their posture changes
        // too (#606); one waits for the other, so they never move the owner at once.
        const handling = Boolean(s.held || (q && q.back) || s.leash.state !== "free");
        s.ownerHandling = handling;
        const idleFree = !q && !s.held && down === 0 && s.leash.state === "free" && p.crouch < 0.05;
        const beat = ownerBeat(p, t, env, me, handling, Boolean(s.ownerIdle && s.ownerIdle.kind));
        if (beat && beat.down) down = 1;
        if (beat && beat.speed) speed = beat.speed;
        // About to crouch (the leash to clip on or off, or the owner's beat): walkers keep the owner's space already
        // (#609); while someone is in it, they wait standing.
        const soon = (s.leash.state === "arriving" && !s.otherLoose) || (s.leash.state === "calling" && Boolean(fr) && dist(G(fr.x, fr.y), me) <= CLIP_DIST + 0.5);
        if (options.crouchGate) down = options.crouchGate(p, down, soon);
        const idle = ownerIdle(p, dt, t, me, idleFree, Boolean(s.beat));
        if (p.gesture && t / 1000 >= p.gesture.start + p.gesture.duration) {
          p.lastGesture = p.gesture; // the arm still coming down keeps its own swing
          p.gesture = null;
        }
        const arm = p.gesture && p.gesture.kind !== "nod" ? FM.human.gestureAt(p.gesture, t / 1000).amount : 0;
        p.crouch = lerp(p.crouch, down, 1 - Math.exp(-dt * (down > p.crouch ? 3 : 4)));
        p.wave = lerp(p.wave, Math.max(s.leash.wave, arm, idle.wave), 1 - Math.exp(-dt * 5));
        p.clap = idle.clap;
      } else {
        speed = p.speed;
        p.ball = false;
        p.throwK = 0;
        // Walking in or away, they stand up straight (the leash just clipped on, #609).
        p.crouch = lerp(p.crouch, options.crouchGate ? options.crouchGate(p, 0) : 0, 1 - Math.exp(-dt * 4));
      }
      return speed;
    }

    // The owner's beat (#611), while they stand and handle neither the ball nor the leash. Returns what it asks of
    // updateOwner: { speed } for a step, { down: 1 } for a crouch, or null; it sets their facing and gesture.
    // wait: the owner's #606 posture change is on; a beat starts only after it.
    function ownerBeat(p, t, env, me, handling, wait) {
      if (handling) {
        endBeat(p);
        s.beatAt = t + 1500 + beatRandom(t)() * 1500;
        return null;
      }
      if (!s.anchor) s.anchor = me;
      if (!s.beatAt) s.beatAt = t + 1500;
      if (s.beat && t > s.beat.until) endBeat(p);
      let b = s.beat;
      if (!b && !wait && t >= s.beatAt) {
        const R = beatRandom(t);
        const fr = s.dog;
        const near = fr && dist(me, G(fr.x, fr.y)) < BEAT_CROUCH_M;
        const resting = s.routine && s.routine.name === "rest";
        // Never the same beat twice in a row, and a look at the sea only when it turns them well away from the dogs.
        const sea = [-Math.PI / 2 + 0.35, -Math.PI / 2 - 0.35].sort((a1, a2) => Math.abs(angleTo(p.heading, a2)) - Math.abs(angleTo(p.heading, a1)))[0];
        // A ball out (thrown, fetched, carried back to them): they stay where the dogs bring it, eyes on the game.
        const all = s.ball ? ["glance"] : ["step", "step", "sea", "glance", ...(resting && near ? ["crouch", "crouch"] : [])];
        const fresh = all.filter((k) => k !== s.lastBeat && (k !== "sea" || Math.abs(angleTo(p.heading, sea)) > 0.8));
        const kinds = fresh.length ? fresh : ["glance"];
        b = { kind: kinds[Math.floor(R() * kinds.length)], t0: t, until: t + 2000 + R() * 1500, sea };
        if (b.kind === "step") {
          const len = BEAT_STEP_M[0] + R() * (BEAT_STEP_M[1] - BEAT_STEP_M[0]);
          let dir = R() < 0.5 ? -1 : 1;
          if (Math.abs(me.X + dir * len - s.anchor.X) > BEAT_ANCHOR_M) dir = -dir;
          const X = clamp(me.X + dir * len, s.anchor.X - BEAT_ANCHOR_M, s.anchor.X + BEAT_ANCHOR_M);
          const Z = clamp(me.Z + (R() - 0.5) * 0.6, s.anchor.Z - 0.5, s.anchor.Z + 0.5);
          const [x0, y0] = P(X, Z);
          const x = clamp(x0, EDGE_X, W - EDGE_X);
          const y = clamp(y0, FM.beach.shoreline(t, env.waves, x) + 24, FM.life.LANE_BOTTOM);
          // Never into the dogs' game: a step that ends by either dog is a glance instead.
          const to = G(x, y);
          const byDog = (fr && dist(to, G(fr.x, fr.y)) < BEAT_CLEAR_M) || (s.herAt && dist(to, s.herAt) < BEAT_CLEAR_M);
          if (Math.abs(x - p.x) < 25 || byDog) b.kind = "glance";
          else Object.assign(b, { to: [x, y], until: t + 3500, dir: p.dir });
        }
        if (b.kind === "glance") {
          p.gesture = FM.human.greeting(R, t / 1000);
          b.until = (p.gesture.start + p.gesture.duration) * 1000;
        }
        s.beat = b;
        s.lastBeat = b.kind;
        s.beatAt = Math.max(b.until, t + BEAT_MS[0] + R() * (BEAT_MS[1] - BEAT_MS[0]));
      }
      if (!b) return null;
      if (b.kind === "step") {
        if (Math.abs(b.to[0] - p.x) < 6) {
          endBeat(p); // there: facing the dogs again
          return null;
        }
        p.face = null;
        p.dir = Math.sign(b.to[0] - p.x) || p.dir;
        p.lane = b.to[1];
        return { speed: p.speed * 0.55 };
      }
      if (b.kind === "sea") p.face = b.sea;
      else if (b.kind === "crouch" && s.dog) {
        p.face = faceFrom(me, G(s.dog.x, s.dog.y));
        return { down: 1 };
      }
      return null;
    }
    // A beat over: after a step, the way they walk is the one they came with (they go home back that way).
    function endBeat(p) {
      if (s.beat && s.beat.dir) p.dir = s.beat.dir;
      s.beat = null;
    }
    // The gesture the owner is making now (its start, s), or null: a viewer sees one start and end.
    function gestureNow(p, t) {
      const g = p.gesture;
      return g && t / 1000 >= g.start && t / 1000 < g.start + g.duration ? g.start : null;
    }


    // The owner watching bows or wrestle (#606): they already follow the dogs with the head (p.face); every
    // IDLE_MS they change posture too: a weight shift (a short step to the side and back), a short clap or a wave.
    // Each change is kept on p.idleGesture ({ kind, t }); a new one waits while `busy` (the owner's #611 beat).
    // Returns the clap and the wave it asks for now.
    function ownerIdle(p, dt, t, me, free, busy) {
      const r = s.routine;
      const none = { clap: 0, wave: 0 };
      if (!free || s.phase !== "play" || !r || (r.name !== "bows" && r.name !== "wrestle")) {
        s.ownerIdle = null;
        return none;
      }
      let g = s.ownerIdle;
      if (!g || g.routine !== r) g = s.ownerIdle = { routine: r, next: t + IDLE_MS[0] + rnd() * (IDLE_MS[1] - IDLE_MS[0]), kind: null };
      if (!g.kind && !busy && t >= g.next) {
        Object.assign(g, { kind: IDLE_KINDS[Math.floor(rnd() * IDLE_KINDS.length)], since: t, from: me, side: rnd() < 0.5 ? -1 : 1 });
        p.idleGesture = { kind: g.kind, t };
      }
      if (!g.kind) return none;
      const k = (t - g.since) / IDLE_FOR_MS[g.kind];
      if (k >= 1) {
        g.kind = null;
        g.next = t + IDLE_MS[0] + rnd() * (IDLE_MS[1] - IDLE_MS[0]);
        return none;
      }
      if (g.kind === "clap") return { clap: Math.sin(Math.PI * k), wave: 0 };
      if (g.kind === "wave") return { clap: 0, wave: 1 };
      // The weight shift: a short step to the side, then back, as their other short steps.
      const to = k < 0.5 ? { X: g.from.X + g.side * SHIFT_M, Z: g.from.Z } : g.from;
      const step = toward(me, to, Math.min(SHIFT_MS * dt, dist(me, to)));
      const [x, y] = P(step.X, step.Z);
      p.x = x;
      p.y = Math.min(y, FM.life.LANE_BOTTOM);
      p.lane = p.y;
      p.avoidY = undefined;
      return none;
    }

    // The friend loose on the sand: turns toward where it goes and only walks where it faces, like everyone.
    function updateDog(d, dt, t, env, dogInfo) {
      const g = goals && goals.friend;
      const sc = FM.estelita.scaleAt(d.y);
      const me = G(d.x, d.y);
      const herAt = [dogInfo.x, dogInfo.y];
      const toHer = Math.atan2((herAt[1] - d.y) / K, herAt[0] - d.x);
      let speed = 0;
      let omega = 0;
      let still = "stand";
      let pickup = null;
      d.goalFar = 0;
      let far = Infinity;
      if (g) {
        let at = P(g.at.X, g.at.Z);
        far = dist(me, g.at);
        const q = g.approach ? ballPose() : null;
        if (q) {
          // Short of the ball by its mouth's reach; there, it stops and reaches down to it.
          at = g.wait ? P(g.at.X, g.at.Z) : FM.estelita.pickupSpot(d.x, d.y, [q.x, q.sy], sc, d.rig.pickupAhead(FM.estelita.scaleAt(q.sy)));
          far = dist(me, G(at[0], at[1]));
          if (g.pickup && (far < FM.estelita.PICKUP_NEAR_M || (d.picking && far < 2 * FM.estelita.PICKUP_NEAR_M))) {
            pickup = [q.x, q.y];
            far = 0;
          }
        }
        d.picking = Boolean(pickup);
        // Holding the tug's stick: once there it stays, its last steps keeping its mouth on its end, and only walks
        // again when its spot is well away (#589). At the plain 0.25 m edge, a nudge had it walk off and turn its back.
        d.holding = Boolean(g.grip) && far <= (d.holding ? 0.5 : 0.25);
        if (d.holding) far = 0;
        d.goalFar = far; // meters still to go (the beach's watchdog and its tests read it)
        const want = Math.atan2((at[1] - d.y) / K, at[0] - d.x) + roundOwner(d, t, me, !g.approach && far > ROUND_FAR_M, at);
        if (!arrivedAt(g, far)) {
          // Turned toward it, it steps there; a small move of the game at least at a walk, so it gets there.
          const err = angleTo(d.heading, want);
          const rate = d.vx < 30 ? 3.2 : 4.5;
          omega = clamp(err * 4, -rate, rate);
          d.faced = false;
          const top = (GAIT_MS[g.gait] || GAIT_MS.trot) * T.speed;
          speed = (top * clamp(far / 0.9, g.step ? 0.35 : 0.2, 1) * clamp(Math.cos(err), 0, 1)) / FM.estelita.UNIT_M;
          // From a standstill it turns to its way first, stepping on the spot (#703).
          if (d.vx === 0 && Math.abs(err) > FM.estelita.START_TURN) speed = 0;
        } else {
          const face = g.face === "other" ? toHer : g.face;
          // Facing it, it stays while that is within a look (#703); at the tug's stick or the ball, the very facing.
          if (face !== null && face !== undefined) omega = clamp(FM.estelita.turnOnce(d, angleTo(d.heading, face), d.holding || Boolean(pickup)) * 3, -3, 3);
          still = g.still || "stand";
        }
      }
      // On the spot, no further than its paws on the sand allow before they step.
      const most = d.rig.room(omega) / Math.max(dt, 1e-6);
      omega = clamp(omega, -most, most);
      d.heading += omega * dt;
      d.vx = lerp(d.vx || 0, speed, 1 - Math.exp(-dt * 5));
      if (speed === 0 && d.vx < 6) d.vx = 0;
      d.x += Math.cos(d.heading) * d.vx * dt * sc;
      d.y += Math.sin(d.heading) * d.vx * K * dt * sc;
      d.y = Math.min(d.y, FM.life.LANE_BOTTOM);
      const toBall = pickup ? Math.atan2((pickup[1] - d.y) / K, pickup[0] - d.x) : null;
      const lookAt = pickup ? toBall : g && typeof g.look === "number" && far <= 0.25 ? g.look : toHer;
      const look = clamp(angleTo(d.heading, lookAt), -1.2, 1.2);
      const local = pickup ? [(pickup[0] - d.x) / (sc * d.rig.scale), (pickup[1] - (d.y - (FM.beach.liftAt ? FM.beach.liftAt(d.x, d.y) : 0))) / (sc * d.rig.scale)] : null;
      d.rig.update(dt, t, { x: d.x, y: d.y, speed: d.vx / d.rig.scale, omega, heading: d.heading, look, excite: 1, mouth: g && (d.vx < 20 || g.gait === "run") ? g.mouth || 0 : 0, still, bpm: env.bpm, pickup: local, fidget: g && far <= 0.25 ? g.fidget : null });
      d.body = { mouth: d.rig.mouthAt(d.x, d.y, sc) };
      if (pickup) {
        // The last steps: its mouth onto the ball.
        const [dx, dy] = FM.estelita.pickupStep(d.body.mouth, pickup, FM.estelita.PICKUP_STEP_MS * FM.space.ppm(d.y) * dt, d.rig.settled);
        d.x += dx;
        d.y += dy;
        if (dx || dy) d.body = { mouth: d.rig.mouthAt(d.x, d.y, sc) };
      }
      // Holding the tug's stick: its last steps put its mouth on its end, the stick's length from hers (along the
      // beach and up to the other's mouth, #589), so the stick sits in both mouths.
      if (g && d.holding && d.vx < 6 && dogInfo.body && dogInfo.body.mouth) {
        const hm = mouthGround(dogInfo);
        const fm = mouthGround(d);
        const side = s.routine && s.routine.side ? s.routine.side : Math.sign(fm.X - hm.X) || 1;
        const to = { X: hm.X + side * stickReach(dogInfo, d) - fm.X, Z: hm.Z - fm.Z };
        const l = Math.hypot(to.X, to.Z);
        const step = Math.min(l, STICK_STEP_MS * dt);
        if (l > 0.005) {
          const g0 = G(d.x, d.y);
          const [x, y] = P(g0.X + (to.X / l) * step, g0.Z + (to.Z / l) * step);
          d.x = clamp(x, 20, W - 20);
          d.y = Math.min(y, FM.life.LANE_BOTTOM);
          d.body = { mouth: d.rig.mouthAt(d.x, d.y, FM.estelita.scaleAt(d.y)) };
        }
      }
      // Its mouth going to the ball it is nearer to than she is: no stepping back from her then.
      const q = pickup ? ballPose() : null;
      const first = Boolean(q) && dist(G(d.x, d.y), G(q.x, q.sy)) <= dist(G(dogInfo.x, dogInfo.y), G(q.x, q.sy));
      keepOffRear(d, dt, t, env, dogInfo, first);
      keepApart(d, dt, dogInfo, first);
      moveOn(d, t, g, dogInfo);
    }

    // Its owner standing right on its way to a spot of the game (both on one row, by the lane's edge) pushes the
    // friend straight back, frame after frame (#553): held like that for ROUND_AFTER_MS, it goes round them, on the
    // side it already is, up the beach at the lane's bottom. Returns how far off its way it turns (radians, 0 when free).
    function roundOwner(d, t, me, going, at) {
      const o = s.owner;
      if (!going || !o || s.phase !== "play") {
        d.heldAt = d.round = null;
        return 0;
      }
      if (d.round && t < d.round.until) return d.round.turn;
      if (!d.heldAt || dist(me, d.heldAt.me) > SPOT_MOVED_M) {
        d.heldAt = { t, me };
        d.round = null;
        return 0;
      }
      if (t - d.heldAt.t < ROUND_AFTER_MS) return 0;
      const way = Math.atan2((at[1] - d.y) / K, at[0] - d.x);
      const off = angleTo(way, Math.atan2((o.y - d.y) / K, o.x - d.x));
      if (Math.abs(off) > 1 || dist(me, G(o.x, o.y)) > ROUND_NEAR_M) return 0; // held by something else
      // The way that takes it up the screen turns against the clock when it goes right, with it when it goes left.
      const up = Math.cos(way) >= 0 ? -1 : 1;
      const side = d.y > FM.life.LANE_BOTTOM - ROUND_EDGE_PX ? up : off > 0 ? -1 : 1;
      d.heldAt = { t, me };
      d.round = { until: t + ROUND_MS, turn: side * ROUND_TURN };
      return d.round.turn;
    }

    // During play the friend keeps its body and hers apart (#368): closer than both footprints, it steps back
    // from her, never pushing her, so they are never on top of each other for more than a moment. Not while it
    // takes the ball off the sand, nearer to it than she is (its mouth goes to it).
    function keepApart(d, dt, dogInfo, picking) {
      if (s.phase !== "play" || picking) return;
      const me = G(d.x, d.y);
      const her = G(dogInfo.x, dogInfo.y);
      // Lying at rest, their outlines apart (#611).
      const r = s.routine;
      const lying = r && r.name === "rest" && r.stage === "lying";
      const gap = lying ? REST_GAP_M * 0.95 : (dogInfo.r || FM.space.FOOTPRINT.estelita) + (d.breed || breed).withers * 0.7;
      const apart = dist(me, her);
      if (apart >= gap || apart === 0) return;
      const back = toward(me, her, -Math.min(gap - apart, STEP_BACK_MS * dt));
      const [x, y] = P(back.X, back.Z);
      d.x = clamp(x, 20, W - 20);
      d.y = Math.min(y, FM.life.LANE_BOTTOM);
    }

    // During play the friend's nose never stays at her rear (#646): facing about her way with its nose within
    // REAR_CLEAR_M of her rear, it sidesteps across her body axis toward the side it is already on, never pushing
    // her and keeping its heading (turned toward her, a running chaser would steer back in behind her). Every frame,
    // so no draw of the random puts it there for long. Not while it takes the ball off the sand nearer to it than
    // she is, never into keepApart's gap round her body (which runs after it), and never off the sand or past the
    // screen's clamp. Already off it (the wash came up under them as it brought the ball back), it steps where it is
    // no farther off than it stands: with both sides refused there, its nose stayed at her rear until they walked out.
    function keepOffRear(d, dt, t, env, dogInfo, picking) {
      if (s.phase !== "play" || picking || !Number.isFinite(dogInfo.heading)) return;
      const h = dogInfo.heading;
      if (Math.cos(d.heading - h) <= 0.5) return;
      const U = FM.estelita.UNIT_M;
      const sh = FM.estelita.scaleAt(dogInfo.y);
      const sf = FM.estelita.scaleAt(d.y);
      const back = (REAR_BACK * FM.space.SIZE.estelitaWithers) / U;
      const rear = G(dogInfo.x - Math.cos(h) * back * sh, dogInfo.y - Math.sin(h) * back * K * sh);
      const nose = G(d.x + Math.cos(d.heading) * (NOSE_AHEAD_M / U) * sf, d.y + Math.sin(d.heading) * (NOSE_AHEAD_M / U) * K * sf);
      const near = dist(rear, nose);
      if (near >= REAR_CLEAR_M) return;
      const her = G(dogInfo.x, dogInfo.y);
      const len = dist(rear, her) || 1;
      const ax = (her.X - rear.X) / len;
      const az = (her.Z - rear.Z) / len;
      const across = (nose.X - rear.X) * -az + (nose.Z - rear.Z) * ax;
      const step = Math.min(REAR_CLEAR_M - near, STEP_BACK_MS * dt);
      const me = G(d.x, d.y);
      const off = Math.max(0.01, dist(onSand(me.X, me.Z, t, env), me));
      const gap = (dogInfo.r || FM.space.FOOTPRINT.estelita) + (d.breed || breed).withers * 0.7;
      for (const side of across >= 0 ? [1, -1] : [-1, 1]) {
        const to = { X: me.X - az * side * step, Z: me.Z + ax * side * step };
        if (dist(to, her) < Math.min(gap, dist(me, her))) continue; // never onto her body: keepApart's gap
        const kept = onSand(to.X, to.Z, t, env);
        if (dist(kept, to) > off) continue; // off the sand that way, or farther off it: the other side
        const [x, y] = P(to.X, to.Z);
        if (x < 20 || x > W - 20 || y > FM.life.LANE_BOTTOM) continue;
        d.x = x;
        d.y = y;
        return;
      }
    }

    // A spot of the game that one of them cannot reach (a body, a pile or the edge in the way) is given up after
    // SPOT_MS standing short of it: the routine ends and the next one starts (#368). The ball they run for is
    // not given up (it is always somewhere they reach).
    function moveOn(d, t, g, dogInfo) {
      if (s.phase !== "play" || !g || g.approach || !goals || !goals.her || goals.her.approach) {
        d.spotWait = null;
        return;
      }
      const me = G(d.x, d.y);
      const her = G(dogInfo.x, dogInfo.y);
      const short = !arrivedAt(g, d.goalFar || 0) || dist(her, goals.her.at) > SPOT_NEAR_M;
      const w = d.spotWait;
      if (!short || !w || w.routine !== s.routine || dist(me, w.me) > SPOT_MOVED_M || dist(her, w.her) > SPOT_MOVED_M) {
        d.spotWait = short ? { routine: s.routine, t, me, her } : null;
        return;
      }
      if (t - w.t < SPOT_MS) return;
      d.spotWait = null;
      s.routine.until = Math.min(s.routine.until, t);
    }

    // Where Estelita goes, as one of the beach's interests (scene/estelita.js).
    function interest() {
      if (!goals || !s.dog) return null;
      const g = goals.her;
      let at = P(g.at.X, g.at.Z);
      // Lying down (asleep, resting) and asked to stand and play where she is: a step toward the friend gets her
      // up (she only rises to go somewhere), never by a pile (#368).
      if (LYING.includes(s.herStill) && !LYING.includes(g.still) && s.herAt) {
        const up = clearOfPiles(toward(s.herAt, G(s.dog.x, s.dog.y), 0.5));
        at = P(up.X, up.Z);
      }
      const face = g.face === "other" ? undefined : g.face;
      const q = g.approach ? ballPose() : null;
      if (q && s.herInfo) {
        // After the ball: short of it by her mouth's reach, and her head down to it once it lies on the sand.
        const spot = g.wait ? P(g.at.X, g.at.Z) : FM.estelita.pickupSpot(s.herInfo.x, s.herInfo.y, [q.x, q.sy], FM.estelita.scaleAt(q.sy));
        // Running for it while the friend waits: she goes round the friend like round anyone (#555).
        const round = s.fav === "her" && goals.friend && goals.friend.wait;
        return { kind: "visit", friend: true, id: "ball", person: round ? null : s.dog.id, x: q.x, y: q.sy, spot, gait: g.gait, still: g.still, face: g.wait ? g.face : null, wake: s.wake, ...(g.pickup && { pickup: [q.x, q.y] }) };
      }
      return {
        kind: "visit", friend: true, id: s.dog.id, person: s.dog.id, x: s.dog.x, y: s.dog.y, spot: at, gait: g.gait === "walk" ? "stroll" : g.gait, still: g.still, face, mouth: g.mouth || 0, wake: s.wake,
        // At rest (#611): where she looks, her fidget, and the shake when she gets up.
        ...(typeof g.look === "number" && { look: g.look }), ...(g.fidget && { fidget: g.fidget }), ...(g.shake && { shake: g.shake }),
      };
    }

    // What a viewer sees move, for the tests and the dev center's debug state (#611): each dog's place, heading
    // and pose signature (FM.estelita: head, ears, tail, near foreleg, roll, still, fidget).
    function pose() {
      const fr = s.dog;
      const her = s.herInfo;
      if (!fr || !her || !fr.rig) return null;
      const o = s.owner;
      const round = (v) => JSON.parse(JSON.stringify(v, (k, n) => (typeof n === "number" ? Math.round(n * 1000) / 1000 : n)));
      return round({
        her: { x: her.x, y: her.y, heading: her.heading, ...her.pose },
        friend: { x: fr.x, y: fr.y, heading: fr.heading, ...fr.rig.signature },
        // The owner: place, facing, crouch, the gesture going on, and whether they handle the ball or the leash
        // (on the way home the leash is back on the dog: handled too).
        owner: o ? { x: o.x, y: o.y, face: o.heading, crouch: o.crouch || 0, gesture: gestureNow(o, s.ownerT || 0), handling: o.friendState === "standing" ? Boolean(s.ownerHandling) : o.friendState === "leaving" } : null,
      });
    }

    // The tug's stick (#589): a stick of a fixed length, held in the mouths. During the pull it is centred between
    // the two mouth points and lies along the line joining them; won or carried, it lies across the winner's mouth.
    // Its length is STICK_M at the dogs' depth and never follows the distance between them. Returns
    // { a, b, mouths: { her, friend }, ppm, thick } in screen pixels, or null without a stick.
    function stickAt(dogInfo) {
      const fr = s.dog;
      if (!s.stick || !fr || !dogInfo) return null;
      const hm = FM.ball.mouthAnchor(dogInfo);
      const fm = FM.ball.mouthAnchor(fr);
      const mouths = { her: [hm.x, hm.y], friend: [fm.x, fm.y] };
      let a;
      let b;
      let ppm;
      if (s.stick === "between") {
        ppm = FM.space.ppm((hm.row + fm.row) / 2);
        const dx = fm.x - hm.x;
        const dy = fm.y - hm.y;
        const l = Math.hypot(dx, dy);
        const [ux, uy] = l > 1e-6 ? [dx / l, dy / l] : [1, 0];
        const half = (STICK_M * ppm) / 2;
        const c = [(hm.x + fm.x) / 2, (hm.y + fm.y) / 2];
        a = [c[0] - ux * half, c[1] - uy * half];
        b = [c[0] + ux * half, c[1] + uy * half];
      } else {
        const m = s.stick === "her" ? hm : fm;
        ppm = FM.space.ppm(m.row);
        const half = (STICK_M * ppm) / 2;
        const tilt = 0.03 * half; // a little slanted across the mouth
        a = [m.x - half, m.y + tilt];
        b = [m.x + half, m.y - tilt];
      }
      return { a, b, mouths, ppm, thick: Math.max(3, STICK_THICK_M * ppm) };
    }

    // The stick and the ball, at their dogs or in the air.
    function draw(ctx, env, dogInfo, tint) {
      const fr = s.dog;
      if (!fr || !dogInfo || !dogInfo.head) return;
      const sp = stickAt(dogInfo);
      s.stickPose = sp;
      if (sp) {
        const { a, b, thick } = sp;
        const color = stickColor(env && typeof env.light === "number" ? env.light : 1);
        sp.color = color;
        ctx.lineCap = "round";
        // A darker outline, the brown body over it, and one short twig a third of the way along.
        ctx.strokeStyle = FM.beach.mixColor(color, "#000000", 0.45);
        ctx.lineWidth = thick + 2;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        const k = [lerp(a[0], b[0], 0.33), lerp(a[1], b[1], 0.33)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const twig = 0.14 * sp.ppm * STICK_M;
        const ux = (b[0] - a[0]) / len;
        const uy = (b[1] - a[1]) / len;
        ctx.strokeStyle = FM.beach.mixColor(color, "#000000", 0.3);
        ctx.lineWidth = Math.max(1.5, thick * 0.45);
        ctx.beginPath();
        ctx.moveTo(k[0], k[1]);
        ctx.lineTo(k[0] + (ux * 0.6 + uy * 0.8) * twig, k[1] + (uy * 0.6 - ux * 0.8) * twig);
        ctx.stroke();
      }
      const q = ballPose();
      if (q) FM.ball.paint(ctx, q, q.state !== "carried", tint);
    }

    // The dev center: this routine now (or first, if they are still arriving). Asked for, it wakes her up.
    function playNow(name) {
      if (!ROUTINES[name] || name === "hello") return;
      s.wake = true;
      if (s.phase === "play") s.next = name;
      else s.plan.unshift(name);
      s.leaveEarly = false;
    }

    // The beach's watchdog freed one of them (#368): the game rests a while, the ball and the stick put away.
    function unstick(t) {
      if (s.phase !== "play") return;
      s.ball = null;
      s.held = false;
      s.next = null;
      start("rest", t);
    }

    return Object.assign(s, { update, settleBall, ballPose, pose, updateOwner, updateDog, interest, draw, breed, playNow, unstick });
  }

  FM.friends = { createSession, createLeash, leashStep, drawFavourite, TEMPERAMENTS, ROUTINES, COATS, BREEDS, GAIT_MS, STICK_M, STICK_THICK_M, stickColor };
})(typeof self !== "undefined" ? self : this);
