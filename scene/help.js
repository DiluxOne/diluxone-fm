// The short tips the overlay's strip shows now and then: one example in quotes of something to write in
// the chat. Categories take turns, so two tips in a row are never the same.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).help = mod;
})(typeof self !== "undefined" ? self : this, function (catalog) {
  const music = [];
  for (let k = 0; k < catalog.GENRES.length * catalog.VIBES.length; k++) {
    const genre = catalog.GENRE_LABELS[catalog.GENRES[k % catalog.GENRES.length]];
    const vibe = catalog.VIBE_LABELS[catalog.VIBES[Math.floor(k / catalog.GENRES.length) % catalog.VIBES.length]];
    music.push(`Pedí en el chat: «${k % 2 ? `${genre} ${vibe}` : genre}»`);
  }
  const CATEGORIES = [
    music,
    ["que duerma", "que corra", "que se siente", "que persiga la espuma", "que mire el mar"].map((t) => `Pedile a Estelita: «${t}»`),
    ["más olas", "menos olas", "que se haga de noche", "atardecer", "más rápido", "más lento"].map((t) => `Pedí en el chat: «${t}»`),
    ["saludos desde Córdoba", "hola desde Montevideo", "saludos desde tu ciudad"].map((t) => `Mandá tus saludos: «${t}»`),
    ["¿qué música hay?", "¿cómo pido un tema?"].map((t) => `Preguntá en el chat: «${t}»`),
    // Blocks and passes: the music changes per block, the waves and Estelita every few minutes, one vote each.
    ["La música cambia por bloque: «pedí cumbia»", "Las olas cambian cada pasada: «más olas»", "Un voto por persona: «que duerma»"],
    ["soy Ana, quiero saludarla", "quiero jugar con ella", "le doy un premio, soy Leo", "quiero hacerle mimos", "traigo a mi perro Toby"].map((t) => `Visitá a Estelita: «${t}»`),
  ];

  function tip(i) {
    const list = CATEGORIES[i % CATEGORIES.length];
    return list[Math.floor(i / CATEGORIES.length) % list.length];
  }

  return { tip };
});
