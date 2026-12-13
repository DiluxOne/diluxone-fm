// What the quiet overlay shows and when. The scene is clean by default: a slim strip at the bottom left
// appears only at moments (a round result, a new track, the nap note, now and then a tip), and greetings show
// as one small bubble at a time at the bottom right. Pure timing logic, tested in tests/ticker.test.js.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).ticker = mod;
})(typeof self !== "undefined" ? self : this, function () {
  // "visit": Estelita greeting the whole audience, shown while it happens.
  const NAP_TEXT = "Estelita está de siesta · la radio sigue sola";
  const PRIORITY = { tip: 1, track: 2, nap: 2, round: 3, visit: 4 };
  const STALE_MS = { track: 20_000, nap: 30_000, round: 45_000, visit: 10_000 };

  function createStrip(options) {
    const o = {
      firstTipMs: 45_000,
      tipEveryMs: 200_000,
      tipMs: 8000,
      roundMs: 10_000,
      visitMs: 8000,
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
    let weatherText = null; // the weather message's current text (#435), null while there is no reading
    // What rotates when nothing else is on: the tips and, once the control center sends its list (setMessages),
    // the AI disclosure and custom messages. Each one comes every `everyMs` and stays `showMs`.
    let rotation = [
      { id: "tips", pick: o.tips, idx: 0, enabled: true, everyMs: o.tipEveryMs, showMs: o.tipMs, nextAt: o.start + o.firstTipMs },
    ];
    const nap = { text: NAP_TEXT, enabled: true, everyMs: o.napEveryMs, showMs: o.napMs, nextAt: 0 };

    function show(item, now, ms) {
      current = { kind: item.kind, text: item.text, since: now, until: now + ms, ...(item.id && { id: item.id }) };
    }
    const duration = (item) => item.ms || { tip: o.tipMs, track: o.trackMs, nap: o.napMs, round: o.roundMs, visit: o.visitMs }[item.kind];
    const textOf = (r) => (r.pick ? r.pick(r.idx++) : r.texts[r.idx++ % r.texts.length]);
    const hasText = (r) => (r.pick ? Boolean(r.pick(r.idx)) : r.texts.length > 0);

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
        const due = rotation.filter((r) => r.enabled && now >= r.nextAt && hasText(r)).sort((a, b) => a.nextAt - b.nextAt)[0];
        if (!due) return;
        show({ kind: "tip", text: textOf(due), id: due.id }, now, due.showMs);
        due.nextAt = now + due.everyMs;
      }
    }

    function push(kind, text, now, ms) {
      step(now);
      const item = { kind, text, at: now, ...(ms && { ms }) };
      if (current && PRIORITY[kind] > PRIORITY[current.kind]) {
        show(item, now, duration(item));
        return;
      }
      queue = queue.filter((q) => q.kind !== kind);
      queue.push(item);
      step(now);
    }

    return {
      visit(text, now) {
        push("visit", text, now);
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
          const old = before.get(m.id);
          const first = now - o.start < o.firstTipMs ? o.start + o.firstTipMs + fresh++ * 15_000 : now + 5000 + fresh++ * 15_000;
          rotation.push({
            id: m.id, texts: m.texts, ...(m.kind === "weather" && { pick: () => weatherText }), idx: old ? old.idx : 0, enabled: m.enabled, everyMs, showMs: m.showSec * 1000,
            nextAt: Math.min(old ? old.nextAt : first, now + everyMs),
          });
        }
        const gone = current && ((current.kind === "tip" && !rotation.some((r) => r.id === current.id && r.enabled)) || (current.kind === "nap" && !nap.enabled));
        if (gone) current.until = Math.min(current.until, now);
      },
      // The weather message's text from the current reading (scene/strip-messages.js weatherText), or null.
      // With no reading the item is skipped (#435), and one on screen ends, the way a removed item does.
      weather(text, now) {
        weatherText = text || null;
        if (!weatherText && current && current.kind === "tip" && current.id === "weather") current.until = Math.min(current.until, now);
      },
      clear() {
        current = null;
        queue = [];
        napOn = false;
      },
      current(now) {
        step(now);
        return current ? { ...current } : null;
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
      showMs: 6000,
      spacingMs: 2500,
      max: 2,
      queueMax: 20,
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
    let lastShownAt = o.start - o.ctaQuietMs;
    let nextCtaAt = o.start + o.ctaFirstMs;
    let ctaUntil = 0;
    let cta = null;
    let ctaIndex = 0;

    return {
      feed(items) {
        for (const g of items) {
          const key = `${g.author}|${g.text}`;
          if (seen.has(key)) continue;
          seen.add(key);
          queue.push({ key, author: g.author, text: g.text });
        }
        if (queue.length > o.queueMax) queue = queue.slice(-o.queueMax);
      },
      clear() {
        seen.clear();
        queue = [];
        bubbles = [];
        cta = null;
        ctaUntil = 0;
      },
      visible(now) {
        bubbles = bubbles.filter((b) => now - b.since < o.showMs);
        if (queue.length && bubbles.length < o.max && now - lastAddedAt >= o.spacingMs) {
          bubbles.push({ ...queue.shift(), since: now });
          lastAddedAt = now;
        }
        if (bubbles.length) {
          lastShownAt = now;
          cta = null;
        } else if (cta && now >= ctaUntil) {
          cta = null;
        } else if (!cta && !queue.length && now >= nextCtaAt && now - lastShownAt >= o.ctaQuietMs) {
          cta = o.phrases[ctaIndex++ % o.phrases.length];
          ctaUntil = now + o.ctaMs;
          nextCtaAt = now + o.ctaEveryMs;
        }
        return { bubbles: bubbles.map((b) => ({ ...b })), cta };
      },
    };
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  return { createStrip, createGreetings, overlaps, CTA };
});
