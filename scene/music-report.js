// The music report's instruments (#462): what the current sheet played lately (scene/music.js activeVoices), as
// `music_state`'s `instruments`: { part, instrument, source } each, catalog ids only (the preset's instrument names
// and the kit's hits, never text), deduplicated, sorted and at most MAX_INSTRUMENTS. The engine's internal "sample"
// is "samples" here, and a synth stand-in is "synth". Pure, no DOM: loaded before main.js in the page and required
// as it is in Node. controller/scene-report.ts checks the same shape.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const PARTS = Object.freeze(["comp", "lead", "bass", "perc"]);
  const SOURCES = Object.freeze(["samples", "synth"]);
  const MAX_INSTRUMENTS = 24;
  const ID = /^[a-z][a-zA-Z0-9]{0,23}$/;

  function instrumentsReport(voices) {
    if (!Array.isArray(voices)) return [];
    const seen = new Map();
    for (const v of voices) {
      if (!v || !PARTS.includes(v.part) || typeof v.instrument !== "string" || !ID.test(v.instrument)) continue;
      const source = v.source === "sample" ? "samples" : "synth";
      seen.set(`${v.part}:${v.instrument}:${source}`, { part: v.part, instrument: v.instrument, source });
    }
    const order = (e) => `${e.part}:${e.instrument}:${e.source}`;
    return [...seen.values()].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0)).slice(0, MAX_INSTRUMENTS);
  }

  const api = { instrumentsReport, PARTS, SOURCES, MAX_INSTRUMENTS };
  FM.musicReport = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
