// The chat's live vote (controller/block.ts): small bars in the bottom-left corner, one row per parameter with
// what is on air now and how many ask for each value. Counts and labels only, never authors; every text goes
// in with textContent. It shows while there are votes and fades while it would cover Estelita or someone next
// to her, like the rest of the overlay.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const TITLES = { "music.genre": "Género", "music.vibe": "Onda", "music.bpm": "Ritmo", "scene.waves": "Olas", "scene.estelita": "Estelita" };

  function create(doc) {
    const panel = doc.getElementById("vote");
    let shown = "";

    function el(tag, className, text) {
      const node = doc.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function clock(ms) {
      const s = Math.max(0, Math.round(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }

    // A vote message: one row per parameter with votes, its on-air value, and a bar per value asked.
    function render(m, now = Date.now()) {
      const key = JSON.stringify([m.fields, m.open]);
      if (key === shown) return;
      shown = key;
      panel.replaceChildren();
      for (const f of m.fields) {
        const row = el("div", "vote-row");
        const head = el("div", "vote-head");
        head.append(el("span", "vote-title", TITLES[f.field] || f.field), el("span", "vote-air", `ahora: ${f.onAir}`));
        row.append(head);
        for (const v of f.values) {
          const line = el("div", "vote-value");
          const bar = el("i", "vote-bar");
          bar.style.width = `${Math.round(Math.max(0, Math.min(1, v.share)) * 100)}%`;
          line.append(el("span", "vote-label", v.label), bar, el("span", "vote-count", String(v.votes)));
          row.append(line);
        }
        panel.append(row);
      }
      if (m.fields.length) panel.append(el("div", "vote-foot", m.open ? `votación abierta · cierra en ${clock(m.closesAt - now)}` : "votación cerrada · ya viene la próxima música"));
      panel.classList.toggle("on", m.fields.length > 0);
    }

    return {
      render,
      // About five times a second, with the overlay: out of the way of the guarded boxes.
      update(guards) {
        const b = { x: panel.offsetLeft, y: panel.offsetTop, w: panel.offsetWidth, h: panel.offsetHeight };
        panel.classList.toggle("dodge", panel.classList.contains("on") && guards.some((g) => FM.ticker.overlaps(b, g)));
      },
    };
  }

  FM.vote = { create, TITLES };
})(typeof self !== "undefined" ? self : this);
