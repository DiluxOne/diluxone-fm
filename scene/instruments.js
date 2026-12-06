// The sample bank: loads the CC0 multisamples in scene/samples/ (map in samples/samples.js) into memory once:
// the melodic instruments, the percussion hits, the drum kits and the layered basses (velocity layers × round
// robins, played by scene/multisample.js).
// Loading never blocks the scene: until an instrument is ready the engine plays its synth fallback, and
// each instrument switches to its samples as soon as they are decoded.
(function (root) {
  const FM = (root.FM = root.FM || {});

  function create(Tone, baseUrl) {
    const map = { pitched: {}, hits: {}, kits: {}, layered: {}, ...FM.samples };
    const pitched = {}; // instrument → { note: ToneAudioBuffer } once every note loaded
    const hits = {}; // hit → ToneAudioBuffer
    const kits = {}; // "kit/lane" → [[AudioBuffer]] once the whole lane loaded
    const layered = {}; // instrument → { midi: [[AudioBuffer]] } once every note loaded
    let started = false;
    let failed = 0; // sample files whose load failed (a server error, a 429): read by the Listening room (#389)
    const fail = () => failed++;

    const NOTE = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };
    const midiOf = (n) => {
      const [, name, oct] = /^([A-G]#?)(-?\d)$/.exec(n);
      return (Number(oct) + 1) * 12 + NOTE[name];
    };
    // Layers of round robins, all loaded, as raw AudioBuffers.
    function loadLayers(layers, done) {
      let left = layers.flat().length;
      const buffers = layers.map((row) => row.map((file) => new Tone.ToneAudioBuffer(baseUrl + file, () => --left === 0 && done(buffers.map((r) => r.map((b) => b.get()))), fail)));
    }

    function load() {
      if (started) return;
      started = true;
      for (const [name, notes] of Object.entries(map.pitched)) {
        const buffers = {};
        let left = Object.keys(notes).length;
        for (const [note, file] of Object.entries(notes)) {
          buffers[note] = new Tone.ToneAudioBuffer(baseUrl + file, () => {
            if (--left === 0) pitched[name] = buffers;
          }, fail);
        }
      }
      for (const [name, file] of Object.entries(map.hits)) {
        const buffer = new Tone.ToneAudioBuffer(baseUrl + file, () => (hits[name] = buffer), fail);
      }
      for (const [kit, lanes] of Object.entries(map.kits)) {
        for (const [lane, layers] of Object.entries(lanes)) loadLayers(layers, (buffers) => (kits[`${kit}/${lane}`] = buffers));
      }
      for (const [name, notes] of Object.entries(map.layered)) {
        const zones = {};
        let left = Object.keys(notes).length;
        for (const [note, layers] of Object.entries(notes)) {
          loadLayers(layers, (buffers) => {
            zones[midiOf(note)] = buffers;
            if (--left === 0) layered[name] = zones;
          });
        }
      }
    }

    // Raw AudioBuffers, never the ToneAudioBuffers themselves: a Sampler disposes the buffers it was given
    // when its track ends, and the bank's must outlive every track.
    return {
      load,
      pitched: (name) => (pitched[name] ? Object.fromEntries(Object.entries(pitched[name]).map(([note, b]) => [note, b.get()])) : null),
      hit: (name) => (hits[name] ? hits[name].get() : null),
      kit: (kit, lane) => kits[`${kit}/${lane}`] || null,
      layered: (name) => layered[name] || null,
      hasLayered: (name) => Object.hasOwn(map.layered, name),
      failed: () => failed,
      ready: () => Object.keys(pitched).length + Object.keys(hits).length + Object.keys(kits).length + Object.keys(layered).length,
      total: () =>
        Object.keys(map.pitched).length + Object.keys(map.hits).length + Object.values(map.kits).reduce((n, lanes) => n + Object.keys(lanes).length, 0) + Object.keys(map.layered).length,
    };
  }

  FM.instruments = { create };
})(typeof self !== "undefined" ? self : this);
