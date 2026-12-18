// The public page's statistics (#491), pure, with no DOM and no dependency: node tests require it, the page reads
// window.FM.stats. Everything comes from what the public feed already sends (the daily totals the site keeps), never
// anything more.
// passStats(passes): the share of passes the code resolved without Claude, and Claude's average answer time.
// history(days, dailyCapUsd): the 7 calendar days ending at the newest daily total, as five bar series, each bar with
// the numbers its detail shows and its width (a percentage of the series' largest value).
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).stats = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const DAYS = 7;
  const KINDS = ["link", "injection", "impersonation", "abuse"];
  const DAY_MS = 86400000;

  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const pct = (v, max) => (max > 0 ? Math.round((1000 * v) / max) / 10 : 0);
  const isDate = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  // The calendar date `n` days before `date` (YYYY-MM-DD, read as UTC: no time zone moves it).
  function before(date, n) {
    return new Date(Date.parse(date + "T00:00:00Z") - n * DAY_MS).toISOString().slice(0, 10);
  }

  // One day's numbers, or a "sin datos" day with zeros.
  function dayRecord(date, d) {
    if (!d) return { key: date, date, missing: true, passes: 0, costUsd: 0, tokens: { input: 0, output: 0 }, attacks: { link: 0, injection: 0, impersonation: 0, abuse: 0 }, attacksTotal: 0 };
    const attacks = {};
    for (const k of KINDS) attacks[k] = num(d.blocked && d.blocked[k]);
    return {
      key: date,
      date,
      missing: false,
      passes: num(d.passes),
      costUsd: num(d.costUsd),
      tokens: { input: num(d.tokens && d.tokens.input), output: num(d.tokens && d.tokens.output) },
      attacks,
      attacksTotal: KINDS.reduce((s, k) => s + attacks[k], 0),
    };
  }

  function sum(records, field) {
    const out = {};
    for (const d of records) {
      for (const [k, v] of Object.entries((d && d[field]) || {})) out[k] = (out[k] || 0) + num(v);
    }
    return out;
  }

  function history(days, dailyCapUsd) {
    const list = (Array.isArray(days) ? days : []).filter((d) => d && isDate(d.date));
    const cap = num(dailyCapUsd) > 0 ? num(dailyCapUsd) : 0;
    if (!list.length) return { dates: [], cap, genreMinutes: [], genreVotes: [], passes: [], cost: [], attacks: [], capWidth: 0 };
    const newest = list.reduce((a, d) => (d.date > a ? d.date : a), list[0].date);
    const dates = Array.from({ length: DAYS }, (_, i) => before(newest, i));
    const byDate = new Map(list.map((d) => [d.date, d]));
    const week = dates.map((date) => byDate.get(date)).filter(Boolean);

    // The genres: summed over the week, one bar per catalog value with a value above 0, the largest first.
    const minutes = sum(week, "genreMinutes");
    const votes = sum(week, "genres");
    const totalMinutes = Object.values(minutes).reduce((s, v) => s + v, 0);
    const totalVotes = Object.values(votes).reduce((s, v) => s + v, 0);
    const genre = (key) => ({ key, minutes: minutes[key] || 0, share: totalMinutes > 0 ? (minutes[key] || 0) / totalMinutes : 0, votes: votes[key] || 0, voteShare: totalVotes > 0 ? (votes[key] || 0) / totalVotes : 0 });
    const series = (counts, field) => {
      const bars = Object.keys(counts)
        .filter((k) => counts[k] > 0)
        .map(genre)
        .sort((a, b) => b[field] - a[field] || (a.key < b.key ? -1 : 1));
      const max = bars.reduce((m, b) => Math.max(m, b[field]), 0);
      return bars.map((b) => Object.assign(b, { width: pct(b[field], max) }));
    };

    // The days: newest first, every calendar day a bar, "sin datos" when the site has no total for it.
    const records = dates.map((date) => dayRecord(date, byDate.get(date)));
    const perDay = (field, max) => records.map((r) => Object.assign({}, r, { width: pct(r[field], max) }));
    const maxPasses = records.reduce((m, r) => Math.max(m, r.passes), 0);
    const maxCost = Math.max(cap, records.reduce((m, r) => Math.max(m, r.costUsd), 0));
    const maxAttacks = records.reduce((m, r) => Math.max(m, r.attacksTotal), 0);
    const attacks = perDay("attacksTotal", maxAttacks).map((r) => Object.assign(r, { segments: KINDS.filter((k) => r.attacks[k] > 0).map((k) => ({ kind: k, count: r.attacks[k], width: pct(r.attacks[k], maxAttacks) })) }));

    return {
      dates,
      cap,
      genreMinutes: series(minutes, "minutes"),
      genreVotes: series(votes, "votes"),
      passes: perDay("passes", maxPasses),
      cost: perDay("costUsd", maxCost),
      capWidth: cap > 0 ? pct(cap, maxCost) : 0,
      attacks,
    };
  }

  // The passes that had requests: a normal pass, or one the hourly cap or Claude off left to the code. A pass with no
  // requests, or the one in course, says nothing about who resolved them.
  const CONSIDERED = [null, "hourly-cap", "brain-off"];

  // passStats(passes): over the passes the site keeps ({at, pass}), the share the code resolved without calling Claude,
  // and Claude's mean answer time over the passes that called it. Each is null when there is nothing to divide by.
  function passStats(passes) {
    let considered = 0;
    let byCode = 0;
    let called = 0;
    let timed = 0;
    let totalMs = 0;
    for (const entry of Array.isArray(passes) ? passes : []) {
      const p = entry && entry.pass;
      if (!p || typeof p !== "object") continue;
      if (!CONSIDERED.includes(p.skipped === undefined ? null : p.skipped)) continue;
      considered++;
      if (p.called === true) {
        called++;
        if (typeof p.brainMs === "number" && Number.isFinite(p.brainMs) && p.brainMs >= 0) {
          timed++;
          totalMs += p.brainMs;
        }
      } else byCode++;
    }
    return { considered, byCode, shareByCode: considered > 0 ? byCode / considered : null, called, avgBrainMs: timed > 0 ? totalMs / timed : null };
  }

  return { DAYS, KINDS, history, passStats };
});
