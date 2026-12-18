// Administración, Mensajes en pantalla: a small preview on each card of how its line looks on air (#530, A15), drawn
// with the scene's own code and styles, served read-only from the control server's fixed list of scene files
// (SCENE_FILES in controller/control-server.ts): scene/strip-messages.js and scene/ticker.js build the text the scene
// would, and scene/styles.css paints it in the strip at the bottom left or as a bubble at the bottom right. It follows
// every edit before saving, in this page only: it never sends a message to the scene or a settings request.
// Every text goes in with textContent, never innerHTML.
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

  let loading = null;

  // A frame's document: a srcdoc page, so it loads like any page (no inline script or style: the control center's CSP).
  const page = (head) => `<!doctype html><html lang="es"><head><meta charset="utf-8">${head}</head><body></body></html>`;
  const loaded = (frame) => new Promise((resolve) => frame.addEventListener("load", () => resolve(frame), { once: true }));

  // The scene modules, run once in a hidden frame of their own so nothing of them reaches this page's globals.
  function modules() {
    if (loading) return loading;
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Módulos de la escena para la vista previa";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.srcdoc = page(FILES.map((f) => `<script src="/scene/${f}"></script>`).join(""));
    loading = loaded(frame).then(() => {
      const FM = frame.contentWindow && frame.contentWindow.FM;
      if (FM && FM.stripMessages && FM.ticker) return FM;
      loading = null;
      frame.remove();
      throw new Error("no se pudieron cargar los módulos de la escena");
    });
    document.body.append(frame);
    return loading;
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

  // The preview's frame: the scene's stylesheet and its bottom band, scaled to the card's width.
  function stage(frame) {
    const doc = frame.contentDocument;
    if (!doc) return null;
    let band = doc.getElementById("band");
    if (band) return band;
    band = doc.createElement("div");
    band.id = "band";
    Object.assign(band.style, { position: "relative", width: `${WIDTH}px`, height: `${HEIGHT}px`, transformOrigin: "0 0", background: "linear-gradient(#2f6f86, #d9c49a)" });
    const strip = doc.createElement("div");
    strip.className = "strip";
    const text = doc.createElement("span");
    text.id = "strip-text";
    const extra = doc.createElement("span");
    extra.className = "extra";
    strip.append(text, extra);
    const greetings = doc.createElement("div");
    greetings.className = "greetings";
    band.append(strip, greetings);
    doc.body.append(band);
    return band;
  }

  function paint(frame, shown) {
    const band = stage(frame);
    if (!band) return;
    const scale = (frame.clientWidth || WIDTH / 2) / WIDTH;
    band.style.transform = `scale(${scale})`;
    frame.style.height = `${Math.round(HEIGHT * scale)}px`;
    const strip = band.querySelector(".strip");
    const greetings = band.querySelector(".greetings");
    const onStrip = Boolean(shown && shown.place === "strip");
    strip.className = onStrip ? `strip on ${shown.cls}` : "strip";
    strip.querySelector("#strip-text").textContent = onStrip ? shown.text : "";
    strip.querySelector(".extra").textContent = onStrip && shown.extra ? shown.extra : "";
    greetings.replaceChildren();
    if (shown && shown.place === "bubble") {
      const bubble = frame.contentDocument.createElement("div");
      bubble.className = `bubble in${shown.cls ? ` ${shown.cls}` : ""}`;
      if (shown.author) {
        const who = frame.contentDocument.createElement("span");
        who.className = "who";
        who.textContent = shown.author;
        bubble.append(who);
      }
      bubble.append(frame.contentDocument.createTextNode(shown.text));
      greetings.append(bubble);
    }
  }

  // The preview block of a card: a note, and the frame once the block is first drawn (so a page that is not shown
  // loads nothing).
  function create() {
    const wrap = document.createElement("div");
    wrap.className = "sm-preview-wrap";
    const note = document.createElement("p");
    note.className = "muted sm-preview-note";
    wrap.append(note);
    return wrap;
  }

  function frameOf(wrap) {
    let frame = wrap.querySelector("iframe.sm-preview");
    if (frame) return frame;
    frame = document.createElement("iframe");
    frame.className = "sm-preview";
    frame.title = "Vista previa en pantalla";
    frame.tabIndex = -1;
    frame.srcdoc = page('<link rel="stylesheet" href="/scene/styles.css">');
    wrap.ready = loaded(frame);
    wrap.prepend(frame);
    return frame;
  }

  // Draws `item` into the card's preview block (once it is in the page); the scene modules load on the first one.
  function update(wrap, item) {
    if (!wrap || !wrap.isConnected) return Promise.resolve();
    const frame = frameOf(wrap);
    const note = wrap.querySelector(".sm-preview-note");
    const snapshot = JSON.parse(JSON.stringify(item));
    return Promise.all([modules(), wrap.ready]).then(
      ([FM]) => {
        const shown = previewOf(FM, snapshot, Date.now());
        paint(frame, shown);
        frame.classList.toggle("off", !snapshot.enabled);
        note.textContent = !snapshot.enabled ? "Apagado: no sale al aire." : shown ? "Vista previa: así se ve al aire." : "Sin texto: no se muestra nada.";
      },
      () => {
        note.textContent = "No se pudo cargar la vista previa.";
      },
    );
  }

  window.FMStripPreview = { create, update, previewOf, FILES };
})();
