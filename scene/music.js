// Generative music with Tone.js. Each mood is a small step sequencer (16 steps per bar) with its own chords,
// scale, instruments and density; a new track reseeds it. Changes land on the next bar and a mood change
// crossfades over 8 bars. The sea is synthesized noise that follows the breaker.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const MOODS = {
    calm: {
      chords: [["D3", "F#3", "A3", "C#4"], ["B2", "D3", "F#3", "A3"], ["G2", "B2", "D3", "F#3"], ["A2", "C#3", "E3", "B3"]],
      bass: ["D2", "B1", "G1", "A1"], scale: ["D4", "E4", "F#4", "A4", "B4", "D5", "E5"],
      pad: "sine", cutoff: 1700, kick: [], hat: 0, shaker: 0.12, melody: 0.22, arp: false,
    },
    beach: {
      chords: [["A2", "C#3", "E3", "G#3"], ["D3", "F#3", "A3", "C#4"], ["F#2", "A2", "C#3", "E3"], ["E2", "G#2", "B2", "D3"]],
      bass: ["A1", "D2", "F#1", "E1"], scale: ["A4", "B4", "C#5", "E5", "F#5", "A5"],
      pad: "triangle", cutoff: 3200, kick: [0, 8], hat: 0.8, shaker: 0.35, melody: 0.3, arp: true,
    },
    mist: {
      chords: [["E3", "G3", "B3", "F#4"], ["A2", "D3", "E3", "G3"], ["C3", "E3", "G3", "B3"], ["D3", "F#3", "A3", "B3"]],
      bass: ["E1", "A1", "C2", "D2"], scale: ["E4", "F#4", "G4", "A4", "B4", "D5"],
      pad: "sine", cutoff: 900, kick: [], hat: 0, shaker: 0, melody: 0.14, arp: false,
    },
    soft_latin: {
      chords: [["A2", "C3", "E3", "G3"], ["D3", "F#3", "C4", "E4"], ["G2", "B2", "D3", "F#3"], ["C3", "E3", "G3", "B3"]],
      bass: ["A1", "D2", "G1", "C2"], scale: ["A4", "C5", "D5", "E5", "G5", "A5"],
      pad: "triangle", cutoff: 2600, kick: [0, 8], hat: 0.3, shaker: 0.5, melody: 0.25, arp: false,
      tumbao: true, conga: [3, 7, 10, 14], clave: [0, 3, 6, 10, 12],
    },
    night: {
      chords: [["F2", "Ab2", "C3", "G3"], ["Db3", "F3", "Ab3", "C4"], ["Eb3", "Ab3", "Bb3", "Db4"], ["C3", "Eb3", "G3", "Bb3"]],
      bass: ["F1", "Db2", "Eb2", "C2"], scale: ["F4", "Ab4", "Bb4", "C5", "Eb5", "F5"],
      pad: "sine", cutoff: 1100, kick: [0], hat: 0.25, shaker: 0, melody: 0.16, arp: false,
    },
    dawn: {
      chords: [["F3", "A3", "C4", "B4"], ["E3", "G3", "C4", "E4"], ["D3", "F3", "A3", "E4"], ["Bb2", "D3", "F3", "A3"]],
      bass: ["F1", "E2", "D2", "Bb1"], scale: ["F4", "G4", "A4", "C5", "D5", "E5"],
      pad: "sine", cutoff: 2400, kick: [], hat: 0.15, shaker: 0.2, melody: 0.3, arp: true,
    },
  };

  function seeded(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function barSeconds(bpm) {
    return (60 / bpm) * 4;
  }

  // One mood playing: its instruments, its sequence, its own fader.
  function moodEngine(Tone, name, seed, bus, delay) {
    const def = MOODS[name];
    const rnd = seeded(seed * 31 + name.length);
    const transport = Tone.getTransport();

    // Each track varies the order of the progression.
    const order = [0, 1, 2, 3];
    const shift = Math.floor(rnd() * 4);
    if (rnd() < 0.4) [order[1], order[2]] = [order[2], order[1]];
    const chordAt = (bar) => order[(bar + shift) % 4];

    const fader = new Tone.Gain(0).connect(bus);
    const filter = new Tone.Filter(def.cutoff, "lowpass").connect(fader);
    const pad = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: def.pad },
      envelope: { attack: 1.4, decay: 1, sustain: 0.7, release: 3 },
      volume: -17,
    }).connect(filter);
    const bass = new Tone.MonoSynth({
      oscillator: { type: "sine" },
      envelope: { attack: 0.02, decay: 0.3, sustain: 0.5, release: 0.5 },
      filterEnvelope: { attack: 0.01, decay: 0.2, sustain: 0.4, baseFrequency: 140, octaves: 2 },
      volume: -11,
    }).connect(fader);
    const lead = new Tone.Synth({
      oscillator: { type: "triangle" },
      envelope: { attack: 0.01, decay: 0.25, sustain: 0.15, release: 0.9 },
      volume: -21,
    }).connect(filter);
    lead.connect(delay);
    const kick = new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 5, volume: -15 }).connect(fader);
    const hatFilter = new Tone.Filter(7500, "highpass").connect(fader);
    const hat = new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.035, sustain: 0 }, volume: -31 }).connect(hatFilter);
    const shakerFilter = new Tone.Filter(4800, "bandpass").connect(fader);
    const shaker = new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.004, decay: 0.06, sustain: 0 }, volume: -30 }).connect(shakerFilter);
    const conga = new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 1.5, envelope: { decay: 0.25, sustain: 0 }, volume: -19 }).connect(fader);
    const clave = new Tone.Synth({ oscillator: { type: "square" }, envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 }, volume: -30 }).connect(filter);
    const instruments = [pad, bass, lead, kick, hat, shaker, conga, clave, filter, hatFilter, shakerFilter, fader];

    let step = 0;
    let note = Math.floor(def.scale.length / 2);
    const id = transport.scheduleRepeat((time) => {
      const s = step % 16;
      const bar = Math.floor(step / 16);
      const chord = def.chords[chordAt(bar)];
      const root = def.bass[chordAt(bar)];
      step++;

      if (s === 0) pad.triggerAttackRelease(chord, "1m", time, 0.45);

      if (def.tumbao ? s === 6 || s === 12 : s === 0 || (s === 8 && rnd() < 0.7)) {
        bass.triggerAttackRelease(root, def.tumbao ? "8n" : "4n", time, 0.7);
      }
      if (def.kick.includes(s)) kick.triggerAttackRelease("C1", "8n", time, 0.6);
      if (s % 4 === 2 && rnd() < def.hat) hat.triggerAttackRelease("32n", time, 0.4 + rnd() * 0.3);
      if (rnd() < def.shaker) shaker.triggerAttackRelease("32n", time, 0.2 + rnd() * 0.4);
      if (def.conga && def.conga.includes(s) && rnd() < 0.85) conga.triggerAttackRelease(s % 2 ? "G3" : "C4", "16n", time, 0.5);
      if (def.clave && def.clave.includes(s) && bar % 2 === 0) clave.triggerAttackRelease("G5", "64n", time, 0.5);

      if (def.arp) {
        if (s % 2 === 0 && rnd() < 0.55 + def.melody) {
          const n = chord[(s / 2) % chord.length];
          lead.triggerAttackRelease(Tone.Frequency(n).transpose(12).toNote(), "16n", time, 0.35 + rnd() * 0.2);
        }
      } else if (s % 4 === 0 && rnd() < def.melody) {
        note = Math.max(0, Math.min(def.scale.length - 1, note + Math.round((rnd() - 0.5) * 3)));
        lead.triggerAttackRelease(def.scale[note], rnd() < 0.5 ? "4n" : "8n", time, 0.4 + rnd() * 0.2);
      }
    }, "16n", "@1m");

    return {
      name,
      fadeIn(seconds) {
        transport.scheduleOnce((time) => fader.gain.linearRampTo(1, seconds, time), "@1m");
      },
      fadeOutAndDispose(seconds) {
        fader.gain.cancelScheduledValues(Tone.now());
        fader.gain.linearRampTo(0, seconds);
        setTimeout(() => {
          transport.clear(id);
          instruments.forEach((i) => i.dispose());
        }, (seconds + 1) * 1000);
      },
    };
  }

  function create() {
    let graph = null;
    let mood = "beach";
    let bpm = 84;
    let seed = 1;
    let engine = null;

    function build() {
      const Tone = root.Tone;
      const limiter = new Tone.Limiter(-1.5).toDestination();
      const master = new Tone.Gain(2).connect(limiter); // about +6 dB, the limiter catches the peaks
      const reverb = new Tone.Reverb({ decay: 5, wet: 0.3 }).connect(master);
      const bus = new Tone.Gain(0.85).connect(reverb);
      const delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.28, wet: 0.25 }).connect(reverb);

      // Sea: a low rumble that swells with each breaker, and a hiss for the foam.
      const seaGain = new Tone.Gain(0).connect(master);
      const seaFilter = new Tone.Filter(300, "lowpass").connect(seaGain);
      new Tone.Noise("brown").connect(seaFilter).start();
      const foamGain = new Tone.Gain(0).connect(master);
      const foamFilter = new Tone.Filter(1800, "bandpass").connect(foamGain);
      new Tone.Noise("pink").connect(foamFilter).start();

      const transport = Tone.getTransport();
      transport.bpm.value = bpm;
      transport.start();
      graph = { Tone, transport, bus, delay, seaGain, seaFilter, foamGain };
      engine = moodEngine(Tone, mood, seed, bus, delay);
      engine.fadeIn(barSeconds(bpm));
    }

    function swapEngine(bars) {
      if (!graph) return;
      const old = engine;
      const seconds = bars * barSeconds(bpm);
      engine = moodEngine(graph.Tone, mood, seed, graph.bus, graph.delay);
      engine.fadeIn(seconds);
      old.fadeOutAndDispose(seconds + barSeconds(bpm));
    }

    return {
      async start() {
        const Tone = root.Tone;
        if (!Tone) return;
        if (!graph) build();
        // Browsers keep the audio suspended until a click; on the VM the autoplay flag lets it run.
        await Promise.race([Tone.start(), new Promise((r) => setTimeout(r, 500))]);
      },
      running() {
        return Boolean(root.Tone) && root.Tone.getContext().state === "running";
      },
      set(nextMood, nextBpm) {
        if (nextBpm !== bpm) {
          bpm = nextBpm;
          if (graph) graph.transport.scheduleOnce((time) => graph.transport.bpm.linearRampTo(bpm, 4, time), "@1m");
        }
        if (nextMood !== mood) {
          mood = nextMood;
          swapEngine(8);
        }
      },
      newTrack(number) {
        if (number === seed) return;
        seed = number;
        swapEngine(2);
      },
      sea(level, waves) {
        if (!graph) return;
        graph.seaGain.gain.rampTo(0.015 + 0.1 * level * (0.45 + waves), 0.15);
        graph.seaFilter.frequency.rampTo(220 + 650 * level, 0.15);
        graph.foamGain.gain.rampTo(0.003 + 0.018 * level * waves, 0.15);
      },
    };
  }

  FM.music = { create, MOODS };
})(typeof self !== "undefined" ? self : this);
