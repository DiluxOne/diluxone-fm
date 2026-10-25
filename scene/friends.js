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
  const CHASE_GAP = 0.85; // m from the spot where they face each other to each dog
  const LYING = ["sit", "down", "rest"]; // Estelita's low stills: she gets up only to go somewhere
  const TEMPERAMENTS = {
    playful: { speed: 1, weights: { chase: 3, bows: 2, wrestle: 2, tug: 2, foam: 2, ball: 2 }, routines: [3, 5], rest: [30, 45] },
    shy: { speed: 0.85, weights: { chase: 1, bows: 3, wrestle: 0.5, tug: 1, foam: 2, ball: 1.5 }, routines: [2, 4], rest: [40, 60] },
    hyper: { speed: 1.1, weights: { chase: 4, bows: 1, wrestle: 2, tug: 2, foam: 3, ball: 3 }, routines: [4, 6], rest: [20, 30] },
    puppy: { speed: 0.8, size: 0.6, weights: { chase: 2, bows: 4, wrestle: 2, tug: 3, foam: 1, ball: 1 }, routines: [3, 4], rest: [35, 50] },
  };
  // The repertoire: how long each routine lasts (s) and the moves in it.
  const ROUTINES = {
    hello: { seconds: [5, 7], moves: ["approach", "nose_to_nose", "play_bow"] },
    chase: { seconds: [60, 120], moves: ["run_after", "swap_roles", "zoomies"] },
    bows: { seconds: [40, 75], moves: ["play_bow", "fake_lunge", "bounce_back"] },
    wrestle: { seconds: [45, 90], moves: ["face_off", "circle", "mouth_play", "paw_tap"] },
    tug: { seconds: [40, 75], moves: ["grab_stick", "pull", "win_and_run", "chase_the_stick"] },
    foam: { seconds: [50, 100], moves: ["run_to_foam", "run_from_foam"] },
    ball: { seconds: [60, 120], moves: ["throw", "race", "carry_back", "chase_the_carrier", "drop"] },
    rest: { seconds: [30, 60], moves: ["lie_down", "pant"] },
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
  const CLIP_MS = 1500;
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
  function leashStep(lg, { t, standing, leaving, dist }) {
    switch (lg.state) {
      case "arriving":
        return standing ? leashFlags("unclipping", t) : lg;
      case "unclipping":
        return t - lg.since >= UNCLIP_MS ? leashFlags("free", t) : lg;
      case "free":
        return leaving ? leashFlags("calling", t) : lg;
      case "calling":
        return dist <= CLIP_DIST && t - lg.since >= CALL_MS ? leashFlags("clipping", t) : lg;
      case "clipping":
        return t - lg.since >= CLIP_MS ? leashFlags("away", t) : lg;
      default:
        return lg;
    }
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

    const s = {
      temperament: temper, breedKey, name: options.name || null, ownerName: options.owner || null, wake: Boolean(options.wake),
      phase: "arriving", leash: createLeash(), routine: null, done: false, plan: [], owner: null, dog: null, ball: null, stick: null, leaveEarly: false,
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
    // A spot on dry sand, on screen, above the overlay cards.
    function onSand(X, Z, t, env) {
      const [x0] = P(X, Z);
      const x = clamp(x0, 130, W - 130);
      const foam = FM.beach.shoreline(t, env.waves, x);
      const y = clamp(P(X, Z)[1], foam + 22, FM.life.LANE_BOTTOM - 4);
      return G(x, y);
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
    const faceFrom = (a, b) => Math.atan2((P(b.X, b.Z)[1] - P(a.X, a.Z)[1]) / K, P(b.X, b.Z)[0] - P(a.X, a.Z)[0]);

    function start(name, t) {
      const [lo, hi] = name === "rest" ? T.rest : ROUTINES[name].seconds;
      s.routine = { name, t0: t, until: t + (lo + rnd() * (hi - lo)) * 1000 };
      s.stick = null;
      report({ kind: "friend", phase: "routine", routine: name, name: s.name });
    }

    // ---- what each dog does, frame by frame ----------------------------------------------------------------
    // Returns { friend: goal, her: goal }; a goal is { at: ground point, gait, still, face (angle, "other" or
    // null), mouth }.
    function plan(t, env, her, fr, owner) {
      const r = s.routine;
      const other = "other";
      if (s.phase === "hello") {
        // Nose to nose, a sniff, a bow: the only greeting.
        const meet = toward(her, fr, NOSE_TO_NOSE);
        return { friend: { at: meet, gait: "trot", still: t - r.t0 > 3500 ? "bow" : "stand", face: other }, her: { at: her, gait: "trot", still: "stand", face: other } };
      }
      if (s.phase === "leaving") {
        const front = toward(owner, fr, 0.8);
        return { friend: { at: front, gait: "trot", still: "stand", face: null }, her: { at: her, gait: "trot", still: "stand", face: other } };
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
          if (!r.c) r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
          const a = { X: r.c.X - 0.85, Z: r.c.Z };
          const b = { X: r.c.X + 0.85, Z: r.c.Z };
          const herLeft = her.X < fr.X;
          const mineH = herLeft ? a : b;
          const mineF = herLeft ? b : a;
          const cycle = Math.floor(k / 3.2);
          const u = k % 3.2;
          const bowing = cycle % 2 ? "her" : "friend";
          const lunge = (spot, to) => (u > 1.3 && u < 2.0 ? toward(spot, to, 0.45) : spot);
          const g = (who, spot, to) => ({
            at: who === bowing ? spot : lunge(spot, to), gait: "trot", still: who === bowing && u < 1.3 ? "bow" : "alert", face: other, mouth: u > 1.3 && u < 2 ? 0.6 : 0,
          });
          return { her: g("her", mineH, mineF), friend: g("friend", mineF, mineH) };
        }
        case "wrestle": {
          // Face to face, heads together, play-biting with open mouths. She holds her ground and turns to
          // follow; the friend shifts around her front from side to side (never behind her).
          if (!r.at) {
            r.at = { X: her.X, Z: her.Z };
            r.th0 = Math.atan2(fr.Z - her.Z, fr.X - her.X);
            r.th = r.th0;
            r.next = t;
          }
          if (t > r.next) {
            r.th = clamp(r.th + (rnd() < 0.5 ? -1 : 1) * (0.2 + rnd() * 0.25), r.th0 - 0.7, r.th0 + 0.7);
            r.next = t + 2200 + rnd() * 1600;
            r.paw = rnd() < 0.3 ? t + 900 : 0;
          }
          const f = onSand(r.at.X + Math.cos(r.th) * NOSE_TO_NOSE, r.at.Z + Math.sin(r.th) * NOSE_TO_NOSE * 0.7, t, env);
          return {
            friend: { at: f, gait: "walk", still: r.paw && t < r.paw ? "bow" : "stand", face: other, mouth: 1 },
            her: { at: r.at, gait: "stroll", still: "stand", face: other, mouth: 1 },
          };
        }
        case "tug": {
          // Both pull a stick head to head; now and then one wins and runs off with it, the other chases.
          if (!r.mode) {
            r.mode = "pull";
            r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
            r.until2 = t + 4000 + rnd() * 3000;
          }
          if (r.mode === "pull" && t > r.until2) {
            r.mode = "run";
            r.winner = rnd() < 0.5 ? "her" : "friend";
            const w = r.winner === "her" ? her : fr;
            r.wp = onSand(w.X + (rnd() < 0.5 ? -1 : 1) * (2.5 + rnd() * 1.5), w.Z + (rnd() - 0.5) * 1.5, t, env);
            report({ kind: "friend", phase: "stick", winner: r.winner });
          } else if (r.mode === "run") {
            const w = r.winner === "her" ? her : fr;
            if (dist(w, r.wp) < 0.6 && dist(her, fr) < 1.6) {
              r.mode = "pull";
              r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
              r.until2 = t + 4000 + rnd() * 3000;
            }
          }
          s.stick = r.mode === "pull" ? "between" : r.winner;
          if (r.mode === "pull") {
            // Each on the side it already is, so nobody walks round the other.
            const side = her.X < fr.X ? 1 : -1;
            const sway = 0.08 * Math.sin(t / 260);
            return {
              friend: { at: { X: r.c.X + side * NOSE_TO_NOSE * 0.5 + sway, Z: r.c.Z }, gait: "walk", still: "stand", face: other, mouth: 0.3 },
              her: { at: { X: r.c.X - side * NOSE_TO_NOSE * 0.5 + sway, Z: r.c.Z }, gait: "stroll", still: "stand", face: other, mouth: 0.3 },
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
          // The person throws; both race for it; whoever gets it brings it back with the other one alongside.
          const b = s.ball;
          const front = toward(owner, { X: (her.X + fr.X) / 2, Z: (her.Z + fr.Z) / 2 }, 1.0);
          if (!b || b.state === "hand" || b.state === "flying") {
            const wait = (who) => ({ at: b && b.state === "flying" ? { X: b.X, Z: b.Z } : who, gait: "run", still: "alert", face: b && b.state === "flying" ? null : other });
            return { her: wait(her), friend: wait(fr) };
          }
          if (b.state === "ground") return { her: { at: b, gait: "run", still: "alert", face: null }, friend: { at: b, gait: "run", still: "alert", face: null } };
          const carrier = b.carrier === "her" ? her : fr;
          const back = { at: front, gait: "trot", still: "stand", face: null };
          const along = { at: toward(carrier, b.carrier === "her" ? fr : her, 1.2), gait: "trot", still: "alert", face: other };
          return b.carrier === "her" ? { her: back, friend: along } : { friend: back, her: along };
        }
        case "rest":
        default: {
          // Lying down side by side, panting, both looking the same way along the beach.
          if (!r.c) {
            r.c = onSand((her.X + fr.X) / 2, (her.Z + fr.Z) / 2, t, env);
            r.face = her.X < fr.X ? 0 : Math.PI;
          }
          return {
            her: { at: r.c, gait: "trot", still: "down", face: r.face },
            // Beside her, a little ahead and nearer the camera (the foam is behind them): never at her tail.
            friend: { at: onSand(r.c.X + Math.cos(r.face) * 0.35, r.c.Z - 0.9, t, env), gait: "trot", still: "down", face: r.face },
          };
        }
      }
    }

    // ---- the ball of the "ball" routine ----------------------------------------------------------------------
    function updateBall(dt, t, env, her, fr, owner) {
      const r = s.routine;
      if (!r || r.name !== "ball") {
        s.ball = null;
        return;
      }
      if (!s.ball) s.ball = { state: "hand", since: t, throws: 0 };
      const b = s.ball;
      if (b.state === "hand" && t - b.since > 1800) {
        b.state = "flying";
        b.k = 0;
        b.X0 = owner.X;
        b.Z0 = owner.Z;
        const away = toward(owner, { X: (her.X + fr.X) / 2, Z: (her.Z + fr.Z) / 2 }, 4 + rnd() * 3);
        Object.assign(b, onSand(away.X + (rnd() - 0.5) * 2, away.Z + (rnd() - 0.5) * 2, t, env));
        b.dur = 1.1;
        b.throws++;
        report({ kind: "friend", phase: "throw" });
      } else if (b.state === "flying") {
        b.k = Math.min(1, b.k + dt / b.dur);
        if (b.k >= 1) b.state = "ground";
      } else if (b.state === "ground") {
        const dh = dist(her, b);
        const df = dist(fr, b);
        if (Math.min(dh, df) < 0.6) {
          b.state = "carried";
          b.carrier = dh <= df ? "her" : "friend";
          report({ kind: "friend", phase: "fetched", by: b.carrier });
        }
      } else if (b.state === "carried") {
        const c = b.carrier === "her" ? her : fr;
        if (dist(c, owner) < 1.5) {
          b.state = "hand";
          b.since = t;
        }
      }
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
      const her = G(dogInfo.x, dogInfo.y);
      s.herStill = dogInfo.still;
      s.herAt = her;
      const me = G(fr.x, fr.y);
      const ow = G(owner.x, owner.y);
      const before = s.leash.state;
      s.leash = leashStep(s.leash, { t, standing: owner.friendState === "standing", leaving: s.phase === "leaving", dist: dist(me, ow) });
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
      } else if (s.phase === "play" && (t > s.routine.until || s.next)) {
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
      updateBall(dt, t, env, her, me, ow);
      goals = s.phase === "arriving" ? null : plan(t, env, her, me, ow);
    }

    // The person: walks in with the dog on the leash, stops a few meters from her, watches (and throws the
    // ball), and walks back the way they came with the dog on the leash.
    function updateOwner(p, dt, t, env, dogInfo) {
      const her = G(dogInfo.x, dogInfo.y);
      const me = G(p.x, p.y);
      let speed = 0;
      if (!p.friendState) p.friendState = "walking";
      if (p.friendState === "walking") {
        speed = p.speed;
        const ahead = (her.X - me.X) * p.dir;
        if (ahead < 3.6 && p.x > 80 && p.x < W - 80 && !(options.underShade && options.underShade(p))) p.friendState = "standing";
        else if (ahead < 5) speed *= clamp((ahead - 3.6) / 1.4, 0.3, 1);
      } else if (p.friendState === "standing") {
        const fr = s.dog;
        const mid = fr ? { X: (her.X + G(fr.x, fr.y).X) / 2, Z: (her.Z + G(fr.x, fr.y).Z) / 2 } : her;
        p.face = faceFrom(me, mid);
        const b = s.ball;
        p.ball = Boolean(b && b.state === "hand");
        p.throwK = b && b.state === "hand" ? clamp((t - b.since - 900) / 900, 0, 1) : 0;
        p.crouch = lerp(p.crouch, b && b.state === "hand" && t - b.since < 700 ? 1 : s.leash.crouch, 1 - Math.exp(-dt * 4));
        p.wave = lerp(p.wave, s.leash.wave, 1 - Math.exp(-dt * 5));
      } else {
        speed = p.speed;
        p.ball = false;
        p.throwK = 0;
      }
      return speed;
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
      if (g) {
        const at = P(g.at.X, g.at.Z);
        const far = dist(me, g.at);
        const want = Math.atan2((at[1] - d.y) / K, at[0] - d.x);
        if (far > 0.25) {
          const err = angleTo(d.heading, want);
          const rate = d.vx < 30 ? 3.2 : 4.5;
          omega = clamp(err * 4, -rate, rate);
          const top = (GAIT_MS[g.gait] || GAIT_MS.trot) * T.speed;
          speed = (top * clamp(far / 0.9, 0.2, 1) * clamp(Math.cos(err), 0, 1)) / FM.estelita.UNIT_M;
        } else {
          const face = g.face === "other" ? toHer : g.face;
          if (face !== null && face !== undefined) omega = clamp(angleTo(d.heading, face) * 3, -3, 3);
          still = g.still || "stand";
        }
      }
      d.heading += omega * dt;
      d.vx = lerp(d.vx || 0, speed, 1 - Math.exp(-dt * 5));
      if (speed === 0 && d.vx < 6) d.vx = 0;
      d.x += Math.cos(d.heading) * d.vx * dt * sc;
      d.y += Math.sin(d.heading) * d.vx * K * dt * sc;
      d.y = Math.min(d.y, FM.life.LANE_BOTTOM);
      const look = clamp(angleTo(d.heading, toHer), -1.2, 1.2);
      d.rig.update(dt, t, { speed: d.vx / d.rig.scale, omega, heading: d.heading, look, excite: 1, mouth: g && (d.vx < 20 || g.gait === "run") ? g.mouth || 0 : 0, still, bpm: env.bpm });
    }

    // Where Estelita goes, as one of the beach's interests (scene/estelita.js).
    function interest() {
      if (!goals || !s.dog) return null;
      const g = goals.her;
      let at = P(g.at.X, g.at.Z);
      // Lying down (asleep, resting) and asked to stand and play where she is: a step toward the friend gets her
      // up (she only rises to go somewhere).
      if (LYING.includes(s.herStill) && !LYING.includes(g.still) && s.herAt) {
        const up = toward(s.herAt, G(s.dog.x, s.dog.y), 0.5);
        at = P(up.X, up.Z);
      }
      const face = g.face === "other" ? undefined : g.face;
      return { kind: "visit", friend: true, id: s.dog.id, person: s.dog.id, x: s.dog.x, y: s.dog.y, spot: at, gait: g.gait === "walk" ? "stroll" : g.gait, still: g.still, face, mouth: g.mouth || 0, wake: s.wake };
    }

    // The stick and the ball, at their dogs or in the air.
    function draw(ctx, env, dogInfo, tint) {
      const fr = s.dog;
      if (!fr || !dogInfo || !dogInfo.head) return;
      const herHead = dogInfo.head;
      const frHead = fr.head || [fr.x, fr.y - 30];
      if (s.stick) {
        ctx.strokeStyle = tint("#7a5a3a");
        ctx.lineCap = "round";
        ctx.lineWidth = Math.max(2, 0.035 * FM.space.ppm(fr.y));
        ctx.beginPath();
        if (s.stick === "between") {
          const dx = frHead[0] - herHead[0];
          const dy = frHead[1] - herHead[1];
          ctx.moveTo(herHead[0] - dx * 0.25, herHead[1] + 6 - dy * 0.25);
          ctx.lineTo(frHead[0] + dx * 0.25, frHead[1] + 6 + dy * 0.25);
        } else {
          const h = s.stick === "her" ? herHead : frHead;
          const half = 0.35 * FM.space.ppm(s.stick === "her" ? dogInfo.y : fr.y);
          ctx.moveTo(h[0] - half, h[1] + 7);
          ctx.lineTo(h[0] + half, h[1] + 5);
        }
        ctx.stroke();
      }
      const b = s.ball;
      if (b && b.state !== "hand") {
        let x;
        let y;
        let ground;
        if (b.state === "carried") {
          const h = b.carrier === "her" ? herHead : frHead;
          [x, y] = [h[0], h[1] + 7];
          ground = b.carrier === "her" ? dogInfo.y : fr.y;
        } else {
          const X = b.state === "flying" ? lerp(b.X0, b.X, b.k) : b.X;
          const Z = b.state === "flying" ? lerp(b.Z0, b.Z, b.k) : b.Z;
          [x, ground] = P(X, Z);
          const hgt = b.state === "flying" ? lerp(1.4, 0, b.k) + 6 * b.k * (1 - b.k) : 0;
          y = ground - hgt * FM.space.ppm(ground);
        }
        const r = Math.max(2, 0.034 * FM.space.ppm(ground));
        FM.human.drawBall(ctx, x, y - (b.state === "carried" ? 0 : r), r, tint);
      }
    }

    // The dev center: this routine now (or first, if they are still arriving). Asked for, it wakes her up.
    function playNow(name) {
      if (!ROUTINES[name] || name === "hello") return;
      s.wake = true;
      if (s.phase === "play") s.next = name;
      else s.plan.unshift(name);
      s.leaveEarly = false;
    }

    return Object.assign(s, { update, updateOwner, updateDog, interest, draw, breed, playNow });
  }

  FM.friends = { createSession, createLeash, leashStep, TEMPERAMENTS, ROUTINES, COATS, BREEDS, GAIT_MS };
})(typeof self !== "undefined" ? self : this);
