// Estelita, drawn from the character sheet in docs/SPEC.md: black sighthound, big upright ears with a dark
// pink inside, narrow white chest stripe with a small cross, white toes on all four paws, grey muzzle,
// honey eyes, tongue out, tail wagging to the BPM.
//
// Coordinates are the dog's own: facing +x, ground at y = 0, hip at (-38, -86) when standing.
// Legs are solved with two-bone inverse kinematics from paw targets, so a pose is just a set of numbers.
// Gaits plant the paws in stance (the cycle advances with the ground covered, so feet never slide),
// ears, tail and head ride on damped springs, and still poses change in stages (hindquarters first when
// going down, front first when getting up).
(function (root) {
  const FM = (root.FM = root.FM || {});

  const COAT = "#141414";
  const COAT_WET = "#0b0b0b";
  const COAT_FAR = "#090909";
  const COAT_LIGHT = "#202020";
  const SHOULDER = [66, -2]; // from the hip, in the body frame
  const NECK_BASE = [70, -14];
  const NECK_LENGTH = 22;
  const HEAD_SCALE = 1.22;
  const FRONT = [32, 46]; // shoulder→elbow, elbow→carpus
  const HIND = [34, 33]; // hip→stifle, stifle→hock

  // Where each still state lives on the beach.
  const HOME = { sitting: [700, 576], watching_sea: [790, 566], sleeping: [178, 556] };
  const TROT_ENDS = [390, 1000];

  // Speeds in canvas px/s, accelerations in px/s².
  const TROT_SPEED = 80;
  const RUN_SPEED = 300;
  const ACCEL = { trot: 120, run: 650 };
  const DECEL = { trot: 150, run: 520 };
  const TURN_SECONDS = 0.35;

  // ---- poses -------------------------------------------------------------------------------------------

  const STAND = {
    hip: [-38, -86], tilt: 0, flex: 0,
    fl: [32, 0], fr: [24, 0], pastL: [-2, -12], pastR: [-2, -12],
    hl: [-44, 0], hr: [-36, 0], hockL: [-6, -26], hockR: [-6, -26],
    neck: -1.0, head: -0.1, ears: 1, tail: 0.3, wag: 0.3, tongue: 1,
  };
  const ALERT = { ...STAND, neck: -1.22, head: -0.3, ears: 1.08, tail: 0.25, wag: 0.14, tongue: 0.8 };
  const SIT = {
    ...STAND,
    hip: [-36, -30], tilt: -0.7,
    fl: [24, 0], fr: [17, 0],
    hl: [6, 0], hr: [12, 0], hockL: [-28, -4], hockR: [-28, -4],
    neck: -0.45, head: -0.05, tail: 2.2, wag: 0.18,
  };
  const DOWN = {
    ...STAND,
    hip: [-34, -36], tilt: 0,
    fl: [76, 0], fr: [68, 0], pastL: [-13, -2], pastR: [-13, -2],
    hl: [6, 0], hr: [12, 0], hockL: [-28, -3], hockR: [-28, -3],
    neck: -0.15, head: 0.32, ears: 0.6, tail: 1.5, wag: 0.08, tongue: 0.3, // head down on the paws
  };
  const STILL = { stand: STAND, alert: ALERT, sit: SIT, down: DOWN };
  const LOW = { sit: 1, down: 2 }; // how far down each still pose is

  // A paw during one gait cycle p in [0, 1): planted and sliding back at body speed while p < duty,
  // then lifted and swung forward.
  function paw(base, p, stride, lift, duty) {
    const q = ((p % 1) + 1) % 1;
    if (q < duty) return [base + stride / 2 - (stride * q) / duty, 0, 0];
    const u = (q - duty) / (1 - duty);
    const swing = u * u * (3 - 2 * u);
    return [base - stride / 2 + stride * swing, -lift * Math.sin(Math.PI * u), Math.sin(Math.PI * u)];
  }

  // Moves the gait cycle by the ground covered (in the dog's own units). During stance a paw slides back
  // stride / duty per cycle, so advancing by ground * duty / stride keeps it planted.
  function advance(phase, ground, stride, duty) {
    return (phase + (ground * duty) / stride) % 1;
  }

  // Trot: diagonal pairs (near front with far hind) move together.
  function trot(p, stride) {
    const fl = paw(30, p, stride, 13, 0.55);
    const hr = paw(-38, p, stride, 11, 0.55);
    const fr = paw(24, p + 0.5, stride, 13, 0.55);
    const hl = paw(-44, p + 0.5, stride, 11, 0.55);
    const bob = Math.cos(p * Math.PI * 4);
    return {
      ...STAND,
      hip: [-38, -86 + 1.6 * bob], tilt: 0.012 * Math.sin(p * Math.PI * 4),
      fl: [fl[0], fl[1]], fr: [fr[0], fr[1]], hl: [hl[0], hl[1]], hr: [hr[0], hr[1]],
      pastL: [-2 - 9 * fl[2], -12 + 4 * fl[2]], pastR: [-2 - 9 * fr[2], -12 + 4 * fr[2]],
      hockL: [-6 - 9 * hl[2], -26 + 3 * hl[2]], hockR: [-6 - 9 * hr[2], -26 + 3 * hr[2]],
      neck: -0.92 + 0.03 * bob, head: -0.04 - 0.03 * bob, ears: 0.95, tail: 0.6, wag: 0.2,
    };
  }

  // Rotary gallop (a playful lope at these speeds): hinds then fronts, the spine gathering under and
  // stretching out, the body pitching, ears laid back. The shoulder drops so the front paw reaches the ground.
  function gallop(p, stride) {
    const hl = paw(-44, p, stride, 18, 0.38);
    const hr = paw(-39, p + 0.08, stride, 18, 0.38);
    const fl = paw(32, p + 0.5, stride, 24, 0.38);
    const fr = paw(27, p + 0.58, stride, 24, 0.38);
    const cycle = p * Math.PI * 2;
    const flex = -Math.cos(cycle); // -1 gathered, +1 stretched
    return {
      ...STAND,
      hip: [-38 - 4 * flex, -81 - 5 * Math.sin(cycle)], tilt: 0.11 * Math.sin(cycle + 0.8), flex,
      fl: [fl[0], fl[1]], fr: [fr[0], fr[1]], hl: [hl[0], hl[1]], hr: [hr[0], hr[1]],
      pastL: [-2 - 13 * fl[2], -12 + 6 * fl[2]], pastR: [-2 - 13 * fr[2], -12 + 6 * fr[2]],
      hockL: [-6 - 15 * hl[2], -25 + 6 * hl[2]], hockR: [-6 - 15 * hr[2], -25 + 6 * hr[2]],
      neck: -0.68 - 0.14 * flex, head: 0.1 + 0.05 * flex, ears: 0.45, tail: 1.05, wag: 0.04, tongue: 1.5,
    };
  }

  function lerp(a, b, k) {
    return a + (b - a) * k;
  }
  function clamp01(k) {
    return Math.max(0, Math.min(1, k));
  }
  function ease(k) {
    return k * k * (3 - 2 * k);
  }

  function mixPose(a, b, k) {
    const out = {};
    for (const key in b) {
      const va = a[key];
      const vb = b[key];
      out[key] = Array.isArray(vb) ? [lerp(va[0], vb[0], k), lerp(va[1], vb[1], k)] : lerp(va, vb, k);
    }
    return out;
  }

  // Still-pose change in stages: going down moves the hindquarters first, getting up moves the front first.
  const HIND_KEYS = { hip: 1, tilt: 1, hl: 1, hr: 1, hockL: 1, hockR: 1, tail: 1 };
  function stagedPose(a, b, k, down) {
    const early = ease(clamp01(k / 0.65));
    const late = ease(clamp01((k - 0.3) / 0.7));
    const out = {};
    for (const key in b) {
      const kk = HIND_KEYS[key] ? (down ? early : late) : down ? late : early;
      const va = a[key];
      const vb = b[key];
      out[key] = Array.isArray(vb) ? [lerp(va[0], vb[0], kk), lerp(va[1], vb[1], kk)] : lerp(va, vb, kk);
    }
    return out;
  }

  // Damped spring toward a moving target (secondary motion).
  function spring(s, target, dt, stiffness, damping) {
    s.v += ((target - s.x) * stiffness - s.v * damping) * dt;
    s.x += s.v * dt;
    return s.x;
  }

  // ---- drawing helpers ---------------------------------------------------------------------------------

  const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];

  // Middle joint of a two-bone limb from a to target. side = +1 bends backwards (elbow), -1 forwards (stifle).
  function solve(a, target, l1, l2, side) {
    const dx = target[0] - a[0];
    const dy = target[1] - a[1];
    const d = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01));
    const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const angle = Math.atan2(dy, dx) + side * Math.acos(Math.max(-1, Math.min(1, cos)));
    const joint = [a[0] + l1 * Math.cos(angle), a[1] + l1 * Math.sin(angle)];
    const reach = Math.atan2(target[1] - joint[1], target[0] - joint[0]);
    return [joint, [joint[0] + l2 * Math.cos(reach), joint[1] + l2 * Math.sin(reach)]];
  }

  // Tapered segment with round ends.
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

  // Muscle: an ellipse laid along a segment.
  function muscle(ctx, p, q, width, grow) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    ctx.beginPath();
    ctx.ellipse((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, len / 2 + grow, width, Math.atan2(q[1] - p[1], q[0] - p[0]), 0, Math.PI * 2);
    ctx.fill();
  }

  function smoothClosed(ctx, pts) {
    const n = pts.length;
    let mx = (pts[n - 1][0] + pts[0][0]) / 2;
    let my = (pts[n - 1][1] + pts[0][1]) / 2;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    for (let i = 0; i < n; i++) {
      const next = pts[(i + 1) % n];
      mx = (pts[i][0] + next[0]) / 2;
      my = (pts[i][1] + next[1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    ctx.closePath();
  }

  // White toes, tilted with the pastern so a lifted paw shows them from below.
  function toes(ctx, at, angle, colors) {
    ctx.save();
    ctx.translate(at[0], at[1]);
    ctx.rotate(angle);
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(3.2, -2.2, 6, 2.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.3)";
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(2.4, -4.2);
    ctx.lineTo(2.4, -0.6);
    ctx.moveTo(5.6, -4);
    ctx.lineTo(5.6, -0.8);
    ctx.stroke();
    ctx.restore();
  }

  function colorsFor(light, wet) {
    const mix = FM.beach.mixColor;
    const k = 1 - light;
    return {
      white: mix("#f4f1ea", "#6d7488", k * 0.75),
      pink: mix("#e07884", "#5a4250", k * 0.7),
      earPink: mix("#9a5560", "#3e2c34", k * 0.7),
      grey: `rgba(${Math.round(185 - 70 * k)},${Math.round(185 - 70 * k)},${Math.round(190 - 60 * k)},0.6)`,
      honey: mix("#c98a3a", "#5d4528", k * 0.6),
      sheen: `rgba(255,255,255,${(0.08 + 0.26 * wet) * (0.4 + 0.6 * light)})`,
      coat: mix(COAT, COAT_WET, wet),
      light: mix(COAT_LIGHT, "#191919", wet),
    };
  }

  // Big, upright, pointed ear; "ears" < 1 lays it back (running, lying down).
  function drawEar(ctx, x, y, ears, coat, inner, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.18 - (1 - ears) * 1.25);
    ctx.scale(size, size * (0.6 + 0.4 * Math.min(1.1, ears)));
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.moveTo(-6, 3);
    ctx.quadraticCurveTo(-8, -16, -1.5, -36);
    ctx.quadraticCurveTo(7, -17, 9, 2);
    ctx.closePath();
    ctx.fill();
    if (inner) {
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(-2.5, -1);
      ctx.quadraticCurveTo(-4.5, -15, -1.2, -30);
      ctx.quadraticCurveTo(4.5, -15, 5.2, -1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Head frame: origin at the end of the neck, +x along the snout. A narrow, long sighthound head.
  function drawHead(ctx, face, colors) {
    drawEar(ctx, -9, -7, face.earFar, COAT_FAR, null, 0.92);

    if (face.tongue > 0.05) {
      const drop = face.tongue * (5 + 3 * face.pant);
      ctx.fillStyle = colors.pink;
      ctx.beginPath();
      ctx.moveTo(18, 5);
      ctx.quadraticCurveTo(27, 7, 27, 9 + drop);
      ctx.quadraticCurveTo(23.5, 14 + drop, 20, 9 + drop * 0.7);
      ctx.quadraticCurveTo(17.5, 8, 18, 5);
      ctx.fill();
      ctx.strokeStyle = "rgba(120,30,45,0.45)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(22.5, 7);
      ctx.lineTo(23.5, 10 + drop * 0.8);
      ctx.stroke();
    }

    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.ellipse(3, -2.5, 12.5, 9.5, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4, -10.5);
    ctx.quadraticCurveTo(12, -9.5, 18, -6.5); // stop
    ctx.quadraticCurveTo(32, -3.5, 41, -1.2);
    ctx.quadraticCurveTo(43.5, 1.2, 40.5, 3.2);
    ctx.quadraticCurveTo(31, 4.6, 21, 4.8 + face.jaw); // open mouth line
    ctx.quadraticCurveTo(13, 9 + face.jaw, 3, 7);
    ctx.closePath();
    ctx.fill();

    // Grey hairs at the tip of the muzzle and on the chin.
    ctx.fillStyle = colors.grey;
    ctx.beginPath();
    ctx.ellipse(34, 0.2, 7.5, 3.4, 0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(18, 6.6 + face.jaw * 0.6, 5.5, 1.8, 0.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#050505";
    ctx.beginPath();
    ctx.ellipse(41.2, 0.4, 3, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    ctx.beginPath();
    ctx.arc(42, -0.6, 0.8, 0, Math.PI * 2);
    ctx.fill();

    if (face.eyesClosed) {
      ctx.strokeStyle = colors.honey;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(12, -4.5, 2.3, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else {
      ctx.fillStyle = colors.honey;
      ctx.beginPath();
      ctx.ellipse(12, -4.6, 2.7, 2.2, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1b0f04";
      ctx.beginPath();
      ctx.arc(12.6, -4.6, 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(13.2, -5.3, 0.6, 0, Math.PI * 2);
      ctx.fill();
    }

    drawEar(ctx, 0, -8, face.earNear, colors.coat, colors.earPink, 1);
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(8, -9.5, 9, 1.6, -0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  // White chest stripe with its small cross, in the body frame.
  function drawStripe(ctx, colors) {
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(81, 8, 3.6, 15, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(78.5, 3, 5.8, 1.6, -0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Long thin tail as a tapered curve: angle from straight down toward the back, the wag on top, and the
  // tip curling up a little like a sighthound's.
  function drawTail(ctx, angle, wag, coat) {
    const segments = 7;
    let x = -19;
    let y = -9;
    ctx.fillStyle = coat;
    for (let i = 0; i < segments; i++) {
      const k = i / (segments - 1);
      const a = angle * (0.75 + 0.25 * k) + wag * k - 0.55 * k * k; // bends more along the length, hooks at the tip
      const len = 9.5;
      const nx = x - Math.sin(a) * len;
      const ny = y + Math.cos(a) * len;
      bone(ctx, [x, y], [nx, ny], 3.1 - 1.9 * (i / segments), 3.1 - 1.9 * ((i + 1) / segments));
      x = nx;
      y = ny;
    }
  }

  // Body outline in the body frame (hip at the origin). Deep chest, tucked waist, sloping croup.
  // "flex" stretches (+) or gathers (-) the spine for the gallop.
  function bodyOutline(flex, breath) {
    const f = 1 + 0.1 * flex;
    const b = breath;
    return [
      [62 * f, -23], [40 * f, -19.5], [18 * f, -20.5], [0, -20.5 - 2 * Math.max(0, -flex)], [-12, -15], [-20, -4],
      [-19, 7], [-9, 11], [6, 4], [22 * f, 8], [40 * f, 22 * b], [56 * f, 29 * b], [70 * f, 24 * b], [78 * f, 8], [74 * f, -10],
    ];
  }

  function drawStanding(ctx, pose, look, t, colors) {
    const hip = pose.hip;
    const tilt = pose.tilt;
    const f = 1 + 0.1 * pose.flex;
    const shoulder = add(hip, rot([SHOULDER[0] * f, SHOULDER[1]], tilt));

    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath();
    ctx.ellipse(-6 + pose.hip[0] + 38, 0, 62 + 8 * pose.flex, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    const front = (pawAt, past, color, near) => {
      const carpus = add(pawAt, past);
      const [elbow, wrist] = solve(shoulder, carpus, FRONT[0], FRONT[1], 1);
      ctx.fillStyle = color;
      muscle(ctx, shoulder, elbow, near ? 8.5 : 7.5, 3);
      bone(ctx, elbow, wrist, 4.4, 3.1);
      bone(ctx, wrist, pawAt, 3.3, 2.7);
      ctx.beginPath();
      ctx.arc(elbow[0] - 1.5, elbow[1] + 1, 4.2, 0, Math.PI * 2);
      ctx.arc(wrist[0], wrist[1], 3.4, 0, Math.PI * 2);
      ctx.fill();
      toes(ctx, pawAt, Math.atan2(pawAt[1] - wrist[1], pawAt[0] - wrist[0]) - Math.PI / 2, colors);
    };
    const hind = (pawAt, hockVec, color) => {
      const hock = add(pawAt, hockVec);
      const [stifle, hockEnd] = solve(hip, hock, HIND[0], HIND[1], -1);
      ctx.fillStyle = color;
      muscle(ctx, hip, stifle, 10, 1);
      bone(ctx, stifle, hockEnd, 4.8, 3.2);
      // Point of the hock.
      ctx.beginPath();
      ctx.moveTo(hockEnd[0] - 1, hockEnd[1] - 4);
      ctx.lineTo(hockEnd[0] - 5.5, hockEnd[1] + 1);
      ctx.lineTo(hockEnd[0] + 1, hockEnd[1] + 3);
      ctx.fill();
      bone(ctx, hockEnd, pawAt, 3.2, 2.7);
      toes(ctx, pawAt, Math.atan2(pawAt[1] - hockEnd[1], pawAt[0] - hockEnd[0]) - Math.PI / 2, colors);
    };

    hind(pose.hr, pose.hockR, COAT_FAR);
    front(pose.fr, pose.pastR, COAT_FAR, false);

    ctx.save();
    ctx.translate(hip[0], hip[1]);
    ctx.rotate(tilt);
    drawTail(ctx, look.tail, look.wag, colors.coat);

    const outline = bodyOutline(pose.flex, look.breath);
    ctx.fillStyle = colors.coat;
    smoothClosed(ctx, outline);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(28 * f, -18, 28, 2.2, -0.02, 0, Math.PI * 2);
    ctx.fill();

    // Neck: thick at the withers and the chest, narrowing to the head.
    const n = pose.neck + look.neck;
    const base = [NECK_BASE[0] * f, NECK_BASE[1]];
    const end = [base[0] + NECK_LENGTH * Math.cos(n), base[1] + NECK_LENGTH * Math.sin(n)];
    const px = Math.sin(n);
    const py = -Math.cos(n);
    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.moveTo(54 * f, -22);
    ctx.quadraticCurveTo(end[0] + px * 14, end[1] + py * 14 + 6, end[0] + px * 9, end[1] + py * 9);
    ctx.lineTo(end[0] - px * 10, end[1] - py * 10);
    ctx.quadraticCurveTo(80 * f, -8, 78 * f, 6);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(end[0], end[1]);
    ctx.rotate(pose.head + look.head - tilt);
    ctx.scale(HEAD_SCALE, HEAD_SCALE);
    drawHead(ctx, look, colors);
    ctx.restore();
    ctx.restore();

    front(pose.fl, pose.pastL, colors.coat, true);
    hind(pose.hl, pose.hockL, colors.coat);

    // Haunch and shoulder over the near legs, then the chest stripe on top.
    ctx.save();
    ctx.translate(hip[0], hip[1]);
    ctx.rotate(tilt);
    ctx.fillStyle = colors.light;
    ctx.beginPath();
    ctx.ellipse(2, 3, 12, 9.5, 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(SHOULDER[0] * f - 2, 2, 8.5, 13, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(-6, -7, 10, 1.8, 0.35, 0, Math.PI * 2);
    ctx.fill();
    smoothClosed(ctx, outline);
    ctx.clip();
    ctx.scale(f, 1);
    drawStripe(ctx, colors);
    ctx.restore();
  }

  // Curled up on the dune, head resting on the front paws.
  function drawSleeping(ctx, t, colors) {
    const breath = 1 + 0.04 * Math.sin((t / 1000 / 4.5) * Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 76, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COAT_FAR;
    bone(ctx, [30, -12], [64, -4], 5, 3.4);
    toes(ctx, [64, -1], 0, colors);

    ctx.save();
    ctx.translate(-6, 0);
    ctx.scale(1, breath);
    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.moveTo(-58, -8);
    ctx.bezierCurveTo(-64, -40, -20, -50, 10, -42);
    ctx.bezierCurveTo(40, -36, 52, -18, 44, -4);
    ctx.lineTo(-50, -2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = colors.light;
    ctx.beginPath();
    ctx.ellipse(-30, -20, 24, 16, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(-8, -43, 30, 2, 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    toes(ctx, [-8, -1], 0, colors);

    ctx.strokeStyle = colors.coat;
    ctx.lineCap = "round";
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(-62, -12);
    ctx.quadraticCurveTo(-60, 3, -24, 2);
    ctx.quadraticCurveTo(8, 1, 22, -3);
    ctx.stroke();

    ctx.fillStyle = colors.coat;
    bone(ctx, [26, -10], [58, -2.5], 5, 3.4);
    toes(ctx, [58, 0.5], 0, colors);
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(38, -16, 2, 7, 0.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(40, -20);
    ctx.rotate(0.22);
    ctx.scale(HEAD_SCALE, HEAD_SCALE);
    drawHead(ctx, { earNear: 0.35, earFar: 0.35, tongue: 0, pant: 0, jaw: 0, eyesClosed: true }, colors);
    ctx.restore();
  }

  // Floating "z" above the head, drawn unflipped so it always reads.
  function drawSnore(ctx, t, x, y, dir, alpha, colors) {
    ctx.fillStyle = colors.white;
    ctx.font = "600 15px Figtree, sans-serif";
    for (let i = 0; i < 3; i++) {
      const k = (t / 2600 + i / 3) % 1;
      ctx.globalAlpha = Math.sin(k * Math.PI) * 0.85 * alpha;
      ctx.fillText("z", x + dir * (k * 22 + i * 3), y - k * 40);
    }
    ctx.globalAlpha = 1;
  }

  function drawDrops(ctx, drops, colors) {
    ctx.fillStyle = colors.white;
    for (const d of drops) {
      ctx.globalAlpha = Math.max(0, d.life) * 0.8;
      ctx.beginPath();
      ctx.arc(d.x, d.y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---- behaviour ---------------------------------------------------------------------------------------

  function create() {
    const dog = {
      x: HOME.watching_sea[0], y: HOME.watching_sea[1],
      dir: 1, face: 1, speed: 0, phase: 0, run: 0,
      still: { name: "alert", from: ALERT, k: 1, down: false }, pose: { ...ALERT },
      sleep: 0, sleepTimer: 0, trotEnd: 1, waitUntil: 0,
      wet: 0, shake: 0, drops: [], exertion: 0,
      tail: { x: ALERT.tail, v: 0 }, earNear: { x: 1, v: 0 }, earFar: { x: 1, v: 0 },
      headOff: { x: 0, v: 0 }, neckOff: { x: 0, v: 0 },
      look: 0, lookUntil: 0, sniffUntil: 0, nextIdle: 2000, blinkAt: 2500, lastBlink: -1000, twitchAt: 1800,
    };
    const look = { tail: 0, wag: 0, breath: 1, head: 0, neck: 0, earNear: 1, earFar: 1, tongue: 1, pant: 0, jaw: 0, eyesClosed: false };

    function target(state, t, env) {
      const beach = FM.beach;
      if (HOME[state]) return HOME[state];
      if (state === "trotting") return [TROT_ENDS[dog.trotEnd], 572];
      // chasing_foam: toward the foam while the water pulls back, back up the beach when it comes in.
      const x = 730 + 170 * Math.sin(t / 7000);
      const foam = beach.shoreline(t, env.waves, x);
      return [x, beach.receding(t, env.waves) ? foam + 22 : foam + 105];
    }

    function setStill(name) {
      if (dog.still.name === name) return;
      const down = (LOW[name] || 0) > (LOW[dog.still.name] || 0);
      dog.still = { name, from: dog.stillPose || STILL[dog.still.name], k: 0, down };
    }

    function update(dt, t, env) {
      const state = env.estelita;
      const [tx, ty] = target(state, t, env);
      const dx = tx - dog.x;
      const dy = ty - dog.y;
      const dist = Math.hypot(dx, dy);

      if (state === "trotting" && dist < 4 && dog.speed < 5) {
        if (!dog.waitUntil) dog.waitUntil = t + 1800 + Math.random() * 2500;
        if (t > dog.waitUntil) {
          dog.trotEnd = 1 - dog.trotEnd;
          dog.waitUntil = 0;
        }
      }

      // Sleeping: sit, lie down, curl up. Waking up runs it backwards.
      const atBed = Math.hypot(dog.x - HOME.sleeping[0], dog.y - HOME.sleeping[1]) < 4;
      const settled = dog.still.k >= 1;
      if (state === "sleeping" && atBed && dog.speed < 3) {
        dog.sleepTimer += dt;
        if (dog.still.name !== "sit" && dog.still.name !== "down") setStill("sit");
        else if (dog.still.name === "sit" && settled && dog.sleepTimer > 1.4) setStill("down");
        else if (dog.still.name === "down" && settled && dog.sleepTimer > 3.4) dog.sleep = Math.min(1, dog.sleep + dt / 0.9);
      } else {
        dog.sleepTimer = 0;
        dog.sleep = Math.max(0, dog.sleep - dt / 1.0);
      }

      // Get up before walking anywhere.
      const wantsToMove = dist > 3;
      const fast = state === "chasing_foam" || dist > 320;
      if (wantsToMove && dog.sleep === 0) setStill("stand");
      const canMove = wantsToMove && dog.sleep === 0 && dog.still.name === "stand" && dog.still.k > 0.85;

      if (!wantsToMove && dog.speed < 3 && dog.sleep === 0 && state !== "sleeping") {
        setStill(state === "sitting" ? "sit" : state === "watching_sea" || state === "chasing_foam" ? "alert" : "stand");
      }

      // Speed with acceleration and a smooth stop.
      const kind = fast ? "run" : "trot";
      const top = fast ? RUN_SPEED : TROT_SPEED;
      const desired = canMove ? Math.min(top, Math.sqrt(2 * DECEL[kind] * Math.max(0, dist - 2))) : 0;
      const dv = desired - dog.speed;
      dog.speed += Math.max(-DECEL[kind] * dt, Math.min(ACCEL[kind] * dt, dv));
      if (dog.speed < 0.5 && desired === 0) dog.speed = 0;

      // Turning around: the body narrows through a three-quarter view instead of flipping.
      if (canMove && Math.abs(dx) > 8) dog.dir = dx > 0 ? 1 : -1;
      if (!canMove && dog.speed === 0 && (state === "watching_sea" || state === "chasing_foam")) dog.dir = 1;
      const turnStep = (2 / TURN_SECONDS) * dt;
      dog.face += Math.max(-turnStep, Math.min(turnStep, dog.dir - dog.face));
      const turning = Math.abs(dog.face) < 0.9;

      const s = scaleAt(dog.y);
      const step = Math.min(dist, dog.speed * dt * (turning ? 0.35 : 1));
      if (dist > 0.001) {
        dog.x += (dx / dist) * step;
        dog.y += (dy / dist) * step;
      }

      // Gait cycle tied to the ground covered, so planted paws do not slide.
      const local = step / s;
      dog.run = clamp01((dog.speed - 120) / 80);
      const trotStride = 16 + 0.18 * Math.min(dog.speed / s, 70);
      const runStride = 46;
      const stride = lerp(trotStride, runStride, dog.run);
      const duty = lerp(0.55, 0.38, dog.run);
      dog.phase = advance(dog.phase, local, stride, duty);
      const moving = clamp01(dog.speed / 25);

      // Still pose, changed in stages.
      dog.still.k = Math.min(1, dog.still.k + dt / (dog.still.name === "stand" || dog.still.name === "alert" ? 0.7 : 1.0));
      const goal = STILL[dog.still.name];
      dog.stillPose = dog.still.k >= 1 ? goal : stagedPose(dog.still.from, goal, dog.still.k, dog.still.down);

      let pose = dog.stillPose;
      if (moving > 0) {
        const gaitPose = dog.run > 0 ? mixPose(trot(dog.phase, trotStride), gallop(dog.phase, runStride), dog.run) : trot(dog.phase, trotStride);
        pose = mixPose(pose, gaitPose, ease(moving));
      }

      // Idle life: weight shifts, glances, sniffing the sand.
      const idle = 1 - moving;
      if (t > dog.nextIdle && idle > 0.9) {
        const r = Math.random();
        if (dog.still.name === "stand" && r < 0.35) dog.sniffUntil = t + 2200 + Math.random() * 1500;
        else {
          dog.look = (Math.random() - 0.5) * (dog.still.name === "alert" ? 0.3 : 0.55);
          dog.lookUntil = t + 1400 + Math.random() * 2200;
        }
        dog.nextIdle = t + 3500 + Math.random() * 4500;
      }
      const sniffing = t < dog.sniffUntil && idle > 0.9 && dog.still.name === "stand";
      const glance = t < dog.lookUntil ? dog.look : 0;
      if (idle > 0) {
        pose = { ...pose, hip: [pose.hip[0] + 1.4 * Math.sin(t / 2700) * idle, pose.hip[1] + 0.6 * Math.sin(t / 1900) * idle] };
      }

      // Shake the water off after leaving the sea.
      const nearWater = state === "chasing_foam" && dog.y < FM.beach.shoreline(t, env.waves, dog.x) + 45;
      dog.wet = clamp01(dog.wet + (nearWater ? dt * 0.4 : -dt / 300));
      if (!nearWater && dog.wet > 0.55 && dog.speed < 5 && dog.shake <= 0 && state !== "chasing_foam") {
        dog.shake = 1.1;
        dog.wet -= 0.35;
      }
      if (dog.shake > 0) {
        dog.shake -= dt;
        const k = Math.sin(dog.shake * 38) * Math.min(1, dog.shake * 2);
        pose = { ...pose, tilt: pose.tilt + 0.05 * k, hip: [pose.hip[0] + 2 * k, pose.hip[1]] };
        if (dog.drops.length < 24 && Math.random() < 0.7) {
          dog.drops.push({ x: dog.x + (Math.random() - 0.5) * 70, y: dog.y - 70 - Math.random() * 40, vx: (Math.random() - 0.5) * 160, vy: -60 - Math.random() * 80, life: 1 });
        }
      }
      for (const d of dog.drops) {
        d.vy += 380 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.life -= dt * 1.4;
      }
      if (dog.drops.length && dog.drops[0].life <= 0) dog.drops = dog.drops.filter((d) => d.life > 0);

      dog.pose = pose;

      // Secondary motion on springs.
      const beat = (t / 1000) * (env.bpm / 60) * Math.PI;
      dog.exertion = clamp01(dog.exertion + (dog.speed / RUN_SPEED) * dt * 0.35 - dt * 0.03);
      const bob = moving * Math.cos(dog.phase * Math.PI * 4);
      look.tail = spring(dog.tail, pose.tail, dt, 40, 7);
      look.wag = Math.sin(beat) * pose.wag * (1 - 0.6 * dog.run);
      look.neck = spring(dog.neckOff, sniffing ? 1.15 : glance * 0.3, dt, 18, 7);
      look.head = spring(dog.headOff, sniffing ? 0.75 + 0.05 * Math.sin(t / 90) : glance, dt, 22, 8);

      if (t > dog.twitchAt) {
        (Math.random() < 0.5 ? dog.earNear : dog.earFar).v -= 9;
        dog.twitchAt = t + 1800 + Math.random() * 4200;
      }
      look.earNear = spring(dog.earNear, pose.ears + 0.06 * bob, dt, 70, 9);
      look.earFar = spring(dog.earFar, pose.ears + 0.06 * bob, dt, 70, 9);

      const breathRate = 0.35 + 2.4 * dog.exertion + 0.6 * moving;
      look.breath = 1 + (0.012 + 0.012 * dog.exertion) * Math.sin(t * 0.001 * breathRate * Math.PI * 2);
      look.pant = Math.max(0, Math.sin(t * 0.001 * breathRate * Math.PI * 2));
      look.tongue = sniffing ? 0 : pose.tongue * (0.75 + 0.45 * dog.exertion);
      look.jaw = sniffing ? 0 : 1.2 + 1.2 * look.pant * (0.3 + dog.exertion);

      if (t > dog.blinkAt) {
        dog.lastBlink = t;
        dog.blinkAt = t + 2600 + Math.random() * 4200;
      }
      look.eyesClosed = t - dog.lastBlink < 130;
    }

    function draw(ctx, t, env) {
      const colors = colorsFor(env.light, dog.wet);
      const s = scaleAt(dog.y);
      // Turning around: a quick three-quarter squash, never thinner than 55% so she stays a dog.
      const sx = Math.sign(dog.face || 1) * (0.55 + 0.45 * ease(Math.abs(dog.face)));
      ctx.save();
      ctx.translate(dog.x, dog.y);
      ctx.scale(s * sx, s);
      ctx.lineJoin = "round";
      if (dog.sleep < 1) {
        ctx.globalAlpha = 1 - dog.sleep;
        drawStanding(ctx, dog.pose, look, t, colors);
      }
      if (dog.sleep > 0) {
        ctx.globalAlpha = dog.sleep;
        drawSleeping(ctx, t, colors);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      if (dog.drops.length) drawDrops(ctx, dog.drops, colors);
      if (dog.sleep > 0) drawSnore(ctx, t, dog.x + dog.dir * 56 * s, dog.y - 48 * s, dog.dir, dog.sleep, colors);
    }

    return { update, draw, get position() { return [dog.x, dog.y]; } };
  }

  // A touch of depth: smaller near the water, bigger near the camera.
  function scaleAt(y) {
    return 1.3 + (y - 600) * 0.0028;
  }

  FM.estelita = { create, gait: { paw, advance, trot, gallop } };
})(typeof self !== "undefined" ? self : this);
