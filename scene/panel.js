// Debug panel, only with ?panel=1. It drives the scene through the same paths as the WebSocket.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const SAMPLE_GREETINGS = [
    { author: "@lean", text: "saludos desde Córdoba" },
    { author: "@caro", text: "saludos desde Rosario" },
    { author: "@ana", text: "greetings from Montevideo!" },
  ];

  function create(doc, visible, api) {
    const node = doc.getElementById("panel");
    if (!visible) return { sync() {}, close() {} };
    node.hidden = false;

    const { catalog } = FM;
    const el = (tag, props, children) => {
      const e = doc.createElement(tag);
      Object.assign(e, props || {});
      for (const c of children || []) e.append(c);
      return e;
    };

    function current() {
      const t = api.state.target;
      return {
        scene: { waves: t.waves, estelita: t.estelita, time_of_day: t.time_of_day },
        music: { genre: t.genre, vibe: t.vibe, bpm: t.bpm },
      };
    }
    function change(fn) {
      const c = current();
      fn(c);
      api.apply(c);
    }

    function choices(title, values, get, set) {
      const buttons = values.map((v) =>
        el("button", { type: "button", textContent: v, onclick: () => change((c) => set(c, v)) }),
      );
      return { node: el("div", {}, [el("h2", { textContent: title }), el("div", { className: "row" }, buttons)]), sync: () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === get()))) };
    }

    function slider(title, min, max, step, get, set) {
      const out = el("output");
      const input = el("input", { type: "range", min, max, step });
      input.oninput = () => change((c) => set(c, Number(input.value)));
      return {
        node: el("label", {}, [el("span", {}, [title + " ", out]), input]),
        sync() {
          if (doc.activeElement !== input) input.value = get();
          out.textContent = String(get());
        },
      };
    }

    const t = () => api.state.target;
    const controls = [
      choices("Estelita", catalog.ESTELITA, () => t().estelita, (c, v) => (c.scene.estelita = v)),
      choices("Time of day", catalog.TIMES_OF_DAY, () => t().time_of_day, (c, v) => (c.scene.time_of_day = v)),
      slider("Waves", 0, 1, 0.05, () => t().waves, (c, v) => (c.scene.waves = v)),
      choices("Genre", catalog.GENRES, () => t().genre, (c, v) => (c.music.genre = v)),
      choices("Vibe", catalog.VIBES, () => t().vibe, (c, v) => (c.music.vibe = v)),
      slider("BPM", catalog.BPM_MIN, catalog.BPM_MAX, 1, () => t().bpm, (c, v) => (c.music.bpm = v)),
    ];

    let round = 100;
    const autopilotButton = el("button", { type: "button", textContent: "autopilot", onclick: () => api.setAutopilot(!api.state.autopilotEnabled) });
    const status = el("div", { className: "status" });
    const actions = el("div", { className: "row" }, [
      autopilotButton,
      el("button", { type: "button", textContent: "sample round", onclick: () => api.message({ type: "round", round: ++round, ...current(), screen: `Ronda ${round} · ganaron las olas` }) }),
      el("button", { type: "button", textContent: "greetings", onclick: () => api.message({ type: "greetings", items: SAMPLE_GREETINGS }) }),
      el("button", { type: "button", textContent: "next track", onclick: api.nextTrack }),
      el("button", { type: "button", textContent: "nap", onclick: () => api.message({ type: "status", mode: api.state.mode === "autopilot" ? "normal" : "autopilot" }) }),
    ]);

    node.append(el("h2", { textContent: "DiluxOne FM · debug" }), ...controls.map((c) => c.node), el("h2", { textContent: "Actions" }), actions, status);

    return {
      sync() {
        controls.forEach((c) => c.sync());
        autopilotButton.setAttribute("aria-pressed", String(api.state.autopilotEnabled));
        status.textContent = `ws ${api.state.connected ? "connected" : "offline"} · mode ${api.state.mode}`;
      },
      // Production: the controller said so, so ?panel=1 means nothing. Gone, controls and all.
      close() {
        node.replaceChildren();
        node.hidden = true;
        this.sync = () => {};
      },
    };
  }

  FM.panel = { create };
})(typeof self !== "undefined" ? self : this);
