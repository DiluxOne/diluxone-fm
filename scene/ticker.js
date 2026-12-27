// What the overlay shows and when. A slim strip at the bottom left carries the radio's activity (#443): a round
// result, a new track, a visit or the reply line when they happen, the rotating messages when they are due, and
// between them an idle cycle of what is playing, the vote and how to take part, so it never goes empty while one of
// those is on. Greetings show as small bubbles at the bottom right. Pure timing logic, tested in tests/ticker.test.js.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).ticker = mod;
})(typeof self !== "undefined" ? self : this, function () {
  // "visit": Estelita greeting the whole audience, shown while it happens.
  const NAP_TEXT = "Estelita está de siesta · la radio sigue sola";
  const REPLY_TEXT = "La radio le respondió al chat";
  // The summary line for a crowd of greetings (#443): a count from a fixed template, never a name.
  const greetingsSummary = (n) => (n === 1 ? "1 persona saludó a Estelita" : `${n} personas saludaron a Estelita`);
  // The reply line (#443) waits for a pass's result and its new track, which come first; it only cuts a rotating line.
  const PRIORITY = { tip: 1, reply: 1.5, track: 2, nap: 2, round: 3, visit: 4 };
  const STALE_MS = { track: 20_000, nap: 30_000, round: 45_000, visit: 10_000, reply: 30_000 };
  // The activity items that fill the strip when nothing else is due, in this order by default (#443); the control
  // center may reorder them (#515, setOrder), which is also the order the due ones go first.
  const IDLE = ["playing", "vote", "howto"];

  function createStrip(options) {
    const o = {
      firstTipMs: 45_000,
      tipEveryMs: 200_000,
      tipMs: 8000,
      roundMs: 10_000,
      visitMs: 8000,
      replyMs: 8000,
      trackMs: 10_000,
      napMs: 10_000,
      napEveryMs: 240_000,
      gapMs: 1500,
      ...options,
    };
    let current = null;
    let queue = [];
    let lastEnd = o.start - o.gapMs;
    let napOn = false;
    let playingText = null; // "Suena: …" for the music on air (#443), null before the first track
    let voteText = null; // (now) => the vote line, or null with no votes (#443)
    let idleIdx = 0;
    let order = IDLE.slice(); // the idle cycle and the due kinds' precedence (#515)
    let suppressed = new Set(); // rotation ids left out while something else shows them (the vote panel, #515)
    const on = { visits: true, reply: true }; // the kinds with no line of their own in the rotation
    // What rotates when nothing else is on: the tips and, once the control center sends its list (setMessages),
    // the AI disclosure and custom messages. Each one comes every `everyMs` and stays `showMs`.
    let rotation = [
      { id: "tips", pick: o.tips, idx: 0, enabled: true, everyMs: o.tipEveryMs, showMs: o.tipMs, nextAt: o.start + o.firstTipMs },
    ];
    const PICK = { playing: () => playingText, vote: (_, now) => (voteText && voteText(now)) || null };
    const nap = { text: NAP_TEXT, enabled: true, everyMs: o.napEveryMs, showMs: o.napMs, nextAt: 0 };

    function show(item, now, ms) {
      current = { kind: item.kind, text: item.text, since: now, until: now + ms, ...(item.id && { id: item.id }), ...(item.live && { live: item.live }) };
    }
    const duration = (item) => item.ms || { tip: o.tipMs, track: o.trackMs, nap: o.napMs, round: o.roundMs, visit: o.visitMs, reply: o.replyMs }[item.kind];
    const textOf = (r, now) => (r.pick ? r.pick(r.idx++, now) : r.texts[r.idx++ % r.texts.length]);
    const hasText = (r, now) => (r.pick ? Boolean(r.pick(r.idx, now)) : r.texts.length > 0);
    function showRotation(r, now) {
      show({ kind: "tip", text: textOf(r, now), id: r.id, ...(r.id === "vote" && { live: (t) => (voteText && voteText(t)) || null }) }, now, r.showMs);
      r.nextAt = now + r.everyMs;
      if (order.includes(r.id)) idleIdx = (order.indexOf(r.id) + 1) % order.length; // the cycle goes on after it
    }
    // The due activity kinds go first in the band's order, but the last of them shares its rank with every other
    // rotating line (the AI disclosure among them), which then go by their turn, as #443 had it: a frequent kind
    // never starves a required line.
    const rank = (r) => Math.min(order.includes(r.id) ? order.indexOf(r.id) : order.length, order.length - 1);
    // The next idle item that is on and has something to say, round-robin from the last one.
    function idle(now) {
      for (let i = 0; i < order.length; i++) {
        const id = order[(idleIdx + i) % order.length];
        const r = !suppressed.has(id) && rotation.find((x) => x.id === id && x.enabled && hasText(x, now));
        if (r) return r;
      }
      return null;
    }

    function step(now) {
      if (current && now >= current.until) {
        lastEnd = current.until;
        current = null;
      }
      queue = queue.filter((item) => now - item.at <= STALE_MS[item.kind]);
      if (current || now - lastEnd < o.gapMs) return;
      if (queue.length) {
        queue.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || a.at - b.at);
        const item = queue.shift();
        show(item, now, duration(item));
      } else if (napOn && nap.enabled && now >= nap.nextAt) {
        show({ kind: "nap", text: nap.text }, now, nap.showMs);
        nap.nextAt = now + nap.everyMs;
      } else {
        // The activity kinds go first when due, in the band's order (#443, #515): what the strip is for.
        const due = rotation.filter((r) => r.enabled && !suppressed.has(r.id) && now >= r.nextAt && hasText(r, now)).sort((a, b) => rank(a) - rank(b) || a.nextAt - b.nextAt)[0];
        const next = due || idle(now);
        if (next) showRotation(next, now);
      }
    }

    function push(kind, text, now, ms) {
      step(now);
      const item = { kind, text, at: now, ...(ms && { ms }) };
      if (current && PRIORITY[kind] > PRIORITY[current.kind]) {
        // A rotating line cut before half its time comes back as soon as the strip is free.
        const cut = current.kind === "tip" && now - current.since < (current.until - current.since) / 2 && rotation.find((r) => r.id === current.id);
        if (cut) cut.nextAt = Math.min(cut.nextAt, now);
        show(item, now, duration(item));
        return;
      }
      queue = queue.filter((q) => q.kind !== kind);
      queue.push(item);
      step(now);
    }

    return {
      visit(text, now) {
        if (on.visits) push("visit", text, now);
      },
      // The radio answered the chat after a pass (#443): a fixed line, never the reply's text.
      reply(now) {
        if (on.reply) push("reply", REPLY_TEXT, now);
      },
      // "Suena: …" for the music on air, or null.
      playing(text) {
        playingText = text || null;
      },
      // The vote line as a function of the time (its countdown runs), or null with no votes: one on screen ends.
      vote(fn, now) {
        voteText = fn || null;
        if (!voteText && current && current.kind === "tip" && current.id === "vote") current.until = Math.min(current.until, now);
      },
      // The band's order of activity kinds (#515): the idle cycle and which due one goes first. A list that is not a
      // permutation of the kinds is ignored.
      setOrder(next) {
        if (Array.isArray(next) && next.length === IDLE.length && IDLE.every((k) => next.includes(k))) order = next.slice();
      },
      // The rotation ids left out of the band while another element shows them: the vote line while the vote panel is
      // up (#515). One on screen ends at once; it comes back in the rotation when it is no longer left out.
      suppress(ids, now) {
        suppressed = new Set(ids || []);
        if (current && current.kind === "tip" && suppressed.has(current.id)) current.until = Math.min(current.until, now);
      },
      round(screen, now) {
        push("round", screen, now);
      },
      track(text, now) {
        push("track", text, now);
      },
      nap(on, now) {
        if (on === napOn) return;
        napOn = on;
        if (on) {
          nap.nextAt = now + nap.everyMs;
          if (nap.enabled) push("nap", nap.text, now, nap.showMs);
        } else {
          queue = queue.filter((q) => q.kind !== "nap");
          if (current && current.kind === "nap") current.until = Math.min(current.until, now);
        }
      },
      // The rotating messages as the control center holds them (scene/strip-messages.js): each item has
      // { id, kind, enabled, texts, everySec, showSec }. Timers of the ones that were already there are kept.
      setMessages(items, now) {
        const before = new Map(rotation.map((r) => [r.id, r]));
        let fresh = 0;
        rotation = [];
        for (const m of items) {
          const everyMs = m.everySec * 1000;
          if (m.kind === "nap") {
            Object.assign(nap, { text: m.texts[0] || NAP_TEXT, enabled: m.enabled, everyMs, showMs: m.showSec * 1000 });
            nap.nextAt = Math.min(nap.nextAt, now + everyMs);
            continue;
          }
          if (m.kind === "visits" || m.kind === "reply") {
            on[m.kind] = m.enabled;
            o[`${m.kind === "visits" ? "visit" : "reply"}Ms`] = m.showSec * 1000;
            queue = queue.filter((q) => on[q.kind === "visit" ? "visits" : q.kind] !== false);
            continue;
          }
          if (m.kind === "greetings" || m.kind === "invite") continue; // the bubbles and the call to greet (createGreetings)
          const old = before.get(m.id);
          const first = now - o.start < o.firstTipMs ? o.start + o.firstTipMs + fresh++ * 15_000 : now + 5000 + fresh++ * 15_000;
          rotation.push({
            id: m.id, texts: m.texts, ...(PICK[m.kind] && { pick: PICK[m.kind] }), idx: old ? old.idx : 0, enabled: m.enabled, everyMs, showMs: m.showSec * 1000,
            nextAt: Math.min(old ? old.nextAt : order.includes(m.kind) ? now + everyMs : first, now + everyMs),
          });
        }
        const gone = current && ((current.kind === "tip" && !rotation.some((r) => r.id === current.id && r.enabled)) || (current.kind === "nap" && !nap.enabled) || (current.kind === "visit" && !on.visits) || (current.kind === "reply" && !on.reply));
        if (gone) current.until = Math.min(current.until, now);
      },
      clear() {
        current = null;
        queue = [];
        napOn = false;
      },
      current(now) {
        step(now);
        if (!current) return null;
        const { live, ...shown } = current;
        if (live) shown.text = live(now) || shown.text;
        return shown;
      },
    };
  }

  const CTA = [
    "Mandá tus saludos y salen en pantalla",
    "Decinos algo lindo en el chat y lo publicamos",
    "¿Desde dónde nos mirás? Contanos en el chat",
  ];

  function createGreetings(options) {
    const o = {
      showMs: 10_000, // the greetings kind's showSec (scene/strip-messages.js), 8 s at least (#443)
      spacingMs: 2000,
      max: 2,
      // C3 of #443: every greeting shows within `deadlineMs` of arriving and stays `minMs` at least. While others wait,
      // a bubble leaves after `minMs` whatever its setting; when even so one would wait longer, the waiting ones fold
      // into one summary line, followed by the latest few (`keep` at most) that still make it in time.
      deadlineMs: 10_000,
      minMs: 8000,
      keep: 3,
      ctaFirstMs: 90_000,
      ctaEveryMs: 300_000,
      ctaQuietMs: 150_000,
      ctaMs: 8000,
      phrases: CTA,
      ...options,
    };
    const seen = new Set();
    let queue = [];
    let bubbles = [];
    let lastAddedAt = -Infinity;
    let lastShownAt = -Infinity; // when a greeting bubble was last on screen
    let nextCtaAt = o.start + o.ctaFirstMs;
    let lastCtaAt = null; // when the last call to greet showed, null before the first
    let ctaUntil = 0;
    let cta = null;
    let ctaIndex = 0;
    let enabled = true;
    let ctaOn = true;
    let summaries = 0;

    // Whether every greeting in `waiting` would show within the deadline of its arrival: the bubbles on screen leave
    // after `minMs` when a slot is needed, one comes in every `spacingMs` at most, `max` at once (as `visible` does).
    function inTime(waiting, now) {
      let ends = bubbles.map((b) => b.since + Math.min(o.showMs, o.minMs));
      let last = lastAddedAt;
      for (const q of waiting) {
        ends.sort((a, b) => a - b);
        let t = Math.max(now, last + o.spacingMs);
        ends = ends.filter((e) => e > t);
        while (ends.length >= o.max) t = Math.max(t, ends.shift());
        ends = ends.filter((e) => e > t);
        if (t > q.at + o.deadlineMs) return false;
        ends.push(t + o.minMs);
        last = t;
      }
      return true;
    }

    return {
      // The greetings kind of Mensajes en pantalla: on/off and how long a bubble stays. Off, the bubbles go at once.
      configure(item) {
        if (!item) return;
        enabled = item.enabled !== false;
        o.showMs = Math.max(8, item.showSec) * 1000;
        if (!enabled) {
          queue = [];
          bubbles = [];
        }
      },
      // The invitations to greet (#530, the invite kind of Mensajes en pantalla): their texts and timing, or none
      // while it is off. Without the item (a scene before the controller's list) today's phrases and timing hold.
      invite(item, now) {
        if (!item) return;
        ctaOn = item.enabled !== false && Array.isArray(item.texts) && item.texts.length > 0;
        if (ctaOn) {
          Object.assign(o, { phrases: item.texts.slice(), ctaEveryMs: item.everySec * 1000, ctaMs: item.showSec * 1000, ctaFirstMs: item.firstSec * 1000, ctaQuietMs: item.quietSec * 1000 });
          nextCtaAt = lastCtaAt === null ? o.start + o.ctaFirstMs : lastCtaAt + o.ctaEveryMs;
          if (cta) ctaUntil = Math.min(ctaUntil, lastCtaAt + o.ctaMs);
        }
        if (cta && (!ctaOn || !o.phrases.includes(cta))) {
          cta = null;
          ctaUntil = Math.min(ctaUntil, now);
        }
      },
      feed(items, now) {
        if (!enabled) return;
        for (const g of items) {
          const key = `${g.author}|${g.text}`;
          if (seen.has(key)) continue;
          seen.add(key);
          queue.push({ key, author: g.author, text: g.text, at: now });
        }
        if (inTime(queue, now)) return;
        // A crowd: "12 personas saludaron a Estelita" first, in the slot the oldest waiting one had, then the latest
        // few by name that still show in time, the rest only in the count. A summary still waiting takes in the new ones.
        const named = queue.filter((q) => !q.summary);
        const authors = new Set(queue.filter((q) => q.summary).flatMap((q) => q.authors));
        for (const q of named) authors.add(q.author);
        const summary = { key: `summary|${++summaries}`, summary: true, authors: [...authors], text: greetingsSummary(authors.size), at: queue[0].at };
        let keep = Math.min(o.keep, named.length);
        while (keep > 0 && !inTime([summary, ...named.slice(-keep)], now)) keep--;
        queue = [summary, ...(keep ? named.slice(-keep) : [])];
      },
      clear() {
        seen.clear();
        queue = [];
        bubbles = [];
        cta = null;
        ctaUntil = 0;
      },
      visible(now) {
        if (!enabled) return { bubbles: [], cta: null }; // nor the call to greet: greetings would not show
        bubbles = bubbles.filter((b) => now - b.since < o.showMs);
        if (queue.length && bubbles.length >= o.max) bubbles = bubbles.filter((b) => now - b.since < o.minMs);
        if (queue.length && bubbles.length < o.max && now - lastAddedAt >= o.spacingMs) {
          bubbles.push({ ...queue.shift(), since: now });
          lastAddedAt = now;
        }
        if (bubbles.length) {
          lastShownAt = now;
          cta = null;
        } else if (cta && now >= ctaUntil) {
          cta = null;
        } else if (ctaOn && !cta && !queue.length && now >= nextCtaAt && now - lastShownAt >= o.ctaQuietMs) {
          cta = o.phrases[ctaIndex++ % o.phrases.length];
          ctaUntil = now + o.ctaMs;
          lastCtaAt = now;
          nextCtaAt = now + o.ctaEveryMs;
        }
        return { bubbles: bubbles.map((b) => ({ ...b })), cta };
      },
    };
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  return { createStrip, createGreetings, overlaps, greetingsSummary, CTA, REPLY_TEXT };
});
