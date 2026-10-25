// The ball of a game of fetch, as a small state machine with two anchors so it is never in the air on its own:
// while Estelita carries it, it sits on her mouth point (mouthAnchor); at the pickup and the throw it is on the
// person's hand (handAnchor). In between it follows a ballistic arc with a shadow on the ground.
//
//   flying  ──land──▶ ground ──grab──▶ grab ──▶ carried ──drop──▶ drop ──land──▶ ground ──lift──▶ lift ──▶ held
//   (hand → sand)     (rests)         (sand → mouth)  (on mouth)   (mouth → sand)           (sand → hand)   (done)
//
// Pure: create/step/pose take plain data (the dog's info() and the person's entity) and return plain data.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ease = (k) => k * k * (3 - 2 * k);

  const R_M = 0.034; // a tennis ball is 6.7 cm across
  const APEX_M = 1.6; // how far above the straight line a throw rises
  const GRAB_MS = 220;
  const LIFT_MS = 600;
  const DROP_MS = 380;

  const radius = (row) => Math.max(2, R_M * FM.space.ppm(row));

  // Her mouth, in screen pixels (the rig's own mouth point; a bit ahead of the head if it is not there yet).
  function mouthAnchor(dog) {
    const m = dog && dog.body && dog.body.mouth;
    if (m) return { x: m.x, y: m.y, row: dog.y };
    const head = dog.head || [dog.x, dog.y];
    const reach = 0.22 * FM.space.ppm(dog.y);
    return { x: head[0] + Math.cos(dog.headHeading || 0) * reach, y: head[1] + 0.05 * FM.space.ppm(dog.y), row: dog.y };
  }

  // The person's throwing hand, in screen pixels (the figure's own hand point, a chest-high guess before it is drawn).
  function handAnchor(person) {
    if (person.hand) return { x: person.hand[0], y: person.hand[1], row: person.y };
    const ppm = FM.space.ppm(person.y);
    return { x: person.x + (person.dir || 1) * 0.25 * ppm, y: person.y - 1.0 * ppm, row: person.y };
  }

  const groundOf = (p) => FM.space.toGround(p.x, p.row);

  // Thrown from the hand to a spot on the sand.
  function release(person, target, t, by) {
    const hand = handAnchor(person);
    const from = FM.space.toGround(hand.x, person.y);
    const h0 = Math.max(0, (person.y - hand.y) / FM.space.ppm(person.y) - R_M);
    const dist = Math.hypot(target.X - from.X, target.Z - from.Z);
    return { state: "flying", since: t, by, X0: from.X, Z0: from.Z, X: target.X, Z: target.Z, h0, dur: (0.9 + 0.1 * dist / 4) * 1000 };
  }

  function grab(ball, t) {
    return { ...ball, state: "grab", since: t, fromX: ball.X, fromZ: ball.Z };
  }

  // She lets it go from her mouth: it falls to the sand between her and the person, at their feet.
  function drop(ball, dog, person, t) {
    const mouth = mouthAnchor(dog);
    const m = FM.space.toGround(mouth.x, mouth.row);
    const me = FM.space.toGround(person.x, person.y);
    const X = lerp(m.X, me.X, 0.4);
    const Z = lerp(m.Z, me.Z, 0.4);
    const h0 = Math.max(0, (mouth.row - mouth.y) / FM.space.ppm(mouth.row) - R_M);
    return { ...ball, state: "drop", since: t, X0: m.X, Z0: m.Z, X, Z, h0, dur: DROP_MS };
  }

  function lift(ball, t) {
    return { ...ball, state: "lift", since: t, fromX: ball.X, fromZ: ball.Z };
  }

  // Time moves the machine along; returns the next ball, or null once it is back in the hand.
  function step(ball, t) {
    const age = t - ball.since;
    if ((ball.state === "flying" || ball.state === "drop") && age >= ball.dur) return { ...ball, state: "ground", since: t };
    if (ball.state === "grab" && age >= GRAB_MS) return { ...ball, state: "carried", since: t };
    if (ball.state === "lift" && age >= LIFT_MS) return null;
    return ball;
  }

  // Where it is now: its centre, and the shadow it throws on the sand under it. All in screen pixels.
  function pose(ball, { dog, person, t }) {
    const age = t - ball.since;
    const onSand = (X, Z, h) => {
      const [x, row] = FM.space.fromGround(X, Z);
      const r = radius(row);
      return { x, y: row - h * FM.space.ppm(row) - r, sx: x, sy: row, r };
    };
    const toward = (from, anchor, k) => {
      const row = from.sy;
      const r = radius(row);
      return { x: lerp(from.x, anchor.x, k), y: lerp(from.y, anchor.y, k), sx: lerp(from.sx, anchor.x, k), sy: lerp(row, anchor.row, k), r };
    };
    switch (ball.state) {
      case "flying":
      case "drop": {
        const k = clamp(age / ball.dur, 0, 1);
        const apex = ball.state === "flying" ? APEX_M : 0.15;
        return onSand(lerp(ball.X0, ball.X, k), lerp(ball.Z0, ball.Z, k), lerp(ball.h0, 0, k) + 4 * apex * k * (1 - k));
      }
      case "ground":
        return onSand(ball.X, ball.Z, 0);
      case "grab":
        return toward(onSand(ball.X, ball.Z, 0), mouthAnchor(dog), ease(clamp(age / GRAB_MS, 0, 1)));
      case "lift":
        return toward(onSand(ball.X, ball.Z, 0), handAnchor(person), ease(clamp(age / LIFT_MS, 0, 1)));
      default: {
        const m = mouthAnchor(dog);
        return { x: m.x, y: m.y, sx: m.x, sy: m.row, r: radius(m.row) };
      }
    }
  }

  FM.ball = { mouthAnchor, handAnchor, release, grab, drop, lift, step, pose, groundOf, GRAB_MS, LIFT_MS, DROP_MS, R_M };
})(typeof self !== "undefined" ? self : this);
