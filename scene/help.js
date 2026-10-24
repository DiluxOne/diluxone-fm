// The discreet on-screen hint that tells viewers what they can ask for in the chat.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).help = mod;
})(typeof self !== "undefined" ? self : this, function (catalog) {
  const SCENE = ["más olas", "menos olas", "que Estelita duerma", "que Estelita corra", "que se siente", "de noche", "atardecer", "más rápido", "más lento"];

  // Deterministic per index, so consecutive hints differ.
  function hint(i) {
    const genres = catalog.GENRES.map((g) => catalog.GENRE_LABELS[g]);
    const vibes = catalog.VIBES.map((v) => catalog.VIBE_LABELS[v]);
    const genre = genres[(i * 5) % genres.length];
    const music = i % 2 ? `${genre} ${vibes[(i * 7) % vibes.length]}` : genre;
    const a = SCENE[(i * 4) % SCENE.length];
    const b = SCENE[(i * 4 + 5) % SCENE.length];
    return `Pedí en el chat: ${music} · ${a} · ${b}`;
  }

  return { hint };
});
