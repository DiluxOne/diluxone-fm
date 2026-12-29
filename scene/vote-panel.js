// When the vote panel is on screen (#515): only at its moments, never all the time. `open` while a vote opens, `moved`
// for a while after a vote moves the count, `beforeClose` in the last stretch before the vote closes and `result` once
// the controller decided the block's music; the rest of the time the panel is hidden and the vote lives only as the
// band's line in rotation (scene/ticker.js). Each moment is on/off with its seconds, edited in Administración >
// Mensajes en pantalla (controller/screen-messages.ts). Pure timing logic over the `vote` messages, tested in
// tests/vote-panel.test.js; the defaults and limits live here so the scene and the controller agree.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).votePanel = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const MOMENTS = ["open", "moved", "beforeClose", "result"];
  const LIMITS = { sec: [5, 300], secOf: { beforeClose: [10, 300] } };
  const DEFAULTS = { open: 15, moved: 20, beforeClose: 60, result: 15 };
  const secRange = (moment) => LIMITS.secOf[moment] || LIMITS.sec;

  function defaults() {
    return Object.fromEntries(MOMENTS.map((k) => [k, { enabled: true, sec: DEFAULTS[k] }]));
  }

  // Every count the message carries, by a key of its own: the options' and each field's values.
  function counts(m) {
    const out = new Map();
    for (const o of m.options || []) out.set(`option:${o.n}:${o.value}`, o.votes);
    for (const f of m.fields || []) for (const v of f.values || []) out.set(`${f.field}:${v.value}`, v.votes);
    return out;
  }

  // A closed vote of one option (#569, the library plays one genre): there is nothing to choose, so the panel stays
  // hidden and the band carries no vote line (scene/strip-messages.js voteText).
  function nothingToChoose(m) {
    return Boolean(m) && Array.isArray(m.options) && m.options.length === 1;
  }

  function create(config) {
    let cfg = defaults();
    let vote = null;
    let seen = new Map();
    let openedAt = -Infinity;
    let movedAt = -Infinity;
    let decidedAt = -Infinity;

    function configure(panel) {
      const next = defaults();
      for (const k of MOMENTS) {
        const p = panel && panel[k];
        if (p && typeof p === "object") next[k] = { enabled: p.enabled !== false, sec: typeof p.sec === "number" ? p.sec : next[k].sec };
      }
      cfg = next;
    }
    configure(config);

    const within = (k, from, now) => cfg[k].enabled && now >= from && now < from + cfg[k].sec * 1000;

    return {
      configure,
      // A `vote` message (scene/messages.js) at `now`. A new `closesAt` is a new vote: it opens now when it is still
      // open. Within the same vote, a count that went up moves it.
      feed(m, now) {
        if (!m) return;
        const fresh = !vote || m.closesAt !== vote.closesAt;
        const now$ = counts(m);
        if (fresh) {
          openedAt = now < m.closesAt ? now : -Infinity;
          movedAt = -Infinity;
        } else {
          for (const [k, n] of now$) if (n > (seen.get(k) || 0)) movedAt = now;
        }
        decidedAt = typeof m.decidedAt === "number" ? m.decidedAt : -Infinity;
        seen = now$;
        vote = m;
      },
      // The moment the panel is up for at `now`, or null.
      moment(now) {
        if (!vote || nothingToChoose(vote)) return null;
        if (within("result", decidedAt, now)) return "result";
        if (now < vote.closesAt && cfg.beforeClose.enabled && now >= vote.closesAt - cfg.beforeClose.sec * 1000) return "beforeClose";
        if (now < vote.closesAt && within("moved", movedAt, now)) return "moved";
        if (now < vote.closesAt && within("open", openedAt, now)) return "open";
        return null;
      },
      visible(now) {
        return this.moment(now) !== null;
      },
    };
  }

  return { MOMENTS, LIMITS, secRange, defaults, create, nothingToChoose };
});
