// Estelita, drawn from the character sheet in docs/SPEC.md: black sighthound, big upright ears with a dark
// pink inside, narrow white chest stripe with a small cross, white toes on all four paws, grey muzzle,
// honey eyes, tongue out, tail wagging to the BPM.
//
// Coordinates are the dog's own: facing +x, ground at y = 0, hip at (-40, -80) when standing.
// Legs are solved with two-bone inverse kinematics from foot targets, so every pose is just a set of numbers
// and poses blend smoothly into each other.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const COAT = "#141414";
  const COAT_FAR = "#0b0b0b";
  const COAT_LIGHT = "#222222";
  const SHOULDER = [72, -2]; // from the hip, in the body frame
  const FRONT = [40, 44]; // shoulder→elbow, elbow→paw
  const HIND = [36, 34]; // hip→stifle, stifle→hock
  const HEAD_SCALE = 1.3;

  // Where each still state lives on the beach.
  const HOME = { sitting: [700, 576], watching_sea: [790, 566], sleeping: [178, 556] };
  const TROT_ENDS = [390, 1000];

  // ---- poses -------------------------------------------------------------------------------------------

  const STAND = {
    hip: [-40, -80], tilt: 0,
    fl: [34, 0], fr: [24, 0], hl: [-44, 0], hr: [-34, 0], hockL: [-5, -22], hockR: [-5, -22],
    neck: -1.05, head: -0.12, ears: 1, tail: 0.35, wag: 0.35, tongue: 1, breath: 2.8,
  };
  const ALERT = { ...STAND, neck: -1.28, head: -0.4, ears: 1.08, tail: 0.28, wag: 0.16 };
  const SIT = {
    hip: [-34, -28], tilt: -0.55,
    fl: [44, 0], fr: [36, 0], hl: [0, 0], hr: [6, 0], hockL: [-26, -4], hockR: [-26, -4],
    neck: -0.5, head: -0.06, ears: 1, tail: 2.05, wag: 0.22, tongue: 1, breath: 3.2,
  };

  function foot(base, p, stride, lift) {
    return [base + (stride / 2) * Math.cos(p), -lift * Math.max(0, -Math.sin(p))];
  }

  function trot(phase) {
    const hock = (p) => [-5 - 7 * Math.max(0, -Math.sin(p)), -22];
    return {
      ...STAND,
      hip: [-40, -80 - 1.6 * Math.abs(Math.sin(2 * phase))],
      fl: foot(30, phase, 26, 11), fr: foot(24, phase + Math.PI, 26, 11),
      hl: foot(-42, phase + Math.PI, 26, 10), hr: foot(-36, phase, 26, 10),
      hockL: hock(phase + Math.PI), hockR: hock(phase),
      neck: -0.95, head: -0.02, tail: 0.55, wag: 0.25, breath: 1.4,
    };
  }

  function gallop(phase) {
    const hock = (p) => [-6 - 10 * Math.max(0, -Math.sin(p)), -21];
    return {
      ...STAND,
      hip: [-42, -79 - 4 * Math.sin(phase + Math.PI / 2)], tilt: 0.07 * Math.sin(phase),
      fl: foot(38, phase, 66, 20), fr: foot(32, phase + 0.45, 66, 20),
      hl: foot(-46, phase + Math.PI, 62, 18), hr: foot(-40, phase + Math.PI + 0.45, 62, 18),
      hockL: hock(phase + Math.PI), hockR: hock(phase + Math.PI + 0.45),
      neck: -0.72, head: 0.06, ears: 0.72, tail: 0.15, wag: 0.1, tongue: 1.4, breath: 0.8,
    };
  }

  function mixPose(a, b, k) {
    const out = {};
    for (const key of Object.keys(b)) {
      const va = a[key];
      const vb = b[key];
      out[key] = Array.isArray(vb) ? vb.map((v, i) => va[i] + (v - va[i]) * k) : va + (vb - va) * k;
    }
    return out;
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

  function smoothClosed(ctx, pts) {
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n = pts.length;
    let m = mid(pts[n - 1], pts[0]);
    ctx.beginPath();
    ctx.moveTo(m[0], m[1]);
    for (let i = 0; i < n; i++) {
      m = mid(pts[i], pts[(i + 1) % n]);
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
    }
    ctx.closePath();
  }

  function toes(ctx, at, colors) {
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(at[0] + 3, at[1] - 2.4, 6.4, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(at[0] + 2, at[1] - 4.6);
    ctx.lineTo(at[0] + 2, at[1] - 0.6);
    ctx.moveTo(at[0] + 5.5, at[1] - 4.4);
    ctx.lineTo(at[0] + 5.5, at[1] - 0.8);
    ctx.stroke();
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
      sheen: `rgba(255,255,255,${(0.1 + 0.22 * wet) * (0.4 + 0.6 * light)})`,
      coat: wet > 0.3 ? "#0c0c0c" : COAT,
    };
  }

  // Head frame: origin at the end of the neck, +x along the snout.
  function drawHead(ctx, pose, colors, t, asleep) {
    const pant = asleep ? 0 : Math.max(0, Math.sin(t / 170)) * 1.8 * pose.tongue;

    // Far ear, behind everything.
    drawEar(ctx, [-13, 2], pose.ears, COAT_FAR, null, 0.9);

    if (pose.tongue > 0.05 && !asleep) {
      ctx.fillStyle = colors.pink;
      ctx.beginPath();
      ctx.moveTo(19, 6);
      ctx.quadraticCurveTo(28, 9, 28, 13 + 5 * pose.tongue + pant);
      ctx.quadraticCurveTo(24, 20 + 4 * pose.tongue + pant, 20, 14 + 3 * pose.tongue);
      ctx.quadraticCurveTo(18, 10, 19, 6);
      ctx.fill();
      ctx.strokeStyle = "rgba(120,30,45,0.45)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(23, 9);
      ctx.lineTo(24.5, 15 + 3 * pose.tongue + pant);
      ctx.stroke();
    }

    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.ellipse(2, -3, 15, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4, -12);
    ctx.quadraticCurveTo(26, -8, 43, -1.5);
    ctx.quadraticCurveTo(45, 2.5, 41, 5);
    ctx.quadraticCurveTo(30, 7, 22, 6.5); // open mouth line
    ctx.quadraticCurveTo(14, 11, 4, 9);
    ctx.closePath();
    ctx.fill();

    // Grey hairs at the tip of the muzzle and on the chin.
    ctx.fillStyle = colors.grey;
    ctx.beginPath();
    ctx.ellipse(34, 0.5, 9, 4.6, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(20, 8.2, 6, 2.2, 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#050505";
    ctx.beginPath();
    ctx.arc(42.5, 0.8, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    ctx.beginPath();
    ctx.arc(43.4, -0.4, 0.9, 0, Math.PI * 2);
    ctx.fill();

    if (asleep) {
      ctx.strokeStyle = colors.honey;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(12, -5, 2.6, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else {
      ctx.fillStyle = colors.honey;
      ctx.beginPath();
      ctx.arc(12, -5, 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1b0f04";
      ctx.beginPath();
      ctx.arc(12.6, -5, 1.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(13.2, -5.8, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }

    drawEar(ctx, [0, 0], pose.ears, colors.coat, colors.earPink, 1);
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(4, -11, 9, 2, -0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Big, upright, pointed ear. "ears" < 1 folds it back (running, sleeping).
  function drawEar(ctx, offset, ears, coat, inner, size) {
    ctx.save();
    ctx.translate(offset[0] - 2, offset[1] - 9);
    ctx.rotate(-0.12 - (1 - ears) * 1.0);
    ctx.scale(size, size * Math.min(1.1, 0.55 + 0.45 * ears));
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.moveTo(-7, 4);
    ctx.quadraticCurveTo(-9, -18, -2, -40);
    ctx.quadraticCurveTo(8, -20, 10, 2);
    ctx.closePath();
    ctx.fill();
    if (inner) {
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(-3, 0);
      ctx.quadraticCurveTo(-5, -16, -1.5, -33);
      ctx.quadraticCurveTo(5, -16, 6, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // White chest stripe with its small cross, in the body frame.
  function drawStripe(ctx, colors) {
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(91, 10, 4.2, 17, -0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(88, 5, 6.5, 1.8, -0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTail(ctx, pose, wag, coat) {
    const base = [-17, -8];
    const dir = (len, a) => [-Math.sin(a) * len, Math.cos(a) * len];
    const ctrl = add(base, dir(30, pose.tail * 0.75 + wag * 0.4));
    const tip = add(ctrl, dir(32, pose.tail + wag));
    const hook = add(tip, [-4, -5]);
    ctx.strokeStyle = coat;
    ctx.lineCap = "round";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(base[0], base[1]);
    ctx.quadraticCurveTo(ctrl[0], ctrl[1], tip[0], tip[1]);
    ctx.quadraticCurveTo(tip[0] - 2, tip[1] - 1, hook[0], hook[1]);
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(base[0], base[1]);
    const half = [(base[0] + ctrl[0]) / 2, (base[1] + ctrl[1]) / 2];
    ctx.lineTo(half[0], half[1]);
    ctx.stroke();
  }

  const BODY = [
    [66, -22], [40, -20], [14, -20], [-8, -16], [-18, -6], [-17, 6], [-6, 12],
    [14, 8], [30, 14], [48, 26], [66, 32], [82, 26], [90, 8], [86, -10],
  ];

  function drawStanding(ctx, pose, t, bpm, colors) {
    const beat = (t / 1000) * (bpm / 60) * Math.PI;
    const wag = Math.sin(beat) * pose.wag;
    const breath = 1 + 0.018 * Math.sin((t / 1000 / pose.breath) * Math.PI * 2);
    const hip = pose.hip;
    const toWorld = (p) => add(hip, rot(p, pose.tilt));
    const shoulder = toWorld(SHOULDER);

    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(-4, 0, 66, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    const limbs = (near) => {
      const color = near ? colors.coat : COAT_FAR;
      ctx.fillStyle = color;
      const fTarget = near ? pose.fl : pose.fr;
      const [elbow, paw] = solve(shoulder, fTarget, FRONT[0], FRONT[1], 1);
      bone(ctx, shoulder, elbow, 7.5, 4.6);
      ctx.fillStyle = color;
      bone(ctx, elbow, paw, 4.6, 3.6);
      toes(ctx, paw, colors);

      const hPaw = near ? pose.hl : pose.hr;
      const hock = add(hPaw, near ? pose.hockL : pose.hockR);
      const [stifle, hockEnd] = solve(hip, hock, HIND[0], HIND[1], -1);
      ctx.fillStyle = color;
      bone(ctx, hip, stifle, 12, 6.5);
      ctx.fillStyle = color;
      bone(ctx, stifle, hockEnd, 5.5, 4);
      ctx.fillStyle = color;
      bone(ctx, hockEnd, hPaw, 4, 3.4);
      toes(ctx, hPaw, colors);
    };

    limbs(false);

    ctx.save();
    ctx.translate(hip[0], hip[1]);
    ctx.rotate(pose.tilt);
    drawTail(ctx, pose, wag, colors.coat);

    ctx.save();
    ctx.translate(36, 6);
    ctx.scale(1, breath);
    ctx.translate(-36, -6);
    ctx.fillStyle = colors.coat;
    smoothClosed(ctx, BODY);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(30, -17, 30, 2.6, -0.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Neck up to the head.
    const n = pose.neck;
    const end = add([82, -16], [24 * Math.cos(n), 24 * Math.sin(n)]);
    const perp = [Math.sin(n), -Math.cos(n)];
    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.moveTo(62, -22);
    ctx.quadraticCurveTo(end[0] + perp[0] * 14, end[1] + perp[1] * 14 + 8, end[0] + perp[0] * 10, end[1] + perp[1] * 10);
    ctx.lineTo(end[0] - perp[0] * 9, end[1] - perp[1] * 9);
    ctx.quadraticCurveTo(92, -12, 90, 2);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(end[0], end[1]);
    ctx.rotate(pose.head - pose.tilt);
    ctx.scale(HEAD_SCALE, HEAD_SCALE);
    drawHead(ctx, pose, colors, t, false);
    ctx.restore();
    ctx.restore();

    limbs(true);

    // Muscles over the near legs, then the chest stripe on top.
    ctx.save();
    ctx.translate(hip[0], hip[1]);
    ctx.rotate(pose.tilt);
    ctx.fillStyle = COAT_LIGHT;
    ctx.beginPath();
    ctx.ellipse(-2, 2, 19, 15, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(72, 6, 11, 15, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(-4, -6, 12, 2, 0.3, 0, Math.PI * 2);
    ctx.fill();
    smoothClosed(ctx, BODY);
    ctx.clip();
    drawStripe(ctx, colors);
    ctx.restore();
  }

  // Curled up on the dune, head on the front paws.
  function drawSleeping(ctx, t, colors) {
    const breath = 1 + 0.035 * Math.sin((t / 1000 / 4.5) * Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 76, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = colors.coat;
    bone(ctx, [30, -12], [66, -4], 6, 4);
    toes(ctx, [66, -1], colors);

    ctx.save();
    ctx.translate(-6, -2);
    ctx.scale(1, breath);
    ctx.fillStyle = colors.coat;
    ctx.beginPath();
    ctx.ellipse(-2, -22, 60, 23, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COAT_LIGHT;
    ctx.beginPath();
    ctx.ellipse(-30, -24, 26, 18, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors.sheen;
    ctx.beginPath();
    ctx.ellipse(-6, -42, 34, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    toes(ctx, [-6, -1], colors);

    ctx.strokeStyle = colors.coat;
    ctx.lineCap = "round";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-60, -14);
    ctx.quadraticCurveTo(-58, 4, -20, 2);
    ctx.quadraticCurveTo(10, 1, 24, -4);
    ctx.stroke();

    ctx.fillStyle = colors.coat;
    bone(ctx, [26, -10], [60, -2], 5.5, 3.8);
    toes(ctx, [60, 1], colors);
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    ctx.ellipse(40, -18, 2.2, 7, 0.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(46, -22);
    ctx.rotate(0.2);
    drawHead(ctx, { ears: 0.4, tongue: 0 }, colors, t, true);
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

  // ---- behaviour ---------------------------------------------------------------------------------------

  function create() {
    const dog = {
      x: HOME.watching_sea[0], y: HOME.watching_sea[1], dir: 1,
      phase: 0, gait: null, pose: { ...STAND }, from: { ...STAND }, poseName: "stand", blend: 1,
      wet: 0, sleep: 0, trotEnd: 1, waitUntil: 0,
    };

    function target(state, t, env) {
      const beach = FM.beach;
      if (HOME[state]) return HOME[state];
      if (state === "trotting") return [TROT_ENDS[dog.trotEnd], 572];
      // chasing_foam: toward the foam while the water pulls back, back up the beach when it comes in.
      const x = 730 + 170 * Math.sin(t / 7000);
      const foam = beach.shoreline(t, env.waves, x);
      return [x, beach.receding(t, env.waves) ? foam + 22 : foam + 105];
    }

    function update(dt, t, env) {
      const state = env.estelita;

      // Wake up before walking away from the dune.
      const wantsSleep = state === "sleeping";
      const atHome = Math.hypot(dog.x - HOME.sleeping[0], dog.y - HOME.sleeping[1]) < 4;
      dog.sleep = Math.max(0, Math.min(1, dog.sleep + (wantsSleep && atHome ? dt / 1.6 : -dt / 1.2)));

      let [tx, ty] = target(state, t, env);
      let dx = tx - dog.x;
      let dy = ty - dog.y;
      let dist = Math.hypot(dx, dy);

      if (state === "trotting" && dist < 4) {
        if (!dog.waitUntil) dog.waitUntil = t + 1500 + Math.random() * 2000;
        if (t > dog.waitUntil) {
          dog.trotEnd = 1 - dog.trotEnd;
          dog.waitUntil = 0;
        }
      }

      let gait = null;
      if (dist > 3 && dog.sleep === 0) {
        const fast = state === "chasing_foam" || dist > 320;
        const speed = fast ? 235 : 78;
        const step = Math.min(dist, speed * dt);
        dog.x += (dx / dist) * step;
        dog.y += (dy / dist) * step;
        if (Math.abs(dx) > 2) dog.dir = dx > 0 ? 1 : -1;
        gait = fast ? "gallop" : "trot";
        dog.phase += (step / scaleAt(dog.y) / (fast ? 66 : 26)) * Math.PI;
      } else if (state === "watching_sea" || state === "chasing_foam") {
        dog.dir = 1;
      }

      const name = gait || (state === "sitting" || state === "sleeping" ? "sit" : state === "watching_sea" || state === "chasing_foam" ? "alert" : "stand");
      if (name !== dog.poseName) {
        dog.from = dog.pose;
        dog.poseName = name;
        dog.blend = 0;
      }
      dog.blend = Math.min(1, dog.blend + dt / 0.35);
      const goal = name === "trot" ? trot(dog.phase) : name === "gallop" ? gallop(dog.phase) : name === "sit" ? SIT : name === "alert" ? ALERT : STAND;
      dog.pose = mixPose(dog.from, goal, ease(dog.blend));

      const nearWater = state === "chasing_foam" && dog.y < FM.beach.shoreline(t, env.waves, dog.x) + 45;
      dog.wet = Math.max(0, Math.min(1, dog.wet + (nearWater ? dt * 0.4 : -dt / 300)));
    }

    function draw(ctx, t, env) {
      const colors = colorsFor(env.light, dog.wet);
      const s = scaleAt(dog.y);
      ctx.save();
      ctx.translate(dog.x, dog.y);
      ctx.scale(s * dog.dir, s);
      ctx.lineJoin = "round";
      if (dog.sleep < 1) {
        ctx.globalAlpha = 1 - dog.sleep;
        drawStanding(ctx, dog.pose, t, env.bpm, colors);
      }
      if (dog.sleep > 0) {
        ctx.globalAlpha = dog.sleep;
        drawSleeping(ctx, t, colors);
      }
      ctx.restore();
      if (dog.sleep > 0) drawSnore(ctx, t, dog.x + dog.dir * 60 * s, dog.y - 50 * s, dog.dir, dog.sleep, colors);
    }

    return { update, draw, get position() { return [dog.x, dog.y]; } };
  }

  // A touch of depth: smaller near the water, bigger near the camera.
  function scaleAt(y) {
    return 1.32 + (y - 600) * 0.0028;
  }
  function ease(k) {
    return k * k * (3 - 2 * k);
  }

  FM.estelita = { create };
})(typeof self !== "undefined" ? self : this);
