// Plays multisamples the way a layered sampler does: the velocity picks a layer (soft → hard, each a real
// recording at that strength), the round robins rotate so a repeated hit is never the same sample twice, and
// the velocity also scales the gain inside the layer. Pitched instruments play the nearest recorded note,
// repitched. Every hit is a one-shot buffer source that frees itself when it ends.
(function (root) {
  const FM = (root.FM = root.FM || {});

  function create(Tone) {
    const turns = new Map(); // layers → next round robin

    function pick(layers, velocity) {
      const v = Math.max(0, Math.min(1, velocity));
      const layer = layers[Math.min(layers.length - 1, Math.floor(Math.pow(v, 0.8) * layers.length))];
      const turn = turns.get(layer) || 0;
      turns.set(layer, turn + 1);
      return layer[turn % layer.length];
    }

    // One sound into `out`; `duration` (seconds) ends it with a release, else it rings out.
    function start(buffer, out, time, velocity, rate, duration, release) {
      const gain = new Tone.Gain(0.3 + 0.7 * velocity).connect(out);
      const source = new Tone.ToneBufferSource({ url: buffer, playbackRate: rate, fadeIn: 0.002, fadeOut: release, curve: "exponential" }).connect(gain);
      source.onended = () => {
        source.dispose();
        gain.dispose();
      };
      source.start(time);
      if (duration) source.stop(time + duration);
    }

    return {
      // A drum hit; a touch of pitch drift so even the same sample is not a machine gun.
      hit(layers, out, time, velocity) {
        start(pick(layers, velocity), out, time, velocity, 1 + (Math.random() - 0.5) * 0.012, 0, 0.05);
      },
      // A pitched note from zones (MIDI note → layers), repitched from the nearest zone.
      note(zones, out, midi, time, duration, velocity, release) {
        let best = null;
        for (const z of Object.keys(zones)) if (best === null || Math.abs(z - midi) < Math.abs(best - midi)) best = Number(z);
        start(pick(zones[best], velocity), out, time, velocity, Math.pow(2, (midi - best) / 12), duration, release);
      },
    };
  }

  FM.multisample = { create };
})(typeof self !== "undefined" ? self : this);
