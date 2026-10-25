// The sample bank: loads the CC0 multisamples in scene/samples/ (map in samples/samples.js) into memory once.
// Loading never blocks the scene: until an instrument is ready the engine plays its synth fallback, and
// each instrument switches to its samples as soon as they are decoded.
(function (root) {
  const FM = (root.FM = root.FM || {});

  function create(Tone, baseUrl) {
    const map = FM.samples || { pitched: {}, hits: {} };
    const pitched = {}; // instrument → { note: ToneAudioBuffer } once every note loaded
    const hits = {}; // hit → ToneAudioBuffer
    let started = false;

    function load() {
      if (started) return;
      started = true;
      for (const [name, notes] of Object.entries(map.pitched)) {
        const buffers = {};
        let left = Object.keys(notes).length;
        for (const [note, file] of Object.entries(notes)) {
          buffers[note] = new Tone.ToneAudioBuffer(baseUrl + file, () => {
            if (--left === 0) pitched[name] = buffers;
          }, () => {});
        }
      }
      for (const [name, file] of Object.entries(map.hits)) {
        const buffer = new Tone.ToneAudioBuffer(baseUrl + file, () => (hits[name] = buffer), () => {});
      }
    }

    // Raw AudioBuffers, never the ToneAudioBuffers themselves: a Sampler disposes the buffers it was given
    // when its track ends, and the bank's must outlive every track.
    return {
      load,
      pitched: (name) => (pitched[name] ? Object.fromEntries(Object.entries(pitched[name]).map(([note, b]) => [note, b.get()])) : null),
      hit: (name) => (hits[name] ? hits[name].get() : null),
      ready: () => Object.keys(pitched).length + Object.keys(hits).length,
      total: () => Object.keys(map.pitched).length + Object.keys(map.hits).length,
    };
  }

  FM.instruments = { create };
})(typeof self !== "undefined" ? self : this);
