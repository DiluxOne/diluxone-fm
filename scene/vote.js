// The chat's vote, live (controller/block.ts): a small panel at the bottom left, above the strip, with a row per
// parameter that has votes. Each row says what is on air now and has one bar per value asked for, with how many
// people asked; in the closed vote (#486) the music's row is its three numbered options with their counts
// ("1 Cumbia 4 · 2 Rock 2 · 3 Pop 0"). Counts and labels only, never a handle; every text goes in with textContent. It shows while there
// are votes, and the overlay fades it out while it would cover Estelita (scene/overlay.js).
(function (root) {
  const FM = (root.FM = root.FM || {});
  const FIELD_LABELS = { "music.genre": "Música", "music.vibe": "Onda", "music.bpm": "Ritmo", "scene.waves": "Olas", "scene.estelita": "Estelita" };

  function create(doc, node) {
    let closesAt = 0;
    let endsAt = 0;
    let head = null;
    let has = false; // whether the latest vote has anything to show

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
    // One countdown (#515): to the vote's close while it is open, then to the music's change.
    function headline(now) {
      if (now < closesAt) return `Votación · cierra en ${clock(closesAt - now)}`;
      return `Votación cerrada · cambia en ${clock(endsAt - now)}`;
    }

    return {
      // A `vote` message, already validated (scene/messages.js).
      render(m) {
        closesAt = m.closesAt;
        endsAt = m.endsAt;
        // The closed vote (#486): the music's row is the numbered options with their counts, shown from the moment it
        // opens; the genre's own bars give way to it.
        const options = m.options && m.options.length ? m.options : null;
        const rows = m.fields.filter((f) => f.values.length && !(options && f.field === "music.genre"));
        node.replaceChildren();
        has = false;
        if (!rows.length && !options) {
          node.classList.remove("on");
          head = null;
          return;
        }
        has = true;
        head = el("div", "vote-head", headline(Date.now()));
        node.append(head);
        if (options) {
          const genre = m.fields.find((f) => f.field === "music.genre");
          const row = el("div", "vote-row vote-options-row");
          const title = el("div", "vote-title");
          title.append(el("span", "vote-field", FIELD_LABELS["music.genre"]));
          if (genre) title.append(el("span", "vote-now", `ahora: ${genre.onAir.label}`));
          row.append(title, el("div", "vote-options", FM.stripMessages.optionsText(options)));
          node.append(row);
        }
        for (const f of rows) {
          const row = el("div", "vote-row");
          const title = el("div", "vote-title");
          title.append(el("span", "vote-field", FIELD_LABELS[f.field] || f.field), el("span", "vote-now", `ahora: ${f.onAir.label}`));
          row.append(title);
          for (const v of f.values) {
            const bar = el("div", "vote-bar");
            const fill = el("i", "vote-fill");
            fill.style.width = `${Math.round(v.share * 100)}%`;
            bar.append(fill, el("span", "vote-label", v.label), el("b", "vote-count", String(v.votes)));
            row.append(bar);
          }
          node.append(row);
        }
      },
      // Whether the latest vote has anything to show; the overlay puts it on screen only at its moments (#515,
      // scene/vote-panel.js).
      has() {
        return has;
      },
      show(on) {
        node.classList.toggle("on", has && on);
      },
      tick(now) {
        if (head) {
          const text = headline(now);
          if (head.textContent !== text) head.textContent = text;
        }
      },
      visible() {
        return node.classList.contains("on");
      },
    };
  }

  FM.vote = { create, FIELD_LABELS };
})(typeof self !== "undefined" ? self : this);
