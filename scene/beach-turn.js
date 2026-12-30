// Whose turn it is on the beach (#655, part P2 of #652): the one clock that brings people, dogs, Estelita's friend and
// the beach groups, one happening at a time. It only decides when and which kind; scene/life.js says who may come,
// makes them and tells whether they are still there. No DOM and no clock of its own: it works in Node for the tests.
//
// FM.beachTurn.create({ random }) gives:
// - tick(now, { allowed, density, inFrame }) -> { due, kind }: every frame, ms. allowed: the kinds that may come now;
//   density: how busy the beach is (1 is normal, 0 brings nobody); inFrame(ids): is any of them still there? While one
//   happening is on nobody is due; once it is out, a calm of CALM_S at density 1 (divided by the density of each
//   moment) goes by, and then the allowed kind not seen for longest is due, never a group right after a group.
//   Nothing changes until start: asked again, it is still due. The calm is longer after a long happening, and the long
//   kinds wait while Estelita had too little of the last hour to herself (below).
// - start(kind, ids, now): that kind came in, with these ids.
// - pause(now) / resume(now): something else has the beach (a visit); it goes on after a fresh calm.
// - state() -> { on: { kind, ids, since } | null, calmUntil: ms | null (Infinity at density 0), lastSeen: { kind: ms } }.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const KINDS = ["passer", "greeter", "walker_dog", "loose_dog", "friend", "group"];
  // Seconds between two happenings at density 1. Whoever comes starts just outside the frame and takes a moment to be
  // seen, so on screen a calm stays within 90 s.
  const CALM_S = [30, 86];
  // Estelita's share of the beach: after LONG_MS or more without it the calm is of LONG_CALM_S at least, and the kinds
  // that stay for minutes wait while she had it to herself for less than ALONE_MIN of the last hour.
  const LONG_MS = 120000;
  const LONG_CALM_S = 60;
  const LONG_KINDS = ["friend", "group"];
  const ALONE_MIN = 0.4;
  const HOUR_MS = 3600000;
  const NOBODY = { due: false, kind: null };

  function create(options) {
    const rnd = (options && options.random) || Math.random;
    let on = null; // the happening on the beach: { kind, ids, since }
    let last = null; // the kind of the latest one
    let paused = false;
    let calm = null; // the calm under way: { from, length }, its length at density 1, ms
    let density = 1; // as of the last tick
    const lastSeen = {}; // when each kind was last on the beach, ms

    let born = null; // the first tick, ms
    let takenAt = null; // since when the beach is not hers alone (a happening or a pause), ms
    let taken = []; // the times it was not, in the last hour: [from, to] each, ms

    // The share of the last hour (or since the first tick) she had the beach to herself. Read during a calm.
    function aloneShare(now) {
      const from = Math.max(born, now - HOUR_MS);
      if (now <= from) return 1;
      return 1 - taken.reduce((ms, [a, b]) => ms + Math.max(0, b - Math.max(a, from)), 0) / (now - from);
    }

    function take(now) {
      if (takenAt === null) takenAt = now;
      calm = null;
    }

    const seenAt = (kind) => lastSeen[kind] ?? -Infinity;

    // The beach is Estelita's again: a calm starts, unless someone is still there or the turn is paused.
    function rest(now) {
      if (on || paused) return;
      const long = takenAt !== null && now - takenAt >= LONG_MS;
      if (takenAt !== null) taken = [...taken.filter(([, to]) => to > now - HOUR_MS), [takenAt, now]];
      takenAt = null;
      const least = long ? LONG_CALM_S : CALM_S[0];
      calm = { from: now, length: (least + rnd() * (CALM_S[1] - least)) * 1000 };
    }

    const calmUntil = () => (calm ? (density > 0 ? calm.from + calm.length / density : Infinity) : null);

    function tick(now, ask) {
      if (born === null) born = now;
      density = Number.isFinite(ask.density) ? Math.max(0, ask.density) : 1;
      if (on) {
        lastSeen[on.kind] = now;
        if (ask.inFrame(on.ids)) return NOBODY;
        on = null;
        rest(now);
      } else if (!calm) rest(now);
      if (paused || now < calmUntil()) return NOBODY;
      // The kind not seen for longest, one of them at random when several tie (never seen yet).
      const short = aloneShare(now) < ALONE_MIN;
      const kinds = KINDS.filter((k) => ask.allowed.includes(k) && !(short && LONG_KINDS.includes(k)) && !(k === "group" && last === "group"));
      const oldest = Math.min(...kinds.map(seenAt));
      const next = kinds.filter((k) => seenAt(k) === oldest);
      return next.length ? { due: true, kind: next[Math.floor(rnd() * next.length)] } : NOBODY;
    }

    return {
      tick,
      start(kind, ids, now) {
        on = { kind, ids: [...ids], since: now };
        last = kind;
        take(now);
        lastSeen[kind] = now;
      },
      pause(now) {
        paused = true;
        take(now);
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
