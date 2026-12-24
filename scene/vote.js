// The chat's vote, live (controller/block.ts): a small panel at the bottom left, in the bottom slot under the band,
// shown only at its moments (#515, scene/vote-panel.js). Its head carries the one countdown and the music on air
// ("ahora"); in the closed vote (#486) the options read as options to pick, each a number in a badge, its genre and its
// count apart ("[1] Cumbia 4 votos"), with "Escribí 1, 2 o 3 en el chat" while the vote is open; in the open vote a
// line per parameter with what is on air and its values with their counts. After the close it keeps the final counts
// and says the winner ("Ganó: Pop · empieza en 4:12"), or what stays when nobody voted ("Seguimos con Pop · cambia en
// 3:04", #587), or what comes next when nobody voted and the music changes all the same ("Ahora: Pop tranqui · empieza
// en 3:04", #605). Counts and labels only,
// never a handle; every text goes in with textContent. The overlay fades it out while it would cover Estelita.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const FIELD_LABELS = { "music.genre": "Música", "music.vibe": "Onda", "music.bpm": "Ritmo", "scene.waves": "Olas", "scene.estelita": "Estelita" };
  const HINT = "Escribí 1, 2 o 3 en el chat";
  // Two options (#569, the library plays two genres): "Escribí 1 o 2 en el chat".
  const hintFor = (options) => (options.length === 2 ? "Escribí 1 o 2 en el chat" : HINT);

  function create(doc, node) {
    let closesAt = 0;
    let endsAt = 0;
    let result = null; // the closed vote's result (#515), until the next block
    let when = null; // the head's countdown on screen
    let has = false; // whether the latest vote has anything to show
    let playing = null; // the music on air in words (#515), what the head's "ahora" names
    let onAir = null; // the controller's own label for it, until the scene plays something
    let musicNow = null; // that "ahora" on screen

    function el(tag, className, text) {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text !== undefined) n.textContent = text;
      return n;
    }
    function clock(ms) {
      const s = Math.max(0, Math.round(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
    const decided = (r) => (r.options ? r.options.some((o) => o.votes > 0 && o.n === r.n) : r.fields.some((f) => f.field === "music.genre" && f.values.some((v) => v.value === r.value)));
    // One countdown (#515): to the vote's close while it is open; after it, to the music's change with the winner.
    function headline(now) {
      if (now < closesAt) return `Votación · cierra en ${clock(closesAt - now)}`;
      if (result) return decided(result) ? `Ganó: ${result.label} · empieza en ${clock(endsAt - now)}` : FM.stripMessages.quietText(result, endsAt - now);
      return `Votación cerrada · cambia en ${clock(endsAt - now)}`;
    }
    // The options, each a badge with its number, its genre and its count apart; the winner stands out after the close.
    function optionsRow(options, win) {
      const row = el("div", "vote-options");
      for (const o of options) {
        const item = el("span", `vote-option${o.n === win ? " win" : ""}`);
        item.append(el("span", "vote-badge", String(o.n)), el("span", "vote-label", o.label), el("span", "vote-count", FM.stripMessages.votesWord(o.votes)));
        row.append(item);
      }
      return row;
    }
    // The open vote: a line per parameter, its name, what is on air (the music's is in the head) and its values.
    function fieldRow(f) {
      const row = el("div", "vote-row");
      row.append(el("span", "vote-field", FIELD_LABELS[f.field] || f.field));
      if (f.field !== "music.genre") row.append(el("span", "vote-now", `ahora: ${f.onAir.label}`));
      for (const v of f.values) {
        const bar = el("span", "vote-bar");
        const fill = el("i", "vote-fill");
        fill.style.width = `${Math.round(v.share * 100)}%`;
        bar.append(fill, el("span", "vote-label", v.label), el("b", "vote-count", String(v.votes)));
        row.append(bar);
      }
      return row;
    }
    const total = (f) => f.values.reduce((n, v) => n + v.votes, 0);

    return {
      // A `vote` message, already validated (scene/messages.js).
      render(m, now = Date.now()) {
        closesAt = m.closesAt;
        endsAt = m.endsAt;
        result = m.result && now >= m.closesAt ? m.result : null;
        // What the panel shows: the result after the close, else the live count. The closed vote's options give the
        // music's row; the genre's own values give way to them.
        const options = result ? result.options : m.options && m.options.length ? m.options : null;
        const fields = (result ? result.fields : m.fields).filter((f) => f.values.length && !(options && f.field === "music.genre"));
        const genre = m.fields.find((f) => f.field === "music.genre");
        onAir = genre ? genre.onAir.label : null;
        node.replaceChildren();
        has = false;
        musicNow = null;
        when = null;
        if (!fields.length && !options && !result) {
          node.classList.remove("on");
          return;
        }
        has = true;
        const head = el("div", "vote-head");
        when = el("span", "vote-when", headline(now));
        head.append(when);
        if (playing || onAir) head.append((musicNow = el("span", "vote-now", `ahora: ${playing || onAir}`)));
        node.append(head);
        if (options) node.append(optionsRow(options, result ? result.n : null));
        // How to vote right under the options, before the other parameters' rows: the panel's height is capped, and
        // what the cap cuts is a row, never the hint.
        if (options && !result && now < closesAt) node.append(el("div", "vote-hint", hintFor(options)));
        // The most voted parameters first: the panel's height is capped, so the least voted may not fit.
        for (const f of fields.slice().sort((a, b) => total(b) - total(a))) node.append(fieldRow(f));
      },
      // Whether the latest vote has anything to show; the overlay puts it on screen only at its moments (#515,
      // scene/vote-panel.js).
      has() {
        return has;
      },
      show(on) {
        node.classList.toggle("on", has && on);
      },
      // The music on air in words (FM.stripMessages.playingLabel): the music row's "ahora" follows it at once.
      playing(label) {
        playing = label || null;
        if (musicNow && playing) musicNow.textContent = `ahora: ${playing}`;
      },
      tick(now) {
        if (when) {
          const text = headline(now);
          if (when.textContent !== text) when.textContent = text;
        }
      },
      visible() {
        return node.classList.contains("on");
      },
    };
  }

  FM.vote = { create, FIELD_LABELS, HINT };
})(typeof self !== "undefined" ? self : this);
