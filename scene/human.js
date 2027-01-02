// People on the beach, built like Estelita: a small 3D model projected with the same depth scale, so a
// person shows in profile, three-quarters, from the front or from behind.
//
// - Proportions: about 7.5 heads tall; an adult is 1.55–1.90 m (FM.space.SIZE.adult), drawn in Estelita's units,
//   so next to her withers (0.76 m) a standing adult is about 2.0–2.5 times taller.
// - Walk: each foot is planted while in stance and sweeps back at body speed (the cycle advances with the
//   ground covered), rolls heel to toe, and swings forward in an arc; knees come from two-bone IK and the
//   hip height from what the legs can reach, which gives the two bobs per cycle. Pelvis and shoulders
//   counter-rotate, arms swing opposite to the legs with bent elbows, the head stays steady.
// - On the spot (#703, footSteps): all but stopped, each foot keeps its place on the ground and the way it points; one at
//   a time lifts, swings and comes down for the way they will face, then a beat with both down. room(err) says how
//   much further the body may turn over them.
// - Jog: shorter stance (a flight phase), higher knees, arms bent near 90°, a forward lean.
// - Poses: crouch (knees bent, hip hinge, a hand out petting), wave (elbow up), sit on a beach chair.
// - Greetings: FM.human.greeting(rnd, now) plans a short gesture (a wave, a raised hand or a nod, 1–3 s, with
//   its own start, speed and phase, so people never wave in sync); FM.human.gestureAt(g, now) says how far
//   into it they are ({ kind, amount, swing }). draw takes it as o.gesture, with o.wave as the arm's share.
// - A body from outside (#668, scene/body-moves.js): o.body goes over the figure's own pose and under the throw's. In
//   shares of H, every key optional and a missing one leaving that part as it is: hands and feet ({ 1: [f, l, h],
//   -1: [f, l, h] }: the wrists and the soles, from the ground under the person along their heading), knees (how far
//   the hips go down), shift (the hips' [f, l]), lean, shoulderYaw and pelvisYaw (radians), head ({ turn, dip }), lie
//   (0 standing to 1 lying on their back) and amount (0..1, 1 by default: how much of it goes over the own pose).
//   joints(o) gives the joints that pose is drawn with, and handPoints(o) both hand tips, without drawing.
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

  // ---- the throw (#553) ---------------------------------------------------------------------------------
  // A throw uses the whole body, in continuous phases: the wind-up (the hand down and back, the shoulders
  // turned away, the weight on the back foot, the other arm forward), the step with the front foot as the hips
  // and then the shoulders turn toward the target, the swing, the release, the follow-through and the settle
  // back to standing. The hand's progress along the swing has a bell-shaped speed centred on the release, so
  // the ball leaves the hand when it is in front of the shoulder and at its fastest toward the target.
  //
  // Points are in the body's own frame, in shares of the height: f toward the target from the neck, l lateral
  // (+ the throwing side), h from the shoulders' height. `tangent` is the hand's direction at the release.
  const THROW_STYLES = {
    // An easy toss: a pendulum from behind the hip, let go in front of the body at chest height, forward and up.
    underarm: {
      durMs: 1050, release: 0.5, span: 0.4, yaw: [0.3, -0.2], pelvis: [0.15, -0.15], lean: [0.03, 0.1], hips: [-0.02, 0.035], step: 0.15,
      back: [-0.12, 0.13, -0.27], at: [0.18, 0.1, -0.15], end: [0.22, 0.03, 0.02], tangent: [1, 0, 0.7],
      other: [[0.16, -0.13, -0.18], [-0.04, -0.16, -0.27]],
    },
    // A long throw: the arm nearly straight, on an arc around the shoulder from behind and above it, over and
    // let go in front of the head, moving forward and a little up, then down across the body. `arc`: its radius
    // (share of H), its angles from straight up (rad, forward +) at the start, the release and the end, how the
    // swing speeds up to the release (power), and how far out (+) or across (-) the hand goes.
    overarm: {
      durMs: 1600, release: 0.6, span: 0.48, yaw: [0.55, -0.45], pelvis: [0.3, -0.3], lean: [-0.06, 0.18], hips: [-0.03, 0.05], step: 0.2,
      arc: { r: 0.25, back: -0.9, at: 0.8, end: 2.6, power: 1.5, out: [0.04, -0.12] },
      other: [[0.22, -0.12, -0.05], [-0.06, -0.17, -0.27]],
    },
  };
  const CHILD_PACE = 0.85; // a child's throw takes this much of a grown-up's
  const UNDERARM_MAX_M = 5; // a toss up to about this far, a throw beyond (each person's own threshold ±1 m)

  // A throw planned from the person's own stream `rnd` (always three draws, so the beach's luck never moves):
  // the style from the distance to the landing spot, the person's timing (±10%) and hand height (±8% of H).
  // A child's throw is shorter in time (`child`), from the same three draws.
  function throwPlan(rnd, { distM, child = false } = {}) {
    const threshold = UNDERARM_MAX_M + (rnd() * 2 - 1);
    const pace = 1 + (rnd() * 2 - 1) * 0.1;
    const lift = (rnd() * 2 - 1) * 0.08;
    const style = (distM || 0) > threshold ? "overarm" : "underarm";
    const S = THROW_STYLES[style];
    const s0 = S.release - S.span / 2;
    const s1 = S.release + S.span / 2;
    return {
      style, durMs: Math.round(S.durMs * pace * (child ? CHILD_PACE : 1)), release: S.release, lift,
      phases: { windup: [0, s0], step: [s0 - 0.15, S.release - 0.08], swing: [s0, s1], settle: [s1, 1] },
    };
  }

  // A value eased (zero speed at each key) between keyframes [[k, v], ...].
  function keyed(k, keys) {
    if (k <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [k1, v1] = keys[i];
      if (k <= k1) {
        const [k0, v0] = keys[i - 1];
        return lerp(v0, v1, ease(clamp((k - k0) / (k1 - k0 || 1), 0, 1)));
      }
    }
    return keys[keys.length - 1][1];
  }

  // Cubic Hermite from p0 to p1 with tangents m0, m1 (per unit x).
  const hermite = (p0, p1, m0, m1, x) => {
    const x2 = x * x;
    const x3 = x2 * x;
    return (2 * x3 - 3 * x2 + 1) * p0 + (x3 - 2 * x2 + x) * m0 + (-2 * x3 + 3 * x2) * p1 + (x3 - x2) * m1;
  };

  // The hand on the swing at progress u (0 the wound-up hand, 0.5 the release, 1 the follow-through's end). Toward
  // the target the hand goes at an even pace up to the release, then slows down smoothly (its speed continuous);
  // across and up it follows a smooth curve whose direction at the release is the style's tangent.
  function swingPoint(S, lift, u) {
    if (S.arc) return arcPoint(S.arc, lift, u);
    const B = S.back;
    const R = [S.at[0], S.at[1], S.at[2] + lift];
    const F = S.end;
    const run = R[0] - B[0];
    const m = [run, (S.tangent[1] / S.tangent[0]) * run, (S.tangent[2] / S.tangent[0]) * run]; // per half
    if (u <= 0.5) {
      const x = u * 2;
      return [lerp(B[0], R[0], x), hermite(B[1], R[1], R[1] - B[1], m[1], x), hermite(B[2], R[2], R[2] - B[2], m[2], x)];
    }
    const x = u * 2 - 1;
    const n = run / Math.max(1e-3, F[0] - R[0]); // the same speed toward the target at the release, then slowing
    return [R[0] + (F[0] - R[0]) * (1 - Math.pow(1 - x, n)), hermite(R[1], F[1], m[1], F[1] - R[1], x), hermite(R[2], F[2], m[2], F[2] - R[2], x)];
  }

  // The overarm hand, from the shoulder: on its arc, the angle speeding up to the release and then easing out
  // (its speed continuous), the hand's height shifted by the person's `lift` most at the release.
  function arcPoint(A, lift, u) {
    const run = A.at - A.back;
    let a;
    let out;
    if (u <= 0.5) {
      a = A.back + run * Math.pow(u * 2, A.power);
      out = A.out[0];
    } else {
      const x = u * 2 - 1;
      a = hermite(A.at, A.end, run * A.power, 0, x);
      out = hermite(A.out[0], A.out[1], 0, 0, x);
    }
    return [A.r * Math.sin(a), out, A.r * Math.cos(a) + lift * Math.sin(Math.PI * u)];
  }

  // The overarm hand before and after the swing, from the shoulder: the arm goes back and up from hanging to
  // the wound-up hand (k 0 → 1), and from the follow-through on down to hanging (k 1 → 0), on the same arc.
  const HANG = [Math.PI - 0.08, 0.31, 0.01]; // the arm hanging: angle, reach, out
  function arcWind(A, k, after) {
    const [a0, r0, o0] = after ? [A.end, A.r, A.out[1]] : [2 * Math.PI + A.back, A.r, A.out[0]];
    const a = lerp(HANG[0], a0, k);
    const r = lerp(HANG[1], r0, k);
    return [r * Math.sin(a), lerp(HANG[2], o0, k), r * Math.cos(a)];
  }

  // The whole body at k (0..1) of a throw: how far the hand is from its rest to the swing (`handK`) and where
  // on it (`hand`), the other arm likewise, the pelvis and shoulder yaw, the lean, the front foot's step (share
  // of H forward, and lift) and the weight shift of the hips. Everything eases in and out: at 0 and 1 it is
  // the standing pose.
  function throwPose(plan, k) {
    const S = THROW_STYLES[plan.style] || THROW_STYLES.overarm;
    const r = plan.release;
    const [s0, s1] = plan.phases.swing;
    const [a, b] = plan.phases.step;
    const kk = clamp(k, 0, 1);
    const u = ease(clamp((kk - s0) / (s1 - s0), 0, 1));
    const inK = ease(clamp(kk / s0, 0, 1));
    const outK = 1 - ease(clamp((kk - s1) / (1 - s1), 0, 1));
    let handK = kk < s0 ? inK : outK;
    let hand = swingPoint(S, plan.lift || 0, u);
    if (S.arc && (kk < s0 || kk > s1)) {
      // Along the arc, eased in from (and out to) the hanging arm where the pose starts and ends.
      hand = arcWind(S.arc, handK, kk > s1);
      handK = ease(clamp(handK * 2, 0, 1));
    }
    const other = [0, 1, 2].map((i) => lerp(S.other[0][i], S.other[1][i], u));
    const stepIn = ease(clamp((kk - a) / (b - a), 0, 1));
    const stepOut = ease(clamp((kk - s1) / (1 - s1), 0, 1));
    const stepK = stepIn * (1 - stepOut);
    const stepping = (kk > a && kk < b) || (kk > s1 && kk < 1);
    const stepLift = stepping ? Math.sin(Math.PI * (kk < b ? stepIn : stepOut)) * (kk < b ? 0.05 : 0.03) : 0;
    return {
      handK, hand, fromShoulder: Boolean(S.arc), otherK: kk < s0 ? inK : outK, other,
      shoulderYaw: keyed(kk, [[0, 0], [s0, S.yaw[0]], [s1, S.yaw[1]], [1, 0]]),
      pelvisYaw: keyed(kk, [[0, 0], [s0 - 0.04, S.pelvis[0]], [r, S.pelvis[1]], [s1, S.pelvis[1]], [1, 0]]),
      lean: keyed(kk, [[0, 0], [s0, S.lean[0]], [s1, S.lean[1]], [1, 0]]),
      hips: keyed(kk, [[0, 0], [s0, S.hips[0]], [s1, S.hips[1]], [1, 0]]),
      step: stepK * S.step, stepLift,
      holds: kk < r,
    };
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
  // In stance the foot sweeps back by stride * duty, exactly the ground the body covers meanwhile. jog: how much it is a
  // run, 0 to 1 (false or true).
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
      pitch = u < 0.12 ? lerp(0.2, 0, u / 0.12) : u > 0.68 ? -lerp(0, lerp(0.6, 0.75, +jog), (u - 0.68) / 0.32) : 0;
    } else {
      const u = (q - duty) / (1 - duty);
      f = -sweep / 2 + sweep * ease(u);
      pitch = lerp(-lerp(0.6, 0.75, +jog), 0.2, ease(Math.min(1, u / 0.85)));
      lift = Math.sin(Math.PI * Math.pow(u, 0.8));
    }
    // Rolling over the heel or the toes lifts the ankle; the swing arc lifts it more.
    const h = footH + Math.max(0, Math.sin(-pitch)) * toe + Math.max(0, Math.sin(pitch)) * heel + lift * lerp(0.07, 0.17, +jog) * H;
    return [f, h, pitch, lift];
  }

  // Leg reach: the hip can be at most this high for an ankle at (f, h) from it.
  function reach(H, ankleF, ankleH) {
    const leg = (0.225 + 0.235) * H * 0.985;
    return ankleH + Math.sqrt(Math.max(0, leg * leg - ankleF * ankleF));
  }

  // ---- steps on the spot (#703) --------------------------------------------------------------------------

  const PLANT_IN = 30; // units/s (0.2 m/s): slower than this the feet are planted and go step by step...
  const PLANT_OUT = 45; // ...until they walk faster than this
  const STEP_S = 0.17; // seconds a foot is in the air
  const BOTH_DOWN_S = 0.06; // and with both down before the other goes
  const AIM_RATE = 8; // rad/s: how fast where a foot in the air is going may turn
  const STEP_LIFT = 0.035; // how high, in shares of the height
  const OPEN_RAD = 0.8; // how far ahead of the body a foot comes down in a turn
  const TWIST_RAD = 0.95; // the most the body turns over a foot on the ground
  // Out of place from which a foot steps, [share of H, rad]: on the move, and to end standing.
  const STEP_OFF = { far: [0.05, 0.3], near: [0.008, 0.1] };
  const FAST = 900; // units/s: nobody walks or runs faster; a frame that says so put them somewhere else
  const STRAY = 0.35; // a foot further than this (share of H) from its place was not walked there: it is put back
  const CROUCH_F = 0.05; // crouched, one foot this much ahead and the other behind (share of H)
  const CROUCHED = 0.3; // crouched this much, the feet take that place
  const SWING_FROM = 0.5; // into a walk, the first foot is this far into its swing
  const SWING_MAX = 2.5; // the fastest a foot swings past the body, in heights a second
  const RISE_S = 0.18; // and the feet take the walk's own lift over this time
  const turned = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

  // The feet of someone of height H all but stopped, hipW from the middle each. Places are [x, z] in the figure's units
  // on the ground from the point under them.
  function footSteps(H, hipW) {
    // at, yaw: where a foot is and the way it points; h, pitch: its lift over the sole and its tilt; k: 0..1 through a
    // step (null on the ground), from where it lifted; aim: the way it will point.
    const feet = [1, -1].map((side) => ({ side, at: null, yaw: 0, h: 0, pitch: 0, k: null, from: null }));
    let on = false;
    let down = BOTH_DOWN_S; // seconds since the last one landed
    let want = 0; // what is left to turn, as room() was last asked
    let heading = 0;
    let busy = false;
    let crouched = false;
    let v = [0, 0]; // units/s on the ground

    // Where a foot will stand for the way they will face once it lands, `ahead` seconds from now.
    function home(ft, ahead, yaw = heading + clamp(want, -OPEN_RAD, OPEN_RAD)) {
      const f = crouched ? ft.side * CROUCH_F * H : 0;
      const l = ft.side * hipW;
      return { at: [f * Math.cos(yaw) - l * Math.sin(yaw) + v[0] * ahead, f * Math.sin(yaw) + l * Math.cos(yaw) + v[1] * ahead], yaw };
    }
    const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const swinging = () => feet.some((ft) => ft.k !== null);

    // How much a foot needs its step: 1 and over, it goes.
    function due(ft) {
      const moving = Math.abs(want) > 0.05 || Math.hypot(v[0], v[1]) > 4;
      const [off, rad] = moving ? STEP_OFF.far : STEP_OFF.near;
      const to = home(ft, STEP_S * 1.5);
      const opens = ft.side === Math.sign(want) ? 0.01 : 0; // the foot on the side they turn to goes first
      return Math.max(apart(ft.at, to.at) / (off * H), Math.abs(turned(ft.yaw, to.yaw)) / rad) + opens;
    }

    // Takes the feet where they are ([{ at, yaw, h, pitch, air }]); one in the air comes down from there.
    function take(now) {
      feet.forEach((ft, i) => Object.assign(ft, now[i], { k: null, from: null }, now[i].air ? { k: 0, aim: now[i].yaw, from: { ...now[i] } } : {}));
      down = 0;
      on = true;
    }

    // o: { heading, dx, dz (how far they moved since the last frame), crouch (0..1), busy (another move has their feet),
    // air (off the ground, in a jump or afloat: the feet go along with them) }.
    function step(dt, o) {
      heading = o.heading;
      busy = Boolean(o.busy || o.air);
      crouched = o.crouch > CROUCHED;
      if (dt > 0) {
        const k = 1 - Math.exp(-dt * 10);
        const slow = Math.min(1, PLANT_OUT / Math.max(Math.hypot(o.dx, o.dz) / dt, 1e-9)) / dt; // put aside in one frame: no pace
        v = [lerp(v[0], o.dx * slow, k), lerp(v[1], o.dz * slow, k)];
      }
      if (o.air) {
        const k = 1 - Math.exp(-dt * 10);
        want = 0;
        for (const ft of feet) {
          const to = home(ft, 0);
          Object.assign(ft, { at: [lerp(ft.at[0], to.at[0], k), lerp(ft.at[1], to.at[1], k)], yaw: ft.yaw + turned(ft.yaw, to.yaw) * k, h: ft.h * (1 - k), pitch: ft.pitch * (1 - k), k: null });
        }
        down = 0;
        return;
      }
      for (const ft of feet) ft.at = [ft.at[0] - o.dx, ft.at[1] - o.dz];
      down += dt;
      for (const ft of feet) {
        if (ft.k === null && apart(ft.at, home(ft, 0).at) > STRAY * H) Object.assign(ft, home(ft, 0));
      }
      if (!swinging() && !busy && down >= BOTH_DOWN_S) {
        const ft = due(feet[1]) > due(feet[0]) ? feet[1] : feet[0];
        if (due(ft) >= 1) Object.assign(ft, { k: 0, aim: home(ft, 0).yaw, from: { at: ft.at, yaw: ft.yaw, h: ft.h, pitch: ft.pitch } });
      }
      for (const ft of feet) {
        if (ft.k === null) {
          // One taken with its heel up comes down on its place.
          ft.h *= Math.exp(-dt * 12);
          ft.pitch *= Math.exp(-dt * 12);
          continue;
        }
        ft.from.at = [ft.from.at[0] - o.dx, ft.from.at[1] - o.dz];
        ft.k = Math.min(1, ft.k + dt / STEP_S);
        const e = ease(ft.k);
        const up = ft.k < 1 ? Math.sin(Math.PI * ft.k) : 0;
        // A turn that changes its mind takes the foot in the air along, never in a snap.
        ft.aim += clamp(turned(ft.aim, home(ft, 0).yaw), -AIM_RATE * dt, AIM_RATE * dt);
        const to = home(ft, (1 - ft.k) * STEP_S + STEP_S / 2, ft.aim);
        ft.at = [lerp(ft.from.at[0], to.at[0], e), lerp(ft.from.at[1], to.at[1], e)];
        ft.yaw = ft.from.yaw + turned(ft.from.yaw, to.yaw) * e;
        ft.h = ft.from.h * (1 - e) + STEP_LIFT * H * up;
        ft.pitch = ft.from.pitch * (1 - e) - 0.25 * up;
        if (ft.k >= 1) {
          ft.k = null;
          down = 0;
        }
      }
      want = 0;
    }

    // How much further the body may turn now toward `err` (radians left, signed) over the feet on the ground.
    function room(err) {
      want = err;
      if (!on || busy) return Infinity;
      return Math.min(...feet.filter((ft) => ft.k === null).map((ft) => Math.max(0, TWIST_RAD + Math.sign(err) * turned(heading, ft.yaw))), Infinity);
    }

    return {
      step, take, room, feet,
      get on() { return on; },
      off() { on = false; },
      // Standing with both feet in their place.
      get settled() { return on && !swinging() && feet.every((ft) => due(ft) < 1); },
    };
  }

  // ---- a body from outside (#668) ------------------------------------------------------------------------

  const ANKLE_H = 0.045; // the ankle over the sole
  const LYING_H = 0.07; // the hips over the ground, lying on their back

  // The body an option asks for and how much of it (0..1); null when none of it shows.
  function bodyOf(o) {
    const k = o.body ? clamp(o.body.amount === undefined ? 1 : o.body.amount, 0, 1) : 0;
    return k > 0 ? { ...o.body, k } : null;
  }
  // The figure's own value with the body's over it; one that is not given, or not a number, leaves the own.
  const over = (own, value, k) => (Number.isFinite(value) ? lerp(own, value, k) : own);
  const pointOf = (points, side) => {
    const p = points && points[side];
    return p && [0, 1, 2].every((i) => Number.isFinite(p[i])) ? p : null;
  };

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
    const hipW = 0.05 * H * Math.min(1.15, L.bulk);
    const steps = footSteps(H, hipW);
    const state = { phase: Math.random(), walk: 0, jog: 0, crouch: 0, wave: 0, sit: 0, pet: 0, heading: 0, hands: null, act: { name: null }, handsDrawn: 0, palms: {}, chairDrawn: null };

    // The chair as the scene says (chairInHand, chairOpen); without it, from the pose: in hand standing, open
    // under someone seated.
    function chairOf(o) {
      if (o.prop !== "chair") return null;
      const inHand = o.chairInHand !== undefined ? Boolean(o.chairInHand) : !((o.sit || 0) > 0.01);
      const open = inHand ? 0 : clamp(o.chairOpen !== undefined ? o.chairOpen : 1, 0, 1);
      return { inHand, open };
    }

    // Advance the legs by the ground covered (units/s). at: where they are and how they stand, { heading, x, y (their
    // ground point on screen), s (pixels a unit there), crouch, busy (a move has their feet: a throw, a kick), air (off
    // the ground) }; without it they go straight on. All but stopped the feet go step by step on the spot (#703,
    // footSteps); faster, in a gait.
    // A jogger runs only at a running pace (#554): slowed to a walk (held behind someone) it walks, and runs again
    // once free. The weight goes from a walk at JOG_FROM_MS to a run at JOG_FULL_MS of ground covered.
    function step(dt, speed, style, at) {
      const here = at && typeof at === "object" ? at : null;
      const was = state.at;
      const heading = here ? here.heading : was ? was.heading : 0;
      const moved = here ? (was ? [(here.x - was.x) / here.s, (here.y - was.y) / here.s / K] : [0, 0]) : [Math.cos(heading) * speed * dt, Math.sin(heading) * speed * dt];
      state.at = here ? { heading, x: here.x, y: here.y } : { heading, x: 0, y: 0 };
      state.crouchKnown = Boolean(here) && here.crouch !== undefined;
      // The ground they really covered: pushed aside, or held with a walk's speed still on, the feet go with that.
      const going = dt > 0 ? Math.hypot(...moved) / dt : 0;
      state.pace = state.pace === undefined ? going : lerp(state.pace, going, 1 - Math.exp(-dt * 12));
      const planted = steps.on ? state.pace < PLANT_OUT : !state.feet || (going < PLANT_IN && state.pace < 2 * PLANT_IN);
      const ms = (here ? Math.min(speed, going) : speed) * FM.estelita.UNIT_M; // pushed along is no run
      if (here) speed = Math.min(going, FAST);
      const jog = style === "jog" ? clamp((ms - JOG_FROM_MS) / (JOG_FULL_MS - JOG_FROM_MS), 0, 1) : 0;
      state.jog = lerp(state.jog, jog, 1 - Math.exp(-dt * JOG_RATE));
      state.walk = lerp(state.walk, planted ? 0 : clamp(speed / 40, 0, 1), 1 - Math.exp(-dt * 6));
      state.speed = speed;
      if (planted) {
        if (!steps.on) steps.take(state.feet ? [0, 1].map((i) => standingAt(i, was.heading)) : [1, -1].map((side) => placed(0, side * hipW, heading, 0, 0, 0)));
        steps.step(dt, { heading, dx: moved[0], dz: moved[1], crouch: here && here.crouch, busy: here && here.busy, air: here && here.air });
        state.feet = steps.feet.map((ft) => bodyFrame(ft, heading));
        return;
      }
      if (steps.on) walkOff();
      const stride = strideFor(speed);
      if (speed > 0.01) state.phase = (state.phase + (speed * dt) / stride) % 1;
      state.rise = Math.min(1, (state.rise === undefined ? 1 : state.rise) + dt / RISE_S);
      // Each foot's place along the ground (#554): planted, it sweeps back exactly the ground covered, even while
      // the stride or the duty change with the speed (a jogger slowing to a walk); in the air it swings from where it
      // lifted off to its next heel strike. legs() draws from these. l and yaw: how far aside and turned off the body a
      // foot that stood still is (#703): it stays as it stands on the sand until it lifts, and loses both in the swing.
      const duty = lerp(0.6, 0.36, state.jog);
      const sweep = stride * duty;
      const turn = was ? turned(was.heading, heading) : 0;
      state.feet = [0, 0.5].map((off, k) => {
        const q = (state.phase + off) % 1;
        const old = state.feet && state.feet[k];
        const rest = { l: 0, yaw: 0, low: (old && old.low) || null };
        const swung = (f) => (old ? old.f + clamp(f - old.f, -SWING_MAX * H * dt, SWING_MAX * H * dt) : f); // never a snap
        if (q < duty) {
          const held = old && old.stance;
          const f = held ? (speed > 0.01 ? old.f - speed * dt : old.f) : swung(sweep / 2 - (sweep * q) / duty);
          if (!held || !old.stood) return { ...rest, f, stance: true };
          const l = old.l + (k ? -hipW : hipW);
          const c = Math.cos(turn);
          const sn = Math.sin(turn);
          return { ...rest, f: f * c + l * sn, l: l * c - f * sn - (k ? -hipW : hipW), yaw: old.yaw - turn, stood: true, stance: true };
        }
        const lifts = old && old.stance;
        const from = lifts ? old.f : old ? old.from : -sweep / 2;
        const aside = lifts ? [old.l || 0, old.yaw || 0] : (old && old.aside) || [0, 0];
        const u0 = (old && !lifts && old.u0) || 0;
        const u = clamp(((q - duty) / (1 - duty) - u0) / (1 - u0), 0, 1);
        const left = 1 - ease(u);
        return { ...rest, f: swung(lerp(from, sweep / 2, ease(u))), l: aside[0] * left, yaw: aside[1] * left, from, aside, u0, stance: false };
      });
    }

    // A foot for footSteps from its place in the body's own frame: [f, l], the way it points off the body, its lift and tilt.
    function placed(f, l, heading, yaw, h, pitch, air = false) {
      return { at: [f * Math.cos(heading) - l * Math.sin(heading), f * Math.sin(heading) + l * Math.cos(heading)], yaw: heading + yaw, h, pitch, air };
    }
    // The other way: a foot of footSteps in the body's frame, l without the hip's own width.
    function bodyFrame(ft, heading) {
      const c = Math.cos(heading);
      const sn = Math.sin(heading);
      return { f: ft.at[0] * c + ft.at[1] * sn, l: ft.at[1] * c - ft.at[0] * sn - ft.side * hipW, yaw: turned(heading, ft.yaw), h: ft.h, pitch: ft.pitch, k: ft.k, stance: ft.k === null };
    }
    // The walk's foot i as it was last drawn, as they come to a stop.
    function standingAt(i, heading) {
      const ft = ownFoot(i);
      return placed(ft.f, ft.l, heading, ft.yaw, ft.h - ANKLE_H * H, ft.pitch, !state.feet[i].stance);
    }

    // Off to walk: the foot in the air, or else the one that most needs to step, goes first, from where it stands.
    function walkOff() {
      steps.off();
      const late = (ft) => (ft.k === null ? 0 : 10) + Math.abs(ft.yaw) - ft.f / H;
      const first = late(state.feet[1]) > late(state.feet[0]) ? 1 : 0;
      const duty = lerp(0.6, 0.36, state.jog);
      state.phase = (duty + (1 - duty) * SWING_FROM + (first ? 0.5 : 0)) % 1;
      state.rise = 0;
      state.feet = state.feet.map((ft, i) => {
        const low = [ft.h, ft.pitch];
        return i === first
          ? { f: ft.f, from: ft.f, aside: [ft.l, ft.yaw], l: ft.l, yaw: ft.yaw, u0: SWING_FROM, stance: false, low }
          : { f: ft.f, l: ft.l, yaw: ft.yaw, stood: true, stance: true, low };
      });
    }

    // A foot as the legs have it now, standing: { f, l, h (the ankle's), pitch, lift, yaw }, in the body's frame.
    function ownFoot(i) {
      const side = i === 0 ? 1 : -1;
      const ft = state.feet && state.feet[i];
      if (ft && steps.on) return { f: ft.f, l: side * hipW + ft.l, h: ANKLE_H * H + ft.h, pitch: ft.pitch, lift: ft.k === null ? 0 : Math.sin(Math.PI * ft.k), yaw: ft.yaw };
      const jog = state.jog;
      const k = state.walk;
      let [f, h, pitch, lift] = foot((state.phase + i * 0.5) % 1, strideFor(state.speed || 0), lerp(0.6, 0.36, jog), H, jog);
      h = lerp(ANKLE_H * H, h, k);
      pitch *= k;
      lift *= k;
      if (!ft) return { f: f * k, l: side * hipW, h, pitch, lift, yaw: 0 };
      if (ft.low && state.rise < 1) {
        const e = ease(state.rise);
        h = lerp(ANKLE_H * H + ft.low[0], h, e);
        pitch = lerp(ft.low[1], pitch, e);
      }
      return { f: ft.f, l: side * hipW + ft.l, h, pitch, lift, yaw: ft.yaw };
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
      // A throw (#553): the front foot (the one opposite the throwing hand) steps toward the target and back.
      const tp = o.throwPlan && o.throwK > 0 && sit < 0.5 ? throwPose(o.throwPlan, o.throwK) : null;
      const B = bodyOf(o);
      const lie = B ? clamp(over(0, B.lie, B.k), 0, 1) : 0;
      const shiftF = B && B.shift ? over(0, B.shift[0] * H, B.k) : 0;
      const shiftL = B && B.shift ? over(0, B.shift[1] * H, B.k) : 0;

      // Feet: left at phase p, right half a cycle later; on the spot, where each one stands. yaw: the way it points, off
      // the body. down: on the ground, from the step or the gait itself.
      const feet = [0, 1].map((i) => {
        const side = i === 0 ? 1 : -1;
        let { f, l, h, pitch, lift, yaw } = ownFoot(i);
        let down = state.feet ? state.feet[i].stance : true;
        // Crouching: one foot a little forward, heels lifting; sitting: feet forward under the knees.
        if (!state.crouchKnown || !steps.on) f = lerp(f, side * CROUCH_F * H, crouch); // else footSteps has it there
        h = lerp(h, 0.045 * H + crouch * 0.02 * H, crouch);
        pitch = lerp(pitch, -0.35 * crouch, crouch);
        f = lerp(f, 0.3 * H + side * 0.01 * H, sit);
        h = lerp(h, 0.045 * H, sit);
        pitch = lerp(pitch, 0, sit);
        l = lerp(l, side * hipW, sit);
        yaw *= 1 - sit;
        const sole = B && pointOf(B.feet, side);
        if (sole) {
          const [tf, th] = unlay(sole[0] * H, (sole[2] + ANKLE_H) * H, lie);
          f = lerp(f, tf, B.k);
          h = lerp(h, th, B.k);
          l = lerp(l, sole[1] * H, B.k);
          pitch *= 1 - B.k;
          yaw *= 1 - B.k;
          down = lerp(down ? 0 : 1, sole[2] > 0.005 ? 1 : 0, B.k) < 0.5;
        }
        if (tp && side === -1) {
          f += tp.step * H;
          h += tp.stepLift * H;
          if (tp.stepLift > 0) down = false;
        }
        return { side, f, h, pitch, lift, l, yaw, down: down && lie < 0.02 };
      });

      const standHip = STAND_HIP * H;
      // How far each foot is from under its hip: a step on the spot, a body's shift or its feet take it to the side.
      const away = (ft) => Math.hypot(ft.f - shiftF, ft.l - ft.side * hipW - shiftL);
      let hipH = Math.min(standHip, reach(H, away(feet[0]), feet[0].h), reach(H, away(feet[1]), feet[1].h));
      hipH = lerp(hipH, 0.27 * H, crouch);
      hipH = lerp(hipH, 0.27 * H, sit);
      if (B) hipH = Math.max(0.12 * H, hipH - over(0, B.knees * H, B.k));
      const hipF = lerp(0, -0.12 * H, crouch) + lerp(0, -0.02 * H, sit) + shiftF + (tp ? tp.hips * H : 0);
      // Pelvis and shoulders counter-rotate a little with the walk (never more than about 10° apart), and turn
      // with a throw; the whole body otherwise shares one heading.
      const cyc = p * Math.PI * 2;
      const walkYaw = -0.1 * Math.sin(cyc) * moving;
      const ownYaw = B ? over(walkYaw, B.shoulderYaw, B.k) : walkYaw;
      const walkPelvis = 0.07 * Math.sin(cyc) * moving;
      const pelvisYaw = (B ? over(walkPelvis, B.pelvisYaw, B.k) : walkPelvis) + (tp ? tp.pelvisYaw : 0);
      const shoulderYaw = ownYaw + (tp ? tp.shoulderYaw : 0);
      for (const ft of feet) {
        ft.hip = [hipF + Math.sin(pelvisYaw) * ft.side * hipW * 0.8, hipH];
        // A leg out to the side is as long as ever: less of it shows from the side.
        ft.hipL = ft.side * hipW + shiftL;
        const shows = Math.sqrt(1 - Math.min(0.9, Math.abs(ft.l - ft.hipL) / (0.46 * H)) ** 2);
        [ft.knee, ft.ankle] = solve(ft.hip, [ft.f, ft.h], 0.225 * H * shows, 0.235 * H * shows, 1);
        ft.kneeL = lerp(ft.hipL, ft.l, 0.225 / 0.46);
      }
      // turned: how much of the shoulders' yaw is the body's, which the arms' own swing does not count.
      return { feet, hipH, hipF, hipL: shiftL, hipW, moving, pelvisYaw, shoulderYaw, turned: ownYaw - walkYaw, lie, throw: tp };
    }

    // Lying down (a body's `lie`): the whole figure turns back about the hips, which come down to the ground.
    const hipLevel = (lie) => lerp(STAND_HIP, LYING_H, lie) * H;
    function lay(f, h, lie) {
      if (!lie) return [f, h];
      const a = (lie * Math.PI) / 2;
      const up = h - STAND_HIP * H;
      return [f * Math.cos(a) - up * Math.sin(a), hipLevel(lie) + f * Math.sin(a) + up * Math.cos(a)];
    }
    function unlay(f, h, lie) {
      if (!lie) return [f, h];
      const a = (lie * Math.PI) / 2;
      const up = h - hipLevel(lie);
      return [f * Math.cos(a) + up * Math.sin(a), STAND_HIP * H - f * Math.sin(a) + up * Math.cos(a)];
    }

    // A point of a part turned by `yaw` over the heading (the shoulders, the head), in the person's own frame: from the
    // ground under them, along their heading.
    function ownPoint([f, l, h], yaw, lie) {
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const [bf, bh] = lay(f * c - l * s, h, lie);
      return [bf, f * s + l * c, bh];
    }

    // The same point on screen, for a part drawn along `hd`.
    function onScreen(f, l, h, hd, heading, lie) {
      return lie ? project(...ownPoint([f, l, h], hd - heading, lie), heading) : project(f, l, h, hd);
    }

    // Draws an upright part of someone lying: turned with them about the point (f, l, h) of it.
    function drawLaid(ctx, [f, l, h], hd, heading, lie, paint) {
      if (!lie) {
        paint();
        return;
      }
      const a = project(f, l, h, hd);
      const b = onScreen(f, l, h, hd, heading, lie);
      const top = onScreen(f, l, h + 1, hd, heading, lie);
      const up = [top[0] - b[0], top[1] - b[1]];
      const long = Math.hypot(up[0], up[1]);
      const wide = long > 1e-3 ? [-up[1] / long, up[0] / long] : [1, 0];
      ctx.save();
      ctx.transform(wide[0], wide[1], -up[0], -up[1], b[0] - wide[0] * a[0] + up[0] * a[1], b[1] - wide[1] * a[0] + up[1] * a[1]);
      paint();
      ctx.restore();
    }

    // The whole pose for these options, once: the legs, the torso's lean, the neck, the head and the arms. draw, arms,
    // joints and handPoints all read it, so what is measured is what is drawn. torsoAt(h) is a point of the torso at
    // the height h on the body standing up: it keeps its length when the hips go down.
    function posture(o) {
      const P = legs(o);
      const crouch = o.crouch || 0;
      const sit = o.sit || 0;
      const B = bodyOf(o);
      const own = lerp(0.04, 0.16, state.jog) * P.moving + crouch * 0.85 - sit * 0.05 + reachLean(o, crouch);
      const lean = (B ? over(own, B.lean, B.k) : own) + (P.throw ? P.throw.lean : 0);
      const torsoAt = (h) => [P.hipF + (h - STAND_HIP * H) * Math.sin(lean), P.hipH + (h - STAND_HIP * H) * Math.cos(lean)];
      // Neck and head: steady, a little ahead of the shoulders when leaning.
      const neckBase = torsoAt(0.81 * H);
      const head = (B && B.head) || {};
      const dip = nodDip(o) + (B ? over(0, head.dip * H, B.k) : 0);
      const headF = neckBase[0] + 0.012 * H + lean * 0.02 * H + dip * 0.6;
      const headH = neckBase[1] + 0.12 * H - dip;
      const headTurn = (o.lookTurn || 0) + (B ? over(0, head.turn, B.k) : 0); // a move's own turn goes on top of where they look
      const chains = armChains(o, { ...P, body: B, lean, neckBase, headF, headH, jog: state.jog, cyc: state.phase * Math.PI * 2, heading: o.heading, throwPose: P.throw });
      return { ...P, lean, torsoAt, neckBase, headF, headH, headTurn, chains };
    }

    // Sideways by the hips' shift, for a part turned by `yaw` over the heading: what its points add to f and l.
    const aside = (hipL, yaw) => (hipL ? [hipL * Math.sin(yaw), hipL * Math.cos(yaw)] : [0, 0]);

    // The point of a foot `long` ahead of its ankle (behind it below 0), [f, l, h], along the way it points.
    const alongFoot = (ft, long) => [ft.ankle[0] + long * Math.cos(ft.pitch) * Math.cos(ft.yaw), ft.l + long * Math.cos(ft.pitch) * Math.sin(ft.yaw), ft.ankle[1] - 0.04 * H + long * Math.sin(ft.pitch)];
    // The tip of a foot (drawn as far as this from the ankle).
    function toeOf(ft) {
      const [f, l, h] = alongFoot(ft, 0.115 * H);
      return [f, l, h + 0.012 * H];
    }

    // Draws the person with their feet on the ground at the current transform (origin on the ground, units).
    // o: { heading, light, crouch, wave, sit, pet, prop: "mate" | "chair" | "flashlight" | null, holdOut,
    //      chairInHand, chairOpen (the beach chair: folded in the hand, or on the sand opened 0..1),
    //      pick: [f, l, h] the hand on something on the sand, pickK: how far it goes there,
    //      body (a body from outside, above), ballR (the ball in the hand drawn centred on it, with this radius) }
    function draw(ctx, o) {
      const light = o.light === undefined ? 1 : o.light;
      const tint = (c) => (light >= 0.99 ? c : FM.beach.mixColor(c, "#1a2238", (1 - light) * 0.55));
      const heading = o.heading;
      const { feet, hipH, hipL, pelvisYaw, shoulderYaw, lie, torsoAt, neckBase, headF, headH, headTurn, chains } = posture(o);
      const at = (f, l, h, hd) => onScreen(f, l, h, hd, heading, lie);

      const parts = [];
      const legColor = tint(L.shorts ? L.skin : L.bottom);
      const skin = tint(L.skin);

      // Legs.
      for (const ft of feet) {
        const hipFwd = ft.hip[0];
        const top = at(hipFwd, ft.hipL, hipH, heading);
        parts.push([top[2], () => {
          const near = top[2] >= 0;
          const { knee, ankle } = ft;
          const a = at(hipFwd, ft.hipL, hipH, heading);
          const b = at(knee[0], ft.kneeL, knee[1], heading);
          const c = at(ankle[0], ft.l, ankle[1], heading);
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
          const calf = at(lerp(knee[0], ankle[0], 0.3) - 0.012 * H, lerp(ft.kneeL, ft.l, 0.3), lerp(knee[1], ankle[1], 0.3), heading);
          ctx.beginPath();
          ctx.ellipse(calf[0], calf[1], 0.03 * H * L.bulk, 0.06 * H, Math.atan2(c[1] - b[1], c[0] - b[0]) + Math.PI / 2, 0, Math.PI * 2);
          ctx.fill();
          drawFoot(ctx, ft, heading, dark);
        }]);
      }

      function drawFoot(ctx2, ft, hd, dark) {
        const heel = at(...alongFoot(ft, -0.035 * H), hd);
        const toe = at(...toeOf(ft), hd);
        const w = Math.abs(Math.sin(hd + ft.yaw));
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
      const b = L.bulk;
      const sh = L.shoulders;
      const rings = [
        [0.47, 0.085 * b, 0.06 * b, -0.004], [0.53, 0.096 * b, 0.066 * b, -0.008], [0.6, 0.083 * b, 0.058 * b, 0],
        [0.68, 0.09 * b * sh, 0.064 * b, 0.008], [0.76, 0.104 * sh, 0.06 * b, 0.006], [0.81, 0.1 * sh, 0.05, 0],
      ];
      const sideways = (h, yaw) => {
        const [df, dl] = aside(hipL, yaw);
        return [torsoAt(h)[0] + df, dl];
      };
      const yawAt = (u) => heading + lerp(pelvisYaw, shoulderYaw, u);
      parts.push([0, () => drawLaid(ctx, [...sideways(0.6 * H, 0), torsoAt(0.6 * H)[1]], heading, heading, lie, () => {
        const band = (from, to, color) => {
          const left = [];
          const right = [];
          for (const [hf, rl, rf, fo] of rings) {
            if (hf < from - 0.001 || hf > to + 0.001) continue;
            const u = (hf - 0.47) / 0.34;
            const hd = yawAt(u);
            const [tf, tl] = sideways(hf * H, hd - heading);
            const cpt = project(tf + fo * H, tl, torsoAt(hf * H)[1], hd);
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
        const hemYaw = yawAt(hemAt === 0.6 ? 0.38 : 0);
        const hem = project(...sideways(hemAt * H, hemYaw - heading), torsoAt(hemAt * H)[1], hemYaw);
        ctx.fillStyle = shade(tint(L.top), 0.18);
        ctx.beginPath();
        ctx.ellipse(hem[0], hem[1], (L.raincoat ? 0.09 : 0.07) * H * b, 0.008 * H, 0, 0, Math.PI * 2);
        ctx.fill();
        // Warm clothes (L.warm): a scarf around the neck, over the collar.
        if (L.warm) band(0.76, 0.81, tint(L.scarf || "#8c2f2f"));
      })]);

      // Neck and head.
      const headHeading = heading + headTurn;
      const [headDf, headL] = aside(hipL, headTurn);
      const headPart = at(headF + headDf, headL, headH, headHeading);
      parts.push([headPart[2] + 0.5, () => drawLaid(ctx, [headF + headDf, headL, headH], headHeading, heading, lie, () => drawHead(ctx, neckBase, headF, headH, headHeading, tint, skin, [headDf, headL]))]);

      // Arms: each hand goes to a target for the pose or activity, and a two-bone IK places the elbow
      // hanging down, back and a little out (up and out when waving). Hands are always drawn.
      for (const arm of chains) {
        const hd = heading + shoulderYaw;
        const top = at(arm.S[0], arm.S[1], arm.S[2], hd);
        parts.push([top[2] + 0.2, () => {
          const near = top[2] >= 0;
          const a = at(arm.S[0], arm.S[1], arm.S[2], hd);
          const e = at(arm.E[0], arm.E[1], arm.E[2], hd);
          const w = at(arm.W[0], arm.W[1], arm.W[2], hd);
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
          drawHeld(ctx, arm.holds, hand, e, w, tint, o.ballR);
        }]);
      }
      state.handsDrawn = chains.length;

      const chair = chairOf(o);
      state.chairDrawn = chair;
      if (chair && !chair.inHand) drawChair(ctx, chair.open, heading, tint);
      parts.sort((x, y) => x[0] - y[0]);
      for (const part of parts) part[1]();
    }

    // side: what the hips' shift adds to its points, [f, l].
    function drawHead(ctx, neckBase, headF, headH, hd, tint, skin, [df, dl]) {
      const c = Math.cos(hd);
      const s = Math.sin(hd);
      const P = (f, l, h) => project(headF + df + f * H, dl + l * H, headH + h * H, hd);
      const across = (rf, rl) => Math.sqrt((rf * H * c) ** 2 + (rl * H * s) ** 2);
      // Neck.
      const n0 = project(neckBase[0] + df, dl, neckBase[1] - 0.01 * H, hd);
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
      const [offF, offL] = aside(b.hipL, b.shoulderYaw);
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
        const tp = b.throwPose;
        const sf = b.neckBase[0] + Math.sin(b.shoulderYaw - (tp ? tp.shoulderYaw : 0) - b.turned) * l * 0.6; // the walk's counter-swing
        const S = [sf + offF, l + offL, shoulderH];
        // Walking swing (forward kinematics), the base for everything else.
        const legPhase = side === 1 ? b.cyc : b.cyc + Math.PI;
        const flex = -Math.cos(legPhase) * lerp(0.38, 0.6, b.jog) * b.moving;
        const elbow = lerp(0.25, 1.55, b.jog) * b.moving + 0.18 + Math.max(0, flex) * 0.5;
        const dirAt = (a) => [Math.sin(a), -Math.cos(a)];
        const [du, dh] = dirAt(flex);
        const [fu, fh] = dirAt(flex + elbow);
        let T = [sf + offF + du * upper + fu * fore, l + offL + side * 0.01 * H, shoulderH + dh * upper + fh * fore];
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
        // A body from outside (#668) takes the hand where it says, over all of the above; the point is along the
        // person's heading and the arm's chain is in the shoulders' frame (turned by the yaw).
        const target = b.body && pointOf(b.body.hands, side);
        if (target) {
          const [f, h] = unlay(target[0] * H, target[2] * H, b.lie);
          const c = Math.cos(b.shoulderYaw);
          const s = Math.sin(b.shoulderYaw);
          to([f * c + target[1] * H * s, -f * s + target[1] * H * c, h], b.body.k);
        }
        // A ball in hand; throwing it (#553): both arms follow the throw's pose (throwPose), the throwing hand
        // along the swing and the other arm forward for balance, then tucked in; the ball leaves at the release.
        if (o.ball && side === 1) holds = tp && !tp.holds ? null : "ball";
        if (tp && sit < 0.5) {
          const c = Math.cos(b.shoulderYaw);
          const s = Math.sin(b.shoulderYaw);
          // The throw's points are in the body's frame; the arm's chain is in the shoulders' (turned by the yaw).
          const rest = [T[0] * c - T[1] * s, T[0] * s + T[1] * c, T[2]];
          const pt = side === 1 ? tp.hand : tp.other;
          const w = side === 1 ? tp.handK : tp.otherK;
          // From the neck, or (an overarm hand) from the shoulder as it turns.
          const base = side === 1 && tp.fromShoulder ? [S[0] * c - S[1] * s, S[0] * s + S[1] * c] : [b.neckBase[0], b.hipL];
          const goal = [base[0] + pt[0] * H, base[1] + pt[1] * H, shoulderH + pt[2] * H].map((v, i) => lerp(rest[i], v, w));
          T = [goal[0] * c + goal[1] * s, -goal[0] * s + goal[1] * c, goal[2]]; // armIK keeps it within reach
          if (side === 1) pole = [lerp(pole[0], -0.2, w), lerp(pole[1], side * 0.6, w), lerp(pole[2], -0.5, w)]; // eased: the elbow never jumps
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
        const waving = target ? armWave * (1 - b.body.k) : armWave; // a body's hand is not waving
        if (waving > 0.01 && side === 1 && sit < 0.5) {
          to([sf + 0.05 * H, l + 0.13 * H + 0.04 * H * swingOf(greet), shoulderH + 0.2 * H], waving);
          pole = [lerp(pole[0], 0, waving), side, lerp(pole[2], -0.3, waving)];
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
      return handTip(e, w);
    }

    // The tip of a hand on screen: past the wrist w, along the forearm from the elbow e.
    function handTip(e, w) {
      const ang = Math.atan2(w[1] - e[1], w[0] - e[0]);
      return [w[0] + Math.cos(ang) * 0.05 * H, w[1] + Math.sin(ang) * 0.05 * H];
    }

    // What a hand holds, drawn at the hand.
    function drawHeld(ctx, holds, hand, e, w, tint, ballR) {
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
        if (ballR > 0) drawBall(ctx, hand[0], hand[1], ballR, tint);
        else drawBall(ctx, hand[0], hand[1] - 0.01 * H, 0.02 * H, tint);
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
    const arms = (o) => posture(o).chains;

    // The joints of a pose, as draw places them: [f, l, h] from the ground under the person along their heading, in the
    // drawing's units; the sided ones keyed 1 and -1 (hands: the wrists).
    function joints(o) {
      const P = posture(o);
      const own = (p, yaw = 0) => ownPoint(p, yaw, P.lie);
      const part = (f, h, yaw) => {
        const [df, dl] = aside(P.hipL, yaw);
        return own([f + df, dl, h], yaw);
      };
      const out = {
        neck: part(P.neckBase[0], P.neckBase[1], P.shoulderYaw), head: part(P.headF, P.headH, P.headTurn),
        hips: {}, shoulders: {}, elbows: {}, hands: {}, knees: {}, ankles: {}, toes: {},
      };
      for (const { side, S, E, W } of P.chains) {
        out.shoulders[side] = own(S, P.shoulderYaw);
        out.elbows[side] = own(E, P.shoulderYaw);
        out.hands[side] = own(W, P.shoulderYaw);
      }
      for (const ft of P.feet) {
        out.hips[ft.side] = own([ft.hip[0], ft.hipL, ft.hip[1]]);
        out.knees[ft.side] = own([ft.knee[0], ft.kneeL, ft.knee[1]]);
        out.ankles[ft.side] = own([ft.ankle[0], ft.l, ft.ankle[1]]);
        out.toes[ft.side] = own(toeOf(ft));
      }
      return out;
    }

    // Where draw puts both hand tips for a pose, { 1: [x, y], -1: [x, y] } in the drawing's local pixels, without drawing.
    function handPoints(o) {
      const { chains, shoulderYaw, lie } = posture(o);
      const at = (p) => onScreen(p[0], p[1], p[2], o.heading + shoulderYaw, o.heading, lie);
      return Object.fromEntries(chains.map((arm) => [arm.side, handTip(at(arm.E), at(arm.W))]));
    }

    // Where the soles are for a pose (#703): [{ foot: "left" | "right", f, l, down }], from the ground under the person
    // along their heading, in the drawing's units; down while on the ground.
    const soles = (o) => legs(o).feet.map((ft) => ({ foot: ft.side === 1 ? "left" : "right", f: ft.ankle[0], l: ft.l, down: ft.down }));

    return {
      step, soles, draw, legs, arms, joints, handPoints, look: L, strideFor,
      // How much further the body may turn now with `err` radians left (signed), over the feet on the ground (#703).
      room: steps.room,
      // Standing, both feet in their place.
      get settled() { return steps.settled; },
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

  // The feet of a figure as the beach reads them (#703): [{ id, X, Z, down }] in meters on the ground, for someone at
  // (at.x, at.y) on screen facing at.heading, drawn with the pose o at s pixels a unit.
  function feetOnSand(human, id, at, s, o) {
    const c = Math.cos(at.heading);
    const sn = Math.sin(at.heading);
    return human.soles(o).map(({ foot: name, f, l, down }) => ({ id: `${id}:${name}`, ...FM.space.toGround(at.x + (f * c - l * sn) * s, at.y + (f * sn + l * c) * K * s), down }));
  }

  FM.human = { create, feetOnSand, randomLook, CHILD_SCALE, lookFrom, LOOK, foot, reach, project, drawBall, K, greeting, gestureAt, GESTURE_MAX_S, throwPlan, throwPose, chairPose, CHAIR_MS, SEATED };
})(typeof self !== "undefined" ? self : this);
