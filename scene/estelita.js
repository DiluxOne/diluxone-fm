// Estelita, drawn from the character sheet in docs/SPEC.md: black sighthound, big upright ears with a dark
// pink inside, narrow white chest stripe with a small cross, white toes on all four paws, grey muzzle,
// honey eyes, tongue out, tail that tells her mood (tailPose).
//
// She is a small 3D model projected onto the beach, so every view comes from the same body: profile,
// three-quarter front and rear, facing the camera or walking away toward the sea.
// - Local frame: f forward, l lateral (+ is her side facing the camera when she faces right), h up.
// - A heading turns the local frame on the ground; depth toward the camera shows as K screen pixels per unit.
// - The body is a chain of ellipsoids along a spine that bends when she turns (shoulders lead, hips follow).
// - Legs are two-bone IK chains in planes beside the spine; paws stay planted (the gait advances with the
//   ground covered). The head is its own small 3D model, so she can look at the camera and tilt it.
// - Everything moves on continuous curves and springs: no pose snaps, no cross-fades.
//
// Dev API (for the dev center; no UI here): FM.estelita.act(action) on the live Estelita, where action is one
// of FM.estelita.ACTIONS: "bark", "look_at_camera", "head_tilt", "shake", "sniff", "sit", "lie_down",
// "zoomies", "wander". Returns false for an unknown action.
(function (root) {
  const FM = (root.FM = root.FM || {});
  // What she does, for the dev center's activity feed (scene/activity.js).
  const report = (event) => FM.activity && FM.activity.emit(event);

  const COAT = "#141414";
  const COAT_WET = "#0b0b0b";
  const COAT_FAR = "#0a0a0a";
  const COAT_LIGHT = "#212121";
  const K = 0.32; // screen pixels per unit of depth toward the camera (ground foreshortening)
  const GREETED_MS = 2500; // how long she reacts to a greeting from the chat (#514)
  // The rain (#618): out in it her coat is soaked in about RAIN_WET_S; back in the shade wetter than SHAKE_FROM she
  // shakes 2 or 3 bursts of SHAKE_S, then lies down and dries in SHELTER_DRY_S at most.
  const RAIN_WET_S = 60;
  const SHAKE_FROM = 0.3;
  const SHAKE_S = 1.1;
  const SHAKE_GAP_MS = 350;
  const SHELTER_DRY_S = 240;
  const DROPS_MAX = 64; // the drops' pool: never more at once
  const DROP_MIN = 1.1; // a shaken-off drop's radius, at least: over 2 px wide at 1280×720
  // Awake under the umbrella she does one of these small things every MOMENT_EVERY_MS, never one twice in a row,
  // never leaving the shade (#618): each lasts MOMENT_MS.
  const MOMENTS = ["nose_out", "watch_drops", "head_tilt", "sit_up_look_sea", "turn_over", "look_at_camera"];
  const MOMENT_EVERY_MS = [20000, 60000];
  const MOMENT_FIRST_MS = [6000, 16000]; // the first one after she has settled
  const MOMENT_MS = { nose_out: 3200, watch_drops: 4200, head_tilt: 2200, sit_up_look_sea: 6500, turn_over: 5000, look_at_camera: 3600 };
  const SHELTER_NEAR_M = 0.5; // with no umbrella drawn (tests), this close to her shelter spot she is under it
  const BUBBLES = [1280, 720]; // the frame's bottom-right corner, where the greeting bubbles show
  const SHOULDER = [66, -2]; // from the hip along the spine (s, height)
  const FRONT = [32, 46]; // shoulder→elbow, elbow→carpus
  const HIND = [34, 33]; // hip→stifle, stifle→hock
  const FRONT_PLANE = 8; // lateral offset of the front legs
  const HIND_PLANE = 9;
  const HEAD_SCALE = 1.25;
  const NECK_LENGTH = 20;

  // Body cross-sections along the spine: [s, center height, vertical radius, lateral radius], hip at s = 0.
  // Deep chest, tucked waist, sloping croup. The forechest in front of the front legs is shallow, as in her
  // photos (docs/estelita/): a sighthound's brisket, not a round bulge.
  const SECTION_KEYS = [
    [-16, 3, 10, 11], [-8, 4, 13.5, 13], [2, 7, 13, 12], [10, 8, 12, 10], [18, 7, 13, 10.5], [26, 4.5, 15.5, 11.5],
    [34, 1.5, 18.5, 13], [42, -1.5, 21.5, 14], [50, -3, 24, 15], [58, -3, 25.5, 15.5], [66, 0, 22, 15],
    [72, 2.5, 17.5, 14], [77, 4.5, 12, 12.5], [81, 6, 7, 10],
  ];
  // The cross-section at spine point s: [center height, vertical radius, lateral radius].
  function sectionAt(s) {
    let i = 0;
    while (i < SECTION_KEYS.length - 2 && SECTION_KEYS[i + 1][0] < s) i++;
    const a = SECTION_KEYS[i];
    const b = SECTION_KEYS[i + 1];
    const u = Math.max(0, Math.min(1, (s - a[0]) / (b[0] - a[0])));
    const k = u * u * (3 - 2 * u);
    return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
  }
  const SECTIONS = [];
  for (let s = -16; s <= 81; s += 3) SECTIONS.push([s, ...sectionAt(s)]);
  const CHEST_CAP = 3.5; // how far the front of the chest rounds forward past the last section

  // Speeds in units per second of her own frame (a unit is UNIT_M meters): a walk about 0.5 m/s, a slow trot
  // about 1.05 m/s, a lope about 2.8 m/s.
  const SPEED = { stroll: 70, trot: 150, run: 400 };
  const ACCEL = { stroll: 140, trot: 260, run: 900 };
  const DECEL = { stroll: 160, trot: 300, run: 800 };
  const TURN_RATE = { stroll: 2.6, trot: 2.3, run: 1.9 }; // rad/s while moving
  const PIVOT_RATE = 1.7; // rad/s turning on the spot
  // Her steps while she turns on the spot (#707): each paw stays where it stands on the sand, and one diagonal pair
  // at a time lifts and swings to where it will stand for the way she faces as it lands, a little ahead of the turn.
  const PIVOT_SPEED = 4; // units/s: slower than this she turns on the spot, with no walk to carry her paws
  const PLANT_SPEED = 16; // units/s: and up to this, creeping or coming to a stop, her paws go step by step too (#703)
  const PIVOT_SWING_S = 0.16; // seconds a pair is in the air
  const PIVOT_DOWN_S = 0.11; // seconds with her four paws on the sand before the other pair goes: steps, not a shuffle
  const PIVOT_LEAD_S = 0.16; // how far ahead of the turn a pair lands, so it stands about as long ahead as behind
  const PIVOT_OFF = [1, 6]; // units out of place from which a pair steps: as the turn ends, and in a full turn
  const PIVOT_LIFT = [3, 10]; // how high a step goes: the shortest one and the highest
  const PIVOT_FADE_S = 0.25; // from the planted paws into a walk or another pose
  const PIVOT_REACH = 45; // units: a paw further than this from its place (she was pushed away) is let go
  const PIVOT_TWIST = 0.62; // radians a body may turn over a paw on the sand: then it waits for it to step (#703)
  const DOG_PACE = 0.75; // the other dogs are quicker on their feet: their steps take this much of her time
  // Turning on the spot, for her, the other dogs and the people (#703): from START_TURN (35°) off their way they turn
  // to it before they walk; once facing someone, or something, they stay until it is over TURN_KEEP (20°) off.
  const START_TURN = 0.61;
  const TURN_KEEP = 0.35;
  const TURN_DONE = 0.03;
  const FACED = 0.12; // and for her: this close, she faces it
  const TOE_AHEAD = 3; // the white toes, ahead of the end of the leg
  const PAW_UP = 0.3; // units over the sand (2 mm) from which a paw is in the air

  const ACTIONS = ["bark", "look_at_camera", "head_tilt", "shake", "sniff", "sit", "lie_down", "zoomies", "wander"];
  let live = null; // the Estelita on screen, for FM.estelita.act()

  // Spots that matter on the beach (screen px). She never stops under the overlay cards.
  const BED = [178, 556];
  const NO_STOP = [
    [0, 572, 476, 720], // lower-third, bottom left
    [900, 582, 1280, 720], // greetings, bottom right
  ];

  // ---- poses (f forward from her center, h up) ---------------------------------------------------------

  const STAND = {
    hip: [-34, 84], tilt: 0, flex: 0,
    fl: [33, 0], fr: [27, 0], pastL: [-2, 12], pastR: [-2, 12],
    hl: [-40, 0], hr: [-34, 0], hockL: [-6, 26], hockR: [-6, 26],
    neck: 0.78, pitch: 0.14, ears: 1, tail: 0.42, wrap: 0, wag: 0.3, tongue: 1,
  };
  const ALERT = { ...STAND, neck: 1.05, pitch: 0.24, ears: 1.08, tail: 0.25, wag: 0.14, tongue: 0.8 };
  // Sighthound sit: hindquarters tucked under her, hocks flat, paws just ahead of the hips, back sloping,
  // chest up, front legs straight; the tail goes down and curls forward along her side.
  const SIT = {
    ...STAND,
    hip: [-27, 29], tilt: 0.95,
    fl: [15, 0], fr: [10, 0],
    hl: [-4, 0], hr: [1, 0], hockL: [-25, 3], hockR: [-25, 3],
    neck: 1.22, pitch: 0.02, tail: 0.25, wrap: 1, wag: 0.12,
  };
  const DOWN = {
    ...STAND,
    hip: [-32, 30], tilt: 0.02,
    fl: [70, 0], fr: [62, 0], pastL: [-12, 2], pastR: [-12, 2],
    hl: [-6, 0], hr: [0, 0], hockL: [-26, 3], hockR: [-26, 3],
    neck: 0.75, pitch: -0.02, ears: 0.9, tail: 0.6, wrap: 1, wag: 0.08, tongue: 0.6,
  };
  // Asleep: head down on the front paws, ears relaxed back, tail around her.
  const REST = { ...DOWN, neck: -1.05, pitch: -0.1, ears: 0.35, tail: 0.5, wrap: 1, wag: 0, tongue: 0 };
  // Play bow: front down on the elbows, hindquarters up, tail high and wagging.
  const BOW = {
    ...STAND,
    hip: [-34, 82], tilt: -0.42,
    fl: [62, 0], fr: [55, 0], pastL: [-13, 2], pastR: [-13, 2],
    neck: 0.25, pitch: 0.2, ears: 1.05, tail: -0.4, wag: 0.6, tongue: 1.2,
  };
  const STILL = { stand: STAND, alert: ALERT, sit: SIT, down: DOWN, rest: REST, bow: BOW };
  // How far down the neck and the head can go to bite the foam (radians).
  const NECK_REACH = 1.9;
  const PITCH_REACH = 1.1;
  const BITE_REACH_M = 0.45; // how far ahead of her paws the foam can be for her to bite it
  const BITE_READY_M = 0.8; // the incoming foam this close: she turns to it and gets down, ready to bite
  const AT_WATER_M = 0.6; // her nose this close to the foam line: she is at the water (#398)
  // A bite at the foam is a short burst of snaps, never a hold (#398).
  const SNAP_MS = 440; // one snap: the head lunges down to the foam and straight back up
  const SNAP_DOWN = 0.18; // seconds to get down to the foam
  const SNAP_HOLD = 0.06; // seconds with the jaws on it
  const SNAP_LEAD = 0.1; // seconds the head starts down before the jaws snap
  const SNAP_RATE = 5.4; // radians a second the neck moves in a snap (fast, and still smooth from frame to frame)
  const BITE_FACING = 0.3; // radians off the water's facing she can already snap from
  const BITE_START_MS = 600; // the foam in reach this long with no snap started: she runs on instead
  const BITE_WAIT_MS = 2500; // waiting for the incoming foam to come into reach, at most
  const BITE_FOLLOW_MS = 200; // the follow-through after the burst, before she runs on
  const NO_SNIFF_M = 1; // she never sniffs with her nose this close to the foam line: it would look like drinking
  const SNIFF_NOSE_M = 0.45; // her nose sniffing the sand: this far ahead of her paws
  const SNIFF_BACK_M = 2.2; // a sniff asked at the water: how far up from the foam she goes to do it
  const SNIFF_STEP_MS = 11000; // and how long those steps may take at most
  const SNIFF_CLEAR_M = 0.6; // past NO_SNIFF_M by this much she is clear enough of the swash to stop and sniff
  const SNIFF_ROW = 640; // a sniff asked at the water is done on the sand at least this far down the screen
  const SNIFF_OFF_PX = 16; // and never less than this many rows down the screen from where she was
  const SNIFF_MS = 3200; // how long a sniff asked by the chat lasts
  const BACK_OFF_M = 0.03; // the incoming water at her paws: she hops back up the beach

  // What makes a dog look like itself on this rig. Estelita is the default; other dogs on the beach
  // change coat, proportions, ears and tail (see FM.estelita.BREEDS).
  const ESTELITA = {
    coat: COAT, legs: 1, bulk: 1, snout: 1, ears: "up", earSize: 1, tail: "thin", tailWidth: 1,
    toes: true, stripe: true, muzzle: "grey", eyes: "#c98a3a", chest: null, withers: FM.space.SIZE.estelitaWithers,
  };

  // Real size: her withers (top of the shoulders, standing) are SIZE.estelitaWithers meters high.
  const WITHERS_UNITS = STAND.hip[1] + Math.max(...SECTIONS.filter((x) => x[0] >= 50 && x[0] <= 70).map((x) => x[1] + x[2]));
  const UNIT_M = FM.space.SIZE.estelitaWithers / WITHERS_UNITS;
  const FOOTPRINT = FM.space.FOOTPRINT.estelita; // meters
  const FOOTPRINT_LOW = FM.space.FOOTPRINT.estelitaLow; // sitting or lying down
  const LOW = { sit: 1, down: 2, rest: 2 };
  // Someone walking straight at her within YIELD_M (m) while she walks: she pauses YIELD_MS (#554).
  const YIELD_M = 2.5;
  const YIELD_MS = 700;

  // A paw during one gait cycle p in [0, 1): planted and sliding back at body speed while p < duty,
  // then lifted and swung forward. Returns [f, h, lift 0..1].
  function paw(base, p, stride, lift, duty) {
    const q = ((p % 1) + 1) % 1;
    if (q < duty) return [base + stride / 2 - (stride * q) / duty, 0, 0];
    const u = (q - duty) / (1 - duty);
    const swing = u * u * (3 - 2 * u);
    return [base - stride / 2 + stride * swing, lift * Math.sin(Math.PI * u), Math.sin(Math.PI * u)];
  }

  // Moves the gait cycle by the ground covered. During stance a paw slides back stride / duty per cycle,
  // so advancing by ground * duty / stride keeps it planted.
  function advance(phase, ground, stride, duty) {
    return (phase + (ground * duty) / stride) % 1;
  }

  // Trot: diagonal pairs (near front with far hind) move together.
  function trot(p, stride) {
    const fl = paw(30, p, stride, 13, 0.55);
    const hr = paw(-36, p, stride, 11, 0.55);
    const fr = paw(25, p + 0.5, stride, 13, 0.55);
    const hl = paw(-41, p + 0.5, stride, 11, 0.55);
    const bob = Math.cos(p * Math.PI * 4);
    return {
      ...STAND,
      hip: [-34, 84 - 1.6 * bob], tilt: -0.012 * Math.sin(p * Math.PI * 4),
      fl: [fl[0], fl[1]], fr: [fr[0], fr[1]], hl: [hl[0], hl[1]], hr: [hr[0], hr[1]],
      pastL: [-2 - 9 * fl[2], 12 - 4 * fl[2]], pastR: [-2 - 9 * fr[2], 12 - 4 * fr[2]],
      hockL: [-6 - 9 * hl[2], 26 - 3 * hl[2]], hockR: [-6 - 9 * hr[2], 26 - 3 * hr[2]],
      neck: 0.92 - 0.03 * bob, pitch: 0.04 + 0.03 * bob, ears: 0.95, tail: 0.6, wag: 0.2,
    };
  }

  // Rotary gallop (a playful lope at these speeds): hinds then fronts, the spine gathering and stretching.
  function gallop(p, stride) {
    const hl = paw(-42, p, stride, 18, 0.38);
    const hr = paw(-37, p + 0.08, stride, 18, 0.38);
    const fl = paw(31, p + 0.5, stride, 24, 0.38);
    const fr = paw(26, p + 0.58, stride, 24, 0.38);
    const cycle = p * Math.PI * 2;
    const flex = -Math.cos(cycle); // -1 gathered, +1 stretched
    return {
      ...STAND,
      hip: [-34 - 4 * flex, 81 + 5 * Math.sin(cycle)], tilt: -0.11 * Math.sin(cycle + 0.8), flex,
      fl: [fl[0], fl[1]], fr: [fr[0], fr[1]], hl: [hl[0], hl[1]], hr: [hr[0], hr[1]],
      pastL: [-2 - 13 * fl[2], 12 - 6 * fl[2]], pastR: [-2 - 13 * fr[2], 12 - 6 * fr[2]],
      hockL: [-6 - 15 * hl[2], 25 - 6 * hl[2]], hockR: [-6 - 15 * hr[2], 25 - 6 * hr[2]],
      neck: 0.68 + 0.14 * flex, pitch: -0.1 - 0.05 * flex, ears: 0.45, tail: 1.05, wag: 0.04, tongue: 1.5,
    };
  }

  // ---- math --------------------------------------------------------------------------------------------

  function lerp(a, b, k) {
    return a + (b - a) * k;
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function clamp01(k) {
    return clamp(k, 0, 1);
  }
  function ease(k) {
    return k * k * (3 - 2 * k);
  }
  function smoothstep(a, b, x) {
    return ease(clamp01((x - a) / (b - a)));
  }
  // Shortest signed angle from a to b.
  function angleTo(a, b) {
    return Math.atan2(Math.sin(b - a), Math.cos(b - a));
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
  const HIND_KEYS = { hip: 1, tilt: 1, hl: 1, hr: 1, hockL: 1, hockR: 1, tail: 1, wrap: 1 };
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

  // Straight toward the target at no more than `rate` per second (a snap: quick, but never a pop).
  function follow(s, target, dt, rate) {
    if (!(dt > 0)) return s.x; // a zero-length frame moves nothing (and never divides by zero)
    const step = clamp(target - s.x, -rate * dt, rate * dt);
    s.v = step / dt;
    s.x += step;
    return s.x;
  }

  // The tail by what the dog is doing. Pure: `state` is one of "playing" | "greeting" | "friend" (up, wagging
  // fast), "walking" | "trotting" (mid-height, slow wag), "alert" | "sniffing" (up and still), "resting" |
  // "sleeping" (low, relaxed); anything else counts as walking. `mood` (0..1) is how lively she is, `speed` the
  // ground speed in rig units/s. Returns { height, amp, hz, wag }: the height is tailPoints' angle from hanging
  // straight down (a higher number is more raised: about 3 carries it up over the croup), amp and hz are the
  // wag's target size and frequency, and wag = amp sin(2 pi hz t) for a fixed t.
  // A caller that animates it integrates its own phase (a phase of t x hz would jump whenever hz changes).
  const TAIL_UP = 3.0; // the tip above the croup over the whole wag, thin and plume tails alike (#438)
  const TAIL_MID = 0.4;
  const TAIL_LOW = 0.55;
  function tailPose(state, mood, t, speed) {
    const m = clamp01(mood || 0);
    const sp = Math.max(0, speed || 0);
    let height = TAIL_MID;
    let amp = 0.2;
    let hz = 1.1;
    switch (state) {
      case "playing":
      case "greeting":
      case "friend":
        height = TAIL_UP;
        amp = 0.5 + 0.2 * m;
        hz = 3.2 + 1.4 * m;
        break;
      case "alert":
      case "sniffing":
        height = state === "alert" ? 0.1 : 0.2;
        amp = 0;
        hz = 0;
        break;
      case "resting":
      case "sleeping":
        height = TAIL_LOW;
        amp = state === "resting" ? 0.05 * m : 0;
        hz = 0.5;
        break;
      case "trotting":
        hz = 1.4 + 0.5 * m + 0.4 * clamp01(sp / 240);
        amp = 0.24;
        break;
      default:
        hz = 1.0 + 0.4 * m;
        amp = 0.2;
    }
    return { height, amp, hz, wag: amp * Math.sin(2 * Math.PI * hz * ((t || 0) / 1000)) };
  }

  // Runs tailPose on a dog's own springs: height, size and frequency ease toward the target, the phase
  // advances by the frequency and the wag itself lags behind on a spring, so it never jumps. Sets v.tail, v.wag.
  function driveTail(st, v, dt, t, state, mood, speed, hold) {
    const target = tailPose(state, mood, t, speed);
    spring(st.tailAmp, target.amp, dt, 14, 6);
    spring(st.tailHz, target.hz, dt, 10, 6);
    st.tailPhase = (st.tailPhase + 2 * Math.PI * Math.max(0, st.tailHz.x) * dt) % (2 * Math.PI);
    v.tail = spring(st.tail, target.height, dt, 40, 9);
    v.wag = spring(st.wagS, Math.sin(st.tailPhase) * st.tailAmp.x, dt, 70, 12) * (1 - (hold || 0));
  }

  // Breathing and panting. The phase advances by the rate (a phase of t × rate would jump whenever the rate
  // changes, and the mouth would shiver), and the rate eases toward its target. A calm, slow pant: a breath
  // every few seconds at rest, about one and a half a second after a run. Returns the chest wave (-1..1) and
  // the pant (0..1), which opens and closes the mouth on an eased curve.
  function breathe(b, dt, exertion, moving, sleep) {
    const target = (0.3 + 1.0 * exertion + 0.25 * moving) * (1 - 0.5 * sleep);
    b.rate += (target - b.rate) * (1 - Math.exp(-dt * 0.8));
    b.phase = (b.phase + dt * b.rate) % 1;
    const a = b.phase * Math.PI * 2;
    return { wave: Math.sin(a), pant: 0.5 - 0.5 * Math.cos(a) };
  }

  // A fidget of a dog lying at rest (#611, a friend's rest in scene/friends.js): { kind, t0, dur } on the beach's
  // clock. Returns the offsets it puts on the pose at time t on a smooth envelope (no jump in or out), or null
  // outside it: ear (one ear's spring target), tail (its height: quick beats on the sand), paw (the near foreleg
  // reaching out, model units), roll (the head and the body leaning onto the side) and hip (the body lowering
  // with it). The looks (look_sea, look_other, look_owner) only turn the head, toward the angle the beach gives.
  function fidgetAt(f, t) {
    if (!f || !(f.dur > 0)) return null;
    const k = (t - f.t0) / f.dur;
    if (k < 0 || k > 1) return null;
    const e = Math.sin(Math.PI * k) ** 2;
    const out = { ear: 0, tail: 0, paw: 0, roll: 0, hip: 0 };
    if (f.kind === "ear_flick") out.ear = -0.65 * e;
    else if (f.kind === "tail_thump") out.tail = 0.45 * e * Math.sin(Math.PI * 3 * k) ** 2;
    else if (f.kind === "paw_stretch") out.paw = 18 * e;
    else if (f.kind === "roll_side") {
      out.roll = 0.5 * e;
      out.hip = 5 * e;
      out.paw = 6 * e;
    }
    return out;
  }

  // How open the jaw is for a pant: a little open always (tongue out), wider and deeper after a run.
  function pantJaw(pant, exertion) {
    return 1.3 + pant * (0.35 + 0.9 * exertion);
  }

  // Middle joint of a two-bone limb (h up). side = -1 bends the joint back (elbow), +1 forward (stifle).
  function solve(a, target, l1, l2, side) {
    const df = target[0] - a[0];
    const dh = target[1] - a[1];
    const d = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(Math.hypot(df, dh), l1 + l2 - 0.01));
    const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const angle = Math.atan2(dh, df) + side * Math.acos(clamp(cos, -1, 1));
    const joint = [a[0] + l1 * Math.cos(angle), a[1] + l1 * Math.sin(angle)];
    const reach = Math.atan2(target[1] - joint[1], target[0] - joint[0]);
    return [joint, [joint[0] + l2 * Math.cos(reach), joint[1] + l2 * Math.sin(reach)]];
  }

  // ---- steps of a turn on the spot ---------------------------------------------------------------------

  // How much is left to turn, standing, toward something `err` radians off: all of it in one go, then nothing while it
  // stays within TURN_KEEP, where the head and the neck follow it. `who.faced` keeps it; exact: always the very facing.
  function turnOnce(who, err, exact = false, done = TURN_DONE) {
    if (Math.abs(err) <= done) who.faced = true;
    else if (exact || Math.abs(err) > TURN_KEEP) who.faced = false;
    return who.faced ? 0 : err;
  }

  // How much the body bends into a turn (radians between shoulders and hips).
  function turnBend(omega) {
    return clamp(omega * 0.32, -0.5, 0.5);
  }

  // Each paw: its pose keys, whether it goes with the shoulders (+1) or the hips (-1), its side plane, the diagonal
  // pair it steps with and how its joint (pastern or hock) folds when lifted.
  const PAWS = [
    { key: "fl", joint: "pastL", end: 1, plane: FRONT_PLANE, pair: 0, fold: [-9, -4] },
    { key: "hr", joint: "hockR", end: -1, plane: -HIND_PLANE, pair: 0, fold: [-9, -3] },
    { key: "fr", joint: "pastR", end: 1, plane: -FRONT_PLANE, pair: 1, fold: [-9, -4] },
    { key: "hl", joint: "hockL", end: -1, plane: HIND_PLANE, pair: 1, fold: [-9, -3] },
  ];

  // Keeps a dog's paws planted while it turns on the spot (#707). step(dt, pose, still, o) is called every frame with
  // the pose to draw, the still pose it stands in and o: { free (on its feet, all but stopped), heading, omega, shoulder,
  // hip (the headings), dx, dz (how far it moved since the last frame, units on the ground) }. It gives the pose
  // back with the paws where they are; a paw is then [f, h, l], l sideways from its leg's plane.
  // feet() tells where each paw of that pose is (#703): { paw, at: [x, z] of its toes, units on the ground from the point
  // under the dog, down: on the sand, from the step or the gait that has it, never from how fast it moves }.
  // room(err) is how much further the body may turn now over the paws on the sand (radians), toward the sign of `err`.
  // pace: how long its steps take, as a share of hers.
  function createStepper(pace = 1) {
    const SWING_S = PIVOT_SWING_S * pace;
    const DOWN_S = PIVOT_DOWN_S * pace;
    const LEAD_S = PIVOT_LEAD_S * pace;
    // at: [x, z] of the toes on the ground from the point under the dog, h above it; off: the joint's offset from the
    // still pose; rest: what is left between the paw and the pose when a turn ends, fading.
    const paws = PAWS.map((p) => ({ ...p, at: null, h: 0, off: [0, 0], rest: null }));
    let on = false;
    let swing = null; // the pair in the air: { pair, k: 0..1, lift }
    let down = DOWN_S; // seconds since the last pair landed
    let fade = 1;
    let free = false; // on its feet, all but stopped, as of the last frame
    let facingNow = 0; // and the way it faced

    const place = (p, f, l, a) => [(f + TOE_AHEAD) * Math.cos(a) - l * Math.sin(a), (f + TOE_AHEAD) * Math.sin(a) + l * Math.cos(a)];

    function step(dt, pose, still, o) {
      const facing = (p) => (p.end > 0 ? o.shoulder : o.hip);
      // Where a paw stands for the way the dog will face in `ahead` seconds, and how far it is from there.
      const pace = dt > 0 ? Math.hypot(o.dx, o.dz) / dt : 0;
      const slow = pace > 0 ? Math.min(1, PLANT_SPEED / pace) / dt : 0; // pushed aside in one frame, they step there, no further
      const v = [o.dx * slow, o.dz * slow];
      const home = (p, ahead) => place(p, still[p.key][0], p.plane, o.heading + o.omega * ahead + p.end * 0.5 * turnBend(o.omega)).map((x, i) => x + v[i] * ahead);
      const away = (p, ahead) => {
        const to = home(p, ahead);
        return Math.hypot(p.at[0] - to[0], p.at[1] - to[1]);
      };
      const pairAway = (pair) => Math.max(...paws.filter((p) => p.pair === pair).map((p) => away(p, SWING_S + LEAD_S)));
      // The paw as the pose has it, and as it is now: [f, h, l, joint f, joint h] in the body's frame.
      const posed = (p) => [pose[p.key][0], pose[p.key][1], 0, pose[p.joint][0], pose[p.joint][1]];
      const held = (p) => {
        const c = Math.cos(facing(p));
        const s = Math.sin(facing(p));
        return [p.at[0] * c + p.at[1] * s - TOE_AHEAD, p.h, p.at[1] * c - p.at[0] * s - p.plane, still[p.joint][0] + p.off[0], still[p.joint][1] + p.off[1]];
      };

      const known = paws[0].at !== null;
      free = known && o.free;
      facingNow = o.heading;
      if (known) {
        for (const p of paws) p.at = [p.at[0] - o.dx, p.at[1] - o.dz];
      }
      const was = on;
      on = known && o.free && paws.every((p) => away(p, 0) < PIVOT_REACH);

      if (on) {
        down += dt;
        if (!swing && down > DOWN_S) {
          const far = [pairAway(0), pairAway(1)];
          const pair = far[1] > far[0] ? 1 : 0;
          if (far[pair] > lerp(PIVOT_OFF[0], PIVOT_OFF[1], clamp01(Math.max(Math.abs(o.omega) / 0.5, Math.hypot(v[0], v[1]) / 8)))) {
            swing = { pair, k: 0, lift: clamp(far[pair] * 0.5, PIVOT_LIFT[0], PIVOT_LIFT[1]) };
            for (const p of paws) p.from = [p.at[0], p.at[1], p.h];
          }
        }
        if (swing) swing.k = Math.min(1, swing.k + dt / SWING_S);
        for (const p of paws) {
          let up = 0;
          if (swing && p.pair === swing.pair) {
            const e = ease(swing.k);
            const to = home(p, (1 - swing.k) * SWING_S + LEAD_S);
            up = swing.k < 1 ? Math.sin(Math.PI * swing.k) : 0;
            p.at = [lerp(p.from[0], to[0], e), lerp(p.from[1], to[1], e)];
            p.h = p.from[2] * (1 - e) + swing.lift * up;
          } else p.h *= Math.exp(-dt * 20); // one caught in the air by the turn comes straight down
          const k = 1 - Math.exp(-dt * 30);
          const high = swing ? up * (swing.lift / PIVOT_LIFT[1]) : 0;
          p.off = [lerp(p.off[0], p.fold[0] * high, k), lerp(p.off[1], p.fold[1] * high, k)];
        }
        if (swing && swing.k >= 1) {
          swing = null;
          down = 0;
        }
      } else if (was) {
        // Off to walk, sit or lie down: what is left between the planted paws and the pose fades, with no jump.
        swing = null;
        fade = 0;
        for (const p of paws) {
          const base = posed(p);
          p.rest = held(p).map((x, i) => x - base[i]);
        }
      }
      if (!on) fade = Math.min(1, fade + dt / PIVOT_FADE_S);

      const out = on || fade < 1 ? { ...pose } : pose;
      for (const p of paws) {
        let now;
        if (on) now = held(p);
        else {
          now = posed(p);
          if (fade < 1) now = now.map((x, i) => x + p.rest[i] * (1 - ease(fade)));
          p.at = place(p, now[0], p.plane + now[2], facing(p));
          p.h = now[1];
          p.off = [now[3] - still[p.joint][0], now[4] - still[p.joint][1]];
        }
        if (out === pose) continue;
        out[p.key] = [now[0], now[1], now[2]];
        out[p.joint] = [now[3], now[4]];
      }
      return out;
    }

    const feet = () => paws.filter((p) => p.at).map((p) => ({ paw: p.key, at: [p.at[0], p.at[1]], down: p.h < PAW_UP && !(swing && swing.pair === p.pair) }));

    function room(err) {
      const side = Math.sign(err);
      if (!free) return Infinity;
      return Math.min(...paws.filter((p) => !(swing && swing.pair === p.pair)).map((p) => {
        const own = Math.atan2(p.plane, STAND[p.key][0] + TOE_AHEAD); // where it stands on the body
        return Math.max(0, PIVOT_TWIST + side * angleTo(facingNow + own, Math.atan2(p.at[1], p.at[0])));
      }));
    }

    return { step, feet, room };
  }

  // A stepper's paws as the beach reads them (#703): { id, X, Z, down }, in meters on the ground, for a dog at (x, y) on
  // screen with s pixels per unit of the stepper's.
  function pawsOnSand(stepper, id, x, y, s) {
    return stepper.feet().map(({ paw, at, down }) => ({ id: `${id}:${paw}`, ...FM.space.toGround(x + at[0] * s, y + at[1] * K * s), down }));
  }

  // ---- projection --------------------------------------------------------------------------------------

  // Local point (f, l, h) under a heading → [screen x, screen y, depth toward the camera], in her units.
  function project(f, l, h, heading) {
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    const z = f * s + l * c;
    return [f * c - l * s, -h + z * K, z];
  }

  // A full ellipse as its own subpath: many of them in one path fill as a clean union.
  function blob(ctx, x, y, rx, ry, rotation) {
    const r = rotation || 0;
    ctx.moveTo(x + rx * Math.cos(r), y + rx * Math.sin(r));
    ctx.ellipse(x, y, rx, ry, r, 0, Math.PI * 2);
  }

  // A tube seen from any side: rings of { top, bot, c, rx, ry, rot } along an axis. The outline through the
  // tops and bottoms gives a smooth silhouette in profile; ellipses across each ring add the width that shows
  // from the front, behind or three-quarters. Filled in two passes so opposite windings never cut holes.
  function tube(ctx, rings, caps) {
    const n = rings.length;
    ctx.beginPath();
    ctx.moveTo(rings[0].top[0], rings[0].top[1]);
    for (let i = 1; i < n - 1; i++) {
      const a = rings[i].top;
      const b = rings[i + 1].top;
      ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    ctx.lineTo(rings[n - 1].top[0], rings[n - 1].top[1]);
    ctx.lineTo(rings[n - 1].bot[0], rings[n - 1].bot[1]);
    for (let i = n - 2; i > 0; i--) {
      const a = rings[i].bot;
      const b = rings[i - 1].bot;
      ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    ctx.lineTo(rings[0].bot[0], rings[0].bot[1]);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const r = rings[i];
      const cap = caps && (i === 0 ? caps[0] : i === n - 1 ? caps[1] : 0);
      const rx = Math.max(r.rx, cap || 0);
      if (rx > 0.6) blob(ctx, r.c[0], r.c[1], rx, r.ry, r.rot || 0);
      // A ring halfway to the next one keeps the sides smooth when the width comes from these ellipses.
      const q = rings[i + 1];
      if (q && r.rx > 2) blob(ctx, (r.c[0] + q.c[0]) / 2, (r.c[1] + q.c[1]) / 2, (r.rx + q.rx) / 2, (r.ry + q.ry) / 2, ((r.rot || 0) + (q.rot || 0)) / 2);
    }
    ctx.fill();
  }

  // Tapered segment with round ends, in screen space.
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

  function colorsFor(light, wet, breed) {
    const mix = FM.beach.mixColor;
    const k = 1 - light;
    const b = breed || ESTELITA;
    if (b !== ESTELITA) {
      const coat = mix(b.coat, "#1a2238", k * 0.55);
      return {
        white: mix("#f4f1ea", "#6d7488", k * 0.75),
        pink: mix("#e07884", "#5a4250", k * 0.7),
        mouth: mix("#5a1822", "#2a1418", k * 0.6),
        earPink: mix("#c98b88", "#3e2c34", k * 0.7),
        grey: b.muzzle ? mix(b.muzzle, "#1a2238", k * 0.55) : coat,
        honey: mix(b.eyes || "#3a2414", "#1a1410", k * 0.5),
        sheen: `rgba(255,255,255,${0.07 * (0.4 + 0.6 * light)})`,
        coat,
        far: mix(coat, "#000000", 0.28),
        light: mix(coat, "#ffffff", 0.08),
        chest: b.chest ? mix(b.chest, "#6d7488", k * 0.75) : null,
      };
    }
    return {
      white: mix("#f4f1ea", "#6d7488", k * 0.75),
      pink: mix("#e07884", "#5a4250", k * 0.7),
      mouth: mix("#5a1822", "#2a1418", k * 0.6),
      earPink: mix("#9a5560", "#3e2c34", k * 0.7),
      grey: `rgba(${Math.round(196 - 75 * k)},${Math.round(196 - 75 * k)},${Math.round(200 - 65 * k)},0.85)`, // a senior's salty muzzle
      honey: mix("#c98a3a", "#5d4528", k * 0.6),
      sheen: `rgba(255,255,255,${(0.08 + 0.26 * wet) * (0.4 + 0.6 * light)})`,
      coat: mix(COAT, COAT_WET, wet),
      far: COAT_FAR,
      light: mix(COAT_LIGHT, "#191919", wet),
      chest: null,
    };
  }

  // Shorter legs lower everything above them; paw lifts and hocks shrink with them.
  function legPose(pose0, breed) {
    const LS = (breed || ESTELITA).legs;
    const paw = ([f, h, l]) => (l === undefined ? [f, h * LS] : [f, h * LS, l]); // l: a paw planted aside by a step
    return LS === 1 ? pose0 : {
      ...pose0,
      hip: [pose0.hip[0], pose0.hip[1] * LS],
      fl: paw(pose0.fl), fr: paw(pose0.fr), hl: paw(pose0.hl), hr: paw(pose0.hr),
      pastL: [pose0.pastL[0] * LS, pose0.pastL[1] * LS], pastR: [pose0.pastR[0] * LS, pose0.pastR[1] * LS],
      hockL: [pose0.hockL[0] * LS, pose0.hockL[1] * LS], hockR: [pose0.hockR[0] * LS, pose0.hockR[1] * LS],
    };
  }

  // ---- head --------------------------------------------------------------------------------------------

  // Head down to pick something up from the sand (the fetch ball, #312): how far the neck and the head go down
  // (0..1 of NECK_REACH and PITCH_REACH) for the mouth point to be at height y (her units, y down from the ground
  // point under her), found on the same geometry the drawing uses (bodyPoints' mouth).
  function pickupReach(pose, v, heading, y, snout) {
    let lo = 0;
    let hi = PICKUP_REACH; // further down than for the foam: the ball lies on the sand at her feet
    for (let i = 0; i < 9; i++) {
      const k = (lo + hi) / 2;
      const m = bodyPoints(pose, { ...v, neck: pose.neck - NECK_REACH * k }, { heading, pitch: pose.pitch - PITCH_REACH * k }, 1, snout).mouth;
      if (m.y < y) lo = k;
      else hi = k;
    }
    return hi;
  }
  // How far ahead of the point under her the mouth is with the head down to the sand (her units): where she
  // stops so that it comes down on what she picks up.
  function pickupAhead(pose, snout) {
    const flat = { hipHeading: 0, shoulderHeading: 0, neckHeading: 0, headHeading: 0, neck: pose.neck - NECK_REACH * 0.85 };
    return bodyPoints(pose, flat, { heading: 0, pitch: pose.pitch - PITCH_REACH * 0.85 }, 1, snout).mouth.x;
  }
  // Where to stop to pick up something at screen point at (scale s): short of it by the mouth's reach, on the
  // line from where the dog is. aheadPx: that reach on screen, for another dog than her.
  function pickupSpot(x, y, at, s, aheadPx) {
    const ahead = aheadPx === undefined ? pickupAhead(STAND) * s : aheadPx;
    const dx = at[0] - x;
    const dz = (at[1] - y) / K;
    const l = Math.hypot(dx, dz) || 1;
    return [at[0] - (dx / l) * ahead, at[1] - (dz / l) * ahead * K];
  }
  // The last few centimetres: the dog's body steps so the mouth point comes onto the target (screen px),
  // at most `cap` px this frame. Returns [dx, dy].
  function pickupStep(mouth, at, cap, settled) {
    const dx = clamp(at[0] - mouth.x, -cap, cap);
    const dy = settled ? clamp(at[1] - mouth.y, -cap * 0.5, cap * 0.5) : 0;
    return [dx, dy];
  }
  const PICKUP_REACH = 1.5;
  const FETCH_LATE_MS = 2500; // the most a whim's fetch runs over to get her mouth to the stick
  const FETCH_NEAR_PX = 8; // and how close it is then
  const PICKUP_NEAR_M = 0.35; // this close to where she stops for it, she stops walking and reaches down
  const PICKUP_STEP_MS = 0.6; // how fast the final steps move her (m/s)

  // Where her nose is for a pose (her units, from the ground point under her; y down like the screen): the
  // same geometry drawDog and drawHead use, so the bite can aim it at the foam.
  function noseAt(pose, v, pitch) {
    const ct = Math.cos(pose.tilt);
    const st = Math.sin(pose.tilt);
    const f = 1 + 0.1 * pose.flex;
    const base = [pose.hip[0] + 62 * f * ct - 12 * st, pose.hip[1] + 62 * f * st + 12 * ct];
    const nb = project(base[0], 0, base[1], v.shoulderHeading);
    const nd = project(NECK_LENGTH * Math.cos(v.neck), 0, NECK_LENGTH * Math.sin(v.neck), v.neckHeading);
    const tip = 8 + 35.6 * ESTELITA.snout;
    const f2 = tip * Math.cos(pitch);
    const h2 = tip * Math.sin(pitch);
    const z = f2 * Math.sin(v.headHeading);
    return [nb[0] + nd[0] + f2 * Math.cos(v.headHeading) * HEAD_SCALE, nb[1] + nd[1] + (-h2 + z * K) * HEAD_SCALE];
  }

  // Points on her body where a hand can touch her, for the pose on screen (her units from the ground point
  // under her, y down like the screen): each { x, y, gx, gy }, the point and the ground point right under
  // it, so whoever touches her knows how high it is and how far. The same geometry drawDog and drawHead use.
  // side: +1 or -1, the flank facing whoever touches her.
  function bodyPoints(pose, v, face, side, snout = ESTELITA.snout) {
    const ct = Math.cos(pose.tilt);
    const st = Math.sin(pose.tilt);
    const f = 1 + 0.1 * pose.flex;
    const sag = (sv, hv) => [pose.hip[0] + sv * f * ct - hv * st, pose.hip[1] + sv * f * st + hv * ct];
    const ts = v.shoulderHeading;
    const mid = (v.hipHeading + v.shoulderHeading) / 2;
    const at = (q, l, heading) => {
      const p = project(q[0], l, q[1], heading);
      return { x: p[0], y: p[1], gx: p[0], gy: p[1] + q[1] };
    };
    // The head: its origin at the end of the neck, then drawHead's own frame.
    const base = sag(62, 12);
    const nb = project(base[0], 0, base[1], ts);
    const nd = project(NECK_LENGTH * Math.cos(v.neck), 0, NECK_LENGTH * Math.sin(v.neck), v.neckHeading);
    const oh = base[1] + NECK_LENGTH * Math.sin(v.neck); // height of the head's origin
    const c = Math.cos(face.heading);
    const sn = Math.sin(face.heading);
    const head = (hf, hl, hh) => {
      const f2 = hf * Math.cos(face.pitch) - hh * Math.sin(face.pitch);
      const h2 = hf * Math.sin(face.pitch) + hh * Math.cos(face.pitch);
      const z = f2 * sn + hl * c;
      const x = nb[0] + nd[0] + (f2 * c - hl * sn) * HEAD_SCALE;
      const y = nb[1] + nd[1] + (-h2 + z * K) * HEAD_SCALE;
      return { x, y, gx: x, gy: y + oh + h2 * HEAD_SCALE };
    };
    return {
      headTop: head(1, 0, 11), // between the ears
      nape: head(-6, 0, 8), // behind the ears, where the neck starts
      mouth: head(8 + 30 * snout, 0, -4),
      back: at(sag(52, 17), 0, ts), // the withers
      midBack: at(sag(28, 18), 0, mid),
      chest: at(sag(76, -4), 0, ts),
      belly: at(sag(30, -4), side * 11, mid), // the soft side of her belly, on the flank toward the hand
    };
  }

  // The head as a small 3D model: f along the snout, l across, h up; origin at the end of the neck.
  // face: { heading, pitch, roll, ears: [l+, l-], tongue, pant, jaw, eyelid, widen }
  function drawHead(ctx, ox, oy, face, colors, breed) {
    const B = breed || ESTELITA;
    const SN = B.snout;
    const c = Math.cos(face.heading);
    const s = Math.sin(face.heading);
    const cp = Math.cos(face.pitch);
    const sp = Math.sin(face.pitch);
    const cr = Math.cos(face.roll);
    const sr = Math.sin(face.roll);
    const S = HEAD_SCALE;
    const P = (f, l, h) => {
      const l1 = l * cr - h * sr;
      const h1 = l * sr + h * cr;
      const f2 = f * cp - h1 * sp;
      const h2 = f * sp + h1 * cp;
      const z = f2 * s + l1 * c;
      return [ox + (f2 * c - l1 * s) * S * face.widen, oy + (-h2 + z * K) * S, z];
    };
    // Grey speckles on her face when she is wet (they show in the photos, docs/estelita/).
    const speckles = (B === ESTELITA ? face.speckle || 0 : 0) * 0.8;
    // Projected radius across for something of size rf along the snout and rl sideways.
    const across = (rf, rl) => Math.sqrt((rf * c) ** 2 + (rl * s) ** 2) * S * face.widen;
    const jawAngle = 0.03 + face.jaw * 0.045;
    const parts = [];

    const otherEar = P(-2, -6.5, 10)[2];
    for (const side of [1, -1]) {
      const base = P(-2, 6.5 * side, 10);
      const ears = face.ears[side === 1 ? 0 : 1];
      const nearer = side === 1 ? base[2] >= otherEar : base[2] > P(-2, 6.5, 10)[2];
      const z = B.earSize;
      let tip;
      let facing;
      if (B.ears === "flop") {
        // Drop ears hang beside the head and swing a little.
        tip = P(-3 + 4 * (1 - ears), (9 + 3 * ears) * side, 10 - 22 * z);
        facing = -1;
      } else if (B.ears === "semi") {
        tip = P(3 - 12 * (1 - ears), (9 + 6 * (1 - ears)) * side, 10 + 15 * z * Math.min(1.08, 0.55 + 0.45 * ears));
        facing = 0.5 * (0.8 * s + 0.6 * c * side);
      } else {
        tip = P(-6 - 20 * (1 - ears), (9 + 8 * (1 - ears)) * side, 10 + 25 * z * Math.min(1.08, 0.55 + 0.45 * ears));
        // Inner side shows when the ear's opening (forward and a bit outward) faces the camera.
        facing = 0.8 * s + 0.6 * c * side;
      }
      const earDepth = B.ears === "flop" ? base[2] + 0.5 : base[2] - 1;
      parts.push([earDepth, () => drawEar(ctx, base, tip, facing, colors, nearer ? colors.coat : colors.far, B.ears === "flop")]);
    }

    parts.push([2 * s * cp, () => {
      const q = P(2, 0, 3);
      ctx.fillStyle = colors.coat;
      ctx.beginPath();
      blob(ctx, q[0], q[1], Math.max(across(12.5, 9.5), 1), 9.5 * S, 0);
      ctx.fill();
      const t = P(7, 0, 11);
      ctx.fillStyle = colors.sheen;
      ctx.beginPath();
      blob(ctx, t[0], t[1], Math.max(across(8, 5), 1), 1.5 * S, 0);
      ctx.fill();
    }]);

    // Mouth, tongue and lower jaw, then the upper snout over them.
    parts.push([20 * s * cp - 0.2, () => {
      ctx.fillStyle = colors.mouth;
      ctx.beginPath();
      for (let f = 12; f <= 38; f += 4) {
        const open = (f - 8) * jawAngle;
        const q = P(f, 0, -3.2 - open * 0.5);
        blob(ctx, q[0], q[1], Math.max(across(3, 2.6), 0.8), (1 + open * 0.55) * S, 0);
      }
      ctx.fill();
      if (face.tongue > 0.05) {
        const drop = face.tongue * (5 + 3 * face.pant) + face.jaw * 0.35;
        const a = P(10 + 12 * SN, 1.5, -3.5);
        const hw = (2.6 * Math.abs(c) + 2.8 * Math.abs(s) + 0.6) * S * face.widen;
        ctx.fillStyle = colors.pink;
        ctx.beginPath();
        ctx.moveTo(a[0] - hw, a[1]);
        ctx.quadraticCurveTo(a[0] - hw * 1.05, a[1] + drop * S, a[0], a[1] + (drop + 2.2) * S);
        ctx.quadraticCurveTo(a[0] + hw * 1.05, a[1] + drop * S, a[0] + hw, a[1]);
        ctx.fill();
      }
      ctx.fillStyle = colors.coat;
      const jaw = [];
      for (let f = 10; f <= 37; f += 4.5) {
        const u = (f - 10) / 27;
        const fs = 10 + (f - 10) * SN;
        const h = -5.4 + u * 1.2 - (f - 8) * jawAngle;
        const rh = lerp(2.4, 1.4, u);
        jaw.push({ top: P(fs, 0, h + rh), bot: P(fs, 0, h - rh), c: P(fs, 0, h), rx: lerp(4, 2.2, u) * Math.abs(s) * S * face.widen, ry: rh * S });
      }
      tube(ctx, jaw, [0, 1.4 * S]);
      const chin = P(10 + 10 * SN, 0, -6.4 - 12 * jawAngle);
      ctx.fillStyle = colors.grey;
      ctx.beginPath();
      blob(ctx, chin[0], chin[1], Math.max(across(5.5, 3.5), 1), 1.7 * S, 0);
      ctx.fill();
    }]);

    parts.push([25 * s * cp, () => {
      ctx.fillStyle = colors.coat;
      const snout = [];
      for (let f = 8; f <= 42; f += 4.25) {
        const u = (f - 8) / 34;
        const fs = 8 + (f - 8) * SN;
        const h = lerp(1.6, -0.6, u);
        const rh = lerp(6.3, 2.9, u) * (B === ESTELITA ? 1 : 1.3);
        snout.push({ top: P(fs, 0, h + rh), bot: P(fs, 0, h - rh), c: P(fs, 0, h), rx: lerp(5, 2.6, u) * Math.abs(s) * S * face.widen * (B === ESTELITA ? 1 : 1.35), ry: rh * S });
      }
      tube(ctx, snout, [0, 2.9 * S]);
      const m = P(8 + 27 * SN, 0, -0.4);
      ctx.fillStyle = colors.grey;
      ctx.beginPath();
      blob(ctx, m[0], m[1], Math.max(across(9, 4.8), 1), 3.8 * S, 0);
      ctx.fill();
      // Grey up the muzzle and on the chin, like hers.
      if (B === ESTELITA) {
        const up = P(8 + 18 * SN, 0, 0.8);
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        blob(ctx, up[0], up[1], Math.max(across(6, 3.6), 1), 2.6 * S, 0);
        ctx.fill();
        const chin = P(8 + 22 * SN, 0, -5.2 - 10 * jawAngle);
        ctx.beginPath();
        blob(ctx, chin[0], chin[1], Math.max(across(7, 3.2), 1), 2 * S, 0);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const n = P(8 + 35.6 * SN, 0, 0);
      ctx.fillStyle = "#050505";
      ctx.beginPath();
      blob(ctx, n[0], n[1], Math.max(across(3, 3.3), 1.6 * S), 2.5 * S, 0);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.beginPath();
      ctx.arc(n[0] + 0.6 * S * c, n[1] - 0.9 * S, 0.75 * S, 0, Math.PI * 2);
      ctx.fill();
      if (speckles > 0.02) {
        ctx.fillStyle = colors.grey;
        ctx.globalAlpha = speckles;
        for (const [f, l, h] of [[4, 3, 6], [2, -3, 5.5], [12, 2.5, 3], [14, -2, 2.5], [7, 4.5, 1], [9, -4.5, 1.5], [17, 1.5, 1.8]]) {
          const q = P(f, l, h);
          if (q[2] < P(f, 0, h)[2] - 0.3) continue; // only on the side toward the camera
          ctx.beginPath();
          ctx.arc(q[0], q[1], 0.55 * S, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }]);

    for (const side of [1, -1]) {
      // The eye looks forward and outward; it shows when that faces the camera.
      const vis = 0.5 * s + 0.87 * c * side;
      if (vis < -0.25) continue;
      const q = P(12.5, 6.4 * side, 5.2);
      parts.push([q[2] + 14 * Math.max(0, s), () => drawEye(ctx, q, vis, face.eyelid, colors)]);
    }

    parts.sort((a, b) => a[0] - b[0]);
    for (const part of parts) part[1]();
  }

  function drawEar(ctx, base, tip, facing, colors, coat, drop) {
    const dx = tip[0] - base[0];
    const dy = tip[1] - base[1];
    const len = Math.hypot(dx, dy);
    const w = (drop ? 6.5 : 5.2 + 3.2 * Math.abs(facing)) * HEAD_SCALE;
    ctx.save();
    ctx.translate(base[0], base[1]);
    ctx.rotate(Math.atan2(dy, dx) + Math.PI / 2);
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.moveTo(-w, 2);
    if (drop) {
      ctx.quadraticCurveTo(-w * 1.25, -len * 0.7, 0, -len);
      ctx.quadraticCurveTo(w * 1.2, -len * 0.7, w, 1.5);
    } else {
      ctx.quadraticCurveTo(-w * 1.05, -len * 0.45, -0.6, -len);
      ctx.quadraticCurveTo(w * 0.95, -len * 0.48, w, 1.5);
    }
    ctx.closePath();
    ctx.fill();
    if (facing > 0) {
      ctx.globalAlpha *= smoothstep(0, 0.35, facing);
      ctx.fillStyle = colors.earPink;
      ctx.beginPath();
      ctx.moveTo(-w * 0.55, -1);
      ctx.quadraticCurveTo(-w * 0.62, -len * 0.42, -0.5, -len * 0.84);
      ctx.quadraticCurveTo(w * 0.52, -len * 0.44, w * 0.58, -1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawEye(ctx, q, vis, eyelid, colors) {
    const w = (0.45 + 0.55 * clamp01(vis)) * HEAD_SCALE;
    const open = 1 - eyelid;
    ctx.save();
    ctx.globalAlpha *= smoothstep(-0.25, 0.1, vis);
    if (open < 0.15) {
      ctx.strokeStyle = colors.honey;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(q[0], q[1], 2.6 * w, 1.2, 0, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    } else {
      ctx.fillStyle = colors.honey;
      ctx.beginPath();
      blob(ctx, q[0], q[1], 2.8 * w, 2.3 * HEAD_SCALE * open, 0);
      ctx.fill();
      ctx.fillStyle = "#1b0f04";
      ctx.beginPath();
      blob(ctx, q[0] + 0.4 * w, q[1], 1.35 * w, 1.35 * HEAD_SCALE * open, 0);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(q[0] + 0.9 * w, q[1] - 0.8 * open, 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- body --------------------------------------------------------------------------------------------

  // Draws her at the current transform (origin on the ground under her center, her units).
  // v: { hipHeading, shoulderHeading, neckHeading, headHeading, ... } from update().
  function drawDog(ctx, pose0, v, colors, breed) {
    const B = breed || ESTELITA;
    const LS = B.legs;
    const BK = B.bulk;
    const pose = legPose(pose0, B);
    const th = v.hipHeading;
    const ts = v.shoulderHeading;
    const ct = Math.cos(pose.tilt);
    const st = Math.sin(pose.tilt);
    const f = 1 + 0.1 * pose.flex;
    const hip = pose.hip;
    // Spine point (s along the back, height) → sagittal (f, h).
    const sag = (sv, hv) => [hip[0] + sv * f * ct - hv * st, hip[1] + sv * f * st + hv * ct];
    const headingAt = (fv) => lerp(th, ts, clamp01((fv - hip[0]) / 66));
    const nearSign = Math.cos((th + ts) / 2) >= 0 ? 1 : -1;
    const parts = [];

    // Shadow (unless the scene draws all shadows first, on the ground under everyone).
    const mid = (th + ts) / 2;
    if (!v.noShadow) shadow(ctx, mid, pose.flex);

    const shoulderSag = sag(SHOULDER[0], SHOULDER[1]);

    // Legs.
    for (const side of [1, -1]) {
      const near = side === nearSign;
      const color = near ? colors.coat : colors.far;
      const pawF = side === 1 ? pose.fl : pose.fr;
      const past = side === 1 ? pose.pastL : pose.pastR;
      const lf = FRONT_PLANE * side;
      const top = project(shoulderSag[0], lf, shoulderSag[1], ts);
      parts.push([top[2], () => {
        const carpus = [pawF[0] + past[0], pawF[1] + past[1]];
        const [elbow, wrist] = solve(shoulderSag, carpus, FRONT[0] * LS, FRONT[1] * LS, -1);
        const across = legSide(lf, pawF, shoulderSag[1]);
        const a = project(shoulderSag[0], lf, shoulderSag[1], ts);
        const b = project(elbow[0], across(elbow[1]), elbow[1], ts);
        const w = project(wrist[0], across(wrist[1]), wrist[1], ts);
        const p = project(pawF[0], across(pawF[1]), pawF[1], ts);
        ctx.fillStyle = color;
        const lw = Math.sqrt(BK);
        bone(ctx, a, b, (near ? 8.5 : 7.5) * lw, 5 * lw);
        bone(ctx, b, w, 4.4 * lw, 3.1 * lw);
        bone(ctx, w, p, 3.3 * lw, 2.7 * lw);
        ctx.beginPath();
        ctx.arc(w[0], w[1], 3.3, 0, Math.PI * 2);
        ctx.fill();
        if (B.toes) toes(ctx, pawF, across(pawF[1]), ts, colors);
      }]);

      const pawH = side === 1 ? pose.hl : pose.hr;
      const hockV = side === 1 ? pose.hockL : pose.hockR;
      const lh = HIND_PLANE * side;
      const hipTop = project(hip[0], lh, hip[1], th);
      parts.push([hipTop[2], () => {
        const hock = [pawH[0] + hockV[0], pawH[1] + hockV[1]];
        const [stifle, hockEnd] = solve(hip, hock, HIND[0] * LS, HIND[1] * LS, 1);
        const across = legSide(lh, pawH, hip[1]);
        const a = project(hip[0], lh, hip[1], th);
        const b = project(stifle[0], across(stifle[1]), stifle[1], th);
        const k = project(hockEnd[0], across(hockEnd[1]), hockEnd[1], th);
        const p = project(pawH[0], across(pawH[1]), pawH[1], th);
        ctx.fillStyle = color;
        // Thigh: a rounded mass from the hip to the stifle (the haunch when she sits).
        ctx.beginPath();
        blob(ctx, lerp(a[0], b[0], 0.45), lerp(a[1], b[1], 0.45), Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 6, 10.5 * BK, Math.atan2(b[1] - a[1], b[0] - a[0]));
        ctx.fill();
        bone(ctx, b, k, 4.8 * Math.sqrt(BK), 3.2 * Math.sqrt(BK));
        ctx.beginPath();
        ctx.arc(k[0], k[1], 3.4, 0, Math.PI * 2);
        ctx.fill();
        bone(ctx, k, p, 3.2, 2.7);
        if (B.toes) toes(ctx, pawH, across(pawH[1]), th, colors);
        if (near) {
          ctx.fillStyle = colors.light;
          ctx.beginPath();
          blob(ctx, lerp(a[0], b[0], 0.35), lerp(a[1], b[1], 0.35), 8, 6.5, Math.atan2(b[1] - a[1], b[0] - a[0]));
          ctx.fill();
        }
      }]);
    }

    // Tail.
    const tailBase = sag(-19, 9);
    parts.push([project(tailBase[0], 0, tailBase[1], th)[2] - 2, () => drawTail(ctx, tailBase, pose, v, th, colors, nearSign, B)]);

    // Body and neck as one silhouette of ellipsoids.
    // Estelita's marking (docs/estelita/): a narrow white stripe down the middle of her throat and chest, a little
    // wider low on the chest, with a small cross bar near the bottom. It lies on the body's surface and is drawn
    // with it, quad by quad: each piece's width and strength come from how much that bit of surface faces the
    // camera, so it turns smoothly from a full stripe (facing us) to a sliver (three quarters) to nothing (the
    // far side), and the neck, the head and the legs in front always cover it.
    const facing = Math.sin(ts);
    const surfaceStrip = (path, hd, origin) => {
      ctx.save();
      ctx.fillStyle = colors.white;
      ctx.strokeStyle = colors.white;
      ctx.lineWidth = 0.4;
      // path: [f, h, half width, outward normal f, outward normal h] in the frame projected with heading hd.
      for (let i = 0; i < path.length - 1; i++) {
        const [f0, h0, w0, nf0, nh0] = path[i];
        const [f1, h1, w1, nf1, nh1] = path[i + 1];
        const vis = ((nf0 + nf1) / 2) * Math.sin(hd) + ((nh0 + nh1) / 2) * 0.3;
        const alpha = smoothstep(0.02, 0.3, vis);
        if (alpha <= 0) continue;
        const q = (f, l, h) => {
          const p = project(f, l, h, hd);
          return [origin[0] + p[0], origin[1] + p[1]];
        };
        const pts = [q(f0, -w0, h0), q(f1, -w1, h1), q(f1, w1, h1), q(f0, w0, h0)];
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (const pt of pts.slice(1)) ctx.lineTo(pt[0], pt[1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    };
    // Down the front of the chest: from where the throat meets it to the brisket between the front legs.
    const chestPath = () => {
      // [s, height as a share of the section's vertical radius below its center, half width]: on the surface
      // whatever the chest's depth.
      const pts = [[81, 0.18, 1.7], [81, 0.82, 1.9], [79, 1, 2.1], [76, 1.02, 2.4], [72, 0.93, 2.7], [67, 0.87, 2.8]].map(([sv, u, w]) => {
        const [hc, rv] = sectionAt(sv);
        return [...sag(sv, hc - u * rv), w];
      });
      return pts.map((q, i) => {
        const a = pts[Math.max(0, i - 1)];
        const c = pts[Math.min(pts.length - 1, i + 1)];
        const tf = c[0] - a[0];
        const th = c[1] - a[1];
        const l = Math.hypot(tf, th) || 1;
        return [q[0], q[1], q[2], -th / l, tf / l]; // outward: forward and down
      });
    };
    const drawStripe = () => {
      if (!B.stripe) {
        if (!colors.chest || facing < -0.2) return;
        // A white chest patch instead of Estelita's stripe.
        const chest = sag(76, -4);
        const p = project(chest[0] - 4 * Math.abs(Math.cos(ts)), 0, chest[1] + 2, ts);
        ctx.fillStyle = colors.chest;
        ctx.globalAlpha *= smoothstep(-0.35, -0.08, facing);
        ctx.beginPath();
        blob(ctx, p[0], p[1], 4 + 5 * clamp01(facing), 12 * BK, 0);
        ctx.fill();
        ctx.globalAlpha = 1;
        return;
      }
      const path = chestPath();
      surfaceStrip(path, ts, [0, 0]);
      // The small cross bar, low on the chest.
      const [f, h, , nf, nh] = path[3];
      surfaceStrip([[f + nh * 0.8, h - nf * 0.8, 4.2, nf, nh], [f - nh * 0.8, h + nf * 0.8, 4.2, nf, nh]], ts, [0, 0]);
    };
    // Up the throat, on the underside of the neck (drawn after the neck so it sits on it).
    const drawThroat = (p0, e) => {
      if (!B.stripe) return;
      const path = [];
      for (const a of [3, 7, 11, 15]) {
        const r = lerp(12, 7.5, a / NECK_LENGTH);
        path.push([a * Math.cos(e) + r * Math.sin(e), a * Math.sin(e) - r * Math.cos(e), 1.5, Math.sin(e), -Math.cos(e)]);
      }
      surfaceStrip(path, v.neckHeading, p0);
    };

    const bodyMid = sag(30, 0);
    parts.push([project(bodyMid[0], 0, bodyMid[1], mid)[2], () => {
      ctx.fillStyle = colors.coat;
      const rings = [];
      for (const [sv, hc, rv0, rl0] of SECTIONS) {
        const rv = rv0 * (0.6 + 0.4 * BK);
        const rl = rl0 * BK;
        const r = rv * (sv > 30 ? v.breath : 1);
        const q = sag(sv, hc);
        const hd = headingAt(q[0]);
        const top = sag(sv, hc + r);
        const bot = sag(sv, hc - r);
        rings.push({
          top: project(top[0], 0, top[1], hd), bot: project(bot[0], 0, bot[1], hd), c: project(q[0], 0, q[1], hd),
          rx: rl * Math.abs(Math.sin(hd)), ry: r, rot: -pose.tilt * Math.cos(hd),
        });
      }
      tube(ctx, rings, [7, CHEST_CAP]);
      drawStripe();
      // Neck: from the withers up to the head, thick at the base.
      const base = sag(62, 12);
      const e = v.neck;
      const p0 = project(base[0], 0, base[1], ts);
      const neck = [];
      for (let i = 0; i <= 5; i++) {
        const u = i / 5;
        const along = u * NECK_LENGTH;
        const r = lerp(12, 7.5, u);
        const at = (a, side) => {
          const d = project(a * Math.cos(e) - side * r * Math.sin(e), 0, a * Math.sin(e) + side * r * Math.cos(e), v.neckHeading);
          return [p0[0] + d[0], p0[1] + d[1]];
        };
        neck.push({ top: at(along, 1), bot: at(along, -1), c: at(along, 0), rx: lerp(9.5, 6.5, u) * BK * Math.abs(Math.sin(v.neckHeading)), ry: r * (0.7 + 0.3 * BK) });
      }
      tube(ctx, neck, [9, 6]);
      drawThroat(p0, e);
      const back = sag(30, 19);
      const bp = project(back[0], 0, back[1], mid);
      ctx.fillStyle = colors.sheen;
      ctx.beginPath();
      blob(ctx, bp[0], bp[1], Math.max(26 * Math.abs(Math.cos(mid)), 4), 2 + 4 * Math.abs(Math.sin(mid)) * K, -pose.tilt * Math.cos(mid));
      ctx.fill();
    }]);

    // Head on the end of the neck.
    const neckBase = sag(62, 12);
    const nb = project(neckBase[0], 0, neckBase[1], ts);
    const nd = project(NECK_LENGTH * Math.cos(v.neck), 0, NECK_LENGTH * Math.sin(v.neck), v.neckHeading);
    const hx = nb[0] + nd[0];
    const hy = nb[1] + nd[1];
    parts.push([nb[2] + nd[2] + 6 * Math.sin(v.headHeading), () => drawHead(ctx, hx, hy, v.face, colors, B)]);

    parts.sort((a, b) => a[0] - b[0]);
    for (const part of parts) part[1]();
    return [hx, hy];
  }

  // How far to the side a leg is at height h: in its plane at the top (the shoulder or the hip), over the paw's own
  // side position on the sand (paw[2], off the plane while she turns on the spot, #707), the joints in between.
  function legSide(plane, paw, top) {
    const off = paw[2] || 0;
    return (h) => (off ? plane + off * clamp01((top - h) / Math.max(1, top - paw[1])) : plane);
  }

  // Soft shadow under a dog standing at the origin, her units.
  function shadow(ctx, heading, flex) {
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath();
    blob(ctx, 0, 0, 50 * Math.abs(Math.cos(heading)) + 14 + 10 * (flex || 0), 5 + 34 * Math.abs(Math.sin(heading)) * K, 0);
    ctx.fill();
  }

  function toes(ctx, pawAt, l, heading, colors) {
    const p = project(pawAt[0] + TOE_AHEAD, l, pawAt[1] + 2.3, heading);
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    ctx.fillStyle = colors.white;
    ctx.beginPath();
    blob(ctx, p[0], p[1], Math.max(Math.sqrt((5.6 * c) ** 2 + (3.2 * s) ** 2), 1.5), 2.8, 0);
    ctx.fill();
  }

  // The tail's chain of points in the rig's frame: [f, l, h] for the croup and each segment after it, the
  // way drawTail paints them. Pure. v.tail is the angle from hanging straight down (a bigger number swings it
  // back and then up over the croup), v.wag the side swing. A curl stops after its sixth segment.
  function tailPoints(base, pose, v, breed, nearSign = 1) {
    const B = breed || ESTELITA;
    const curl = B.tail === "curl";
    const plume = B.tail === "plume";
    const wrap = pose.wrap || 0;
    let f = base[0];
    let l = 0;
    let h = base[1];
    const points = [[f, l, h]];
    const segments = 8;
    for (let i = 0; i < segments; i++) {
      const k = i / (segments - 1);
      // A curled tail is carried up over the back; a plume hangs in a soft curve.
      const a = curl
        ? -2.3 - 1.6 * k + v.wag * 0.5 * k
        : (v.tail + (plume ? 0.25 : 0)) * (0.6 + 0.5 * k) + v.wag * 0.6 * k - (plume ? 0.5 : 0.95) * k * k * (1 - wrap);
      let df = -Math.sin(a);
      let dl = v.wag * 0.8 * k;
      let dh = -Math.cos(a);
      if (h < 5 && wrap > 0) {
        // On the ground: curl forward around her side.
        const w = wrap * smoothstep(5, 1, h);
        df = lerp(df, 0.85, w);
        dl = lerp(dl, 0.5 * nearSign + v.wag * 0.6, w);
        dh = lerp(dh, 0, w);
      }
      const n = Math.hypot(df, dl, dh) || 1;
      f += (df / n) * 9;
      l += (dl / n) * 9;
      h = Math.max(1.5, h + (dh / n) * 9);
      points.push([f, l, h]);
      if (curl && i >= 5) break;
    }
    return points;
  }

  // Long thin tail: a chain from the croup (tailPoints), hooking up at the tip, wagging sideways and in the
  // plane, and curling forward along her side when it rests on the ground.
  function drawTail(ctx, base, pose, v, heading, colors, nearSign, breed) {
    const B = breed || ESTELITA;
    const plume = B.tail === "plume";
    const width = B.tailWidth * (plume ? 2.2 : 1);
    const points = tailPoints(base, pose, v, B, nearSign);
    ctx.fillStyle = colors.coat;
    const segments = 8;
    let prev = project(points[0][0], points[0][1], points[0][2], heading);
    for (let i = 0; i + 1 < points.length; i++) {
      const p = project(points[i + 1][0], points[i + 1][1], points[i + 1][2], heading);
      const taper = plume ? 1.3 - Math.abs(0.5 - i / segments) : 3.1 - 1.9 * (i / segments);
      const taper2 = plume ? 1.3 - Math.abs(0.5 - (i + 1) / segments) : 3.1 - 1.9 * ((i + 1) / segments);
      bone(ctx, prev, p, taper * width * (plume ? 2.4 : 1), taper2 * width * (plume ? 2.4 : 1));
      prev = p;
    }
  }

  // Floating "z" above the head.
  function drawSnore(ctx, t, x, y, alpha, colors) {
    ctx.fillStyle = colors.white;
    ctx.font = "600 15px Figtree, sans-serif";
    for (let i = 0; i < 3; i++) {
      const k = (t / 2600 + i / 3) % 1;
      ctx.globalAlpha = Math.sin(k * Math.PI) * 0.85 * alpha;
      ctx.fillText("z", x + k * 18 + i * 3, y - k * 40);
    }
    ctx.globalAlpha = 1;
  }

  // Water drops (light blue-white) and foam bits (white), fading as they fly.
  function drawDrops(ctx, drops, light) {
    const water = `rgba(${Math.round(205 + 30 * light)},${Math.round(225 + 25 * light)},255,`;
    for (const d of drops) {
      const a = Math.max(0, Math.min(1, d.life)) * (d.foam ? 0.85 : 0.75);
      ctx.fillStyle = d.foam ? `rgba(255,255,255,${a})` : `${water}${a})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size || 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---- behaviour ---------------------------------------------------------------------------------------

  // A bark: the head jerks, the mouth opens, the ears perk. Envelope of one bark started at `at`.
  function barkEnvelope(t, at) {
    const x = (t - at) / 1000;
    if (x < 0 || x > 0.5) return 0;
    return x < 0.04 ? x / 0.04 : Math.exp(-(x - 0.04) / 0.07);
  }

  // The dune lifts a dog standing on it and pitches its body with the slope: [pixels up, radians].
  function onDune(x, y) {
    const b = FM.beach;
    return b && b.liftAt ? [b.liftAt(x, y), 0.5 * b.slopeAt(x, y)] : [0, 0];
  }

  function inNoStop(x, y) {
    return NO_STOP.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1) || underUmbrella(x, y);
  }

  // Under the umbrella (its pole and the shade of the canopy, plus her own size) is not a place to stop.
  function underUmbrella(x, y) {
    const at = FM.beach && FM.beach.UMBRELLA;
    if (!at) return false;
    const a = FM.space.toGround(x, y);
    const b = FM.space.toGround(at[0], at[1]);
    return Math.hypot(a.X - b.X, a.Z - b.Z) < FM.space.FOOTPRINT.umbrellaShade + FOOTPRINT;
  }

  // The weather now (scene/sky-weather.js), or the one a test passes in env.weather; any rain, drizzle, snow or storm.
  function weatherOf(env) {
    if (env && env.weather) return env.weather;
    return FM.weather && FM.weather.current ? FM.weather.current() : null;
  }
  function raining(w) {
    return Boolean(w && ((w.precipitation || 0) > 0.03 || w.drizzle || (w.snow || 0) > 0.03 || w.storm));
  }

  function create(options) {
    const opts = options || {};
    const rnd = opts.random || Math.random;
    const sfx = opts.sfx || null;
    const dog = {
      x: 700, y: 600, heading: -1.1, speed: 0, omega: 0, phase: 0, run: 0, gait: "trot",
      still: { name: "alert", from: ALERT, k: 1, down: false }, stillPose: ALERT, pose: { ...ALERT },
      sleepTimer: 0, sleepDepth: { x: 0, v: 0 }, wet: 0, shake: 0, drops: [], exertion: 0,
      bend: { x: 0, v: 0 }, headTurn: { x: 0, v: 0 }, neckOff: { x: 0, v: 0 }, pitchOff: { x: 0, v: 0 }, stoop: { x: 0, v: 0 },
      roll: { x: 0, v: 0 }, tail: { x: ALERT.tail, v: 0 }, tailAmp: { x: 0, v: 0 }, tailHz: { x: 1, v: 0 }, tailPhase: 0, wagS: { x: 0, v: 0 }, earNear: { x: 1, v: 0 }, earFar: { x: 1, v: 0 },
      excite: { x: 0, v: 0 }, eyelid: { x: 0, v: 0 },
      goal: null, goalState: null, goalUntil: 0, pauseUntil: 0,
      look: 0, lookUntil: 0, greetAsked: false, glanceAsk: null, glanceDir: 0, glanceUntil: 0, greetedUntil: 0, lastT: 0, sniffUntil: 0, nextIdle: 2500, cam: null, nextCam: 9000 + rnd() * 12000,
      blinkAt: 2500, lastBlink: -1000, twitchAt: 1800, barks: [], nextBark: 90000 + rnd() * 120000,
      focus: null, approachUntil: 0, chaseUntil: 0, actions: [], forced: null, zoomUntil: 0, tilt: null,
      waking: [], wakeDeadline: 0, awakeUntil: 0, standUntil: 0, stroll: null, strollUntil: 0,
      play: null, snaps: [], hopAt: -10000, snapSide: { x: 0, v: 0 }, headScreen: null, playMouth: { x: 0, v: 0 }, petted: { x: 0, v: 0 }, sheltered: { x: 0, v: 0 }, touchSide: 1, breathing: { phase: 0, rate: 0.3 },
      whim: null, whimAmt: { x: 0, v: 0 }, whimTilt: { x: 0, v: 0 }, prop: null,
      moment: null, lastMoment: null, moments: 0, nextMoment: 0, shelterFlip: false,
      facing: { faced: false }, turnsToLook: false, // her turns on the spot (#703)
      rainShake: null, rainShook: false, shakes: 0, dropsEmitted: 0, shakeHead: 0, rainBurst: false,
    };
    const stepper = createStepper();
    let plantedAt = [dog.x, dog.y]; // where she was when her paws were last placed
    // Her moments on her own (#556, scene/whims.js decides, this file plays them). Without the module, none.
    const whims = FM.whims || null;
    const whimClock = whims ? whims.createScheduler({ random: rnd, liveliness: opts.liveliness }) : null;
    const v = {
      hipHeading: dog.heading, shoulderHeading: dog.heading, neckHeading: dog.heading, headHeading: dog.heading,
      neck: ALERT.neck, tail: ALERT.tail, wag: 0, breath: 1, face: null,
    };

    function scheduleBarks(at, n) {
      let when = at;
      for (let i = 0; i < n; i++) {
        dog.barks.push({ at: when, fired: false, first: i === 0 });
        when += 280 + rnd() * 140;
      }
    }

    // How far she is from a point on screen, in meters on the sand.
    function metersTo(p) {
      const s = scaleAt(dog.y);
      return Math.hypot((p[0] - dog.x) / s, (p[1] - dog.y) / (K * s)) * UNIT_M;
    }
    // Under the umbrella's canopy (its shade's footprint); with no umbrella on the beach, at her shelter spot.
    function underCanopy(spot) {
      const at = FM.beach && FM.beach.UMBRELLA;
      if (!at) return metersTo(spot) < SHELTER_NEAR_M;
      const a = FM.space.toGround(dog.x, dog.y);
      const b = FM.space.toGround(at[0], at[1]);
      return Math.hypot(a.X - b.X, a.Z - b.Z) < FM.space.FOOTPRINT.umbrellaShade;
    }

    function foamAt(x, t, env) {
      return FM.beach.shoreline(t, env.waves, x);
    }

    // A free spot on the sand near (x, y): inside the beach and never under the overlay cards.
    function validSpot(x, y, t, env) {
      let px = clamp(x, 150, 1160);
      let py = clamp(y, foamAt(px, t, env) + 26, 676);
      for (let i = 0; i < 12 && inNoStop(px, py); i++) {
        py = Math.max(foamAt(px, t, env) + 26, py - 14);
        if (inNoStop(px, py)) px = px < 640 ? px + 30 : px - 30;
      }
      return [px, py];
    }

    // Where she wants to be for the current state (screen px), the facing to end in, and how to get there.
    function chooseGoal(state, t, env) {
      if (state === "sleeping") return { at: BED, face: Math.PI - 0.35, gait: "trot", still: "rest" };
      if (state === "sitting") {
        // Sit somewhere near, a little toward the camera so she reads well on a phone.
        const [x, y] = validSpot(clamp(dog.x + (rnd() - 0.5) * 200, 500, 880), clamp(dog.y + 20 + rnd() * 50, 590, 668), t, env);
        return { at: [x, y], face: rnd() < 0.5 ? 0.62 : Math.PI - 0.62, gait: "stroll", still: "sit" };
      }
      if (state === "watching_sea") {
        // Stands on the sand a few meters back from the water, facing the sea.
        const x = 480 + rnd() * 420;
        const [px, py] = validSpot(x, 572 + rnd() * 48, t, env);
        return { at: [px, py], face: rnd() < 0.5 ? -1.15 : -Math.PI + 1.15, gait: "stroll", still: "alert" };
      }
      if (state === "chasing_foam") {
        const x = clamp(dog.x + (rnd() - 0.5) * 260, 300, 1000);
        const foam = foamAt(x, t, env);
        const toSea = FM.beach.receding(t, env.waves);
        return { at: [x, toSea ? foam + 20 : foam + 110 + rnd() * 50], face: null, gait: "run", still: "alert", hold: 1200 };
      }
      // trotting: wander the whole beach in depth along curved paths, with pauses.
      const [x, y] = validSpot(200 + rnd() * 900, 505 + Math.pow(rnd(), 0.6) * 165, t, env);
      return { at: [x, y], face: null, gait: rnd() < 0.25 ? "stroll" : "trot", still: "stand", pause: 600 + rnd() * 3200 };
    }

    // Chasing the foam like the real Estelita: she runs after the water when it pulls back, then dashes side
    // to side along the foam line biting at it (head lunges, snapping jaws, foam flying), with play bows in
    // between; when a wave comes in she hops back and waits for the next one. All of it follows the real
    // swash (FM.beach.shoreline / receding), so she bites where the foam is.
    function playGoal(t, env, s) {
      const P = dog.play || (dog.play = { mode: "approach", until: 0, x: clamp(dog.x, 300, 1000), dir: rnd() < 0.5 ? -1 : 1 });
      // She plays along the shore: each run carries on the way she was going, and turns back at the ends.
      const along = (min, max) => {
        if (rnd() < 0.2) P.dir = -P.dir;
        let x = dog.x + P.dir * (min + rnd() * (max - min)) * ppm;
        if (x < 320 || x > 980) {
          P.dir = -P.dir;
          x = dog.x + P.dir * (min + rnd() * (max - min)) * ppm;
        }
        return clamp(x, 300, 1000);
      };
      const foamHere = foamAt(dog.x, t, env);
      const receding = FM.beach.receding(t, env.waves);
      const ppm = FM.space.ppm(dog.y);
      const line = (x) => foamAt(x, t, env) + (receding ? 0.25 : 0.6) * ppm; // close behind the water going out, waiting for it coming in
      // The water coming in: she turns to it and bites the foam as it arrives, then hops back when it reaches
      // her paws.
      // Every move has its condition: she bites only with the foam within her nose's reach; when the water pulls
      // away from her mouth she goes after it, straight down the beach, not along it.
      const gap = dog.y - foamHere;
      const inReach = gap > 0 && gap < BITE_REACH_M * ppm;
      if (P.mode === "bite" && gap > BITE_REACH_M * 1.3 * ppm) {
        P.mode = "approach";
        P.x = along(0.5, 1);
        P.snapped = false;
      }
      // The water turning to come in: she gets ready for it (turns to it, front down) a little before it is in reach.
      if (!receding && P.mode !== "retreat" && P.mode !== "bite" && gap > 0 && gap < BITE_READY_M * ppm && dog.speed < 60) startBite(P, t);
      if (!receding && gap < BACK_OFF_M * ppm && P.mode !== "retreat") {
        P.mode = "retreat";
        P.until = t + 1200;
        // Back up the beach on a diagonal, still running along the shore the way she was going.
        P.x = along(0.8, 1.6);
        dog.hopAt = t;
      }
      if (P.mode === "retreat") {
        if (t > P.until && receding) {
          P.mode = "approach";
          P.x = along(0.8, 1.6);
        }
        return { at: [P.x, foamAt(P.x, t, env) + 0.45 * ppm], face: null, gait: "run", still: "alert" };
      }
      // Running after the foam with it in reach in front of her nose, she snaps at it on the run.
      if ((P.mode === "approach" || P.mode === "dash") && inReach && dog.speed > 30 && Math.sin(dog.heading) < -0.3 && t > (P.runSnapNext || 0)) {
        P.runSnapUntil = scheduleSnaps(t + SNAP_LEAD * 1000 + 30, 1);
        P.runSnapNext = P.runSnapUntil + 1500 + rnd() * 1500;
      }
      if (P.mode === "approach") {
        if (Math.abs(dog.y - line(dog.x)) < 12 && Math.abs(dog.x - P.x) < 20) P.mode = "pick";
        return { at: [P.x, line(P.x)], face: null, gait: "run", still: "alert" };
      }
      if (P.mode === "pick") {
        const r = rnd();
        if (!inReach) {
          P.mode = "approach";
          P.x = along(0.5, 1);
        } else if (r < 0.55) {
          // Her favourite: a run along the foam line, parallel to the shore (the beach is open that way).
          P.mode = "dash";
          P.x = along(1, 2.5);
        } else if (r < 0.87 && !receding) {
          startBite(P, t);
        } else {
          P.mode = "bow";
          P.until = t + 1000 + rnd() * 700;
        }
      }
      if (P.mode === "dash") {
        if (Math.abs(dog.x - P.x) < 10 && inReach && !receding) startBite(P, t);
        return { at: [P.x, line(P.x)], face: null, gait: "run", still: "alert" };
      }
      if (P.mode === "bite") {
        // Facing the water a little to one side, front down and rear up, she snaps at the white band where it
        // is: a short burst of lunges, snout down to the foam and straight back up with foam flying, never a
        // head held down at the water (#398). Then she is off again, along the shore after the foam.
        const face = -Math.PI / 2 + P.side * 0.6;
        if (inReach && !P.reachAt) P.reachAt = t;
        if (!P.snapped && inReach && dog.still.name === "bow" && dog.still.k > 0.25 && Math.abs(angleTo(dog.heading, face)) < BITE_FACING) {
          P.until = scheduleSnaps(t + SNAP_LEAD * 1000 + 30, 2) + BITE_FOLLOW_MS;
          P.snapped = true;
        }
        // No snap could start (the foam out of reach, or still turning to it): she runs on instead of waiting.
        const stuck = !P.snapped && ((P.reachAt && t > P.reachAt + BITE_START_MS) || t > P.start + BITE_WAIT_MS);
        if ((P.snapped && t > P.until) || stuck) {
          P.snapped = false;
          if (inReach && !receding) {
            P.mode = "dash";
            P.x = along(1, 2.5);
          } else {
            P.mode = "approach";
            P.x = along(0.5, 1);
          }
          return { at: [P.x, line(P.x)], face: null, gait: "run", still: "alert" };
        }
        // She stops where she is and reaches for the foam from there.
        return { at: [dog.x, dog.y], face, gait: "trot", still: "bow" };
      }
      if (t > P.until) P.mode = "pick";
      return { at: [dog.x, line(dog.x)], face: null, gait: "trot", still: P.mode === "bow" ? "bow" : "alert" };
    }

    // A burst of n snaps from `at`; returns when the last one is over.
    function scheduleSnaps(at, n) {
      let when = at;
      for (let i = 0; i < n; i++) {
        dog.snaps.push({ at: when, side: rnd() < 0.5 ? -1 : 1, fired: false });
        if (i < n - 1) when += SNAP_MS + SNAP_LEAD * 1000 + 60 + rnd() * 80; // the head back up in between
      }
      return when + SNAP_MS;
    }

    // She turns to the water to snap at the foam (on the side she was going).
    function startBite(P, t) {
      P.mode = "bite";
      P.start = t;
      P.reachAt = 0;
      P.snapped = false;
      P.side = Math.cos(dog.heading) >= 0 ? 1 : -1;
    }

    function setStill(name) {
      if (dog.still.name === name) return;
      const down = (LOW[name] || 0) > (LOW[dog.still.name] || 0);
      // Lying down and getting up take their time; small changes between standing poses are quicker.
      const dur = LOW[name] || LOW[dog.still.name] ? 1.15 : 0.7;
      dog.still = { name, from: dog.stillPose, k: 0, down, dur, prev: dog.still.name };
    }

    // On her feet: not lying or sitting, and not still getting up from it (a pivot then would pop the hips up).
    function upright() {
      return !LOW[dog.still.name] && (dog.still.k >= 1 || !LOW[dog.still.prev]);
    }

    // An action always does something: asleep, she wakes up first; lying down, she gets up for the ones done
    // standing. She does it once she is on her feet, and afterwards the state (rounds, autopilot or "a mano")
    // takes her back, to bed if it says so.
    const IN_PLACE = ["bark", "look_at_camera", "head_tilt", "shake", "sniff"]; // done standing, where she is
    const AWAKE_MS = 14000; // how long the bed waits after an action woke her up
    const WAKE_MAX_MS = 4000; // an action waiting for her to stand never waits longer than this

    const MOVES = ["sit", "lie_down", "zoomies", "wander"]; // these take her somewhere or set her pose
    const ON_FEET = ["sniff", "shake"]; // these cannot be done sitting either
    const ACTION_MS = 4500; // how long she stays on her feet for an in-place action

    function runActions(t, env) {
      const asleep = dog.sleepDepth.x > 0.3;
      const low = LOW[dog.still.name] || 0;
      for (const action of dog.actions) {
        const getsUp = IN_PLACE.includes(action) && (asleep || low >= LOW.down || (low > 0 && ON_FEET.includes(action)));
        if (asleep || getsUp || low >= LOW.down) report({ kind: "wake", action, asleep });
        else report({ kind: "estelita_action", action });
        if (asleep || low >= LOW.down) dog.awakeUntil = Math.max(dog.awakeUntil, t + AWAKE_MS);
        if (getsUp) {
          // Gets up first (a stretch through sitting), does it once on her feet, then her state takes over.
          dog.waking.push(action);
          dog.wakeDeadline = t + WAKE_MAX_MS;
          dog.standUntil = t + WAKE_MAX_MS + ACTION_MS;
          setStill("stand");
          continue;
        }
        perform(action, t, env);
      }
      dog.actions.length = 0;
    }

    // Actions waiting for her to be on her feet run as soon as she is (or after WAKE_MAX_MS anyway).
    function runWaking(t, env) {
      const up = dog.sleepDepth.x < 0.15 && dog.still.name === "stand" && dog.still.k > 0.9;
      if (!up && t < dog.wakeDeadline) return;
      for (const action of dog.waking) perform(action, t, env);
      dog.waking.length = 0;
    }

    function perform(action, t, env) {
      if (MOVES.includes(action)) dog.sniffAsked = 0; // a new walk or pose replaces a sniff waiting to be done
      if (action === "bark") scheduleBarks(t, 2);
      else if (action === "look_at_camera") dog.cam = { start: t, end: t + 4200, tilt: (rnd() < 0.5 ? -1 : 1) * 0.28, asked: true };
      else if (action === "head_tilt") dog.tilt = { until: t + 1800, amount: (rnd() < 0.5 ? -1 : 1) * 0.32 };
      else if (action === "shake") {
        dog.shake = SHAKE_S;
        dog.shakeWet = dog.wet > 0.3;
        dog.rainBurst = false;
      } else if (action === "sniff") {
        if (nearSea(t, env)) {
          // Never at the water line (it would look like drinking the sea, #398): a few steps up the beach first,
          // toward the middle and the camera, where the overlay cards leave the sand free and the swash never
          // reaches, and the sniff there. Already there, a step further, and her back to the sea.
          const x = clamp(dog.x, 500, 880);
          const foam = foamAt(x, t, env);
          dog.stroll = { at: validSpot(x, Math.max(foam + SNIFF_BACK_M * FM.space.ppm(foam), SNIFF_ROW, dog.y + SNIFF_OFF_PX), t, env), face: Math.PI / 2, gait: "trot", still: "stand" };
          dog.strollUntil = t + SNIFF_STEP_MS + SNIFF_MS;
          dog.sniffAsked = t + SNIFF_STEP_MS;
          dog.forced = null;
          dog.zoomUntil = 0;
        } else dog.sniffUntil = t + SNIFF_MS;
      }
      else if (action === "sit" || action === "lie_down") {
        dog.forced = { at: validSpot(dog.x, dog.y, t, env), still: action === "sit" ? "sit" : "down", until: t + 25000 };
        dog.zoomUntil = 0;
        dog.strollUntil = 0;
      } else if (action === "zoomies") {
        dog.zoomUntil = t + 9000;
        dog.forced = null;
        dog.strollUntil = 0;
      } else if (action === "wander") {
        // A short walk somewhere else, even when her state would keep her in place (asleep, sitting).
        // Somewhere a few meters away, never a spot she is already standing on.
        let at = null;
        for (let i = 0; i < 8 && (!at || Math.hypot(at[0] - dog.x, at[1] - dog.y) < 160); i++) at = validSpot(260 + rnd() * 760, 560 + rnd() * 100, t, env);
        dog.stroll = { at, face: null, gait: "stroll", still: "alert" };
        dog.strollUntil = t + 12000;
        dog.forced = null;
        dog.zoomUntil = 0;
      }
    }

    // ---- her whims alone (#556) ----------------------------------------------------------------------------
    // scene/whims.js says which and when; here each phase sets a goal and a still pose that go through the same
    // steering, setStill and springs as everything else, so nothing snaps. Anything that comes first (a visit, a
    // friend, a greeting, the chat's or the Laboratorio's state or action, the rain) ends it: the springs carry
    // her out of it in WHIM_END_MS before she goes.
    const PIER_SPOT = [230, 470]; // far away to her left: the pier and its fisherman
    const IN_PLACE_WHIMS = { dig: 1, roll: 1, stretch: 1, scratch: 1 };
    const WHIM_STILL = {
      dig: { start: "bow", dig: "bow", sniff: "stand" },
      roll: { down: "down", roll: "down", up: "stand", shake: "stand" },
      stretch: { bow: "bow", down: "down", yawn: "down" },
      scratch: { sit: "sit", scratch: "sit", end: "sit" },
      stick: { find: "stand", pick: "stand", toss: "alert", fetch: "stand", carry: "alert", drop: "stand" },
      gulls: { stalk: "bow", run: "alert", watch: "alert" },
      joy_run: { start: "bow", run: "alert", end: "stand" },
      look_far: { walk: "alert", look: "alert", end: "stand" },
    };
    // The phases with a pose of their own on top of the still pose (paws scraping, wriggling, a leg up…).
    const WHIM_FX = { "dig.dig": 1, "roll.roll": 1, "scratch.scratch": 1, "stretch.yawn": 1, "gulls.stalk": 1, "look_far.look": 1 };
    const WHIM_END_MS = 700;
    let whimShelter = false; // under the umbrella in the rain, as of the last frame
    let whimAsked = null; // a whim the Laboratorio asked for, started on the next frame

    function whimPhase() {
      const W = dog.whim;
      return W ? whims.WHIMS[W.id].phases[Math.min(W.phase, whims.WHIMS[W.id].phases.length - 1)].id : null;
    }

    function faceTo(p) {
      return Math.atan2((p[1] - dog.y) / K, p[0] - dog.x);
    }

    function startWhim(id, t, env, shelter) {
      const W = { id, phase: 0, at: t, x0: dog.x, y0: dog.y, state: env.estelita, shelter, ending: false, endAt: 0, arrivedAt: 0, lookAt: null };
      const g = FM.space.toGround(dog.x, dog.y);
      const away = (m, dir) => {
        const p = FM.space.fromGround(g.X + Math.cos(dir) * m, Math.max(1.2, g.Z + Math.sin(dir) * m));
        return validSpot(p[0], p[1], t, env);
      };
      const seen = env.life && env.life.sights ? env.life.sights(dog.x, dog.y) : null;
      if (id === "stick") {
        const at = away(1.5 + rnd() * 1.5, rnd() * Math.PI * 2);
        dog.prop = { kind: rnd() < 0.5 ? "stick" : "shell", x: at[0], y: at[1], ground: at[1], vx: 0, vy: 0, held: false, flying: false, fade: 1, angle: (rnd() - 0.5) * 0.8 };
        W.carry = away(2 + rnd() * 1.5, rnd() * Math.PI * 2);
      } else if (id === "gulls") {
        const gull = seen && seen.gull;
        const x = gull ? gull[0] : clamp(dog.x + (rnd() - 0.5) * 300, 320, 960);
        W.target = validSpot(x, gull ? gull[1] : foamAt(x, t, env) + 40, t, env);
        // The stalk stops a few meters short of them (they take off at 2.5 m, scene/life.js).
        const gt = FM.space.toGround(W.target[0], W.target[1]);
        const d = Math.hypot(gt.X - g.X, gt.Z - g.Z);
        W.stalk = d > 4 ? away(d - 3.5, Math.atan2(gt.Z - g.Z, gt.X - g.X)) : [dog.x, dog.y];
      } else if (id === "joy_run") {
        W.spots = [away(3 + rnd() * 2, rnd() * Math.PI * 2), away(2 + rnd() * 2, rnd() * Math.PI * 2), [dog.x, dog.y]];
        W.i = 0;
      } else if (id === "look_far") {
        W.target = seen && seen.person && rnd() < 0.6 ? [seen.person[0], seen.person[1]] : PIER_SPOT;
        const gt = FM.space.toGround(W.target[0], Math.max(W.target[1], FM.space.HORIZON + 30));
        W.walk = away(1.2 + rnd(), Math.atan2(gt.Z - g.Z, gt.X - g.X));
      }
      dog.whim = W;
      report({ kind: "estelita_whim", whim: id });
    }

    // Cut short: what she holds falls to the sand, and the springs bring her out of it.
    function endWhim(t) {
      const W = dog.whim;
      if (!W || W.ending) return;
      W.ending = true;
      W.endAt = t + WHIM_END_MS;
      dropProp();
    }

    function finishWhim() {
      const W = dog.whim;
      dropProp();
      dog.whim = null;
      if (W && !IN_PLACE_WHIMS[W.id]) dog.goal = null; // she moved: back to her state from where she is
    }

    // A prop in her mouth falls from it to the sand below (always on an anchor: her mouth, an arc, the sand).
    function dropProp() {
      const P = dog.prop;
      if (!P || !P.held) return;
      const m = dog.body && dog.body.mouth;
      P.held = false;
      P.flying = true;
      P.vx = 0;
      P.vy = 0;
      if (m) {
        P.x = m.x;
        P.y = m.y;
        P.ground = m.gy;
      }
    }

    function stepProp(dt) {
      const P = dog.prop;
      if (!P) return;
      if (P.held && dog.body) {
        P.x = dog.body.mouth.x;
        P.y = dog.body.mouth.y;
        P.ground = dog.body.mouth.gy;
      } else if (P.flying) {
        P.vy += 900 * dt;
        P.x = clamp(P.x + P.vx * dt, 150, 1160);
        P.y += P.vy * dt;
        if (P.y >= P.ground) {
          P.y = P.ground;
          P.flying = false;
        }
      } else if (!dog.whim || dog.whim.id !== "stick") {
        P.fade -= dt / 20; // left on the sand, it fades after a while
        if (P.fade <= 0) dog.prop = null;
      }
    }

    function stepWhim(t) {
      const W = dog.whim;
      if (W.ending) {
        if (t > W.endAt) finishWhim();
        return;
      }
      const phases = whims.WHIMS[W.id].phases;
      const ph = phases[W.phase];
      const elapsed = t - W.at;
      const there = W.arrivedAt && t - W.arrivedAt > 250;
      if (W.id === "joy_run" && ph.id === "run" && there && W.i < W.spots.length - 1) {
        W.i++;
        W.arrivedAt = 0;
      }
      if (W.id === "stick" && ph.id === "toss" && dog.prop && dog.prop.held && elapsed > 450) {
        // A toss of the head: it flies a meter or so ahead of her and lands on the sand.
        const P = dog.prop;
        const ppm = FM.space.ppm(dog.y);
        P.held = false;
        P.flying = true;
        P.vx = Math.cos(dog.heading) * (1.1 + rnd() * 0.6) * ppm;
        P.vy = -200 - rnd() * 60;
        P.ground = clamp(P.ground + Math.sin(dog.heading) * 0.3 * ppm * K, FM.space.HORIZON + 60, 676);
        // Never onto the sand under the overlay cards (she would follow it there): the other way instead.
        if (inNoStop(P.x + P.vx * 0.6, P.ground)) P.vx = -P.vx;
      }
      const walks = W.id === "gulls" ? ph.id !== "watch" : W.id === "look_far" ? ph.id === "walk" : W.id === "stick" ? ph.id === "find" || ph.id === "carry" : false;
      const fetched = W.id === "stick" && ph.id === "fetch" && W.arrivedAt && t - W.arrivedAt > 900;
      if (elapsed < ph.ms && !(walks && there) && !fetched) return;
      // Her time for it is up and her mouth still on its way down to it: she finishes, so it never jumps to her mouth.
      const prop = dog.prop;
      if (W.id === "stick" && ph.id === "fetch" && prop && dog.picking && dog.body && elapsed < ph.ms + FETCH_LATE_MS
        && Math.hypot(prop.x - dog.body.mouth.x, prop.y - dog.body.mouth.y) > FETCH_NEAR_PX) return;
      if (W.id === "stick" && (ph.id === "pick" || ph.id === "fetch") && dog.prop) {
        dog.prop.held = true;
        dog.prop.flying = false;
      }
      if (W.id === "stick" && ph.id === "drop") dropProp();
      W.phase++;
      W.at = t;
      W.arrivedAt = 0;
      if (W.phase >= phases.length) {
        finishWhim();
        return;
      }
      if (W.id === "roll" && phases[W.phase].id === "shake") {
        dog.shake = 1.1; // the sand off her coat (dry: no drops)
        dog.shakeWet = false;
      }
    }

    // Where she goes and how she stands for the phase she is in.
    function whimGoal(t) {
      const W = dog.whim;
      const p = whimPhase();
      const still = WHIM_STILL[W.id][p] || "stand";
      const here = { at: [dog.x, dog.y], face: null, gait: "trot", still };
      W.lookAt = null;
      if (IN_PLACE_WHIMS[W.id]) return { at: [W.x0, W.y0], face: null, gait: "trot", still };
      if (W.id === "stick") {
        const P = dog.prop;
        if (!P) return here;
        if (p === "find" || (p === "fetch" && !P.flying)) {
          const spot = pickupSpot(dog.x, dog.y, [P.x, P.y], scaleAt(P.y));
          const near = Math.hypot((spot[0] - dog.x) / scaleAt(dog.y), (spot[1] - dog.y) / (K * scaleAt(dog.y))) * UNIT_M;
          if (near < PICKUP_NEAR_M || W.arrivedAt) dog.picking = [P.x, P.y];
          return { at: dog.picking ? [dog.x, dog.y] : spot, face: null, gait: p === "fetch" ? "trot" : "stroll", still: "stand" };
        }
        if (p === "pick") dog.picking = [P.x, P.y];
        if (p === "drop" && dog.body) dog.picking = [dog.body.mouth.gx, dog.body.mouth.gy];
        if (p === "carry") return { at: W.carry, face: null, gait: "trot", still };
        return here;
      }
      if (W.id === "gulls") {
        if (p === "stalk") return { at: W.stalk, face: null, gait: "stroll", still };
        if (p === "run") return { at: W.target, face: null, gait: "run", still };
        W.lookAt = W.target;
        return here;
      }
      if (W.id === "joy_run") return p === "run" ? { at: W.spots[W.i], face: null, gait: "run", still } : here;
      // look_far
      if (p === "walk") return { at: W.walk, face: null, gait: "stroll", still };
      W.lookAt = W.target;
      return p === "look" ? { ...here, face: faceTo(W.target) } : here;
    }

    // What comes first takes her from a whim, and when she is free and calm the scheduler may start the next one.
    function whimTick(dt, t, env, state, interest) {
      const shelter = Boolean(interest && interest.shelter);
      whimShelter = shelter;
      const W = dog.whim;
      const sleepy = (state === "sleeping" && t > dog.awakeUntil) || (!W && dog.sleepDepth.x > 0.3);
      const lively = (W && !W.ending && whims.WHIMS[W.id].lively) || state === "trotting" || state === "chasing_foam" || dog.speed > 160;
      whimClock.tick(dt * 1000, t, sleepy ? "asleep" : lively ? "lively" : "calm");
      const taken = Boolean(
        (interest && !interest.shelter && (interest.kind === "greet" || interest.kind === "visit"))
        || (interest && interest.kind === "dog" && t < dog.approachUntil)
        || dog.actions.length || dog.waking.length || dog.forced || t < dog.zoomUntil || (dog.stroll && t < dog.strollUntil) || dog.sniffAsked,
      );
      if (whimAsked) {
        const id = whimAsked;
        whimAsked = null;
        if (W) finishWhim();
        if (!(shelter && whims.WHIMS[id].lively)) {
          // The Laboratorio's button: she drops what she was doing (a walk, a pose) and does it now.
          dog.forced = null;
          dog.zoomUntil = 0;
          dog.strollUntil = 0;
          if (state === "sleeping" || dog.sleepDepth.x > 0.3) dog.awakeUntil = Math.max(dog.awakeUntil, t + whims.lengthOf(id) + AWAKE_MS);
          whimClock.started(id, t);
          startWhim(id, t, env, shelter);
          return;
        }
      }
      if (W) {
        if (taken || sleepy || state !== W.state || W.shelter !== shelter) endWhim(t);
        if (dog.whim) stepWhim(t);
        return;
      }
      // Under the umbrella a whim never overlaps one of its moments or the shake after an outing (#618).
      const settled = dog.speed < 3 && dog.still.k >= 1 && t - dog.hopAt > 2000 && !dog.play && (!shelter || (dog.still.name === "down" && !dog.moment && !dog.rainShake));
      const free = !taken && !sleepy && (whims.CALM_STATES.includes(state) || shelter) && settled;
      // Out in the rain (an outing the chat asked for, #618) she starts none: only under the umbrella.
      const id = whimClock.poll(t, { free, hour: env.hour, period: env.period, rain: shelter || raining(weatherOf(env)), underUmbrella: shelter, exclude: nearSea(t, env, 0.5) ? ["dig", "roll"] : [] });
      if (id) startWhim(id, t, env, shelter);
    }

    // The pose of a whim's own phase on top of her pose, by `a` (0..1, on a spring), so it eases in and out.
    function whimPose(pose, fx, a, t) {
      if (fx === "dig.dig") {
        const s = Math.sin(t / 85);
        return { ...pose, fl: [pose.fl[0] + 7 * s * a, pose.fl[1] + a * (3 + 3 * s)], fr: [pose.fr[0] - 7 * s * a, pose.fr[1] + a * (3 - 3 * s)] };
      }
      if (fx === "roll.roll") {
        const w = (k) => a * (12 + 4 * Math.sin(t / 150 + k));
        return {
          ...pose, hip: [pose.hip[0], pose.hip[1] - 6 * a], tilt: pose.tilt + 0.12 * a * Math.sin(t / 380),
          fl: [pose.fl[0], pose.fl[1] + w(0)], fr: [pose.fr[0], pose.fr[1] + w(1.6)], hl: [pose.hl[0], pose.hl[1] + w(3.1)], hr: [pose.hr[0], pose.hr[1] + w(4.7)],
        };
      }
      if (fx === "scratch.scratch") return { ...pose, hl: [pose.hl[0] + 26 * a, pose.hl[1] + a * (22 + 4 * Math.sin(t / 48))] };
      if (fx === "gulls.stalk") return { ...pose, hip: [pose.hip[0], pose.hip[1] - 14 * a], ears: pose.ears + 0.1 * a };
      if (fx === "look_far.look") return { ...pose, ears: pose.ears + 0.1 * a };
      return pose;
    }

    // One of the shelter's moments, never the last one again (#618).
    function startMoment(t) {
      const kinds = MOMENTS.filter((k) => k !== dog.lastMoment);
      const kind = kinds[Math.floor(rnd() * kinds.length)];
      dog.moment = { kind, start: t, end: t + MOMENT_MS[kind] };
      dog.lastMoment = kind;
      dog.moments++;
      dog.nextMoment = t + MOMENT_EVERY_MS[0] + rnd() * (MOMENT_EVERY_MS[1] - MOMENT_EVERY_MS[0]);
      if (kind === "head_tilt") dog.tilt = { until: t + 1800, amount: (rnd() < 0.5 ? -1 : 1) * 0.3 }; // at the patter on the canopy
      else if (kind === "look_at_camera") dog.cam = { start: t, end: t + MOMENT_MS[kind], tilt: (rnd() < 0.5 ? -1 : 1) * 0.24, asked: true };
      else if (kind === "turn_over") dog.shelterFlip = !dog.shelterFlip;
    }

    function update(dt, t, env) {
      const state = env.estelita;
      const asleep = dog.sleepDepth.x > 0.3;
      if (dog.actions.length && dog.whim) endWhim(t); // an action comes first
      if (dog.actions.length) runActions(t, env);
      if (dog.waking.length) runWaking(t, env);
      dog.lastT = t;
      // A greeting from the chat (#514): awake, a short wag and a look toward the bubbles; asleep, nothing.
      if (dog.greetAsked) {
        dog.greetAsked = false;
        if (!asleep) dog.greetedUntil = t + GREETED_MS;
      }
      if (asleep) dog.greetedUntil = 0;

      // ---- what catches her attention ---------------------------------------------------------------
      // A viewer's visit (greet, play, treat, pet) wakes her up; nothing else does.
      const seen = env.life ? env.life.interest(dog.x, dog.y, t) : null;
      const interest = seen && (state !== "sleeping" || seen.wake) ? seen : null;
      if (interest && (!dog.focus || dog.focus.id !== interest.id)) {
        if (interest.kind === "dog") {
          if (rnd() < 0.65) scheduleBarks(t + 500 + rnd() * 900, 1 + Math.floor(rnd() * 3));
          if (state !== "sitting" || rnd() < 0.3) dog.approachUntil = rnd() < 0.6 ? t + 3500 + rnd() * 3500 : 0;
        } else if (interest.kind === "bird") {
          if (rnd() < 0.25) scheduleBarks(t + 400 + rnd() * 700, 1);
          if (state === "chasing_foam" || (state === "trotting" && rnd() < 0.4)) dog.chaseUntil = t + 2500;
        } else if ((interest.kind === "greet" || interest.kind === "visit") && rnd() < 0.35) {
          scheduleBarks(t + 300 + rnd() * 400, 1);
        } else if (interest.kind === "family" && state !== "sitting" && rnd() < 0.3) {
          // A beach group's ball or someone in the water (scene/families.js): now and then a few steps closer.
          dog.approachUntil = t + 3000 + rnd() * 3000;
          dog.watchAt = [dog.x + (interest.x - dog.x) * 0.3, dog.y + (interest.y - dog.y) * 0.3];
        }
      }
      dog.focus = interest;
      // #554: someone walking past close by (scene/life.js nearestPasser): awake and on her feet or sitting, she
      // turns her head and ears to them; asleep or lying down, she does not move.
      const passer = !asleep && !(LOW[dog.still.name] >= LOW.down) && env.life && env.life.nearestPasser ? env.life.nearestPasser(dog.x, dog.y) : null;
      dog.passer = passer;
      // The flank toward whoever is with her (for where a hand touches her).
      if (interest && interest.x !== undefined) {
        const dx = interest.x - dog.x;
        const dz = (interest.y - dog.y) / K;
        dog.touchSide = -dx * Math.sin(dog.heading) + dz * Math.cos(dog.heading) >= 0 ? 1 : -1;
      }
      // Being petted: she leans into the hand, half closes her eyes, relaxes her ears and wags.
      spring(dog.petted, interest && interest.petted ? 1 : 0, dt, 8, 5);
      // Sheltering from the rain under the umbrella: the ears go down (she never gets wet there).
      spring(dog.sheltered, interest && interest.shelter ? 1 : 0, dt, 5, 4);
      // Rain (#618): under the canopy (at her spot there) she stays dry; anywhere else it falls on her.
      const rainOn = raining(weatherOf(env));
      const inShelter = Boolean(interest && interest.shelter && interest.spot && underCanopy(interest.spot));
      if (!(interest && interest.shelter)) {
        dog.rainShake = null;
        dog.rainShook = false; // out again: the next time back she shakes again
      }
      // Awake under the umbrella, a small moment now and then (#618); none asleep, while she shakes or out of it.
      const resting = inShelter && !dog.rainShake && !asleep && state !== "sleeping";
      if (!resting) {
        if (!inShelter || asleep || state === "sleeping") {
          dog.moment = null;
          dog.nextMoment = 0;
        }
      } else if (!dog.nextMoment) dog.nextMoment = t + MOMENT_FIRST_MS[0] + rnd() * (MOMENT_FIRST_MS[1] - MOMENT_FIRST_MS[0]);
      else if (!dog.moment && !dog.whim && t >= dog.nextMoment && dog.speed < 3) startMoment(t);
      if (dog.moment && t > dog.moment.end) dog.moment = null;
      // Back wet under the umbrella (#618): she plants her feet and shakes 2 or 3 bursts, once, then lies down.
      if (inShelter && !dog.rainShake && !dog.rainShook && dog.wet > SHAKE_FROM && !asleep) {
        dog.rainShake = { n: 2 + (rnd() < 0.5 ? 1 : 0), done: 0, next: t + 300 };
        dog.rainShook = true;
        dog.shakes = 0;
      }
      if (!asleep && state !== "sleeping" && t > dog.nextBark) {
        scheduleBarks(t, 1 + Math.floor(rnd() * 2));
        dog.nextBark = t + 120000 + rnd() * 180000;
      }
      if (whimClock) whimTick(dt, t, env, state, interest);

      // ---- where to go ------------------------------------------------------------------------------
      if (state !== dog.goalState || !dog.goal) {
        dog.goal = chooseGoal(state, t, env);
        dog.goalState = state;
        dog.goalUntil = 0;
      }
      let goal = dog.goal;
      const wasPicking = dog.picking;
      dog.picking = null; // only while a pickup is what she is doing (below)
      if (dog.forced && t > dog.forced.until) dog.forced = null;
      if (t < dog.zoomUntil) {
        if (!dog.zoom || Math.hypot(dog.x - dog.zoom.at[0], dog.y - dog.zoom.at[1]) < 20) {
          dog.zoom = { at: validSpot(200 + rnd() * 900, 500 + rnd() * 160, t, env), face: null, gait: "run", still: "alert" };
        }
        goal = dog.zoom;
      } else if (t < dog.strollUntil && dog.stroll) {
        goal = dog.stroll;
      } else if (dog.forced) {
        goal = { at: dog.forced.at, face: null, gait: "trot", still: dog.forced.still };
      } else if (interest && interest.kind === "greet") {
        goal = { at: [interest.spot[0], interest.spot[1]], face: Math.atan2((interest.y - interest.spot[1]) / K, interest.x - interest.spot[0]), gait: "trot", still: "sit" };
      } else if (interest && interest.kind === "visit") {
        // The beach says where to be, how to get there and how to wait: sit for a treat, lie down for a belly
        // rub, run after the ball. She faces the visitor unless she is chasing (or the beach gives a facing).
        const face = interest.face === null ? null : typeof interest.face === "number" ? interest.face : Math.atan2((interest.y - interest.spot[1]) / K, interest.x - interest.spot[0]);
        goal = { at: [interest.spot[0], interest.spot[1]], face, gait: interest.gait || "trot", still: interest.still || "sit", visit: true, exact: typeof interest.face === "number" };
        // Back wet under the umbrella she stays on her feet until she has shaken it off (#618).
        // Standing she is too big for her spot by the pole: she shakes where she stopped, already under the canopy.
        if (interest.shelter && dog.rainShake) goal = { ...goal, at: dog.rainShake.at || (dog.rainShake.at = [dog.x, dog.y]), still: "stand" };
        else if (interest.shelter) {
          // Her moments there: turned the other way (she gets up, turns and lies down again), sitting up to look.
          if (dog.shelterFlip && typeof goal.face === "number") goal.face = Math.PI - goal.face;
          const m = dog.moment;
          if (m && m.kind === "sit_up_look_sea") goal.still = "sit";
          if (m && m.kind === "turn_over" && t < m.start + 1800) goal = { ...goal, at: [dog.x, dog.y], still: "stand" };
        }
        if (interest.pickup) {
          // Something to pick up (the fetch ball): she goes to stand short of it by her mouth's reach, then stops
          // there and reaches down to it.
          const spot = pickupSpot(dog.x, dog.y, interest.pickup, scaleAt(interest.pickup[1]));
          const near = Math.hypot((spot[0] - dog.x) / scaleAt(dog.y), (spot[1] - dog.y) / (K * scaleAt(dog.y))) * UNIT_M;
          if (near < PICKUP_NEAR_M || (wasPicking && near < PICKUP_NEAR_M * 2)) dog.picking = interest.pickup;
          goal = { ...goal, at: dog.picking ? [dog.x, dog.y] : spot, face: null, still: "stand" };
        }
      } else if (interest && interest.kind === "dog" && t < dog.approachUntil) {
        const side = Math.sign(dog.x - interest.x) || 1;
        goal = { at: validSpot(interest.x + side * 110, interest.y + 10, t, env), face: null, gait: "trot", still: "alert" };
      } else if (interest && interest.kind === "family" && t < dog.approachUntil && dog.watchAt) {
        // A little closer to watch, on the sand (validSpot keeps her out of the water), never up to their ball.
        goal = { at: validSpot(dog.watchAt[0], dog.watchAt[1], t, env), face: null, gait: "stroll", still: "alert" };
      } else if (interest && interest.kind === "bird" && t < dog.chaseUntil) {
        goal = { at: [interest.x, interest.y + 6], face: null, gait: "run", still: "alert" };
      } else if (state === "chasing_foam") {
        goal = playGoal(t, env, scaleAt(dog.y));
      }
      if (state !== "chasing_foam") dog.play = null;
      const whimGoalNow = dog.whim && !dog.whim.ending ? whimGoal(t) : null;
      if (whimGoalNow) goal = whimGoalNow;

      const s = scaleAt(dog.y);
      const gdx = (goal.at[0] - dog.x) / s;
      const gdz = (goal.at[1] - dog.y) / (K * s);
      const dist = Math.hypot(gdx, gdz);
      const arrived = dist < 5;
      // Settling in front of someone to sit or lie down for them: she already takes the room of a dog sitting.
      dog.settling = Boolean(goal.visit && LOW[goal.still] && dist < 0.6 / UNIT_M);
      if (whimGoalNow && arrived && dog.speed < 3 && !dog.whim.arrivedAt) dog.whim.arrivedAt = t;

      // A goal reached: chasing re-aims with the waves, wandering pauses and picks the next spot.
      if (arrived && goal === dog.goal) {
        if (!dog.goalUntil) dog.goalUntil = t + (goal.hold || goal.pause || 0);
        if ((goal.hold || goal.pause) && t > dog.goalUntil && dog.speed < 3) {
          dog.goal = chooseGoal(state, t, env);
          dog.goalUntil = 0;
        }
      }
      if (state === "chasing_foam" && goal === dog.goal && !arrived) {
        // Re-aim when the water turns: toward the foam while it pulls back, up the beach when it comes in.
        const toSea = FM.beach.receding(t, env.waves);
        const foam = foamAt(goal.at[0], t, env);
        const wantsSea = goal.at[1] < foam + 60;
        if (toSea !== wantsSea && rnd() < dt * 2) dog.goal = chooseGoal(state, t, env);
      }

      // ---- sleeping: sit, lie down, head on the paws, then sleep -------------------------------------
      // An action that woke her (or moved her) keeps the bed waiting until it is done; a visit does too.
      const atBed = state === "sleeping" && !goal.visit && goal === dog.goal && t > dog.awakeUntil && !dog.waking.length && Math.hypot(dog.x - BED[0], dog.y - BED[1]) < 6;
      if (atBed && dog.speed < 3) {
        dog.sleepTimer += dt;
        if (!LOW[dog.still.name]) setStill("sit");
        else if (dog.still.name === "sit" && dog.still.k >= 1 && dog.sleepTimer > 1.6) setStill("down");
        else if (dog.still.name === "down" && dog.still.k >= 1 && dog.sleepTimer > 4) setStill("rest");
      } else {
        dog.sleepTimer = 0;
      }
      spring(dog.sleepDepth, dog.still.name === "rest" && dog.still.k > 0.8 ? 1 : 0, dt, 2, 2.8);

      // ---- steering: curved paths with a limited turning rate ----------------------------------------
      const wantsToMove = !arrived;
      if (wantsToMove) setStill("stand");
      const ready = dog.still.name === "stand" && dog.still.k > 0.95 && dog.sleepDepth.x < 0.2;
      const gait = goal.gait;
      let desiredHeading = Math.atan2(gdz, gdx);

      // Nobody is invisible: steer around whoever is ahead (sidestep), slow down when about to touch.
      // The person she is going to greet is her goal, so she only keeps a polite distance from them.
      let room = 1;
      const others = env.life && env.life.obstacles ? env.life.obstacles() : [];
      if (others.length) {
        const me = FM.space.toGround(dog.x, dog.y);
        const greeter = interest && (interest.kind === "greet" || interest.kind === "visit") ? interest.person || interest.id : null;
        for (const o of others) {
          const g = FM.space.toGround(o.x, o.y);
          const d = Math.hypot(g.X - me.X, g.Z - me.Z);
          const touch = (dog.settling ? FOOTPRINT_LOW : FOOTPRINT) + o.r;
          if (d > touch + 1.6) continue;
          const toIt = Math.atan2((o.y - dog.y) / (K * s), (o.x - dog.x) / s);
          const diff = angleTo(desiredHeading, toIt);
          if (o.id !== greeter && Math.abs(diff) < 1.25 && dist > 6) {
            const w = clamp01((touch + 1.6 - d) / 1.6);
            desiredHeading -= (Math.sign(diff) || 1) * w * (1.25 - Math.abs(diff)) * 1.1;
          }
          if (Math.abs(angleTo(dog.heading, toIt)) < 1.1) room = Math.min(room, clamp01((d - touch) / 0.5));
        }
      }
      // #554: someone walking straight at her, close on her row, while she walks her way (not to a visit): she
      // pauses a moment (YIELD_MS, once for each of them) and lets them choose their way round her.
      if (passer && wantsToMove && !goal.visit && !(interest && (interest.kind === "greet" || interest.kind === "visit")) && dog.yieldFor !== passer.id) {
        const me = FM.space.toGround(dog.x, dog.y);
        const g = FM.space.toGround(passer.x, passer.y);
        const toThem = Math.atan2((passer.y - dog.y) / (K * s), (passer.x - dog.x) / s);
        const coming = (me.X - g.X) * (passer.dir || 0) > 0 && Math.abs(g.Z - me.Z) < 0.6 && Math.abs(angleTo(dog.heading, toThem)) < 0.8;
        if (coming && Math.hypot(g.X - me.X, g.Z - me.Z) < YIELD_M) {
          dog.yieldFor = passer.id;
          dog.yieldUntil = t + YIELD_MS;
        }
      }
      if (t < (dog.yieldUntil || 0)) room = 0;
      let omega = 0;
      let looks = false; // turning to what she looks at
      let desiredSpeed = 0;
      if (wantsToMove && ready) {
        const err = angleTo(dog.heading, desiredHeading);
        const rate = dog.speed < 8 ? PIVOT_RATE : TURN_RATE[gait];
        omega = clamp(err * 3, -rate, rate);
        // Slow down in tight turns, so she arcs instead of skidding.
        desiredSpeed = Math.min(SPEED[gait], Math.sqrt(2 * DECEL[gait] * Math.max(0, dist - 3))) * clamp(Math.cos(err), 0.18, 1) * room;
        // Standing, and her way well off where she faces: she turns to it first, stepping on the spot (#703).
        if (dog.speed < PIVOT_SPEED && Math.abs(err) > START_TURN) desiredSpeed = 0;
      } else if (!wantsToMove && goal.face !== null && goal.face !== undefined && dog.speed < 4) {
        // Settle into the final facing by pivoting on the spot, once: then she stays while it is within a look (#703).
        const left = turnOnce(dog.facing, angleTo(dog.heading, goal.face), goal.exact, FACED);
        if (left && upright()) {
          omega = clamp(left * 2.5, -PIVOT_RATE, PIVOT_RATE);
          setStill("stand");
        }
      } else if (!wantsToMove && interest && dog.speed < 4 && upright()) {
        // Turn toward what she is looking at, if it stays there: past what her neck reaches, and then all the way (#703).
        const toIt = Math.atan2((interest.y - dog.y) / (K * s), (interest.x - dog.x) / s);
        const err = angleTo(dog.heading, toIt);
        looks = Math.abs(err) > (dog.turnsToLook ? FACED : 1.3);
        if (looks) omega = clamp(err * 1.5, -PIVOT_RATE * 0.8, PIVOT_RATE * 0.8);
      }
      dog.turnsToLook = looks;
      if (wantsToMove || goal.face === null || goal.face === undefined) dog.facing.faced = false;
      dog.omega = lerp(dog.omega, omega, 1 - Math.exp(-dt * 10));
      dog.heading += dog.omega * dt;

      const dv = desiredSpeed - dog.speed;
      dog.speed += clamp(dv, -DECEL[gait] * dt, ACCEL[gait] * dt);
      if (dog.speed < 0.3 && desiredSpeed === 0) dog.speed = 0;
      const step = dog.speed * dt;
      dog.x += Math.cos(dog.heading) * step * s;
      dog.y += Math.sin(dog.heading) * step * K * s;

      // Gait: the cycle follows the ground covered, plus the little steps of a pivot.
      // Trot and lope time their legs differently: shift between them gently.
      dog.run = lerp(dog.run, clamp01((dog.speed - 200) / 120), 1 - Math.exp(-dt * 3));
      const trotStride = 20 + 0.08 * Math.min(dog.speed, 200);
      const runStride = 70;
      const stride = lerp(trotStride, runStride, dog.run);
      const duty = lerp(0.55, 0.38, dog.run);
      const pivotSteps = Math.abs(dog.omega) * 24 * dt;
      dog.phase = advance(dog.phase, step + pivotSteps, stride, duty);
      const moving = clamp01(Math.max(dog.speed / 22, Math.abs(dog.omega) / 1.2));

      // ---- final still pose ---------------------------------------------------------------------------
      const faced = goal.face === null || goal.face === undefined || dog.facing.faced || Math.abs(angleTo(dog.heading, goal.face)) <= FACED;
      // Asleep, the bed sequence sets her pose; a visit or an action's own goal (sit, lie down, a walk) sets it while it lasts.
      if (arrived && faced && dog.speed < 3 && Math.abs(dog.omega) < 0.15 && (state !== "sleeping" || goal.visit || goal !== dog.goal)) {
        setStill(t < dog.standUntil ? "stand" : goal.still);
      }
      dog.still.k = Math.min(1, dog.still.k + dt / (dog.still.dur || 0.7));
      const target = STILL[dog.still.name];
      dog.stillPose = dog.still.k >= 1 ? target : stagedPose(dog.still.from, target, dog.still.k, dog.still.down);

      let pose = dog.stillPose;
      if (moving > 0) {
        const gaitPose = dog.run > 0 ? mixPose(trot(dog.phase, trotStride), gallop(dog.phase, runStride), dog.run) : trot(dog.phase, trotStride);
        pose = mixPose(pose, gaitPose, ease(moving));
      }
      // A whim's own phase (paws scraping, a leg up to the ear…) eases in and out on a spring; one kind at a time.
      const fxNow = dog.whim && !dog.whim.ending ? `${dog.whim.id}.${whimPhase()}` : null;
      if (fxNow && WHIM_FX && WHIM_FX[fxNow] && (dog.whimFx === fxNow || dog.whimAmt.x < 0.02)) dog.whimFx = fxNow;
      spring(dog.whimAmt, fxNow && dog.whimFx === fxNow ? 1 : 0, dt, 12, 7);
      const wa = dog.whimFx ? clamp(dog.whimAmt.x, 0, 1.2) : 0;
      const fx = wa > 0.001 ? dog.whimFx : null;
      if (fx) pose = whimPose(pose, fx, wa, t);
      if (fxNow === "dig.sniff" && !nearSea(t, env)) dog.sniffUntil = Math.max(dog.sniffUntil, t + 300); // sniffs the hole

      // ---- idle life ----------------------------------------------------------------------------------
      const idle = 1 - moving;
      // Never a sniff at the water line: head down at the sea reads as drinking it (#398); she looks around instead.
      const atSea = nearSea(t, env);
      if (atSea && t < dog.sniffUntil) dog.sniffUntil = 0;
      // A sniff asked at the water: done once she has stepped up the beach (or never, if she could not get away).
      // Well clear of the swash she stops there, without going all the way.
      if (dog.sniffAsked && t < dog.sniffAsked && dog.stroll && !nearSea(t, env, SNIFF_CLEAR_M)) dog.stroll.at = [dog.x, dog.y];
      if (dog.sniffAsked && !atSea && dog.speed < 5 && t < dog.sniffAsked) {
        dog.sniffUntil = t + SNIFF_MS;
        dog.strollUntil = Math.max(dog.strollUntil, t + SNIFF_MS); // she stays there while she sniffs
        dog.sniffAsked = 0;
      } else if (dog.sniffAsked && t >= dog.sniffAsked) dog.sniffAsked = 0;
      // A glance asked by the beach (toward the pier, #576): only where her head looks while she idles.
      if (dog.glanceAsk) {
        dog.glanceDir = dog.glanceAsk.look;
        dog.glanceUntil = t + dog.glanceAsk.ms;
        dog.glanceAsk = null;
      }
      if (t > dog.nextIdle && idle > 0.9 && !asleep && !dog.whim) {
        if (dog.still.name === "stand" && rnd() < 0.35) {
          const length = 2200 + rnd() * 1500;
          if (atSea) {
            dog.look = dog.look > 0 ? -0.35 : 0.35; // at the water she looks along the shore instead
            dog.lookUntil = t + length;
          } else dog.sniffUntil = t + length;
        } else {
          dog.look = (rnd() - 0.5) * 0.9;
          dog.lookUntil = t + 1400 + rnd() * 2200;
        }
        dog.nextIdle = t + 3000 + rnd() * 4500;
      }
      const sniffing = t < dog.sniffUntil && idle > 0.9 && !LOW[dog.still.name];
      pose = { ...pose, hip: [pose.hip[0] + 1.2 * Math.sin(t / 2700) * idle, pose.hip[1] + 0.5 * Math.sin(t / 1900) * idle] };

      // Looking at the camera now and then: head turns to the viewer, tilts, holds, goes back.
      if (!dog.cam && t > dog.nextCam && idle > 0.8 && !asleep && !sniffing && !interest && !dog.whim) {
        const toCam = angleTo(dog.heading, Math.PI / 2);
        if (Math.abs(toCam) < 1.75) dog.cam = { start: t, end: t + 2600 + rnd() * 2200, tilt: (rnd() < 0.5 ? -1 : 1) * (0.22 + rnd() * 0.12) };
        dog.nextCam = t + 16000 + rnd() * 26000;
      }
      if (dog.cam && (t > dog.cam.end || (!dog.cam.asked && (moving > 0.5 || interest)))) dog.cam = null;

      // ---- barks --------------------------------------------------------------------------------------
      let bark = 0;
      for (const b of dog.barks) {
        if (!b.fired && t >= b.at) {
          b.fired = true;
          // The take fits the moment: a playful yip at play (the foam, the fetch ball), a soft one at night.
          const playing = Boolean(dog.play || dog.picking || (interest && interest.pickup));
          const mood = playing ? "play" : env.period === "night" ? "night" : undefined;
          if (sfx && !asleep) sfx.bark("estelita", { pan: (dog.x - 640) / 640, mood });
          if (!asleep && b.first) report({ kind: "bark" }); // once per burst of barks
        }
        bark += barkEnvelope(t, b.at);
      }
      if (asleep) bark = 0;
      let snap = 0;
      let snapSide = 0;
      let lunge = 0; // the head's part of a snap: it starts down a little before the jaws, so they close on the foam
      for (const sn of dog.snaps) {
        const x = (t - sn.at) / 1000;
        if (x < -SNAP_LEAD || x > SNAP_MS / 1000) continue;
        const up = SNAP_MS / 1000 - SNAP_DOWN - SNAP_HOLD;
        const falling = Math.max(0, 1 - (x - SNAP_DOWN - SNAP_HOLD) / up);
        lunge = Math.max(lunge, x < SNAP_DOWN + SNAP_HOLD ? 1 : falling);
        if (x < 0) continue;
        const e = x < SNAP_DOWN ? x / SNAP_DOWN : x < SNAP_DOWN + SNAP_HOLD ? 1 : falling;
        if (e > snap) {
          snap = e;
          snapSide = sn.side;
        }
        if (!sn.fired && x > SNAP_DOWN) {
          // The jaws close on the foam: bits fly from her mouth.
          sn.fired = true;
          const m = dog.headScreen || [dog.x, dog.y - 40];
          for (let i = 0; i < 7; i++) dog.drops.push({ foam: true, size: 1.2 + rnd(), x: m[0] + (rnd() - 0.5) * 10, y: m[1] + 6, vx: (rnd() - 0.5) * 140, vy: -40 - rnd() * 90, life: 0.9 });
        }
      }
      if (dog.snaps.length && t > dog.snaps[dog.snaps.length - 1].at + SNAP_MS + 100) dog.snaps = [];
      spring(dog.snapSide, snapSide * snap, dt, 60, 10);
      dog.snapNow = snap;
      if (dog.barks.length && t > dog.barks[dog.barks.length - 1].at + 600) dog.barks = [];
      bark = Math.min(1, bark);

      // ---- water --------------------------------------------------------------------------------------
      const nearWater = dog.y < foamAt(dog.x, t, env) + 40;
      const rainOut = rainOn && !inShelter;
      dog.wet = clamp01(dog.wet + (nearWater ? dt * 0.4 : rainOut ? dt / RAIN_WET_S : inShelter ? -dt / SHELTER_DRY_S : -dt / 300));
      // Out of the sea and wet, she shakes once where she stops; in the rain the shade's routine does it (below).
      if (!rainOn && !nearWater && dog.wet > 0.55 && dog.speed < 5 && dog.shake <= 0 && state !== "chasing_foam") {
        dog.shake = SHAKE_S;
        dog.shakeWet = true;
        dog.rainBurst = false;
        dog.wet -= 0.35;
      }
      // Up from a rest by a friend, she shakes the sand off (#611): once for each rest, on her feet.
      if (interest && interest.shake && interest.shake !== dog.shookFor && dog.shake <= 0 && dog.still.name === "stand" && dog.still.k > 0.6 && dog.speed < 40) {
        dog.shake = SHAKE_S;
        dog.shakeWet = false;
        dog.rainBurst = false;
        dog.shookFor = interest.shake;
      }
      if (dog.rainShake && dog.shake <= 0 && t >= dog.rainShake.next) {
        const R = dog.rainShake;
        if (R.done >= R.n) dog.rainShake = null;
        else if (dog.still.name === "stand" && dog.still.k >= 1 && dog.speed < 3 && Math.abs(dog.omega) < 0.15) {
          dog.shake = SHAKE_S;
          dog.shakeWet = true;
          dog.rainBurst = true;
          R.done++;
          R.next = t + SHAKE_S * 1000 + SHAKE_GAP_MS;
          dog.shakes = R.done;
          dog.wet = Math.max(0, dog.wet - 0.12);
        }
      }
      dog.shakeHead = 0;
      if (dog.shake > 0) {
        dog.shake = Math.max(0, dog.shake - dt);
        const along = 1 - dog.shake / SHAKE_S; // the shake runs from her head to her tail
        const env1 = Math.sin(Math.PI * along);
        const k = Math.sin(dog.shake * 38) * env1;
        const hipK = dog.rainBurst ? 0.4 + 0.6 * along : 1;
        pose = { ...pose, tilt: pose.tilt + 0.05 * k, hip: [pose.hip[0] + 2 * k * hipK, pose.hip[1]] };
        if (dog.rainBurst) dog.shakeHead = 0.22 * k * (1 - along);
        // Water flies off her coat radially from the body, in arcs; only when she is wet (the sea or the rain).
        const n = dog.rainBurst ? (rnd() < 0.5 ? 2 : 1) : rnd() < 0.8 ? 1 : 0;
        for (let j = 0; j < n && dog.shakeWet && dog.drops.length < (dog.rainBurst ? DROPS_MAX : 36); j++) {
          const s = scaleAt(dog.y);
          const a = rnd() * Math.PI * 2;
          // From where the shake is along her body: the head first, the tail last (#618); from the middle after the sea.
          const off = dog.rainBurst ? 14 - 30 * along : 4;
          const cx = dog.x + Math.cos(dog.heading) * off * s;
          const cy = dog.y - (dog.pose.hip[1] + 6) * s + Math.sin(dog.heading) * off * K * s;
          const r = (12 + rnd() * 14) * s;
          const speed = (110 + rnd() * 120) * Math.min(1.4, s);
          const size = (1.2 + rnd() * 1.2) * Math.min(1.3, s);
          // A rain shake's drops land on the sand around her (a row a little in front of or behind her feet).
          dog.drops.push({ size: dog.rainBurst ? Math.max(DROP_MIN, size) : size, x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.7, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed * 0.6 - 60, life: 0.9, floor: dog.rainBurst ? dog.y + (rnd() - 0.3) * 14 * s : null });
          if (dog.rainBurst) dog.dropsEmitted++;
        }
      }
      if (dog.y < foamAt(dog.x, t, env) + 12 && dog.speed > 120 && dog.drops.length < 40 && rnd() < dt * 18) {
        // Splashes at her paws while she runs in the shallows.
        dog.drops.push({ size: 1.4, x: dog.x + (rnd() - 0.5) * 40 * scaleAt(dog.y), y: dog.y - 2, vx: (rnd() - 0.5) * 120, vy: -40 - rnd() * 60, life: 0.6 });
      }
      const hopK = (t - dog.hopAt) / 480;
      if (hopK >= 0 && hopK < 1) {
        const lift = Math.sin(Math.PI * hopK) * 12;
        pose = {
          ...pose, hip: [pose.hip[0], pose.hip[1] + lift],
          fl: [pose.fl[0], pose.fl[1] + lift * 0.8], fr: [pose.fr[0], pose.fr[1] + lift * 0.8],
          hl: [pose.hl[0], pose.hl[1] + lift * 0.6], hr: [pose.hr[0], pose.hr[1] + lift * 0.6],
        };
      }
      for (const d of dog.drops) {
        if (d.floor && !d.landed && d.vy > 0 && d.y >= d.floor) {
          // On the sand: it stops there and soaks in.
          d.y = d.floor;
          d.vx = d.vy = 0;
          d.landed = true;
          d.life = Math.min(d.life, 0.3);
        }
        if (!d.landed) {
          d.vy += 380 * dt;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
        }
        d.life -= dt * 1.4;
      }
      if (dog.drops.length && dog.drops[0].life <= 0) dog.drops = dog.drops.filter((d) => d.life > 0);

      // A fidget while she lies at rest by a friend (#611): a foreleg reaching out, the body leaning onto its side.
      const fidget = interest && interest.kind === "visit" ? fidgetAt(interest.fidget, t) : null;
      dog.fidgetNow = fidget ? interest.fidget.t0 : null;
      pose = { ...pose, hip: [pose.hip[0] - 1.2 * bark, pose.hip[1] - (fidget ? fidget.hip : 0)], ...(fidget && fidget.paw && { fl: [pose.fl[0] + fidget.paw, pose.fl[1]] }) };
      // Picking something up on the dune (#553): on the flat her last steps toward the camera bring her mouth down onto
      // it, but the dune rises under those steps as much as they lower her, so there she goes down on her elbows for it.
      spring(dog.stoop, dog.picking && onDune(...dog.picking)[0] + onDune(dog.x, dog.y)[0] > 0 ? 1 : 0, dt, 40, 12);
      const stoop = clamp01(dog.stoop.x);
      if (stoop > 0.001) pose = mixPose(pose, { ...pose, hip: BOW.hip, tilt: BOW.tilt, fl: BOW.fl, fr: BOW.fr, pastL: BOW.pastL, pastR: BOW.pastR }, stoop);

      // ---- headings: shoulders lead, hips follow, the head leads them all ---------------------------
      spring(dog.bend, turnBend(dog.omega), dt, 30, 9);
      v.shoulderHeading = dog.heading + dog.bend.x * 0.5;
      v.hipHeading = dog.heading - dog.bend.x * 0.5;

      // Turning on the spot she steps round: no paw slides on the sand (#707). Not while another move has her paws (a
      // bow, a hop, a pickup, a whim's own pose; looking far she only stands, so she steps to turn to it).
      const hopping = hopK >= 0 && hopK < 1;
      const standing = upright() && dog.still.name !== "bow" && !hopping && !dog.picking && stoop <= 0.001 && (!fx || fx === "look_far.look");
      dog.pose = pose = stepper.step(dt, pose, dog.stillPose, {
        free: standing && dog.speed < PLANT_SPEED, heading: dog.heading, omega: dog.omega, shoulder: v.shoulderHeading, hip: v.hipHeading,
        dx: (dog.x - plantedAt[0]) / s, dz: (dog.y - plantedAt[1]) / (K * s),
      });
      plantedAt = [dog.x, dog.y];

      let headTarget = 0;
      const mk = dog.moment ? dog.moment.kind : null;
      if (mk === "nose_out" || mk === "sit_up_look_sea") {
        // Out toward the rain and the sea; the nose out ends in a little flick of the head, shaking the drop off.
        headTarget = clamp(angleTo(v.shoulderHeading, -Math.PI / 2), -1.3, 1.3);
        if (mk === "nose_out" && t > dog.moment.end - 700) headTarget += 0.22 * Math.sin((t - dog.moment.end) / 45);
      } else if (mk === "watch_drops") headTarget = 0.5 * Math.sin((t - dog.moment.start) / 450); // following the drops
      else if (dog.cam) headTarget = clamp(angleTo(v.shoulderHeading, Math.PI / 2), -1.5, 1.5);
      else if (passer && !(interest && (interest.kind === "greet" || interest.kind === "visit"))) {
        const toThem = Math.atan2((passer.y - dog.y) / (K * s), (passer.x - dog.x) / s);
        headTarget = clamp(angleTo(v.shoulderHeading, toThem), -1.2, 1.2);
      } else if (interest && typeof interest.look === "number") headTarget = clamp(angleTo(v.shoulderHeading, interest.look), -1.2, 1.2); // where the beach has her look (#611)
      else if (interest) {
        const toIt = Math.atan2((interest.y - dog.y) / (K * s), (interest.x - dog.x) / s);
        headTarget = clamp(angleTo(v.shoulderHeading, toIt), -1.2, 1.2);
      } else if (dog.whim && dog.whim.lookAt) {
        const toIt = Math.atan2((dog.whim.lookAt[1] - dog.y) / (K * s), (dog.whim.lookAt[0] - dog.x) / s);
        headTarget = clamp(angleTo(v.shoulderHeading, toIt), -1.2, 1.2);
      } else if (moving > 0.2 && wantsToMove) headTarget = clamp(angleTo(dog.heading, desiredHeading) * 0.6, -0.6, 0.6);
      else if (t < dog.greetedUntil) headTarget = clamp(angleTo(v.shoulderHeading, Math.atan2((BUBBLES[1] - dog.y) / K, BUBBLES[0] - dog.x)), -1.2, 1.2);
      else if (t < dog.glanceUntil && !asleep) headTarget = clamp(angleTo(v.shoulderHeading, dog.glanceDir), -1.2, 1.2);
      else if (t < dog.lookUntil) headTarget = dog.look;
      spring(dog.headTurn, headTarget + dog.snapSide.x * 0.55 + dog.shakeHead, dt, 20, 7.5);
      v.headHeading = v.shoulderHeading + dog.headTurn.x;
      v.neckHeading = v.shoulderHeading + dog.headTurn.x * 0.45;

      // ---- secondary motion on springs --------------------------------------------------------------
      const excited = (interest && (interest.kind === "dog" || interest.kind === "greet" || interest.kind === "visit")) || t < dog.greetedUntil ? 1 : interest && interest.kind === "family" ? 0.6 : 0;
      spring(dog.playMouth, interest && interest.mouth ? interest.mouth * Math.sin(t / 160) ** 2 : 0, dt, 40, 9);
      spring(dog.excite, excited, dt, 6, 4);
      dog.exertion = clamp01(dog.exertion + (dog.speed / SPEED.run) * dt * 0.35 - dt * 0.03);
      const bob = moving * Math.cos(dog.phase * Math.PI * 4);
      const alive = 0.025 * Math.sin(t / 1300) + 0.018 * Math.sin(t / 2170 + 1); // never quite still
      const tailState = dog.sleepDepth.x > 0.3 || (LOW[dog.still.name] >= 2 && moving < 0.2) ? "resting"
        : state === "playing_with_friend" || dog.excite.x > 0.4 ? (interest && interest.kind === "dog" ? "playing" : "greeting")
        : t < dog.sniffUntil ? "sniffing"
        : moving < 0.2 ? (dog.still.name === "alert" ? "alert" : "walking")
        : dog.speed > 100 ? "trotting" : "walking";
      driveTail(dog, v, dt, t, tailState, dog.excite.x, dog.speed, dog.sleepDepth.x);
      if (fidget) v.tail += fidget.tail;
      // Biting the foam: how far the neck and head go down (0..1 of NECK_REACH and PITCH_REACH) for the nose
      // to reach the white band at the water's edge, found on the same geometry the drawing uses.
      const biting = state === "chasing_foam" && dog.play && (dog.play.mode === "bite" || t < (dog.play.runSnapUntil || 0));
      dog.biting = Boolean(biting);
      let reach = 0;
      if (biting) {
        const sc = scaleAt(dog.y);
        const target = (foamAt(dog.noseScreen ? dog.noseScreen[0] : dog.x, t, env) + 8 - dog.y) / sc;
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 7; i++) {
          const k = (lo + hi) / 2;
          const y = noseAt(pose, { ...v, neck: pose.neck - NECK_REACH * k }, pose.pitch - PITCH_REACH * k)[1];
          if (y < target) lo = k;
          else hi = k;
        }
        reach = hi;
      }
      // Picking something up: the head goes down until the mouth is at its height.
      const picking = dog.picking;
      if (picking) {
        const sc = scaleAt(dog.y);
        reach = pickupReach(pose, v, v.headHeading, (picking[1] - (dog.y - onDune(dog.x, dog.y)[0])) / sc);
      }
      // Each snap goes all the way down to the foam and straight back up: between snaps her head is up at the
      // bow's alert height, never held low over the water (#398). The head follows a snap quickly.
      const down = picking ? reach : biting ? reach * lunge : 0;
      const low = picking || biting;
      // A snap is only ever at the foam: one cut short (the water coming in) brings the head straight back up.
      if (!biting && dog.snaps.length) dog.snaps = dog.snaps.filter((sn) => t >= sn.at);
      if (biting) dog.snapBackUntil = t + 800;
      const quick = !sniffing && !picking && (biting || dog.snaps.length > 0 || t < (dog.snapBackUntil || 0));
      const whimNeck = fx === "dig.dig" ? -0.9 * wa : fx === "gulls.stalk" ? -0.3 * wa : fx === "look_far.look" ? 0.12 * wa : 0;
      const whimPitch = fx === "dig.dig" ? -0.5 * wa : fx === "scratch.scratch" ? -0.1 * wa : fx === "look_far.look" ? 0.1 * wa : 0;
      const neckTo = sniffing && !picking ? -1.0 : 0.1 * bark - (low ? NECK_REACH * down : 0) + whimNeck;
      const pitchTo = sniffing && !picking ? -0.7 + 0.05 * Math.sin(t / 90) : 0.18 * bark - (low ? PITCH_REACH * down : 0) + whimPitch;
      v.neck = pose.neck + (quick ? follow(dog.neckOff, neckTo, dt, SNAP_RATE) : spring(dog.neckOff, neckTo, dt, low ? 50 : 26, low ? 11 : 8)) + (picking ? 0 : alive * 0.6);
      const pitch = pose.pitch + (quick ? follow(dog.pitchOff, pitchTo, dt, SNAP_RATE * 0.8) : spring(dog.pitchOff, pitchTo, dt, low ? 55 : 30, low ? 12 : 9)) + (picking ? 0 : alive);
      const camTilt = dog.cam && t > dog.cam.start + 700 && t < dog.cam.end - 600 ? dog.cam.tilt : 0;
      const whimRoll = fx === "roll.roll" ? 0.4 * wa * Math.sin(t / 420) : fx === "scratch.scratch" ? 0.3 * wa : 0;
      spring(dog.roll, dog.tilt && t < dog.tilt.until ? dog.tilt.amount : camTilt + 0.16 * dog.petted.x * dog.touchSide + (fidget ? fidget.roll : 0) + whimRoll, dt, 14, 6);

      if (t > dog.twitchAt) {
        (rnd() < 0.5 ? dog.earNear : dog.earFar).v -= 9;
        dog.twitchAt = t + 1800 + rnd() * 4200;
      }
      const earTarget = Math.max(0.15, pose.ears + 0.06 * bob + 0.12 * bark + 0.04 * dog.excite.x + (dog.passer ? 0.08 : 0) - 0.3 * dog.petted.x - 0.55 * dog.sheltered.x);
      const earNear = spring(dog.earNear, earTarget + (fidget ? fidget.ear : 0), dt, 70, 9);
      const earFar = spring(dog.earFar, earTarget, dt, 70, 9);

      const { wave: breathWave, pant } = breathe(dog.breathing, dt, dog.exertion, moving, dog.sleepDepth.x);
      v.breath = 1 + (0.012 + 0.012 * dog.exertion + 0.01 * dog.sleepDepth.x) * breathWave;
      // Lying down awake, the pant moves her back too: the torso rises and falls with each breath (#611).
      if (dog.still.name === "down" && moving < 0.2) dog.pose.hip[1] += (0.6 + 1.2 * dog.exertion) * breathWave;

      if (t > dog.blinkAt) {
        dog.lastBlink = t;
        dog.blinkAt = t + 2600 + rnd() * 4200;
      }
      const blink = Math.sin(Math.PI * clamp01((t - dog.lastBlink) / 150));
      const yawn = fx === "stretch.yawn" ? wa : 0;
      const eyelid = Math.max(blink, spring(dog.eyelid, dog.sleepDepth.x > 0.5 ? 1 : 0.6 * dog.petted.x, dt, 6, 4.5), 0.5 * yawn);

      v.face = {
        heading: v.headHeading, pitch, roll: dog.roll.x, ears: [earNear, earFar], tongue: sniffing || bark > 0.3 ? 0 : pose.tongue * (0.75 + 0.45 * dog.exertion) * (1 - dog.sleepDepth.x),
        pant, jaw: sniffing ? 0 : pantJaw(pant, dog.exertion) + 9 * bark + 11 * Math.sin(Math.PI * Math.min(1, snap)) + 9 * dog.playMouth.x + 13 * yawn, eyelid, widen: 1, speckle: dog.wet,
      };
      if (dog.body || picking) placeBody(); // kept current as she moves, once drawn (what rides on her follows)
      if (picking) {
        // The last steps: her mouth onto it (once the head is down, up or down the beach too).
        const settled = Math.abs(dog.neckOff.v) < 0.3;
        const [dx, dy] = pickupStep(dog.body.mouth, picking, PICKUP_STEP_MS * FM.space.ppm(dog.y) * dt, settled);
        dog.x += dx;
        dog.y += dy;
        if (dx || dy) placeBody();
      }
      stepProp(dt);
    }

    // Where a hand (or the fetch ball) can touch her, on screen, for the pose she has now (the flank toward
    // whoever pets her). The same points the drawing uses.
    function placeBody() {
      const s = scaleAt(dog.y);
      const gy = dog.y - onDune(dog.x, dog.y)[0];
      const pts = bodyPoints(dog.pose, v, v.face, dog.touchSide || 1);
      dog.body = {};
      for (const [k, q] of Object.entries(pts)) dog.body[k] = { x: dog.x + q.x * s, y: gy + q.y * s, gx: dog.x + q.gx * s, gy: gy + q.gy * s };
    }

    // How far the neck and head are lowered from her pose, 0 (as the pose holds it) to 1 (all the way down to the
    // foam): the mean of the neck and pitch offsets over their reach.
    function headDown() {
      return clamp01((clamp01(-dog.neckOff.x / NECK_REACH) + clamp01(-dog.pitchOff.x / PITCH_REACH)) / 2);
    }

    // Her nose within `meters` of the foam line (measured where she was last drawn).
    function noseNearFoam(meters) {
      if (!dog.noseScreen || typeof dog.noseToFoam !== "number") return false;
      return Math.abs(dog.noseToFoam) < meters * FM.space.ppm(dog.y);
    }

    // Too close to the sea to sniff: where her nose would be with her head down to the sand (a nose's length
    // ahead of her paws, the way she faces) within NO_SNIFF_M of the foam line on the ground, or her nose on
    // screen as near the foam as reads "at the water" (sample's atWater), with a margin.
    function nearSea(t, env, extra = 0) {
      const ppm = FM.space.ppm(dog.y);
      const noseY = dog.y + Math.sin(dog.heading) * SNIFF_NOSE_M * ppm;
      const ground = noseY - foamAt(dog.x + Math.cos(dog.heading) * SNIFF_NOSE_M * ppm, t, env) < (NO_SNIFF_M + extra) * ppm;
      return ground || noseNearFoam(AT_WATER_M + 0.1 + extra);
    }

    function draw(ctx, t, env) {
      const colors = colorsFor(env.light, dog.wet);
      const s = scaleAt(dog.y);
      const [lift, pitch] = onDune(dog.x, dog.y);
      const gy = dog.y - lift; // her ground row on screen, on the dune's surface
      ctx.save();
      ctx.translate(dog.x, gy);
      ctx.rotate(pitch);
      ctx.scale(s, s);
      ctx.lineJoin = "round";
      v.noShadow = true;
      const head = drawDog(ctx, dog.pose, v, colors);
      ctx.restore();
      dog.headScreen = [dog.x + head[0] * s, gy + head[1] * s];
      placeBody();
      const nose = noseAt(dog.pose, v, v.face.pitch);
      dog.noseScreen = [dog.x + nose[0] * s, gy + nose[1] * s];
      dog.noseToFoam = dog.noseScreen[1] - foamAt(dog.noseScreen[0], t, env); // pixels below the foam line
      if (dog.prop) drawProp(ctx, dog.prop, env.light);
      if (dog.drops.length) drawDrops(ctx, dog.drops, env.light);
      if (dog.sleepDepth.x > 0.5) drawSnore(ctx, t, dog.x + head[0] * s, gy + (head[1] - 26) * s, (dog.sleepDepth.x - 0.5) * 2, colors);
    }

    // The stick or shell of a whim: on the sand, in her mouth or in the air between (never floating).
    function drawProp(ctx, P, light) {
      const ppm = FM.space.ppm(P.ground);
      const tint = (c) => (light >= 0.99 ? c : FM.beach.mixColor(c, "#1a2238", (1 - light) * 0.55));
      ctx.save();
      ctx.globalAlpha = clamp01(P.fade);
      ctx.translate(P.x, P.y);
      if (P.kind === "stick") {
        ctx.rotate(P.held ? 0.1 : P.angle);
        ctx.strokeStyle = tint("#7a5a3a");
        ctx.lineCap = "round";
        ctx.lineWidth = Math.max(1.5, 0.045 * ppm);
        ctx.beginPath();
        ctx.moveTo(-0.18 * ppm, 0);
        ctx.lineTo(0.18 * ppm, 0);
        ctx.moveTo(0.05 * ppm, 0);
        ctx.lineTo(0.11 * ppm, -0.05 * ppm);
        ctx.stroke();
      } else {
        ctx.fillStyle = tint("#e9dcc4");
        ctx.beginPath();
        ctx.ellipse(0, -0.02 * ppm, 0.05 * ppm, 0.035 * ppm, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = tint("#b9a588");
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawShadow(ctx) {
      const s = scaleAt(dog.y);
      const [lift, pitch] = onDune(dog.x, dog.y);
      ctx.save();
      ctx.translate(dog.x, dog.y - lift);
      ctx.rotate(pitch);
      ctx.scale(s, s);
      shadow(ctx, (v.hipHeading + v.shoulderHeading) / 2, dog.pose.flex);
      ctx.restore();
    }

    const api = {
      update,
      draw,
      drawShadow,
      // A viewer greeted her from the chat (#514): read at the next frame, ignored while she sleeps; never wakes her.
      greeted() {
        dog.greetAsked = true;
      },
      act(action) {
        if (!ACTIONS.includes(action)) return false;
        dog.actions.push(action);
        return true;
      },
      // Look toward a direction on the beach (radians, as her heading) for ms while she idles; nothing else changes.
      glance(look, ms) {
        if (!Number.isFinite(look) || !(ms > 0)) return false;
        dog.glanceAsk = { look, ms: Math.min(ms, 10000) };
        return true;
      },
      get position() {
        return [dog.x, dog.y];
      },
      // For tests: the drops in the air or on the sand right now.
      dropsNow() {
        return dog.drops.slice();
      },
      // What the rest of the beach needs to know about her.
      info() {
        return {
          x: dog.x, y: dog.y, heading: dog.heading, speed: dog.speed, still: dog.still.name, asleep: dog.sleepDepth.x > 0.3, greeted: dog.lastT < dog.greetedUntil, sheltered: dog.sheltered.x, wet: dog.wet, drops: dog.drops.length,
          // The rain's shake (#618): the bursts of the latest one and the drops shaken off the rain since she was made.
          shakes: dog.shakes, dropsEmitted: dog.dropsEmitted, shaking: Boolean(dog.rainShake),
          // Her moments under the umbrella (#618): the latest kind and how many since she was made.
          moment: dog.lastMoment, moments: dog.moments,
          whim: dog.whim && !dog.whim.ending ? dog.whim.id : null, // a moment of her own, if she is in one (#556)
          r: (LOW[dog.still.name] && dog.still.k > 0.5) || dog.settling ? FOOTPRINT_LOW : FOOTPRINT, // sitting or lying she is compact
          head: dog.headScreen ? [dog.headScreen[0], dog.headScreen[1]] : [dog.x, dog.y],
          get body() { return dog.body || null; }, // always the last drawn one, so what rides on her follows exactly
          headHeading: v.headHeading === undefined ? dog.heading : v.headHeading,
          focus: dog.focus ? dog.focus.id : null, // what has her attention (an id: the ball, a visitor, a dog)
          // The signature of her pose a viewer sees move (#611): head, ears, tail, near foreleg, roll, still, fidget.
          get pose() {
            return { head: v.headHeading, ears: v.face ? [v.face.ears[0], v.face.ears[1]] : [1, 1], tail: v.tail, paw: dog.pose.fl[0], roll: dog.roll.x, still: dog.still.name, fidget: dog.fidgetNow === undefined ? null : dog.fidgetNow };
          },
          // The beach may push her out of someone's footprint (pixels).
          nudge(dx, dy) {
            dog.x += dx;
            dog.y += dy;
            if (dog.body) for (const q of Object.values(dog.body)) Object.assign(q, { x: q.x + dx, y: q.y + dy, gx: q.gx + dx, gy: q.gy + dy }); // what rides on her moves with her
          },
        };
      },
      // Where each of her paws is on the sand and whether it is on it (#703): [{ id, X, Z, down }].
      feet: () => pawsOnSand(stepper, "estelita", dog.x, dog.y, scaleAt(dog.y)),
      // For tests: the numbers that must change smoothly from frame to frame.
      sample() {
        return {
          x: dog.x, y: dog.y, heading: dog.heading, hipH: dog.pose.hip[1], tilt: dog.pose.tilt,
          neck: v.neck, ears: v.face ? v.face.ears[0] : 1, head: v.headHeading, tail: v.tail, flF: dog.pose.fl[0], hlF: dog.pose.hl[0], still: dog.still.name,
          nose: dog.noseScreen, noseToFoam: dog.noseToFoam, jaw: v.face ? v.face.jaw : 0, play: dog.play ? dog.play.mode : null, biting: Boolean(dog.play && dog.biting), snap: dog.snapNow,
          // How far her head is lowered (0..1) and whether her nose is at the water line: both together for more
          // than a moment would read as drinking sea water (#398).
          headDown: headDown(), atWater: noseNearFoam(AT_WATER_M),
          // Her tail as the springs have it: height (tailPoints' angle), the wag's frequency and the wag.
          tailNow: { height: v.tail, hz: dog.tailHz.x, wag: v.wag },
          whim: dog.whim ? dog.whim.id : null, whimPhase: dog.whim ? (dog.whim.ending ? "ending" : whimPhase()) : null,
          prop: dog.prop ? { kind: dog.prop.kind, x: dog.prop.x, y: dog.prop.y, held: dog.prop.held, flying: dog.prop.flying } : null,
        };
      },
      // A whim now (the Laboratorio): refused when unknown, or lively in the rain (she stays under the umbrella).
      whim(id) {
        if (!whims || typeof id !== "string" || !Object.hasOwn(whims.WHIMS, id)) return { ok: false, reason: "unknown" };
        if (whimShelter && whims.WHIMS[id].lively) return { ok: false, reason: "rain" };
        whimAsked = id;
        return { ok: true };
      },
      // How lively she is on her own (Administración): "calm", "normal" or "lively", applied live.
      setLiveliness(level) {
        return Boolean(whimClock && whimClock.setLiveliness(level));
      },
      get liveliness() {
        return whimClock ? whimClock.liveliness : null;
      },
    };
    live = api;
    return api;
  }

  // Pixels per unit on ground row y, from the shared perspective (scene/space.js).
  function scaleAt(y) {
    return FM.space.ppm(y) * UNIT_M;
  }

  // Other dogs on the beach, on the same rig. withers in meters; the rest as in ESTELITA.
  const BREEDS = {
    lab: { ...ESTELITA, coat: "#c9a266", legs: 0.82, bulk: 1.35, snout: 0.85, ears: "flop", earSize: 0.9, tail: "thin", tailWidth: 1.7, toes: false, stripe: false, muzzle: null, eyes: "#3a2414", withers: 0.57 },
    chocolate: { ...ESTELITA, coat: "#4a2f1c", legs: 0.82, bulk: 1.35, snout: 0.85, ears: "flop", earSize: 0.9, tail: "thin", tailWidth: 1.7, toes: false, stripe: false, muzzle: null, eyes: "#5a3a1c", withers: 0.57 },
    golden: { ...ESTELITA, coat: "#d49a55", legs: 0.85, bulk: 1.3, snout: 0.88, ears: "flop", earSize: 1, tail: "plume", tailWidth: 1, toes: false, stripe: false, muzzle: null, eyes: "#3a2414", withers: 0.58 },
    shepherd: { ...ESTELITA, coat: "#2b2622", legs: 0.92, bulk: 1.25, snout: 0.95, ears: "up", earSize: 0.85, tail: "plume", tailWidth: 0.9, toes: false, stripe: false, muzzle: "#b07a3c", eyes: "#3a2414", chest: "#b07a3c", withers: 0.62 },
    street: { ...ESTELITA, coat: "#a8733f", legs: 0.9, bulk: 1.1, snout: 0.9, ears: "semi", earSize: 0.9, tail: "thin", tailWidth: 1.2, toes: false, stripe: false, muzzle: null, eyes: "#3a2414", chest: "#f1ece2", withers: 0.5 },
    white: { ...ESTELITA, coat: "#efeae2", legs: 0.82, bulk: 1.15, snout: 0.8, ears: "semi", earSize: 0.85, tail: "curl", tailWidth: 1.3, toes: false, stripe: false, muzzle: null, eyes: "#2a1a10", withers: 0.45 },
    terrier: { ...ESTELITA, coat: "#8a8a86", legs: 0.62, bulk: 1.05, snout: 0.7, ears: "semi", earSize: 0.8, tail: "curl", tailWidth: 1.2, toes: false, stripe: false, muzzle: "#b9b6ad", eyes: "#2a1a10", withers: 0.3 },
    dachshund: { ...ESTELITA, coat: "#7a3f1d", legs: 0.42, bulk: 1.15, snout: 1.05, ears: "flop", earSize: 0.85, tail: "thin", tailWidth: 1.2, toes: false, stripe: false, muzzle: null, eyes: "#2a1a10", withers: 0.24 },
  };

  // Height of the withers in model units for a breed, standing.
  function withersUnits(breed) {
    return STAND.hip[1] * breed.legs + (WITHERS_UNITS - STAND.hip[1]) * (0.6 + 0.4 * breed.bulk);
  }
  // Model scale that makes a breed its real size in the shared units.
  function breedScale(breed) {
    return breed.withers / UNIT_M / withersUnits(breed);
  }

  // Another dog on the same rig and gait as Estelita, driven from outside (life.js): it gets a speed, a
  // turning rate and where to look, and does its own legs, tail, ears, head and breathing.
  function createRig(breed, random) {
    const rnd = random || Math.random;
    const st = {
      phase: rnd(), run: 0, exertion: 0, pose: STAND, bend: { x: 0, v: 0 }, head: { x: 0, v: 0 },
      neckOff: { x: 0, v: 0 }, pitchOff: { x: 0, v: 0 }, tail: { x: STAND.tail, v: 0 }, tailAmp: { x: 0, v: 0 }, tailHz: { x: 1, v: 0 }, tailPhase: 0, wagS: { x: 0, v: 0 }, ears: [{ x: 1, v: 0 }, { x: 1, v: 0 }],
      excite: { x: 0, v: 0 }, sniff: { x: 0, v: 0 }, blinkAt: 2000 + rnd() * 3000, lastBlink: -1000, twitchAt: 1500 + rnd() * 3000,
      still: { name: "stand", from: STAND, k: 1, down: false }, stillPose: STAND, mouth: { x: 0, v: 0 }, breathing: { phase: rnd(), rate: 0.3 },
      rollS: { x: 0, v: 0 }, roll: 0, fidget: null,
    };
    const v = { hipHeading: 0, shoulderHeading: 0, neckHeading: 0, headHeading: 0, neck: STAND.neck, tail: STAND.tail, wag: 0, breath: 1, face: null };
    const scale = breedScale(breed);
    const stepper = createStepper(DOG_PACE);
    let plantedAt = null; // where it was when its paws were last placed

    // o: { x, y (its ground point on screen), speed (own units/s), omega (rad/s), heading, look (radians relative, or null), sniff, excite, bpm,
    //      still: "stand" | "alert" | "sit" | "down" | "bow" when it stops (default "stand"), mouth: 0..1 (play),
    //      pickup: [x, y] the point on the sand its mouth reaches down to (model units from its ground point),
    //      fidget: { kind, t0, dur } lying at rest (#611, fidgetAt) }
    function update(dt, t, o) {
      const speed = o.speed || 0;
      // The pose it holds when still, changing like Estelita's (lying down and getting up take their time).
      const want = STILL[o.still] ? o.still : "stand";
      if (want !== st.still.name) {
        const down = (LOW[want] || 0) > (LOW[st.still.name] || 0);
        st.still = { name: want, was: st.still.name, from: st.stillPose, k: 0, down, dur: LOW[want] || LOW[st.still.name] ? 1.0 : 0.5 };
      }
      st.still.k = Math.min(1, st.still.k + dt / (st.still.dur || 0.5));
      st.stillPose = st.still.k >= 1 ? STILL[want] : stagedPose(st.still.from, STILL[want], st.still.k, st.still.down);
      st.run = lerp(st.run, clamp01((speed - 200) / 120), 1 - Math.exp(-dt * 3));
      const trotStride = 20 + 0.08 * Math.min(speed, 200);
      const runStride = 70;
      const stride = lerp(trotStride, runStride, st.run);
      const duty = lerp(0.55, 0.38, st.run);
      st.phase = advance(st.phase, speed * dt + Math.abs(o.omega || 0) * 24 * dt, stride, duty);
      const moving = clamp01(Math.max(speed / 22, Math.abs(o.omega || 0) / 1.2));
      let pose = st.stillPose;
      if (moving > 0) {
        const gaitPose = st.run > 0 ? mixPose(trot(st.phase, trotStride), gallop(st.phase, runStride), st.run) : trot(st.phase, trotStride);
        pose = mixPose(st.stillPose, gaitPose, ease(moving));
      }
      const fidget = fidgetAt(o.fidget, t);
      st.fidget = fidget ? o.fidget.t0 : null;
      st.roll = fidget ? fidget.roll : 0;
      st.pose = { ...pose, hip: [pose.hip[0] + 1.2 * Math.sin(t / 2500) * (1 - moving), pose.hip[1] - (fidget ? fidget.hip : 0)], ...(fidget && fidget.paw && { fl: [pose.fl[0] + fidget.paw, pose.fl[1]] }) };

      spring(st.bend, turnBend(o.omega || 0), dt, 30, 9);
      v.shoulderHeading = o.heading + st.bend.x * 0.5;
      v.hipHeading = o.heading - st.bend.x * 0.5;
      // Turning on the spot it steps round like Estelita (#703): no paw slides on the sand.
      const at = Number.isFinite(o.x) ? [o.x, o.y] : plantedAt || [0, 600]; // no place given: where it was
      const from = plantedAt || at;
      const s = scaleAt(at[1]) * scale;
      const onFeet = !LOW[want] && want !== "bow" && st.still.k >= (LOW[st.still.was] || st.still.was === "bow" ? 1 : 0);
      pose = st.pose = stepper.step(dt, st.pose, st.stillPose, {
        free: onFeet && !o.pickup && speed < PLANT_SPEED, heading: o.heading, omega: o.omega || 0, shoulder: v.shoulderHeading, hip: v.hipHeading,
        dx: (at[0] - from[0]) / s, dz: (at[1] - from[1]) / (K * s),
      });
      plantedAt = at;
      spring(st.head, o.look === null || o.look === undefined ? 0 : clamp(o.look, -1.2, 1.2), dt, 18, 7);
      v.headHeading = v.shoulderHeading + st.head.x;
      v.neckHeading = v.shoulderHeading + st.head.x * 0.45;
      const sniff = spring(st.sniff, o.sniff ? 1 : 0, dt, 10, 6);
      spring(st.excite, o.excite || 0, dt, 6, 4);
      st.exertion = clamp01(st.exertion + (speed / SPEED.run) * dt * 0.35 - dt * 0.03);
      const bob = moving * Math.cos(st.phase * Math.PI * 4);
      const tailState = LOW[st.still.name] >= 2 && moving < 0.2 ? "resting"
        : st.excite.x > 0.4 ? "playing"
        : sniff > 0.4 ? "sniffing"
        : moving < 0.2 ? (st.still.name === "alert" ? "alert" : "walking")
        : speed > 100 ? "trotting" : "walking";
      driveTail(st, v, dt, t, tailState, st.excite.x, speed);
      if (fidget) v.tail += fidget.tail;
      // Picking something up (the fetch ball): head down until the mouth is at its height.
      const down = o.pickup ? pickupReach(legPose(pose, breed), v, v.headHeading, o.pickup[1], breed.snout) : 0;
      v.neck = pose.neck + spring(st.neckOff, o.pickup ? -NECK_REACH * down : -1.0 * sniff, dt, o.pickup ? 50 : 18, o.pickup ? 11 : 7) + (o.pickup ? 0 : 0.02 * Math.sin(t / 1300));
      const pitch = pose.pitch + spring(st.pitchOff, o.pickup ? -PITCH_REACH * down : -0.7 * sniff, dt, o.pickup ? 55 : 22, o.pickup ? 12 : 8);
      st.settled = Math.abs(st.neckOff.v) < 0.3;
      if (t > st.twitchAt) {
        st.ears[rnd() < 0.5 ? 0 : 1].v -= 9;
        st.twitchAt = t + 2000 + rnd() * 4000;
      }
      const earTarget = pose.ears + 0.06 * bob + 0.04 * st.excite.x;
      const { wave: breathWave, pant } = breathe(st.breathing, dt, st.exertion, moving, 0);
      v.breath = 1 + (0.012 + 0.012 * st.exertion) * breathWave;
      if (st.still.name === "down" && moving < 0.2) st.pose.hip[1] += (0.6 + 1.2 * st.exertion) * breathWave; // the pant lifts the back (#611)
      if (t > st.blinkAt) {
        st.lastBlink = t;
        st.blinkAt = t + 2500 + rnd() * 4000;
      }
      v.face = {
        heading: v.headHeading, pitch, roll: spring(st.rollS, st.roll, dt, 14, 6),
        ears: [spring(st.ears[0], earTarget + (fidget ? fidget.ear : 0), dt, 70, 9), spring(st.ears[1], earTarget, dt, 70, 9)],
        tongue: sniff > 0.5 ? 0 : pose.tongue * (0.6 + 0.5 * st.exertion), pant,
        jaw: pantJaw(pant, st.exertion) + 9 * spring(st.mouth, (o.mouth || 0) * Math.sin(t / 170) ** 2, dt, 40, 9),
        eyelid: Math.sin(Math.PI * clamp01((t - st.lastBlink) / 150)), widen: 1,
      };
    }

    // Draws it on ground point (x, y) with s screen pixels per shared unit; returns where its collar is.
    function draw(ctx, x, y, s, light) {
      const colors = colorsFor(light === undefined ? 1 : light, 0, breed);
      const [lift, pitch] = onDune(x, y);
      const gy = y - lift;
      ctx.save();
      ctx.translate(x, gy);
      ctx.rotate(pitch);
      ctx.scale(s * scale, s * scale);
      ctx.lineJoin = "round";
      v.noShadow = true;
      const head = drawDog(ctx, st.pose, v, colors, breed);
      ctx.restore();
      return [x + head[0] * s * scale, gy + (head[1] + 8) * s * scale];
    }

    function drawShadow(ctx, x, y, s) {
      const [lift, pitch] = onDune(x, y);
      ctx.save();
      ctx.translate(x, y - lift);
      ctx.rotate(pitch);
      ctx.scale(s * scale, s * scale);
      shadow(ctx, (v.hipHeading + v.shoulderHeading) / 2, st.pose.flex);
      ctx.restore();
    }

    // Its mouth point on screen, drawn on ground point (x, y) with s screen pixels per shared unit.
    function mouthAt(x, y, s) {
      const gy = y - onDune(x, y)[0];
      const m = bodyPoints(legPose(st.pose, breed), v, v.face, 1, breed.snout).mouth;
      return { x: x + m.x * s * scale, y: gy + m.y * s * scale };
    }

    return {
      update, draw, drawShadow, scale, mouthAt,
      // How much further it may turn on the spot now (radians), toward the sign of what it is given, and where its paws are on the sand, drawn
      // at (x, y) with s pixels per shared unit: [{ id, X, Z, down }] (#703).
      room: stepper.room,
      feet: (id, x, y, s) => pawsOnSand(stepper, id, x, y, s * scale),
      // How far ahead of its ground point the mouth is with the head down to the sand, on screen at scale s.
      pickupAhead: (s) => pickupAhead(legPose(STAND, breed), breed.snout) * s * scale,
      // The gait's cycle (0..1), read-only: it advances with the ground the dog covers.
      get phase() {
        return st.phase;
      },
      get settled() {
        return st.settled !== false;
      },
      get still() {
        return st.still.name;
      },
      get exertion() {
        return st.exertion;
      },
      get jaw() {
        return v.face ? v.face.jaw : 0;
      },
      get tail() {
        return { height: v.tail, hz: st.tailHz.x, wag: v.wag };
      },
      // The signature of its pose a viewer sees move (#611): head, ears, tail, near foreleg, roll, still, fidget.
      get signature() {
        const f = v.face;
        return { head: v.headHeading, ears: f ? [f.ears[0], f.ears[1]] : [1, 1], tail: v.tail, paw: st.pose.fl[0], roll: f ? f.roll : 0, still: st.still.name, fidget: st.fidget };
      },
    };
  }

  // Model sheet: draws her in a still pose at any heading, for checking every view side by side.
  function modelSheet(ctx, x, y, scale, poseName, heading, headTurn, light, breed) {
    const pose = STILL[poseName] || STAND;
    const v = {
      hipHeading: heading, shoulderHeading: heading, neckHeading: heading + (headTurn || 0) * 0.45,
      headHeading: heading + (headTurn || 0), neck: pose.neck, tail: pose.tail, wag: 0, breath: 1,
      face: { heading: heading + (headTurn || 0), pitch: pose.pitch, roll: 0, ears: [pose.ears, pose.ears], tongue: pose.tongue, pant: 0.5, jaw: 1.6, eyelid: poseName === "rest" ? 1 : 0, widen: 1 },
    };
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = "round";
    drawDog(ctx, pose, v, colorsFor(light === undefined ? 1 : light, 0, breed), breed);
    ctx.restore();
  }

  FM.estelita = {
    create, scaleAt, K, modelSheet, ACTIONS, UNIT_M, WITHERS_UNITS, BREEDS, createRig, breedScale, tailPose, tailPoints, withersUnits, pickupSpot, pickupStep, PICKUP_NEAR_M, PICKUP_STEP_MS, START_TURN, turnOnce,
    // Pure pieces of the body, for tests.
    breathe, pantJaw, sectionAt, CHEST_CAP, fidgetAt,
    act: (action) => Boolean(live && live.act(action)),
    whim: (id) => (live ? live.whim(id) : { ok: false, reason: "none" }),
    setLiveliness: (level) => Boolean(live && live.setLiveliness(level)),
    liveliness: () => (live ? live.liveliness : null),
    glance: (look, ms) => Boolean(live && live.glance(look, ms)),
    // The numbers tests and frame checks look at (see sample()), for the dog on screen.
    sample: () => (live ? live.sample() : null),
    gait: { paw, advance, trot, gallop },
  };
})(typeof self !== "undefined" ? self : this);
