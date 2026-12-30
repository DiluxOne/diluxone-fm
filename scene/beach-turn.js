// Whose turn it is on the beach (#655, part P2 of #652): the one clock that brings people, dogs, Estelita's friend and
// the beach groups, one happening at a time. It only decides when and which kind; scene/life.js says who may come,
// makes them and tells whether they are still there. No DOM and no clock of its own: it works in Node for the tests.
//
// FM.beachTurn.create({ random }) gives:
// - tick(now, { allowed, density, inFrame }) -> { due, kind }: every frame, ms. allowed: the kinds that may come now;
//   density: how busy the beach is (1 is normal, 0 brings nobody); inFrame(ids): is any of them still there? While one
//   happening is on nobody is due; once it is out, a calm of CALM_S at density 1 (divided by the density of each
//   moment) goes by, and then the allowed kind not seen for longest is due. Nothing changes until start: asked again, it is still due.
// - start(kind, ids, now): that kind came in, with these ids.
// - pause(now) / resume(now): something else has the beach (a visit); it goes on after a fresh calm.
// - state() -> { on: { kind, ids, since } | null, calmUntil: ms | null (Infinity at density 0), lastSeen: { kind: ms } }.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const KINDS = ["passer", "greeter", "walker_dog", "loose_dog", "friend", "group"];
  // Seconds between two happenings at density 1. Whoever comes starts just outside the frame and takes a moment to be
  // seen, so on screen a calm stays within 90 s.
  const CALM_S = [30, 86];
  const NOBODY = { due: false, kind: null };

  function create(options) {
    const rnd = (options && options.random) || Math.random;
    let on = null; // the happening on the beach: { kind, ids, since }
    let paused = false;
    let calm = null; // the calm under way: { from, length }, its length at density 1, ms
    let density = 1; // as of the last tick
    const lastSeen = {}; // when each kind was last on the beach, ms

    const seenAt = (kind) => lastSeen[kind] ?? -Infinity;

    // The beach is Estelita's again: a calm starts, unless someone is still there or the turn is paused.
    function rest(now) {
      if (on || paused) return;
      calm = { from: now, length: (CALM_S[0] + rnd() * (CALM_S[1] - CALM_S[0])) * 1000 };
    }

    const calmUntil = () => (calm ? (density > 0 ? calm.from + calm.length / density : Infinity) : null);

    function tick(now, ask) {
      density = Number.isFinite(ask.density) ? Math.max(0, ask.density) : 1;
      if (on) {
        lastSeen[on.kind] = now;
        if (ask.inFrame(on.ids)) return NOBODY;
        on = null;
        rest(now);
      } else if (!calm) rest(now);
      if (paused || now < calmUntil()) return NOBODY;
      // The kind not seen for longest, one of them at random when several tie (never seen yet).
      const kinds = KINDS.filter((k) => ask.allowed.includes(k));
      const oldest = Math.min(...kinds.map(seenAt));
      const next = kinds.filter((k) => seenAt(k) === oldest);
      return next.length ? { due: true, kind: next[Math.floor(rnd() * next.length)] } : NOBODY;
    }

    return {
      tick,
      start(kind, ids, now) {
        on = { kind, ids: [...ids], since: now };
        calm = null;
        lastSeen[kind] = now;
      },
      pause() {
        paused = true;
        calm = null;
      },
      resume(now) {
        if (!paused) return;
        paused = false;
        rest(now);
      },
      state: () => ({ on: on && { ...on, ids: [...on.ids] }, calmUntil: calmUntil(), lastSeen: { ...lastSeen } }),
    };
  }

  FM.beachTurn = { create, KINDS, CALM_S };
})(typeof self !== "undefined" ? self : this);
