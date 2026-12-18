// The messages that rotate in the bottom strip (scene/ticker.js): the AI disclosure, the help tips (scene/help.js),
// the nap note and any custom ones the control center adds (the weather is a fixed line under the live pill, #437,
// not a strip message). Since #443 the strip also carries the radio's activity: what is playing and the vote (built
// from live data, never stored), how to take part (editable texts), and three kinds with no text that only switch
// something on or off and say how long it stays: the greeting bubbles, the visit lines and the reply line. Each has its own text(s), on/off, how often it comes
// (everySec) and how long it stays (showSec). The defaults live here so the scene and the controller's settings
// agree; the controller validates and stores the edited list and pushes it to the scene.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./help.js") : root.FM.help, isNode ? require("./catalog.js") : root.FM.catalog, isNode ? require("./genres.js") : root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).stripMessages = mod;
})(typeof self !== "undefined" ? self : this, function (help, catalog, genres) {
  const LIMITS = {
    // Characters of one message: what the strip (scene/styles.css) shows in two lines of ordinary text at 1280×720,
    // about 49 a line at 24px beside the countdown (#318, #373). The AI disclosure takes two lines, the tips one.
    // A saved text over it is shortened on load (controller/settings.ts).
    textMax: 90,
    textsMax: 60, // lines of the tips item
    itemsMax: 37, // the 10 built-in items (#530's invite included) and the 27 custom ones the old limit of 30 left room for (#443)
    everySec: [10, 86_400],
    showSec: [3, 120],
    // A greeting bubble stays at least 8 seconds at any setting (#443 C3).
    showSecOf: { greetings: [8, 120] },
    // The invitations to greet (#530, the invite kind): when the first one comes after the scene starts, and how long
    // the bubbles stay quiet before one shows. Only this kind carries them.
    firstSec: [10, 3600],
    quietSec: [0, 3600],
  };
  const KINDS = ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply", "custom"];
  const BUILT_IN = ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"];
  // The kinds whose text the scene builds (playing, vote) or that have no line of their own: none is stored.
  const NO_TEXT = ["playing", "vote", "greetings", "visits", "reply"];
  // The kinds with several texts that rotate.
  const MANY_TEXTS = ["tips", "howto", "invite"];
  // The invitations to greet (#530): a greeting bubble at the bottom right when the greetings have been quiet a while
  // (scene/ticker.js createGreetings), not a strip line.
  const INVITE = ["Mandá tus saludos y salen en pantalla", "Decinos algo lindo en el chat y lo publicamos", "¿Desde dónde nos mirás? Contanos en el chat"];
  const REPLY_TEXT = "La radio le respondió al chat";
  // The closed vote (#486): the music is chosen by number. LEGACY_HOWTO: the first line before it, which a saved list
  // still holding it gets replaced (controller/screen-messages.ts withHowto).
  const HOWTO = ["Escribí 1, 2 o 3 para elegir la música que sigue", "Pedí una onda: tranqui, arriba, de noche", 'Escribí "más rápido" o "más lento"', "Saludá a Estelita y salís en pantalla"];
  const LEGACY_HOWTO = { "Escribí un género: cumbia, jazz, lofi…": HOWTO[0] };
  const showRange = (kind) => LIMITS.showSecOf[kind] || LIMITS.showSec;

  // Every distinct tip, in the order the strip used to rotate them.
  function tipTexts() {
    const seen = new Set();
    for (let i = 0; i < 6 * 12 && seen.size < LIMITS.textsMax; i++) seen.add(help.tip(i));
    return [...seen];
  }

  function defaults() {
    return [
      { id: "ai", kind: "ai", enabled: true, texts: ["Esta música es creada con inteligencia artificial en tiempo real"], everySec: 300, showSec: 8 },
      { id: "tips", kind: "tips", enabled: true, texts: tipTexts(), everySec: 200, showSec: 8 },
      { id: "nap", kind: "nap", enabled: true, texts: ["Estelita está de siesta · la radio sigue sola"], everySec: 240, showSec: 10 },
      { id: "playing", kind: "playing", enabled: true, texts: [], everySec: 40, showSec: 8 },
      { id: "vote", kind: "vote", enabled: true, texts: [], everySec: 30, showSec: 8 },
      { id: "howto", kind: "howto", enabled: true, texts: HOWTO.slice(), everySec: 45, showSec: 8 },
      { id: "greetings", kind: "greetings", enabled: true, texts: [], everySec: 60, showSec: 10 },
      { id: "invite", kind: "invite", enabled: true, texts: INVITE.slice(), everySec: 300, showSec: 8, firstSec: 90, quietSec: 150 },
      { id: "visits", kind: "visits", enabled: true, texts: [], everySec: 60, showSec: 8 },
      { id: "reply", kind: "reply", enabled: true, texts: [], everySec: 60, showSec: 8 },
    ];
  }

  // "Suena: cumbia tranqui" from the music on air ({ genre, style, vibe }), the style's name when it has one, and a
  // library track's own name after a middle dot when it has one (#501, "Suena: Pop tranqui · Brisa en la rambla");
  // null without music.
  function playingText(music, name) {
    const preset = music && genres.get(music.genre, music.style);
    const vibe = music && catalog.VIBE_LABELS[music.vibe];
    if (!preset || !vibe) return null;
    return `Suena: ${preset.name} ${vibe}${typeof name === "string" && name ? ` · ${name}` : ""}`;
  }

  const clock = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  // "Votación: cumbia 4 · reggae 2 · cierra en 3:12" (or "Votación: 1 Cumbia 4 · 2 Rock 2 · 3 Pop 0 · cierra en 3:12"
  // in the closed vote) from the latest vote message (controller/block.ts): the top
  // values of the most voted field, labels and counts only, and the time left until the vote closes ("la música
  // cambia en" once it is closed). Null with no votes.
  // The closed vote's options as one line (#486): "1 Cumbia 4 · 2 Rock 2 · 3 Pop 0", labels and counts only.
  function optionsText(options) {
    return options.map((o) => `${o.n} ${o.label} ${o.votes}`).join(" · ");
  }

  function voteText(vote, now) {
    if (!vote || !Array.isArray(vote.fields)) return null;
    const left = now < vote.closesAt ? `cierra en ${clock(vote.closesAt - now)}` : `la música cambia en ${clock(vote.endsAt - now)}`;
    // The closed vote: its options, numbered, with their counts (0 included), from the moment it opens.
    if (Array.isArray(vote.options) && vote.options.length) return `Votación: ${optionsText(vote.options)} · ${left}`.slice(0, LIMITS.textMax);
    let top = null;
    let most = 0;
    for (const f of vote.fields) {
      const sum = (f.values || []).reduce((n, v) => n + v.votes, 0);
      if (sum > most) [top, most] = [f, sum];
    }
    if (!top) return null;
    const values = top.values.slice(0, 3).map((v) => `${v.label} ${v.votes}`);
    while (values.length > 1 && `Votación: ${values.join(" · ")} · ${left}`.length > LIMITS.textMax) values.pop();
    return `Votación: ${values.join(" · ")} · ${left}`.slice(0, LIMITS.textMax);
  }

  return { LIMITS, KINDS, BUILT_IN, NO_TEXT, MANY_TEXTS, REPLY_TEXT, HOWTO, INVITE, LEGACY_HOWTO, showRange, defaults, tipTexts, playingText, optionsText, voteText };
});
