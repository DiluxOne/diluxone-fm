// Administración, Mensajes en pantalla: a small preview on each card of how its line looks on air (#530, A15), drawn
// with the scene's own code and styles, served read-only from the control server's fixed list of scene files
// (SCENE_FILES in controller/control-server.ts): scene/strip-messages.js and scene/ticker.js build the text the scene
// would, and scene/styles.css paints it in the strip at the bottom left or as a bubble at the bottom right. It follows
// every edit before saving, in this page only: it never sends a message to the scene or a settings request. The
// modules run in this page, as the Sala de escucha's engine does, and each preview is a shadow root of its own holding
// the scene's stylesheet, so its rules reach nothing else of the page (no frame: frames added once the page has loaded
// kept it from ever being network-idle). Every text goes in with textContent, never innerHTML.
(function () {
  // The scene modules the preview needs, in the order the scene loads them (scene/index.html).
  const FILES = ["genre-data.js", "genres.js", "catalog.js", "help.js", "strip-messages.js", "ticker.js"];
  const WIDTH = 1280; // the scene's frame
  const HEIGHT = 150; // its bottom band, where the strip and the bubbles sit
  // Sample live data for the kinds the scene builds from it (what plays, the vote): never real chat data.
  const SAMPLE_MUSIC = { genre: "cumbia", vibe: "chill" };
  const SAMPLE_OPTIONS = [
    { n: 1, label: "Cumbia", votes: 4 },
    { n: 2, label: "Rock", votes: 2 },
    { n: 3, label: "Pop", votes: 0 },
  ];
  const SAMPLE_GREETING = { author: "@ana", text: "¡Hola Estelita, saludos desde Córdoba!" };
  const SAMPLE_VISIT = "Estelita saluda a todos";
  const COUNTDOWN = "la música cambia en 12:34";

  const SHEET = "/scene/styles.css";

  let loading = null;

  function script(src) {
    return new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = src;
      node.onload = resolve;
      node.onerror = () => reject(new Error(`no se pudo cargar ${src}`));
      document.head.append(node);
    });
  }

  // The scene modules, loaded once in order; a failure lets the next preview try again.
  function modules() {
    if (loading) return loading;
    loading = FILES.reduce((done, f) => done.then(() => script(`/scene/${f}`)), Promise.resolve()).then(() => {
      const FM = window.FM;
      if (FM && FM.stripMessages && FM.ticker) return FM;
      throw new Error("no se pudieron cargar los módulos de la escena");
    });
    loading.catch(() => (loading = null));
    return loading;
  }

  // What a shadow root does not take from the scene's stylesheet: its fonts (a shadow tree's @font-face is ignored, so
  // they are added to this page's fonts once) and its :root and body declarations (the type scale, the ink and the
  // font family), which the preview's band carries instead.
  let fontsAdded = false;
  function rootStyle(sheet) {
    const out = [];
    for (const rule of Array.from(sheet.cssRules || [])) {
      if (rule.type === 5 && !fontsAdded && typeof FontFace === "function" && document.fonts) {
        const base = new URL(SHEET, location.href);
        const src = rule.style.getPropertyValue("src").replace(/url\((["']?)([^"')]+)\1\)/g, (_, q, url) => `url("${new URL(url, base)}")`);
        const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "").trim();
        const face = new FontFace(family, src, { weight: rule.style.getPropertyValue("font-weight") || "normal", display: "block" });
        document.fonts.add(face);
        face.load().catch(() => {});
      }
      if (rule.type === 1 && /^(:root|body)$/.test(rule.selectorText)) {
        for (const name of Array.from(rule.style)) out.push([name, rule.style.getPropertyValue(name)]);
      }
    }
    fontsAdded = true;
    return out;
  }

  // What the scene would show for `item`: { place: "strip" | "bubble", cls, text, extra?, author? }, or null when it
  // has nothing to show (an empty text).
  function previewOf(FM, item, now) {
    const first = (item.texts || []).find((t) => typeof t === "string" && t.trim()) || "";
    switch (item.kind) {
      case "playing":
        return { place: "strip", cls: "playing", text: FM.stripMessages.playingText(SAMPLE_MUSIC) || "", extra: COUNTDOWN };
      case "vote":
        return { place: "strip", cls: "vote-line", text: FM.stripMessages.voteText({ fields: [], options: SAMPLE_OPTIONS, closesAt: now + 192_000, endsAt: now + 492_000 }, now) || "" };
      case "visits":
        return { place: "strip", cls: "visit", text: SAMPLE_VISIT, extra: COUNTDOWN };
      case "reply":
        return { place: "strip", cls: "reply", text: FM.ticker.REPLY_TEXT, extra: COUNTDOWN };
      case "greetings":
        return { place: "bubble", cls: "", text: SAMPLE_GREETING.text, author: SAMPLE_GREETING.author };
      case "invite":
        return first ? { place: "bubble", cls: "cta", text: first } : null;
      case "nap":
        return first ? { place: "strip", cls: "nap", text: first, extra: COUNTDOWN } : null;
      case "howto":
        return first ? { place: "strip", cls: "howto", text: first, extra: COUNTDOWN } : null;
      default:
        return first ? { place: "strip", cls: "tip", text: first, extra: COUNTDOWN } : null;
    }
  }

  // The preview's band in its shadow root: the scene's bottom band, scaled to the card's width with `zoom` (a transform
  // would leave its 1280 px in the card's layout).
  function stage(host) {
    const shadow = host.shadowRoot;
    let band = shadow.getElementById("band");
    if (band) return band;
    band = document.createElement("div");
    band.id = "band";
    Object.assign(band.style, { position: "relative", width: `${WIDTH}px`, height: `${HEIGHT}px`, background: "linear-gradient(#2f6f86, #d9c49a)" });
    for (const [name, value] of host.rootStyle || []) band.style.setProperty(name, value);
    const strip = document.createElement("div");
    strip.className = "strip";
    const text = document.createElement("span");
    text.id = "strip-text";
    const extra = document.createElement("span");
    extra.className = "extra";
    strip.append(text, extra);
    const greetings = document.createElement("div");
    greetings.className = "greetings";
    band.append(strip, greetings);
    shadow.append(band);
    return band;
  }

  function paint(host, shown) {
    const band = stage(host);
    const scale = (host.clientWidth || WIDTH / 2) / WIDTH;
    band.style.zoom = String(scale);
    host.style.height = `${Math.round(HEIGHT * scale)}px`;
    const strip = band.querySelector(".strip");
    const greetings = band.querySelector(".greetings");
    const onStrip = Boolean(shown && shown.place === "strip");
    strip.className = onStrip ? `strip on ${shown.cls}` : "strip";
    strip.querySelector("#strip-text").textContent = onStrip ? shown.text : "";
    strip.querySelector(".extra").textContent = onStrip && shown.extra ? shown.extra : "";
    greetings.replaceChildren();
    if (shown && shown.place === "bubble") {
      const bubble = document.createElement("div");
      bubble.className = `bubble in${shown.cls ? ` ${shown.cls}` : ""}`;
      if (shown.author) {
        const who = document.createElement("span");
        who.className = "who";
        who.textContent = shown.author;
        bubble.append(who);
      }
      bubble.append(document.createTextNode(shown.text));
      greetings.append(bubble);
    }
  }

  // The preview block of a card: a note, and the preview once the block is first drawn (so a page that is not shown
  // loads nothing).
  function create() {
    const wrap = document.createElement("div");
    wrap.className = "sm-preview-wrap";
    const note = document.createElement("p");
    note.className = "muted sm-preview-note";
    wrap.append(note);
    return wrap;
  }

  // The card's preview: a shadow root holding the scene's stylesheet; `ready` once the stylesheet has loaded (or failed:
  // the text still shows, unstyled).
  function hostOf(wrap) {
    let host = wrap.querySelector(".sm-preview");
    if (host) return host;
    host = document.createElement("div");
    host.className = "sm-preview";
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", "Vista previa en pantalla");
    const shadow = host.attachShadow({ mode: "open" });
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = SHEET;
    host.ready = new Promise((resolve) => {
      link.onload = () => {
        try {
          host.rootStyle = rootStyle(link.sheet);
        } catch {
          host.rootStyle = [];
        }
        resolve();
      };
      link.onerror = () => resolve();
    });
    shadow.append(link);
    wrap.prepend(host);
    return host;
  }

  // Draws `item` into the card's preview block (once it is in the page); the scene modules load on the first one.
  function update(wrap, item) {
    if (!wrap || !wrap.isConnected) return Promise.resolve();
    const host = hostOf(wrap);
    const note = wrap.querySelector(".sm-preview-note");
    const snapshot = JSON.parse(JSON.stringify(item));
    return Promise.all([modules(), host.ready]).then(
      ([FM]) => {
        const shown = previewOf(FM, snapshot, Date.now());
        paint(host, shown);
        host.classList.toggle("off", !snapshot.enabled);
        note.textContent = !snapshot.enabled ? "Apagado: no sale al aire." : shown ? "Vista previa: así se ve al aire." : "Sin texto: no se muestra nada.";
      },
      () => {
        note.textContent = "No se pudo cargar la vista previa.";
      },
    );
  }

  window.FMStripPreview = { create, update, previewOf, FILES };
})();
