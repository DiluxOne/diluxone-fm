// On-air text, kept quiet: the logo with "Música y Contenido con IA" under it at the top left and one small "En vivo · Mar de Ajó ·
// time" pill against the top edge at the top right stay, the logo as far from the top as the pill (#435), and, while
// there is a reading, the weather in one small fixed line right under the pill with its Open-Meteo attribution (#437);
// under them, on its days, the holiday banner's moving text (#690). The three fade out together while any of them would
// cover the moon or the sun (#430). The bottom carries the radio's activity (#443): the strip at the bottom left (what plays, the vote, how to take part, the rotating messages
// and the moments) and the greeting bubbles at the bottom right, each fading while it would cover Estelita
// (scene/ticker.js). Everything that comes from the chat or the brain goes in with textContent, never innerHTML.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const TRACK_DELAY_MS = 1500; // let the music settle so the announcement names what really plays
  // The strip's class: its kind, or for the activity items their own (#443); never a class another element's rule
  // positions (the vote panel is `.vote`), which would move the strip.
  const STRIP_CLASS = { playing: "playing", vote: "vote-line", howto: "howto" };
  const STRIP_KINDS = ["round", "track", "tip", "nap", "visit", "reply", "playing", "vote-line", "howto"];
  // The frame's middle third ends at row 480 of 720: the band lifted over the vote panel never reaches it (#564).
  const MIDDLE_BOTTOM = 480;
  // The stage's height and the lifted band's distance from its bottom edge (`.strip.lifted` in styles.css): the band's
  // top once it has settled over the panel, whatever its `bottom` transition shows right now.
  const STAGE_HEIGHT = 720;
  const LIFTED_BOTTOM = 127;
  const REST_BOTTOM = 24; // `.strip`'s bottom while the panel is hidden
  // #636: a band narrowed to clear a guard ends this far left of it, and is never narrower than this.
  const GUARD_GAP = 8;
  const MIN_WIDTH = 160;
  const BANNER_SPEED = 40; // the holiday banner's text, px a second to the left (#690)
  const SLIDE = 10; // `.strip`'s translateY while it fades in: the band comes up from this much lower

  function create(doc) {
    const $ = (id) => doc.getElementById(id);
    const el = {
      overlay: $("overlay"), live: $("live"), clock: $("clock"), weatherLine: $("weather-line"), banner: $("holiday-banner"),
      strip: $("strip"), stripText: $("strip-text"),
      greetings: $("greetings"), vote: $("vote"),
    };
    // The live vote panel (scene/vote.js), when the page has one.
    const vote = el.vote && FM.vote ? FM.vote.create(doc, el.vote) : null;
    // When the panel is up: only at its moments (#515); the rest of the time the vote is the band's line.
    const panel = FM.votePanel.create();
    const start = Date.now();
    const strip = FM.ticker.createStrip({ start, tips: FM.help.tip });
    strip.setMessages(FM.stripMessages.defaults(), start); // until the controller sends its own list
    const greetings = FM.ticker.createGreetings({ start });
    greetings.configure(FM.stripMessages.defaults().find((m) => m.kind === "greetings"));
    greetings.invite(FM.stripMessages.defaults().find((m) => m.kind === "invite"), start);
    const bubbles = new Map(); // key → node on screen
    let music = null;
    let shownKind = null;
    let oneLine = false; // the lifted band held to one line until the panel leaves (#564)
    el.weatherLine.hidden = true; // until the first reading
    // The band's size (#564): the default until the controller sends its setting.
    const SIZE_CLASSES = FM.stripMessages.SIZES.map((s) => `size-${s}`);
    function setSize(size) {
      if (!FM.stripMessages.SIZES.includes(size)) return;
      el.strip.classList.remove(...SIZE_CLASSES);
      el.strip.classList.add(`size-${size}`);
    }
    setSize(FM.stripMessages.SIZE_DEFAULT);
    // The holiday banner (#690), when the page has its row and its rules: off until the controller sends a config.
    const holiday = el.banner && el.live && FM.holidayBanner ? FM.holidayBanner : null;
    let banner = holiday && holiday.defaults();
    const bannerLine = holiday && doc.createElement("span"); // all its texts in one line, crossing the row
    if (holiday) el.banner.append(bannerLine);
    let bannerGone = 0; // px the line has gone from the right edge, where it enters
    let bannerTrip = 0; // px until it has left at the left edge: the row's width and the line's, as last measured
    let guardsNow = []; // Estelita and her neighbours, as the last update had them
    let lifted = false;

    // #636: a hidden band with the strip's classes, where a text is laid out before it goes on, so the band chooses a
    // line (or a narrower layout of it) that clears every guarded box instead of fading one out for its whole turn.
    const measure = el.overlay ? doc.createElement("div") : null;
    if (measure) {
      measure.setAttribute("aria-hidden", "true");
      measure.style.visibility = "hidden";
      el.overlay.append(measure);
    }
    // The measured band holding `text` at `maxWidth` (px, null for the stylesheet's), at its settled place.
    function measured(text, maxWidth) {
      measure.className = el.strip.className;
      measure.classList.remove("on", "dodge");
      measure.style.maxWidth = maxWidth ? `${maxWidth}px` : "";
      measure.style.whiteSpace = oneLine ? "nowrap" : "";
      measure.style.overflowWrap = "anywhere";
      setText(measure, text);
      const left = box(el.strip).x;
      const bottom = STAGE_HEIGHT - (lifted ? LIFTED_BOTTOM : REST_BOTTOM);
      return { x: left, y: bottom - measure.offsetHeight, w: measure.offsetWidth, h: measure.offsetHeight, overflow: measure.scrollWidth > measure.clientWidth };
    }
    let lineHeight = 0; // one line's band height at the current size, measured with the text
    function fit(text) {
      if (!guardsNow.length) return { maxWidth: null };
      lineHeight = measured("x", null).h;
      if (!lineHeight) return { maxWidth: null }; // nothing laid out (no stylesheet): the fade still guards her
      const slid = (b) => ({ ...b, h: b.h + SLIDE }); // its box on the way in, too
      const ok = (b) => !b.overflow && b.h < lineHeight * 2.5 && !guardsNow.some((g) => FM.ticker.overlaps(slid(b), g));
      const natural = measured(text, null);
      if (ok(natural)) return { maxWidth: null };
      // The guards it meets, the slide counted as in `ok`: lifted right above the panel, the slide alone may reach her.
      const hit = guardsNow.filter((g) => FM.ticker.overlaps(slid(natural), g) && g.x > natural.x);
      if (!hit.length) return null;
      const maxWidth = Math.min(...hit.map((g) => g.x)) - GUARD_GAP - natural.x;
      if (maxWidth < MIN_WIDTH || maxWidth >= natural.w) return null;
      return ok(measured(text, maxWidth)) ? { maxWidth } : null;
    }
    if (measure) strip.setFit(fit);

    function setText(node, text) {
      if (node.textContent !== text) node.textContent = text;
    }
    function musicLabel() {
      if (!music) return "";
      const genre = FM.catalog.GENRE_LABELS[music.genre];
      return `${genre.charAt(0).toUpperCase()}${genre.slice(1)} ${FM.catalog.VIBE_LABELS[music.vibe]}`;
    }
    // Whether a title begins with a catalog label, a genre's or style's name and a vibe, capitalized, as a library
    // track's does ("Pop tranqui · Susurro de las olas", libraryTitle in controller/library.ts): its line then names
    // that style alone (#636), never the scene's label before it.
    function styled(title) {
      const names = FM.genres.ORDER.flatMap((id) => [id, ...(FM.genres.STYLES[id] || []).map((st) => [id, st])]).map((x) => (Array.isArray(x) ? FM.genres.get(x[0], x[1]) : FM.genres.get(x)).name);
      return names.some((name) => Object.values(FM.catalog.VIBE_LABELS).some((vibe) => {
        const text = `${name} ${vibe}`;
        const label = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
        return title === label || title.startsWith(`${label} · `);
      }));
    }
    function color(name) {
      let h = 0;
      for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
      return `hsl(${h} 75% 72%)`;
    }
    // The node's box on the 1280×720 stage: its offsets summed up to the overlay (the pill sits inside .top).
    function box(node) {
      let x = 0;
      let y = 0;
      for (let n = node; n && n !== el.overlay; n = n.offsetParent) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      return { x, y, w: node.offsetWidth, h: node.offsetHeight };
    }

    function renderStrip(now) {
      const current = strip.current(now);
      if (current) {
        // One countdown on air (#515): the vote's, on its own line or in the panel; no other line carries one.
        setText(el.stripText, current.text);
        // The layout it was chosen in (#636): narrower than the stylesheet's only to clear a guard.
        const width = current.layout && current.layout.maxWidth ? `${current.layout.maxWidth}px` : "";
        if (el.strip.style.maxWidth !== width) el.strip.style.maxWidth = width;
        const kind = STRIP_CLASS[current.id] || current.kind;
        if (kind !== shownKind) {
          el.strip.classList.remove(...STRIP_KINDS);
          el.strip.classList.add(kind);
          shownKind = kind;
        }
      }
      el.strip.classList.toggle("on", Boolean(current));
    }

    // The bottom left at `now` (#515): the panel up only at its moments, and then the band leaves the vote out and moves
    // right above it (option A). One step for both, so the panel never shows beside a band still carrying the vote.
    function renderBottom(now) {
      const up = Boolean(vote && vote.has() && panel.visible(now));
      lifted = up;
      strip.suppress(up ? ["vote"] : [], now);
      renderStrip(now);
      el.strip.classList.toggle("lifted", up);
      if (vote) vote.show(up);
      guardLifted(up);
    }

    // #564: while the panel is up, a band whose two lines would reach row 480 shows one line until the panel leaves,
    // and a line that does not fit one waits (it is never cut or shrunk) while the rotation goes on.
    // The lifted band's settled top on the stage, from its height: its `offsetTop` lags while `bottom` moves (0.6 s).
    function liftedTop() {
      return STAGE_HEIGHT - LIFTED_BOTTOM - el.strip.offsetHeight;
    }

    function guardLifted(up) {
      if (!up) oneLine = false;
      else if (!oneLine && el.strip.classList.contains("on") && liftedTop() < MIDDLE_BOTTOM) oneLine = true;
      el.strip.classList.toggle("one-line", oneLine);
      if (oneLine && el.stripText.scrollWidth > el.stripText.clientWidth) el.strip.classList.remove("on");
    }

    // The banner's row at this moment: on only on its days, by the scene's clock, so they come and go with no message,
    // and as wide as the pill. All the measuring is here, so moveBanner only writes.
    function renderBanner() {
      if (!holiday) return;
      const on = holiday.shown(banner, FM.clock.now().getTime());
      if (on && el.banner.hidden) placeBanner(0); // back after being hidden: from the right edge
      el.banner.hidden = !on;
      if (!on) return;
      const width = `${el.live.offsetWidth}px`;
      if (el.banner.style.width !== width) el.banner.style.width = width;
      bannerTrip = el.live.offsetWidth + bannerLine.offsetWidth;
    }
    // The distance is kept from the right edge, which the row shares with the pill: a wider pill never moves the text.
    function placeBanner(gone) {
      bannerGone = gone;
      bannerLine.style.transform = `translateX(${-gone}px)`;
    }

    function bubble(key, build) {
      let node = bubbles.get(key);
      if (!node) {
        node = doc.createElement("div");
        node.className = "bubble";
        build(node);
        el.greetings.prepend(node);
        bubbles.set(key, node);
        requestAnimationFrame(() => node.classList.add("in"));
      }
      return node;
    }

    function renderGreetings(now) {
      const { bubbles: visible, cta } = greetings.visible(now);
      const keep = new Set();
      for (const g of visible) {
        keep.add(g.key);
        bubble(g.key, (node) => {
          if (g.summary) {
            node.classList.add("summary");
            node.textContent = g.text; // a count from a fixed template, no name
            return;
          }
          const who = doc.createElement("span");
          who.className = "who";
          who.textContent = g.author;
          who.style.color = color(g.author);
          node.append(who, doc.createTextNode(g.text));
        });
      }
      if (cta) {
        const key = `cta|${cta}`;
        keep.add(key);
        bubble(key, (node) => {
          node.classList.add("cta");
          node.textContent = cta;
        });
      }
      for (const [key, node] of bubbles) {
        if (keep.has(key) || node.classList.contains("out")) continue;
        node.classList.add("out");
        setTimeout(() => {
          node.remove();
          bubbles.delete(key);
        }, 500);
      }
    }

    return {
      track(number, title) {
        setTimeout(() => {
          const label = musicLabel();
          // Its forms (#636): with the style once, then the title alone.
          strip.track(label && !styled(title) ? [`♪ ${label} · ${title}`, `♪ ${title}`] : `♪ ${title}`, Date.now());
        }, TRACK_DELAY_MS);
      },
      // What plays, and a library track's own name (#501) while it is the one playing.
      playing(next, name) {
        music = { genre: next.genre, style: next.style, vibe: next.vibe };
        strip.playing(FM.stripMessages.playingForms(music, name)); // its forms, longest first (#636)
        if (vote) vote.playing(FM.stripMessages.playingLabel(music)); // the panel's "ahora": the same music (#515)
      },
      round(screen) {
        strip.round(screen, Date.now());
      },
      // A round line from the control center; an empty one clears the strip (a new stream).
      // Estelita greeting the whole audience: on the strip right away, for a few seconds.
      visit(text) {
        strip.visit(text, Date.now());
      },
      // The bot replied in the chat after a pass (#443): the fixed line, never the reply's text.
      reply() {
        strip.reply(Date.now());
      },
      screen(text) {
        if (text) strip.round(text, Date.now());
        else strip.clear();
      },
      greetings(items) {
        if (items.length) greetings.feed(items, Date.now());
        else greetings.clear();
      },
      // The block's end: the vote messages carry it (#515: the vote's countdown is the only one on air).
      block() {},
      vote(m, now = Date.now()) {
        panel.feed(m, now);
        if (vote) {
          vote.render(m, now);
        }
        // The strip's vote line (#443): labels and counts only, with the time left; none while nobody voted. After the
        // close it carries the result (#515).
        const any = m.fields.some((f) => f.values.length) || Boolean(m.options && m.options.length) || Boolean(m.result);
        strip.vote(any ? (t) => FM.stripMessages.voteForms(m, t) : null, now); // its forms, longest first (#636)
        renderBottom(now);
      },
      // The weather is one fixed line under the pill (#437), with the current reading; hidden with none.
      weather(w) {
        const text = FM.weatherModel.lineText(w);
        setText(el.weatherLine, text || "");
        el.weatherLine.hidden = !text;
      },
      // The holiday banner's whole config (#690), already checked (scene/messages.js); the next update shows or hides
      // it. Only other texts start the movement again: the same config, other days or another color leave it going.
      banner(config) {
        if (!holiday) return;
        banner = config;
        el.banner.classList.remove(...holiday.COLORS.map((c) => `color-${c}`));
        el.banner.classList.add(`color-${config.color}`);
        const text = config.texts.join(" · ");
        if (bannerLine.textContent === text) return;
        bannerLine.textContent = text;
        placeBanner(0);
      },
      // Every painted frame, `dt` seconds after the last: the banner's text goes left, and enters again once it has left.
      moveBanner(dt) {
        if (!holiday || el.banner.hidden) return;
        const gone = bannerGone + BANNER_SPEED * dt;
        placeBanner(gone < bannerTrip ? gone : 0);
      },
      nap(on) {
        strip.nap(on, Date.now());
      },
      // The rotating messages of the control center (Mensajes en pantalla).
      // Since #515 also the vote panel's moments and the band's order, and since #564 the band's size, applied at once
      // (the size's change is interpolated by the band's transition).
      messages(items, now = Date.now(), { panel: moments, order, size } = {}) {
        strip.setMessages(items, now);
        if (moments) panel.configure(moments);
        if (order) strip.setOrder(order);
        if (size) setSize(size);
        greetings.configure(items.find((m) => m.kind === "greetings"));
        greetings.invite(items.find((m) => m.kind === "invite"), Date.now());
      },
      tick() {
        setText(el.clock, FM.clock.hhmm12());
      },
      // About five times a second: what shows now, out of the way of the guarded boxes (Estelita and her neighbours),
      // and the pill, the weather line and the holiday banner out of the way of the sun's and the moon's discs
      // (FM.frameMath.skyDiscs).
      update(now, guards, sky = []) {
        guardsNow = guards;
        renderBottom(now);
        renderGreetings(now);
        renderBanner();
        const covers = (node, boxes = guards) => boxes.some((g) => FM.ticker.overlaps(box(node), g));
        // The pill, the weather line (#437) and the holiday banner (#690) under it fade out and back in together, while
        // any of them that shows would cover a disc.
        const top = [el.live, el.weatherLine, el.banner].filter(Boolean);
        const onDisc = top.some((node) => !node.hidden && covers(node, sky));
        for (const node of top) node.classList.toggle("dodge", onDisc);
        // A line that starts to cover a guard (#636): hidden at once and reported, so one that fits takes its place.
        // Its settled place counts too, so a band about to move down from over the panel hides before it gets there.
        const band = box(el.strip);
        const settled = { ...band, y: STAGE_HEIGHT - (lifted ? LIFTED_BOTTOM : REST_BOTTOM) - band.h };
        const hidden = el.strip.classList.contains("on") && guards.some((g) => FM.ticker.overlaps(band, g) || (band.h > 0 && FM.ticker.overlaps(settled, g)));
        el.strip.classList.toggle("dodge", hidden);
        if (hidden) strip.blocked(now);
        el.greetings.classList.toggle("dodge", bubbles.size > 0 && covers(el.greetings));
        if (vote) {
          vote.tick(now);
          el.vote.classList.toggle("dodge", vote.visible() && covers(el.vote));
        }
      },
    };
  }

  FM.overlay = { create, LIFTED_BOTTOM };
})(typeof self !== "undefined" ? self : this);
