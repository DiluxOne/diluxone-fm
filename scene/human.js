// People on the beach, built like Estelita: a small 3D model projected with the same depth scale, so a
// person shows in profile, three-quarters, from the front or from behind.
//
// - Proportions: about 7.5 heads tall; an adult is 1.55–1.90 m (FM.space.SIZE.adult), drawn in Estelita's units,
//   so next to her withers (0.76 m) a standing adult is about 2.0–2.5 times taller.
// - Walk: each foot is planted while in stance and sweeps back at body speed (the cycle advances with the
//   ground covered), rolls heel to toe, and swings forward in an arc; knees come from two-bone IK and the
//   hip height from what the legs can reach, which gives the two bobs per cycle. Pelvis and shoulders
//   counter-rotate, arms swing opposite to the legs with bent elbows, the head stays steady.
// - Jog: shorter stance (a flight phase), higher knees, arms bent near 90°, a forward lean.
// - Poses: crouch (knees bent, hip hinge, a hand out petting), wave (elbow up), sit on a beach chair.
// - Greetings: FM.human.greeting(rnd, now) plans a short gesture (a wave, a raised hand or a nod, 1–3 s, with
//   its own start, speed and phase, so people never wave in sync); FM.human.gestureAt(g, now) says how far
//   into it they are ({ kind, amount, swing }). draw takes it as o.gesture, with o.wave as the arm's share.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const K = 0.32; // same ground foreshortening as Estelita

  const SKIN = ["#f3d0b4", "#e8b896", "#d29b72", "#b07a52", "#8a5a3c", "#5e3d2a"];
  const HAIR = ["#1c1714", "#3b2a20", "#5b3b25", "#8a6038", "#c9a46a", "#e3cf9e", "#9b9b9b", "#d8d8d8"];
  const TOPS = ["#e4572e", "#2e86ab", "#f3c13a", "#f5f2ea", "#3a3a3a", "#7fb069", "#d17aa9", "#4b5d67", "#f28f3b", "#1f7a8c", "#b23a48", "#8e7dbe"];
  const BOTTOMS = ["#2b3a55", "#4f4f4f", "#c2b280", "#1f6f8b", "#8c2f39", "#3d5a3d", "#d9d4c5", "#1d1d1d"];
  const SHOES = ["#f4f4f4", "#2a2a2a", "#3c6e9e", "#c0392b", "#8d6e4c"];

  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ease = (k) => k * k * (3 - 2 * k);
  const STAND_HIP = 0.505; // hip height standing, as a share of the height
  // A jogger's gait by its ground speed (#554): a walk up to JOG_FROM_MS (m/s), a run from JOG_FULL_MS, blended in
  // between; the pose follows at JOG_RATE (1/s), so it is a walk's within 1 s of slowing to one.
  const JOG_FROM_MS = 1.6;
  const JOG_FULL_MS = 2.1;
  const JOG_RATE = 5;

  // ---- greeting gestures ------------------------------------------------------------------------------

  const GESTURE_MAX_S = 3;
  const GESTURE_IN_S = 0.25;
  const GESTURE_OUT_S = 0.3;

  // A short greeting gesture: mostly an arm wave, sometimes a raised hand held still, or a nod. Each one has its
  // own start (0–0.6 s from now), length (1–3 s), swing speed and phase.
  function greeting(rnd, now) {
    const r = rnd();
    const kind = r < 0.6 ? "wave" : r < 0.85 ? "raise" : "nod";
    return {
      kind,
      start: now + rnd() * 0.6,
      duration: Math.min(GESTURE_MAX_S, 1 + rnd() * 2),
      speed: 7.5 + rnd() * 3,
      phase: rnd() * Math.PI * 2,
    };
  }

  // Where a gesture is at a time: amount eases in, holds and eases out to exactly 0 at its end; swing is the
  // person's own oscillation.
  function gestureAt(g, now) {
    const dt = now - g.start;
    const left = g.start + g.duration - now;
    const amount = dt < 0 || left <= 0 ? 0 : ease(clamp(dt / GESTURE_IN_S, 0, 1)) * ease(clamp(left / GESTURE_OUT_S, 0, 1));
    return { kind: g.kind, amount, swing: Math.sin(g.phase + Math.max(0, dt) * g.speed) };
  }

  const UMBRELLAS = ["#c0392b", "#2f5d8a", "#2a2a2a", "#3c6e47", "#7a4a8c"];
  // Rain gear: an umbrella (most) or a hood.
  function rainGear(rnd) {
    return rnd() < 0.6 ? { hat: "none", umbrella: pick(rnd, UMBRELLAS) } : { hat: "hood", umbrella: null };
  }

  // A random person. Night dresses darker and never wears shorts. Two flags a scene may add (#576): raincoat (a
  // coat down over the hips, worn with a hood) and warm (a scarf).
  // `rainy`: in the rain the few who are out carry an umbrella or wear a hood.
  // `options`: { beach: true } dresses them for a summer day at the beach (shorts or a swimsuit, bare arms, flip-flops,
  // some bare-chested); { child: true } makes a child, CHILD_SCALE of an adult's height (scene/families.js, #577).
  function randomLook(rnd, night, rainy, options) {
    const look = baseLook(rnd, night, rainy);
    const o = options || {};
    if (o.beach) {
      look.shorts = true;
      look.sleeves = rnd() < 0.6 ? "none" : "short";
      look.shoes = "flipflops";
      look.hat = pick(rnd, ["none", "none", "cap", "sunhat", "bucket"]);
      if (!o.child && rnd() < 0.3) look.top = look.skin; // bare-chested, in swim trunks
    }
    if (o.child) {
      look.H *= CHILD_SCALE;
      look.bulk = 0.85 + rnd() * 0.15;
      look.beard = false;
      look.glasses = false;
      if (look.hairStyle === "bald") look.hairStyle = "short";
    }
    return look;
  }
  const CHILD_SCALE = 0.6;

  function baseLook(rnd, night, rainy) {
    const shorts = !night && rnd() < 0.5;
    const hair = rnd();
    return {
      H: (FM.space.SIZE.adult[0] + rnd() * (FM.space.SIZE.adult[1] - FM.space.SIZE.adult[0])) / FM.estelita.UNIT_M,
      bulk: 0.85 + rnd() * 0.45,
      shoulders: 0.9 + rnd() * 0.25,
      skin: pick(rnd, SKIN),
      hair: pick(rnd, HAIR),
      hairStyle: hair < 0.12 ? "bald" : hair < 0.5 ? "short" : hair < 0.8 ? "long" : "bun",
      top: pick(rnd, TOPS),
      sleeves: night ? "long" : rnd() < 0.75 ? "short" : "none",
      bottom: pick(rnd, BOTTOMS),
      shorts,
      shoes: rnd() < 0.3 && !night ? "flipflops" : "sneakers",
      shoeColor: pick(rnd, SHOES),
      hat: night ? pick(rnd, ["none", "none", "none", "beanie"]) : pick(rnd, ["none", "none", "none", "cap", "sunhat", "bucket"]),
      hatColor: pick(rnd, TOPS),
      glasses: rnd() < 0.15,
      beard: rnd() < 0.15,
      ...(rainy ? rainGear(rnd) : {}),
    };
  }

  // What a viewer said about themselves ("soy Rogelio, morocho y con gorra"), already reduced by the brain and
  // the controller to a few known words, on top of a random person. Anything not given stays random; skin tone
  // is never asked for nor set.
  const LOOK = {
    hair: { black: "#1c1714", brown: "#5b3b25", blond: "#e3cf9e", red: "#a8471f", grey: "#9b9b9b", white: "#e6e6e6" },
    colors: {
      red: "#c0392b", orange: "#f28f3b", yellow: "#f3c13a", green: "#3d8b4f", blue: "#2b4f8c", light_blue: "#6fb3d9",
      purple: "#8e7dbe", pink: "#d17aa9", white: "#f5f2ea", black: "#1d1d1d", grey: "#7b7b7b", brown: "#7a4a2a",
    },
    hats: { none: "none", cap: "cap", straw: "sunhat", beanie: "beanie" },
    build: { slim: 0.86, average: 1.02, wide: 1.28 },
  };

  function lookFrom(spec, rnd, night) {
    const look = randomLook(rnd, night);
    if (!spec || typeof spec !== "object") return look;
    // "soy Sofía" brings a woman, "soy John" a man: from the name or what they said (controller/names.ts).
    const [short, tall] = FM.space.SIZE.adult;
    if (spec.gender === "female") {
      look.H = (short + rnd() * 0.6 * (tall - short)) / FM.estelita.UNIT_M;
      look.shoulders = 0.88 + rnd() * 0.1;
      look.beard = false;
      if (look.hairStyle === "bald" || (look.hairStyle === "short" && rnd() < 0.7)) look.hairStyle = pick(rnd, ["long", "bun"]);
    } else if (spec.gender === "male") {
      look.H = (short + (0.4 + rnd() * 0.6) * (tall - short)) / FM.estelita.UNIT_M;
      look.shoulders = 1.02 + rnd() * 0.13;
      if (look.hairStyle === "bun" || (look.hairStyle === "long" && rnd() < 0.7)) look.hairStyle = "short";
    }
    if (spec.age === "older" && !spec.hair) look.hair = pick(rnd, [LOOK.hair.grey, LOOK.hair.white]);
    if (spec.age === "young" && look.hairStyle === "bald" && spec.hair !== "bald") look.hairStyle = "short";
    if (spec.hair === "bald") look.hairStyle = "bald";
    else if (LOOK.hair[spec.hair]) {
      look.hair = LOOK.hair[spec.hair];
      if (look.hairStyle === "bald") look.hairStyle = "short";
    }
    if (spec.hair_length === "short" && look.hairStyle !== "bald") look.hairStyle = "short";
    if (spec.hair_length === "long" && look.hairStyle !== "bald") look.hairStyle = "long";
    if (LOOK.hats[spec.hat]) {
      look.hat = LOOK.hats[spec.hat];
      if (spec.hat === "cap" || spec.hat === "beanie") look.hatColor = LOOK.colors[spec.top_color] || look.hatColor;
    }
    if (typeof spec.glasses === "boolean") look.glasses = spec.glasses;
    if (typeof spec.beard === "boolean") look.beard = spec.beard;
    if (LOOK.colors[spec.top_color]) look.top = LOOK.colors[spec.top_color];
    if (LOOK.colors[spec.bottom_color]) look.bottom = LOOK.colors[spec.bottom_color];
    if (LOOK.build[spec.build]) look.bulk = LOOK.build[spec.build];
    return look;
  }

  // Local point (f forward, l lateral, h up) under a heading → [screen x, screen y, depth], in the person's units.
  function project(f, l, h, heading) {
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    const z = f * s + l * c;
    return [f * c - l * s, -h + z * K, z];
  }

  // Middle joint of a two-bone limb in its plane (u forward, h up); side +1 bends the joint forward (knee).
  function solve(a, target, l1, l2, side) {
    const du = target[0] - a[0];
    const dh = target[1] - a[1];
    const d = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(Math.hypot(du, dh), l1 + l2 - 0.01));
    const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const angle = Math.atan2(dh, du) + side * Math.acos(clamp(cos, -1, 1));
    const joint = [a[0] + l1 * Math.cos(angle), a[1] + l1 * Math.sin(angle)];
    const reach = Math.atan2(target[1] - joint[1], target[0] - joint[0]);
    return [joint, [joint[0] + l2 * Math.cos(reach), joint[1] + l2 * Math.sin(reach)]];
  }

  function bone(ctx, p, q, w1, w2) {
    const a = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    ctx.beginPath();
    ctx.moveTo(p[0] + nx * w1, p[1] + ny * w1);
    ctx.lineTo(q[0] + nx * w2, q[1] + ny * w2);
    ctx.arc(q[0], q[1], w2, a + Math.PI / 2, a - Math.PI / 2, true);
    ctx.lineTo(p[0] - nx * w1, p[1] - ny * w1);
    ctx.arc(p[0], p[1], w1, a - Math.PI / 2, a + Math.PI / 2, true);
    ctx.fill();
  }

  function shade(color, k) {
    return FM.beach.mixColor(color, "#000000", k);
  }

  // ---- gait --------------------------------------------------------------------------------------------

  // One foot at cycle phase q (0 = heel strike): [ankle forward, ankle height, foot pitch (+ toe up), lift 0..1].
  // In stance the foot sweeps back by stride * duty, exactly the ground the body covers meanwhile.
  function foot(q, stride, duty, H, jog) {
    const sweep = stride * duty;
    const footH = 0.045 * H;
    const toe = 0.115 * H;
    const heel = 0.035 * H;
    let f;
    let pitch;
    let lift = 0;
    if (q < duty) {
      const u = q / duty;
      f = sweep / 2 - sweep * u;
      pitch = u < 0.12 ? lerp(0.2, 0, u / 0.12) : u > 0.68 ? -lerp(0, jog ? 0.75 : 0.6, (u - 0.68) / 0.32) : 0;
    } else {
      const u = (q - duty) / (1 - duty);
      f = -sweep / 2 + sweep * ease(u);
      pitch = lerp(jog ? -0.75 : -0.6, 0.2, ease(Math.min(1, u / 0.85)));
      lift = Math.sin(Math.PI * Math.pow(u, 0.8));
    }
    // Rolling over the heel or the toes lifts the ankle; the swing arc lifts it more.
    const h = footH + Math.max(0, Math.sin(-pitch)) * toe + Math.max(0, Math.sin(pitch)) * heel + lift * (jog ? 0.17 : 0.07) * H;
    return [f, h, pitch, lift];
  }

  // Leg reach: the hip can be at most this high for an ankle at (f, h) from it.
  function reach(H, ankleF, ankleH) {
    const leg = (0.225 + 0.235) * H * 0.985;
    return ankleH + Math.sqrt(Math.max(0, leg * leg - ankleF * ankleF));
  }

  // ---- the person --------------------------------------------------------------------------------------

  // A tennis ball of radius r (6.7 cm across in real life), lit from the top left.
  function drawBall(ctx, x, y, r, tint) {
    const t = tint || ((c) => c);
    ctx.fillStyle = t("#d4e157");
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = t("#f5f5f0");
    ctx.lineWidth = r * 0.22;
    ctx.beginPath();
    ctx.arc(x - r * 0.9, y, r * 0.8, -0.9, 0.9);
    ctx.stroke();
  }

  // The beach chair's timeline (#309), from when its owner stops at their spot (settleAt, ms) and from when
  // they are back on their feet to leave (standAt): carried folded, set on the sand, opened, open, folded,
  // picked up, carried. open goes 0 → 1 and back smoothly, never in one frame; they sit only once it is open
  // and walk only once it is back in the hand.
  const CHAIR_MS = { set: 400, unfold: 1500, fold: 1500, pick: 400 };
  function chairPose(chair, t) {
    const c = chair || {};
    const M = CHAIR_MS;
    const at = (state, open, inHand) => ({ state, open, inHand, onSand: !inHand, canSit: state === "open" && open === 1, canWalk: state === "carried" });
    if (c.settleAt === null || c.settleAt === undefined || t < c.settleAt) return at("carried", 0, true);
    if (c.standAt === null || c.standAt === undefined || t < c.standAt) {
      const k = t - c.settleAt;
      if (k < M.set) return at("setting", 0, k < M.set / 2);
      if (k < M.set + M.unfold) return at("unfolding", ease((k - M.set) / M.unfold), false);
      return at("open", 1, false);
    }
    const k = t - c.standAt;
    if (k < M.fold) return at("folding", 1 - ease(k / M.fold), false);
    if (k < M.fold + M.pick) return at("picking", 0, k >= M.fold + M.pick / 2);
    return at("carried", 0, true);
  }

  // Seated activities on the beach chair, picked at random every so often; read at pick time.
  const SEATED = ["rest", "mate", "book", "phone", "armrest", "shade", "sunscreen"];

  function create(look) {
    const L = look;
    const H = L.H;
    const state = { phase: Math.random(), walk: 0, jog: 0, crouch: 0, wave: 0, sit: 0, pet: 0, heading: 0, hands: null, act: { name: null }, handsDrawn: 0, palms: {}, chairDrawn: null };

    // The chair as the scene says (chairInHand, chairOpen); without it, from the pose: in hand standing, open
    // under someone seated.
    function chairOf(o) {
      if (o.prop !== "chair") return null;
      const inHand = o.chairInHand !== undefined ? Boolean(o.chairInHand) : !((o.sit || 0) > 0.01);
      const open = inHand ? 0 : clamp(o.chairOpen !== undefined ? o.chairOpen : 1, 0, 1);
      return { inHand, open };
    }

    // Advance the gait by the ground covered (units/s), or by small steps when turning on the spot (turn: rad/s).
    // A jogger runs only at a running pace (#554): slowed to a walk (held behind someone) it walks, and runs again
    // once free. The weight goes from a walk at JOG_FROM_MS to a run at JOG_FULL_MS of ground covered.
    function step(dt, speed, style, turn) {
      const ms = speed * FM.estelita.UNIT_M;
      const jog = style === "jog" ? clamp((ms - JOG_FROM_MS) / (JOG_FULL_MS - JOG_FROM_MS), 0, 1) : 0;
      // Turning on the spot is done in small steps: the turn rate drives the legs like a slow walk.
      const stepping = Math.max(speed, Math.abs(turn || 0) * 0.35 * H);
      state.jog = lerp(state.jog, jog, 1 - Math.exp(-dt * JOG_RATE));
      state.walk = lerp(state.walk, clamp(stepping / 40, 0, 1), 1 - Math.exp(-dt * 6));
      const stride = strideFor(stepping);
      if (stepping > 0.01) state.phase = (state.phase + (stepping * dt) / stride) % 1;
      state.speed = stepping;
      // Each foot's place along the ground (#554): planted, it sweeps back exactly the ground covered, even while
      // the stride or the duty change with the speed (a jogger slowing to a walk); in the air it swings from where it
      // lifted off to its next heel strike. legs() draws from these.
      const duty = lerp(0.6, 0.36, state.jog);
      const sweep = stride * duty;
      state.feet = [0, 0.5].map((off, k) => {
        const q = (state.phase + off) % 1;
        const was = state.feet && state.feet[k];
        if (q < duty) {
          const f = was && was.stance && stepping > 0.01 ? was.f - stepping * dt : was && was.stance ? was.f : sweep / 2 - (sweep * q) / duty;
          return { f, stance: true };
        }
        const from = was && was.stance ? was.f : was ? was.from : -sweep / 2;
        const u = (q - duty) / (1 - duty);
        return { f: lerp(from, sweep / 2, ease(u)), from, stance: false };
      });
    }

    function strideFor(speed) {
      return lerp(H * (0.42 + 0.0016 * Math.min(speed, 200)), H * (0.8 + 0.0012 * Math.min(speed, 420)), state.jog);
    }

    // Reaching something low while crouched (a dog lying down): the back bends further forward.
    function reachLean(o, crouch) {
      const at = o.pick || o.reach;
      return at ? clamp((0.32 * H - at[2]) / (0.25 * H), 0, 1) * 0.45 * crouch : 0;
    }

    // The legs in the person's own side view (f forward, h up) for the current step: both feet, the hip and,
    // through two-bone IK with the knee bending forward, each knee. Drawing and tests use the same numbers.
    function legs(o) {
      const crouch = o.crouch || 0;
      const sit = o.sit || 0;
      const jog = state.jog;
      const moving = state.walk * (1 - crouch) * (1 - sit);
      const p = state.phase;
      const stride = strideFor(state.speed || 0);
      const duty = lerp(0.6, 0.36, jog);

      // Feet: left at phase p, right half a cycle later. Standing still they rest side by side.
      const feet = [0, 0.5].map((off, i) => {
        const side = i === 0 ? 1 : -1;
        let [f, h, pitch, lift] = foot((p + off) % 1, stride, duty, H, jog > 0.5);
        if (state.feet) f = state.feet[i].f; // where step() keeps it on the ground
        f *= moving;
        h = lerp(0.045 * H, h, moving);
        pitch *= moving;
        lift *= moving;
        // Crouching: one foot a little forward, heels lifting; sitting: feet forward under the knees.
        f = lerp(f, side * 0.05 * H, crouch);
        h = lerp(h, 0.045 * H + crouch * 0.02 * H, crouch);
        pitch = lerp(pitch, -0.35 * crouch, crouch);
        f = lerp(f, 0.3 * H + side * 0.01 * H, sit);
        h = lerp(h, 0.045 * H, sit);
        pitch = lerp(pitch, 0, sit);
        return { side, f, h, pitch, lift };
      });

      const standHip = STAND_HIP * H;
      let hipH = Math.min(standHip, reach(H, feet[0].f, feet[0].h), reach(H, feet[1].f, feet[1].h));
      hipH = lerp(hipH, 0.27 * H, crouch);
      hipH = lerp(hipH, 0.27 * H, sit);
      const hipF = lerp(0, -0.12 * H, crouch) + lerp(0, -0.02 * H, sit);
      for (const ft of feet) [ft.knee, ft.ankle] = solve([hipF, hipH], [ft.f, ft.h], 0.225 * H, 0.235 * H, 1);
      // Pelvis and shoulders counter-rotate a little with the walk (never more than about 10° apart); the
      // whole body otherwise shares one heading.
      const cyc = p * Math.PI * 2;
      return { feet, hipH, hipF, moving, pelvisYaw: 0.07 * Math.sin(cyc) * moving, shoulderYaw: -0.1 * Math.sin(cyc) * moving };
    }

    // Draws the person with their feet on the ground at the current transform (origin on the ground, units).
    // o: { heading, light, crouch, wave, sit, pet, prop: "mate" | "chair" | "flashlight" | null, holdOut,
    //      chairInHand, chairOpen (the beach chair: folded in the hand, or on the sand opened 0..1),
    //      pick: [f, l, h] the hand on something on the sand, pickK: how far it goes there }
    function draw(ctx, o) {
      const light = o.light === undefined ? 1 : o.light;
      const tint = (c) => (light >= 0.99 ? c : FM.beach.mixColor(c, "#1a2238", (1 - light) * 0.55));
      const heading = o.heading;
      const crouch = o.crouch || 0;
      const wave = o.wave || 0;
      const sit = o.sit || 0;
      const jog = state.jog;
      const cyc = state.phase * Math.PI * 2;
      const { feet, hipH, hipF, moving, pelvisYaw, shoulderYaw } = legs(o);
      const lean = lerp(0.04, 0.16, jog) * moving + crouch * 0.85 - sit * 0.05 + reachLean(o, crouch);
      const hipW = 0.05 * H * Math.min(1.15, L.bulk);

      const parts = [];
      const legColor = tint(L.shorts ? L.skin : L.bottom);
      const skin = tint(L.skin);

      // Legs.
      for (const ft of feet) {
        const l = ft.side * hipW;
        const hipFwd = hipF + Math.sin(pelvisYaw) * l * 0.8;
        const top = project(hipFwd, l, hipH, heading);
        parts.push([top[2], () => {
          const near = top[2] >= 0;
          const [knee, ankle] = solve([hipFwd, hipH], [ft.f, ft.h], 0.225 * H, 0.235 * H, 1);
          const a = project(hipFwd, l, hipH, heading);
          const b = project(knee[0], l, knee[1], heading);
          const c = project(ankle[0], l, ankle[1], heading);
          const dark = near ? 0 : 0.22;
          const thighW = 0.062 * H * L.bulk;
          // Thigh in shorts or pants; shin in pants or skin.
          ctx.fillStyle = shade(tint(L.bottom), dark);
          if (L.shorts) {
            const mid = [lerp(a[0], b[0], 0.55), lerp(a[1], b[1], 0.55)];
            bone(ctx, a, mid, thighW, thighW * 0.9);
            ctx.fillStyle = shade(skin, dark);
            bone(ctx, mid, b, thighW * 0.78, 0.042 * H * L.bulk);
          } else bone(ctx, a, b, thighW, 0.046 * H * L.bulk);
          ctx.fillStyle = shade(L.shorts ? skin : tint(L.bottom), dark);
          bone(ctx, b, c, 0.045 * H * L.bulk, 0.026 * H);
          // Calf.
          const calf = project(lerp(knee[0], ankle[0], 0.3) - 0.012 * H, l, lerp(knee[1], ankle[1], 0.3), heading);
          ctx.beginPath();
          ctx.ellipse(calf[0], calf[1], 0.03 * H * L.bulk, 0.06 * H, Math.atan2(c[1] - b[1], c[0] - b[0]) + Math.PI / 2, 0, Math.PI * 2);
          ctx.fill();
          drawFoot(ctx, ankle, ft.pitch, l, heading, dark);
        }]);
      }

      function drawFoot(ctx2, ankle, pitch, l, hd, dark) {
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const toeLen = 0.115 * H;
        const heelLen = 0.035 * H;
        const heel = project(ankle[0] - heelLen * cp, l, ankle[1] - 0.04 * H - heelLen * sp, hd);
        const toe = project(ankle[0] + toeLen * cp, l, ankle[1] - 0.04 * H + toeLen * sp + 0.012 * H, hd);
        const w = Math.abs(Math.sin(hd));
        if (L.shoes === "flipflops") {
          ctx2.fillStyle = shade(skin, dark);
          bone(ctx2, heel, toe, 0.02 * H + w * 0.012 * H, 0.018 * H + w * 0.012 * H);
          ctx2.fillStyle = shade(tint(L.shoeColor), dark);
          bone(ctx2, [heel[0], heel[1] + 0.012 * H], [toe[0], toe[1] + 0.012 * H], 0.007 * H, 0.007 * H);
        } else {
          ctx2.fillStyle = shade(tint(L.shoeColor), dark);
          bone(ctx2, heel, toe, 0.024 * H + w * 0.012 * H, 0.02 * H + w * 0.014 * H);
          ctx2.fillStyle = shade(tint("#e9e4da"), dark + 0.1);
          bone(ctx2, [heel[0], heel[1] + 0.012 * H], [toe[0], toe[1] + 0.01 * H], 0.008 * H, 0.008 * H);
        }
      }

      // Torso: a vertical tube, pants below the hem and the shirt above, leaning with the walk or the crouch.
      // h is the height on the body standing up: the torso keeps its length when the hips go down.
      const torsoAt = (h) => [hipF + (h - STAND_HIP * H) * Math.sin(lean), hipH + (h - STAND_HIP * H) * Math.cos(lean)];
      const b = L.bulk;
      const sh = L.shoulders;
      const rings = [
        [0.47, 0.085 * b, 0.06 * b, -0.004], [0.53, 0.096 * b, 0.066 * b, -0.008], [0.6, 0.083 * b, 0.058 * b, 0],
        [0.68, 0.09 * b * sh, 0.064 * b, 0.008], [0.76, 0.104 * sh, 0.06 * b, 0.006], [0.81, 0.1 * sh, 0.05, 0],
      ];
      const yawAt = (u) => heading + lerp(pelvisYaw, shoulderYaw, u);
      parts.push([0, () => {
        const band = (from, to, color) => {
          const left = [];
          const right = [];
          for (const [hf, rl, rf, fo] of rings) {
            if (hf < from - 0.001 || hf > to + 0.001) continue;
            const u = (hf - 0.47) / 0.34;
            const hd = yawAt(u);
            const [tf, th] = torsoAt(hf * H);
            const cpt = project(tf + fo * H, 0, th, hd);
            const w = Math.sqrt((rf * H * Math.cos(hd)) ** 2 + (rl * H * Math.sin(hd)) ** 2);
            left.push([cpt[0] - w, cpt[1]]);
            right.push([cpt[0] + w, cpt[1]]);
          }
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(left[0][0], left[0][1]);
          for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
          for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
          ctx.closePath();
          ctx.fill();
          // Round top and bottom.
          const top = left[left.length - 1];
          const topR = right[right.length - 1];
          ctx.beginPath();
          ctx.ellipse((top[0] + topR[0]) / 2, top[1], (topR[0] - top[0]) / 2, 0.02 * H, 0, 0, Math.PI * 2);
          ctx.fill();
          const bot = left[0];
          const botR = right[0];
          ctx.beginPath();
          ctx.ellipse((bot[0] + botR[0]) / 2, bot[1], (botR[0] - bot[0]) / 2, 0.025 * H, 0, 0, Math.PI * 2);
          ctx.fill();
        };
        band(0.47, 0.6, tint(L.bottom));
        // A raincoat (L.raincoat) comes down over the hips; a shirt stops at the waist.
        const hemAt = L.raincoat ? 0.47 : 0.6;
        band(hemAt, 0.81, tint(L.top));
        // Hem and a little shading on the shirt.
        const hem = project(torsoAt(hemAt * H)[0], 0, torsoAt(hemAt * H)[1], yawAt(hemAt === 0.6 ? 0.38 : 0));
        ctx.fillStyle = shade(tint(L.top), 0.18);
        ctx.beginPath();
        ctx.ellipse(hem[0], hem[1], (L.raincoat ? 0.09 : 0.07) * H * b, 0.008 * H, 0, 0, Math.PI * 2);
        ctx.fill();
        // Warm clothes (L.warm): a scarf around the neck, over the collar.
        if (L.warm) band(0.76, 0.81, tint(L.scarf || "#8c2f2f"));
      }]);

      // Neck and head: steady, a little ahead of the shoulders when leaning.
      const neckBase = torsoAt(0.81 * H);
      const dip = nodDip(o);
      const headF = neckBase[0] + 0.012 * H + lean * 0.02 * H + dip * 0.6;
      const headH = neckBase[1] + 0.12 * H - dip;
      const headHeading = heading + (o.lookTurn || 0);
      const headPart = project(headF, 0, headH, headHeading);
      parts.push([headPart[2] + 0.5, () => drawHead(ctx, neckBase, headF, headH, headHeading, tint, skin)]);

      // Arms: each hand goes to a target for the pose or activity, and a two-bone IK places the elbow
      // hanging down, back and a little out (up and out when waving). Hands are always drawn.
      const chains = armChains(o, { lean, neckBase, headF, headH, hipH, hipF, moving, jog, cyc, shoulderYaw, feet, hipW, heading });
      for (const arm of chains) {
        const hd = heading + shoulderYaw;
        const top = project(arm.S[0], arm.S[1], arm.S[2], hd);
        parts.push([top[2] + 0.2, () => {
          const near = top[2] >= 0;
          const a = project(arm.S[0], arm.S[1], arm.S[2], hd);
          const e = project(arm.E[0], arm.E[1], arm.E[2], hd);
          const w = project(arm.W[0], arm.W[1], arm.W[2], hd);
          const dark = near ? 0 : 0.2;
          const top2 = shade(tint(L.top), dark);
          const skin2 = shade(skin, dark);
          // Shoulder cap in the shirt.
          ctx.fillStyle = top2;
          ctx.beginPath();
          ctx.arc(a[0], a[1], 0.04 * H * L.bulk, 0, Math.PI * 2);
          ctx.fill();
          if (L.sleeves === "none") {
            ctx.fillStyle = skin2;
            bone(ctx, a, e, 0.034 * H * L.bulk, 0.026 * H);
          } else if (L.sleeves === "short") {
            const mid = [lerp(a[0], e[0], 0.45), lerp(a[1], e[1], 0.45)];
            ctx.fillStyle = top2;
            bone(ctx, a, mid, 0.04 * H * L.bulk, 0.034 * H * L.bulk);
            ctx.fillStyle = skin2;
            bone(ctx, mid, e, 0.029 * H * L.bulk, 0.025 * H);
          } else {
            ctx.fillStyle = top2;
            bone(ctx, a, e, 0.036 * H * L.bulk, 0.028 * H);
          }
          ctx.fillStyle = L.sleeves === "long" ? top2 : skin2;
          bone(ctx, e, w, 0.026 * H, 0.02 * H);
          const hand = drawHand(ctx, e, w, skin2, arm.side, hd);
          if (arm.side === 1) state.hand = [hand[0], hand[1]];
          state.palms[arm.side] = [(hand[0] + w[0]) / 2, (hand[1] + w[1]) / 2];
          drawHeld(ctx, arm.holds, hand, e, w, tint);
        }]);
      }
      state.handsDrawn = chains.length;

      const chair = chairOf(o);
      state.chairDrawn = chair;
      if (chair && !chair.inHand) drawChair(ctx, chair.open, heading, tint);
      parts.sort((x, y) => x[0] - y[0]);
      for (const part of parts) part[1]();
    }

    function drawHead(ctx, neckBase, headF, headH, hd, tint, skin) {
      const c = Math.cos(hd);
      const s = Math.sin(hd);
      const P = (f, l, h) => project(headF + f * H, l * H, headH + h * H, hd);
      const across = (rf, rl) => Math.sqrt((rf * H * c) ** 2 + (rl * H * s) ** 2);
      // Neck.
      const n0 = project(neckBase[0], 0, neckBase[1] - 0.01 * H, hd);
      const n1 = P(-0.01, 0, -0.06);
      ctx.fillStyle = shade(skin, 0.08);
      bone(ctx, n0, n1, 0.032 * H, 0.03 * H);
      const hairColor = tint(L.hair);
      const facing = s; // > 0: the face turns toward the camera
      // Long hair hangs behind the head.
      if (L.hairStyle === "long") {
        const q = P(-0.035, 0, -0.03);
        ctx.fillStyle = hairColor;
        ctx.beginPath();
        ctx.ellipse(q[0], q[1], across(0.05, 0.055), 0.08 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const center = P(0, 0, 0);
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(center[0], center[1], across(0.058, 0.05), 0.067 * H, 0, 0, Math.PI * 2);
      ctx.fill();
      // Jaw and chin, a bit forward.
      const chin = P(0.02, 0, -0.045);
      ctx.beginPath();
      ctx.ellipse(chin[0], chin[1], across(0.04, 0.038), 0.03 * H, 0, 0, Math.PI * 2);
      ctx.fill();
      // Nose: shows in profile and three-quarters.
      if (Math.abs(c) > 0.2 || facing > 0) {
        const nose = P(0.06, 0, -0.006);
        ctx.fillStyle = shade(skin, 0.08);
        ctx.beginPath();
        ctx.ellipse(nose[0], nose[1], Math.max(0.012 * H * Math.abs(c), 0.008 * H), 0.012 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Ear on the side facing the camera.
      const earSide = c >= 0 ? 1 : -1;
      const ear = P(-0.004, 0.05 * earSide, 0.0);
      if (ear[2] > -0.01 * H && L.hairStyle !== "long") {
        ctx.fillStyle = shade(skin, 0.12);
        ctx.beginPath();
        ctx.ellipse(ear[0], ear[1], 0.01 * H, 0.016 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Eyes: when the face shows.
      for (const side of [1, -1]) {
        const e = P(0.05, 0.021 * side, 0.01);
        const vis = 0.6 * s + 0.8 * c * side * 0.5;
        if (vis > 0.05 || (Math.abs(c) > 0.6 && side === earSide)) {
          ctx.fillStyle = "#2a1d16";
          ctx.beginPath();
          ctx.arc(e[0], e[1], 0.0065 * H, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Beard along the jaw, in the hair's color (grey hair, grey beard).
      if (L.beard) {
        const jaw = P(0.022, 0, -0.04);
        ctx.fillStyle = shade(hairColor, 0.05);
        ctx.beginPath();
        ctx.ellipse(jaw[0], jaw[1], across(0.044, 0.04), 0.034 * H, 0, 0, Math.PI);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(jaw[0], jaw[1], across(0.044, 0.04), 0.012 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
      }
      // Glasses: a thin dark frame over the eyes that show.
      if (L.glasses) {
        ctx.strokeStyle = "#222222";
        ctx.lineWidth = 0.006 * H;
        const lensL = P(0.055, 0.022, 0.012);
        const lensR = P(0.055, -0.022, 0.012);
        const shown = [lensL, lensR].filter((q, i) => 0.6 * s + 0.8 * c * (i ? -1 : 1) * 0.5 > 0.05 || Math.abs(c) > 0.6);
        for (const q of shown) {
          ctx.beginPath();
          ctx.arc(q[0], q[1], 0.014 * H, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (shown.length === 2) {
          ctx.beginPath();
          ctx.moveTo(lensL[0], lensL[1]);
          ctx.lineTo(lensR[0], lensR[1]);
          ctx.stroke();
        }
        // The temple arm back to the ear, seen from the side.
        if (Math.abs(c) > 0.4) {
          const ear2 = P(-0.004, 0.05 * earSide, 0.012);
          const front = earSide === 1 ? lensL : lensR;
          ctx.beginPath();
          ctx.moveTo(front[0], front[1]);
          ctx.lineTo(ear2[0], ear2[1]);
          ctx.stroke();
        }
      }
      // Hair on top and at the back.
      if (L.hairStyle !== "bald") {
        const q = P(-0.012, 0, 0.022);
        ctx.fillStyle = hairColor;
        ctx.beginPath();
        ctx.ellipse(q[0], q[1], across(0.056, 0.052), 0.05 * H, 0, Math.PI * (facing >= 0 ? 1.0 : 0.95), Math.PI * (facing >= 0 ? 2.0 : 2.05));
        ctx.fill();
        const back = P(-0.03, 0, 0.0);
        if (back[2] < center[2] + 0.02 * H || Math.abs(c) > 0.3) {
          ctx.beginPath();
          ctx.ellipse(back[0], back[1], across(0.032, 0.05), 0.055 * H, 0, 0, Math.PI * 2);
          ctx.globalAlpha *= facing > 0.6 ? 0 : 1;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (L.hairStyle === "bun") {
          const bun = P(-0.05, 0, 0.045);
          ctx.beginPath();
          ctx.arc(bun[0], bun[1], 0.024 * H, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Hats.
      if (L.hat === "cap") {
        ctx.fillStyle = tint(L.hatColor);
        const dome = P(-0.004, 0, 0.03);
        ctx.beginPath();
        ctx.ellipse(dome[0], dome[1], across(0.06, 0.054), 0.042 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        const b0 = P(0.04, 0, 0.03);
        const b1 = P(0.11, 0, 0.022);
        bone(ctx, b0, b1, 0.012 * H, 0.01 * H);
      } else if (L.hat === "beanie") {
        // A knitted beanie: a round dome down to the ears, with a folded band.
        ctx.fillStyle = tint(L.hatColor);
        const dome = P(-0.008, 0, 0.026);
        ctx.beginPath();
        ctx.ellipse(dome[0], dome[1], across(0.062, 0.058), 0.06 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        const band = P(-0.008, 0, 0.02);
        ctx.fillStyle = shade(tint(L.hatColor), 0.12);
        ctx.beginPath();
        ctx.ellipse(band[0], band[1], across(0.063, 0.059), 0.016 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (L.hat === "hood") {
        // A rain jacket's hood: up over the head and down the nape, a little wider than a beanie.
        ctx.fillStyle = tint(L.hatColor);
        const dome = P(-0.012, 0, 0.012);
        ctx.beginPath();
        ctx.ellipse(dome[0], dome[1], across(0.07, 0.064), 0.07 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = shade(tint(L.hatColor), 0.16);
        const rim = P(0.02, 0, 0.004);
        ctx.beginPath();
        ctx.ellipse(rim[0], rim[1], across(0.05, 0.046), 0.012 * H, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (L.hat === "sunhat" || L.hat === "bucket") {
        const R = (L.hat === "sunhat" ? 0.12 : 0.078) * H;
        const brim = P(0, 0, 0.035);
        ctx.fillStyle = tint(L.hat === "sunhat" ? "#d9c38b" : L.hatColor);
        ctx.beginPath();
        ctx.ellipse(brim[0], brim[1], R, Math.max(R * K * 1.6, 0.012 * H), 0, 0, Math.PI * 2);
        ctx.fill();
        const crown = P(0, 0, 0.045);
        ctx.beginPath();
        ctx.ellipse(crown[0], crown[1], across(0.056, 0.054), 0.04 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
      }
    }

    // ---- arms, hands and what they hold -----------------------------------------------------------------

    // Seated activities on the beach chair (SEATED, at module scope), picked at random every so often.
    function pickActivity(o) {
      const r = Math.random();
      if (o.dogNear && r < 0.25) return "wave";
      // No shading the eyes or sunscreen after dark.
      const night = o.light !== undefined && o.light < 0.5;
      const options = SEATED.filter((a) => a !== state.act.name && !(night && (a === "shade" || a === "sunscreen")));
      return options[Math.floor(Math.random() * options.length)];
    }

    // A nod: the head dips (forward and down) with the gesture's swing while it lasts, standing or seated.
    function nodDip(o) {
      const now = o.time !== undefined ? o.time : o.waveT || 0;
      const plan = o.gesture || (state.act.name === "wave" ? state.act.gesture : null);
      if (!plan || plan.kind !== "nod") return 0;
      const g = gestureAt(plan, now);
      return 0.02 * H * g.amount * (0.5 + 0.5 * g.swing);
    }

    // Two-bone IK in 3D: shoulder S, wrist target T, elbow pushed toward the pole direction.
    function armIK(S, T, upper, fore, pole) {
      let d = [T[0] - S[0], T[1] - S[1], T[2] - S[2]];
      let len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
      const max = (upper + fore) * 0.995;
      if (len > max) {
        d = d.map((v) => (v * max) / len);
        len = max;
      }
      const W = [S[0] + d[0], S[1] + d[1], S[2] + d[2]];
      const dir = d.map((v) => v / len);
      const along = (upper * upper - fore * fore + len * len) / (2 * len);
      const out = Math.sqrt(Math.max(0, upper * upper - along * along));
      const pd = pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2];
      let p = [pole[0] - pd * dir[0], pole[1] - pd * dir[1], pole[2] - pd * dir[2]];
      const pl = Math.hypot(p[0], p[1], p[2]) || 1;
      p = p.map((v) => v / pl);
      const E = [S[0] + dir[0] * along + p[0] * out, S[1] + dir[1] * along + p[1] * out, S[2] + dir[2] * along + p[2] * out];
      return { E, W };
    }

    // Where each hand goes (local f, l, h) for the pose, and what it holds.
    function armChains(o, b) {
      const crouch = o.crouch || 0;
      const wave = o.wave || 0;
      const sit = o.sit || 0;
      const now = o.time !== undefined ? o.time : o.waveT || 0;
      const shoulderW = 0.112 * H * L.shoulders;
      const shoulderH = b.neckBase[1] - 0.02 * H;
      const upper = 0.17 * H;
      const fore = 0.145 * H;

      // The seated timeline: a new activity every 8–18 s, eased in over 0.9 s.
      if (sit > 0.5) {
        if (!state.act.name || now > state.act.until) {
          state.act = { name: pickActivity(o), from: state.act.targets || null, start: now, until: now + 8 + Math.random() * 10, targets: state.act.targets };
          // Waving at her from the chair: one short gesture, then the hands go back to rest.
          if (state.act.name === "wave") state.act.gesture = greeting(Math.random, now + 0.6);
        }
      } else if (state.act.name) state.act = { name: null, targets: null };
      const actK = state.act.name ? ease(clamp((now - state.act.start) / 0.9, 0, 1)) : 0;
      const seatedWave = state.act.gesture ? gestureAt(state.act.gesture, now) : null;
      // The greeting gesture on foot: its swing (raise: none), or the old shared swing when there is none.
      const greet = o.gesture ? gestureAt(o.gesture, now) : null;
      const armWave = greet && greet.kind === "nod" ? 0 : wave;
      const swingOf = (g) => (g ? (g.kind === "raise" ? 0 : g.swing) : Math.sin(now * 9));
      const sipping = Math.max(0, Math.sin(((now - (state.act.start || 0)) / 6) * Math.PI * 2)) ** 8; // a sip now and then

      const chains = [];
      const targets = {};
      for (const side of [1, -1]) {
        const l = side * shoulderW;
        const near = Math.cos(b.heading || 0) >= 0 ? 1 : -1; // the arm on the camera's side
        const sf = b.neckBase[0] + Math.sin(b.shoulderYaw) * l * 0.6;
        const S = [sf, l, shoulderH];
        // Walking swing (forward kinematics), the base for everything else.
        const legPhase = side === 1 ? b.cyc : b.cyc + Math.PI;
        const flex = -Math.cos(legPhase) * lerp(0.38, 0.6, b.jog) * b.moving;
        const elbow = lerp(0.25, 1.55, b.jog) * b.moving + 0.18 + Math.max(0, flex) * 0.5;
        const dirAt = (a) => [Math.sin(a), -Math.cos(a)];
        const [du, dh] = dirAt(flex);
        const [fu, fh] = dirAt(flex + elbow);
        let T = [sf + du * upper + fu * fore, l + side * 0.01 * H, shoulderH + dh * upper + fh * fore];
        let pole = [-0.45, side * 0.35, -1];
        let holds = null;
        const to = (target, k) => {
          T = [lerp(T[0], target[0], k), lerp(T[1], target[1], k), lerp(T[2], target[2], k)];
        };
        const lap = (df, dl, dh2) => [b.hipF + df * H, dl * H, b.hipH + dh2 * H];
        const mouth = [b.headF + 0.04 * H, side * 0.02 * H, b.headH - 0.05 * H];

        // Standing props.
        if (o.prop === "mate" && sit < 0.5) {
          if (side === -1) {
            to([b.neckBase[0] + 0.08 * H, l * 0.35, shoulderH - 0.17 * H], 1);
            to(mouth, sipping * 0.85);
            holds = "mate";
          } else holds = "thermos";
        }
        const chair = chairOf(o);
        if (chair && chair.inHand && side === -1) {
          // Folded chair carried over the shoulder: hand at the shoulder, elbow down.
          to([sf + 0.06 * H, l * 1.05, shoulderH - 0.02 * H], 1);
          pole = [0.2, side * 0.3, -1];
          holds = "foldedChair";
        }
        if (o.prop === "flashlight" && side === 1) {
          to([sf + 0.17 * H, l * 0.7, shoulderH - 0.21 * H], 0.9);
          holds = "flashlight";
        }
        if (L.umbrella && side === -1 && sit < 0.5 && crouch < 0.01) {
          // An umbrella held up beside the head.
          to([sf + 0.03 * H, l * 0.9, shoulderH + 0.02 * H], 1);
          pole = [-0.2, side * 0.5, -1];
          holds = "umbrella";
        }
        if (o.holdOut && side === 1 && o.prop !== "flashlight") {
          // Leash or fishing rod: forearm forward, elbow bent at the side.
          to([sf + 0.15 * H, l * 0.8, shoulderH - 0.25 * H], 0.85 * (1 - wave) * (1 - crouch));
          holds = holds || "leash";
        }

        // Crouching to pet her: one hand reaches forward and down, stroking; the other rests on the knee.
        if (crouch > 0.01) {
          // The arm nearer the camera reaches out to her (her head, when the scene says where it is) and
          // strokes it; the other hand rests on its own knee.
          const pet = o.pet || 0;
          if (side === near && !o.offer) {
            if (o.reach) {
              // The palm on her: the wrist just short of the point and a little above it (the scene moves the
              // point along her fur for the stroke).
              to([o.reach[0] - 0.035 * H, o.reach[1], o.reach[2] + 0.02 * H], Math.min(1, crouch * 2.5)); // a half crouch reaches all the way
            } else {
              const stroke = 0.035 * H * Math.sin(pet * Math.PI * 2);
              to([b.hipF + 0.36 * H + stroke - 0.02 * H, l * 0.3, b.hipH + 0.13 * H], crouch);
            }
            pole = [-0.3, side * 0.5, -1];
          } else if (side !== near) {
            const ft = b.feet && b.feet.find((x) => x.side === side);
            to(ft ? [ft.knee[0] + 0.02 * H, side * b.hipW * 1.1, ft.knee[1] + 0.03 * H] : [b.hipF + 0.2 * H, l * 0.9, b.hipH + 0.03 * H], crouch);
          }
        }

        // Picking something up from the sand (the fetch ball): crouched, the throwing hand goes down to it.
        if (o.pick && side === 1 && crouch > 0.01) {
          to(o.pick, Math.min(1, crouch * 2.5) * (o.pickK === undefined ? 1 : o.pickK));
          pole = [-0.3, side * 0.5, -1];
        }
        // Clapping: both hands meet in front of the chest, a few times a second.
        if (o.clap && sit < 0.5 && crouch < 0.5) {
          const open = 0.5 + 0.5 * Math.sin(now * 14);
          to([sf + 0.22 * H, side * (0.012 + 0.05 * open) * H, shoulderH - 0.12 * H], o.clap);
          pole = [-0.2, side * 0.8, -0.6];
        }
        // Offering a treat: crouched, the hand held out low in front, flat and still.
        if (o.offer && side === near) {
          to(o.reach ? [o.reach[0] - 0.045 * H, o.reach[1], o.reach[2] - 0.01 * H] : [b.hipF + 0.34 * H, l * 0.3, b.hipH + 0.07 * H], o.offer);
          holds = "treat";
        }
        // A ball in hand; throwing it: the hand goes back behind the head, then swings forward and up.
        if (o.ball && side === 1) {
          holds = o.throwK > 0.62 ? null : "ball";
          if (o.throwK > 0) {
            // Wind up (0–0.5), swing and let go (0.5–0.85), the arm comes down (0.85–1).
            const k = o.throwK;
            const back = [sf - 0.1 * H, l * 1.05, shoulderH + 0.1 * H];
            const out = [sf + 0.28 * H, l * 0.8, shoulderH + 0.08 * H];
            const swing = ease(clamp((k - 0.5) / 0.35, 0, 1));
            const reach = k < 0.5 ? ease(k / 0.5) : k < 0.85 ? 1 : 1 - (k - 0.85) / 0.15;
            to([lerp(back[0], out[0], swing), lerp(back[1], out[1], swing), lerp(back[2], out[2], swing)], reach);
            pole = [-0.2, side * 0.6, -0.5];
          }
        }

        // Seated activities.
        if (sit > 0.01) {
          const seatedTarget = (name) => {
            if (name === "mate") {
              if (side === -1) return [lerp(lap(0.12, -0.03, 0.16)[0], mouth[0], sipping), lerp(-0.03 * H, mouth[1], sipping), lerp(lap(0.12, -0.03, 0.16)[2], mouth[2], sipping)];
              return lap(0.16, 0.06, 0.035);
            }
            if (name === "book") return lap(0.2, side * 0.05, 0.13);
            if (name === "phone") return side === 1 ? lap(0.17, 0.02, 0.22) : lap(0.16, -0.06, 0.035);
            if (name === "armrest") return [b.hipF + 0.03 * H, side * 0.1 * H, b.hipH + 0.1 * H];
            if (name === "shade") return side === 1 ? [b.headF + 0.05 * H, 0.03 * H, b.headH + 0.025 * H] : lap(0.16, -0.06, 0.035);
            if (name === "sunscreen") {
              if (side === -1) return lap(0.14, -0.05, 0.08);
              return lap(0.11 + 0.05 * Math.sin(now * 5), -0.05, 0.1);
            }
            if (name === "wave" && side === 1) {
              const k = seatedWave && seatedWave.kind !== "nod" ? seatedWave.amount : 0;
              const up = [sf + 0.05 * H, l + 0.13 * H + 0.04 * H * swingOf(seatedWave), shoulderH + 0.2 * H];
              const rest = lap(0.16, side * 0.06, 0.035);
              return [lerp(rest[0], up[0], k), lerp(rest[1], up[1], k), lerp(rest[2], up[2], k)];
            }
            return lap(0.16, side * 0.06, 0.035); // rest: hands on the thighs
          };
          const name = state.act.name || "rest";
          const target = seatedTarget(name);
          const from = state.act.from && state.act.from[side] ? state.act.from[side] : seatedTarget("rest");
          to([lerp(from[0], target[0], actK), lerp(from[1], target[1], actK), lerp(from[2], target[2], actK)], sit);
          targets[side] = T;
          if (sit > 0.5) {
            if (name === "mate" && side === -1) holds = "mate";
            if (name === "book") holds = side === 1 ? "book" : null;
            if (name === "phone" && side === 1) holds = "phone";
            if (name === "sunscreen" && side === -1) holds = "bottle";
            if (name === "wave" && side === 1 && seatedWave && seatedWave.kind !== "nod") pole = [lerp(pole[0], 0, seatedWave.amount), side, lerp(pole[2], -0.3, seatedWave.amount)];
          }
        }

        // Waving: hand up beside the head, elbow out, forearm swinging.
        if (armWave > 0.01 && side === 1 && sit < 0.5) {
          to([sf + 0.05 * H, l + 0.13 * H + 0.04 * H * swingOf(greet), shoulderH + 0.2 * H], armWave);
          pole = [lerp(pole[0], 0, armWave), side, lerp(pole[2], -0.3, armWave)];
        }

        const { E, W } = armIK(S, T, upper, fore, pole);
        chains.push({ side, S, E, W, holds });
      }
      if (sit > 0.5 && state.act.name) state.act.targets = targets;
      return chains;
    }

    // A mitten-shaped hand with a thumb, along the forearm.
    function drawHand(ctx, e, w, color, side, hd) {
      const ang = Math.atan2(w[1] - e[1], w[0] - e[0]);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const center = [w[0] + c * 0.035 * H, w[1] + s * 0.035 * H];
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(center[0], center[1], 0.036 * H, 0.022 * H, ang, 0, Math.PI * 2);
      ctx.fill();
      // Thumb: on the side facing up and forward.
      const n = Math.sin(hd) >= 0 ? 1 : -1;
      const tx = w[0] + c * 0.022 * H - s * 0.02 * H * n;
      const ty = w[1] + s * 0.022 * H + c * 0.02 * H * n;
      ctx.fillStyle = shade(color, 0.08);
      ctx.beginPath();
      ctx.ellipse(tx, ty, 0.017 * H, 0.009 * H, ang - 0.6 * n, 0, Math.PI * 2);
      ctx.fill();
      return [w[0] + c * 0.05 * H, w[1] + s * 0.05 * H];
    }

    // What a hand holds, drawn at the hand.
    function drawHeld(ctx, holds, hand, e, w, tint) {
      if (!holds) return;
      if (holds === "umbrella") {
        // The shaft up from the hand and the canopy over the head.
        const top = hand[1] - 0.2 * H;
        ctx.strokeStyle = tint("#2a2a2a");
        ctx.lineWidth = 0.006 * H;
        ctx.beginPath();
        ctx.moveTo(hand[0], hand[1]);
        ctx.lineTo(hand[0], top);
        ctx.stroke();
        ctx.fillStyle = tint(L.umbrella);
        ctx.beginPath();
        ctx.ellipse(hand[0], top, 0.17 * H, 0.07 * H, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = shade(tint(L.umbrella), 0.18);
        ctx.beginPath();
        ctx.ellipse(hand[0], top, 0.17 * H, 0.014 * H, 0, 0, Math.PI);
        ctx.fill();
        return;
      }
      if (holds === "mate") {
        ctx.fillStyle = tint("#8a5a2b");
        ctx.beginPath();
        ctx.ellipse(hand[0], hand[1] - 0.018 * H, 0.022 * H, 0.027 * H, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = tint("#cfcfcf");
        ctx.lineWidth = 0.006 * H;
        ctx.beginPath();
        ctx.moveTo(hand[0], hand[1] - 0.04 * H);
        ctx.lineTo(hand[0] + 0.012 * H, hand[1] - 0.075 * H);
        ctx.stroke();
      } else if (holds === "thermos") {
        ctx.fillStyle = tint("#3c6e47");
        ctx.fillRect(hand[0] - 0.017 * H, hand[1] - 0.02 * H, 0.034 * H, 0.12 * H);
        ctx.fillStyle = tint("#2a2a2a");
        ctx.fillRect(hand[0] - 0.017 * H, hand[1] - 0.03 * H, 0.034 * H, 0.014 * H);
      } else if (holds === "flashlight") {
        const ang = Math.atan2(w[1] - e[1], w[0] - e[0]);
        ctx.fillStyle = tint("#3a3a3a");
        ctx.save();
        ctx.translate(hand[0], hand[1]);
        ctx.rotate(ang);
        ctx.fillRect(-0.02 * H, -0.01 * H, 0.06 * H, 0.02 * H);
        ctx.fillStyle = "#fff6d0";
        ctx.beginPath();
        ctx.arc(0.042 * H, 0, 0.012 * H, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (holds === "book") {
        // The open book rests in the lap, held by both hands.
        ctx.fillStyle = tint("#c0392b");
        ctx.save();
        ctx.translate(hand[0], hand[1]);
        ctx.rotate(-0.15);
        ctx.fillRect(-0.06 * H, -0.06 * H, 0.09 * H, 0.065 * H);
        ctx.fillStyle = tint("#f5f0e6");
        ctx.fillRect(-0.055 * H, -0.065 * H, 0.08 * H, 0.012 * H);
        ctx.restore();
      } else if (holds === "phone") {
        ctx.fillStyle = tint("#1d1d1d");
        ctx.fillRect(hand[0] - 0.012 * H, hand[1] - 0.04 * H, 0.024 * H, 0.045 * H);
        ctx.fillStyle = "rgba(150,200,255,0.5)";
        ctx.fillRect(hand[0] - 0.009 * H, hand[1] - 0.037 * H, 0.018 * H, 0.035 * H);
      } else if (holds === "bottle") {
        ctx.fillStyle = tint("#f39c12");
        ctx.fillRect(hand[0] - 0.012 * H, hand[1] - 0.05 * H, 0.024 * H, 0.05 * H);
        ctx.fillStyle = tint("#f5f5f5");
        ctx.fillRect(hand[0] - 0.007 * H, hand[1] - 0.062 * H, 0.014 * H, 0.014 * H);
      } else if (holds === "foldedChair") {
        // Folded beach chair hanging from the hand over the shoulder, behind the back: two parallel frame
        // rails with the striped fabric between them and the armrest knuckle at the top.
        const top = [hand[0] - 0.005 * H, hand[1]];
        const along = [-0.1 * H, 0.27 * H];
        const gap = [0.035 * H, 0.008 * H];
        const at = (k, g) => [top[0] + along[0] * k + gap[0] * g, top[1] + along[1] * k + gap[1] * g];
        const stripes = [tint("#2e86ab"), tint("#f5f2ea")];
        for (let i = 0; i < 4; i++) {
          const k0 = 0.06 + i * 0.22;
          const k1 = k0 + 0.22;
          const q = [at(k0, 0), at(k1, 0), at(k1, 1), at(k0, 1)];
          ctx.fillStyle = stripes[i % 2];
          ctx.beginPath();
          ctx.moveTo(q[0][0], q[0][1]);
          for (const v of q.slice(1)) ctx.lineTo(v[0], v[1]);
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = tint("#cfcfcf");
        ctx.lineWidth = 0.008 * H;
        ctx.beginPath();
        for (const g of [0, 1]) {
          const a = at(0, g);
          const b = at(1, g);
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
        }
        ctx.stroke();
        const knuckle = at(0.02, 0.5);
        ctx.fillStyle = tint("#9a9a9a");
        ctx.beginPath();
        ctx.arc(knuckle[0], knuckle[1], 0.012 * H, 0, Math.PI * 2);
        ctx.fill();
      } else if (holds === "treat") {
        // A small bone-shaped biscuit.
        ctx.fillStyle = tint("#c98b4a");
        ctx.fillRect(hand[0] - 0.018 * H, hand[1] - 0.006 * H, 0.036 * H, 0.012 * H);
        for (const dx of [-0.018, 0.018]) {
          for (const dy of [-0.007, 0.007]) {
            ctx.beginPath();
            ctx.arc(hand[0] + dx * H, hand[1] + dy * H, 0.007 * H, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (holds === "ball") {
        drawBall(ctx, hand[0], hand[1] - 0.01 * H, 0.02 * H, tint);
      }
      // "leash": the scene draws the leash from this hand.
    }

    // The beach chair on the sand, open by `open` (0..1): from folded, standing upright on the sand (frame and
    // fabric flat), to open (legs spread, seat and back angled). Every frame is a shape between the two, fully
    // opaque: it never pops in or fades.
    const CHAIR_OPEN = { a: [-0.12, 0], b: [0.1, 0.25], c: [0.12, 0], d: [-0.1, 0.25], e: [-0.16, 0.52], r0: [-0.13, 0.36], r1: [0.07, 0.36], r2: [0.07, 0.25], s1: [-0.12, 0.25], s2: [0.1, 0.25], s4: [-0.16, 0.52] };
    const CHAIR_FOLDED = { a: [-0.04, 0], b: [-0.02, 0.34], c: [-0.02, 0], d: [-0.04, 0.34], e: [-0.06, 0.6], r0: [-0.05, 0.4], r1: [-0.03, 0.4], r2: [-0.03, 0.34], s1: [-0.035, 0.05], s2: [-0.025, 0.34], s4: [-0.055, 0.6] };
    function drawChair(ctx, open, hd, tint) {
      const k = clamp(open, 0, 1);
      const at = (name) => [lerp(CHAIR_FOLDED[name][0], CHAIR_OPEN[name][0], k), lerp(CHAIR_FOLDED[name][1], CHAIR_OPEN[name][1], k)];
      const P = (name, l) => {
        const [f, h] = at(name);
        return project(f * H, l * H, h * H, hd);
      };
      ctx.strokeStyle = tint("#cfcfcf");
      ctx.lineWidth = 0.009 * H;
      ctx.beginPath();
      for (const l of [-0.08, 0.08]) {
        const a = P("a", l);
        const b = P("b", l);
        const c = P("c", l);
        const d = P("d", l);
        const e = P("e", l);
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.moveTo(c[0], c[1]);
        ctx.lineTo(d[0], d[1]);
        ctx.lineTo(e[0], e[1]);
        // Armrest and its post.
        const r0 = P("r0", l * 1.06);
        const r1 = P("r1", l * 1.06);
        const r2 = P("r2", l * 1.06);
        ctx.moveTo(r0[0], r0[1]);
        ctx.lineTo(r1[0], r1[1]);
        ctx.lineTo(r2[0], r2[1]);
      }
      ctx.stroke();
      ctx.fillStyle = tint("#2e86ab");
      const s1 = P("s1", -0.08);
      const s2 = P("s2", -0.08);
      const s3 = P("s2", 0.08);
      const s4 = P("s4", 0.08);
      const s5 = P("s4", -0.08);
      ctx.beginPath();
      ctx.moveTo(s1[0], s1[1]);
      ctx.lineTo(s2[0], s2[1]);
      ctx.lineTo(s3[0], s3[1]);
      ctx.lineTo(s4[0], s4[1]);
      ctx.lineTo(s5[0], s5[1]);
      ctx.closePath();
      ctx.fill();
    }

    // The arm chains for a pose, as draw computes them (for tests).
    function arms(o) {
      const crouch = o.crouch || 0;
      const sit = o.sit || 0;
      const { feet, hipH, hipF, moving, shoulderYaw } = legs(o);
      const hipW = 0.05 * H * Math.min(1.15, L.bulk);
      const lean = lerp(0.04, 0.16, state.jog) * moving + crouch * 0.85 - sit * 0.05 + reachLean(o, crouch);
      // h is the height on the body standing up: the torso keeps its length when the hips go down.
      const torsoAt = (h) => [hipF + (h - STAND_HIP * H) * Math.sin(lean), hipH + (h - STAND_HIP * H) * Math.cos(lean)];
      const neckBase = torsoAt(0.81 * H);
      const dip = nodDip(o);
      const headF = neckBase[0] + 0.012 * H + lean * 0.02 * H + dip * 0.6;
      const headH = neckBase[1] + 0.12 * H - dip;
      return armChains(o, { lean, neckBase, headF, headH, hipH, hipF, moving, jog: state.jog, cyc: state.phase * Math.PI * 2, shoulderYaw, feet, hipW, heading: o.heading });
    }

    return {
      step, draw, legs, arms, look: L, strideFor,
      get hand() { return state.hand; },
      // The middle of each palm as last drawn ({ 1: [x, y], -1: [x, y] }, local units).
      get palms() { return state.palms; },
      get phase() { return state.phase; },
      // How much the gait is a run (0 a walk, 1 a jog): it follows the speed (#554).
      get jog() { return state.jog; },
      get activity() { return state.act.name; },
      get handsDrawn() { return state.handsDrawn; },
      // The beach chair as last drawn: { inHand, open } (null without one).
      get chairDrawn() { return state.chairDrawn; },
    };
  }

  FM.human = { create, randomLook, CHILD_SCALE, lookFrom, LOOK, foot, reach, project, drawBall, K, greeting, gestureAt, GESTURE_MAX_S, chairPose, CHAIR_MS, SEATED };
})(typeof self !== "undefined" ? self : this);
