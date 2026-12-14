// The messages that rotate in the bottom strip (scene/ticker.js): the AI disclosure, the help tips (scene/help.js),
// the nap note and any custom ones the control center adds (the weather is a fixed line under the live pill, #437,
// not a strip message). Each has its own text(s), on/off, how often it comes
// (everySec) and how long it stays (showSec). The defaults live here so the scene and the controller's settings
// agree; the controller validates and stores the edited list and pushes it to the scene.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./help.js") : root.FM.help);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).stripMessages = mod;
})(typeof self !== "undefined" ? self : this, function (help) {
  const LIMITS = {
    // Characters of one message: what the strip (scene/styles.css) shows in two lines of ordinary text at 1280×720,
    // about 49 a line at 24px beside the countdown (#318, #373). The AI disclosure takes two lines, the tips one.
    // A saved text over it is shortened on load (controller/settings.ts).
    textMax: 90,
    textsMax: 60, // lines of the tips item
    itemsMax: 30,
    everySec: [10, 86_400],
    showSec: [3, 120],
  };
  const KINDS = ["ai", "tips", "nap", "custom"];
  const BUILT_IN = ["ai", "tips", "nap"];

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
    ];
  }

  return { LIMITS, KINDS, BUILT_IN, defaults, tipTexts };
});
