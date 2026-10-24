// Generative music with Tone.js (vendored; nothing comes from the internet at runtime).
//
// One engine per genre (lofi, bossa, cumbia, reggae, electronic, jazz), each with its own groove, instruments
// and chord progressions. The vibe (chill, upbeat, night) changes brightness, energy, reverb and harmony
// color inside the same engine; the bpm ramps on the transport. A track reseeds the engine: key, progression,
// melodic motif and arrangement (intro, A, B, breakdown) change. A genre change crossfades on bar lines.
// The sea is synthesized noise that follows the breaker and stays under the music.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // ---- harmony -----------------------------------------------------------------------------------------

  const QUALITIES = {
    maj: [0, 4, 7], min: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], maj9: [0, 4, 7, 11, 14], 6: [0, 4, 7, 9],
    m7: [0, 3, 7, 10], m9: [0, 3, 7, 10, 14], m6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 14], 13: [0, 4, 10, 14, 21],
    "7b9": [0, 4, 7, 10, 13], m7b5: [0, 3, 6, 10], sus: [0, 5, 7, 10],
  };
  const SCALES = { major: [0, 2, 4, 7, 9], minor: [0, 3, 5, 7, 10] }; // pentatonics: safe over every chord
  const KEYS = [0, 2, 5, 7, 9, 10]; // C, D, F, G, A, Bb

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
  const pickOf = (rnd, list) => list[Math.floor(rnd() * list.length)];

  // Close voicing in [low, high] that moves as little as possible from the previous chord.
  function voice(root, quality, prev, low, high) {
    const intervals = QUALITIES[quality];
    const tones = (intervals.length > 4 ? intervals.slice(1) : intervals).map((i) => (root + i) % 12);
    const center = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : (low + high) / 2;
    const notes = tones.map((pc) => {
      let best = null;
      for (let m = low; m <= high; m++) if (m % 12 === pc && (best === null || Math.abs(m - center) < Math.abs(best - center))) best = m;
      return best;
    });
    return [...new Set(notes)].sort((a, b) => a - b);
  }

  // ---- arrangement and melody --------------------------------------------------------------------------

  const SECTIONS = {
    intro: { drums: 0.35, kick: false, bass: false, melody: false },
    A: { drums: 1, kick: true, bass: true, melody: false },
    B: { drums: 1, kick: true, bass: true, melody: true },
    break: { drums: 0.25, kick: false, bass: false, melody: true },
  };
  const FORM = [["A", 8], ["B", 8], ["break", 4], ["A", 8], ["B", 8]];

  function sectionAt(bar, withIntro) {
    let b = bar;
    if (withIntro) {
      if (b < 4) return { name: "intro", ...SECTIONS.intro, last: b === 3 };
      b -= 4;
    }
    const total = FORM.reduce((n, [, bars]) => n + bars, 0);
    b %= total;
    for (const [name, bars] of FORM) {
      if (b < bars) return { name, ...SECTIONS[name], last: b === bars - 1 };
      b -= bars;
    }
    return { name: "A", ...SECTIONS.A, last: false };
  }

  // A two-bar motif (call) and its answer, so melodies repeat and vary like phrases.
  function makeMelody(rnd) {
    const count = 4 + Math.floor(rnd() * 3);
    const steps = new Set();
    while (steps.size < count) steps.add(2 * Math.floor(rnd() * 15));
    const sorted = [...steps].sort((a, b) => a - b);
    let degree = 3 + Math.floor(rnd() * 3);
    const call = sorted.map((step, i) => {
      if (i) degree = clamp(degree + pickOf(rnd, [-2, -1, -1, 1, 1, 2, 0]), 0, 9);
      const next = sorted[i + 1] === undefined ? 32 : sorted[i + 1];
      return { step, degree, len: Math.min(next - step, 2 + Math.floor(rnd() * 4)) };
    });
    const answer = call.map((n, i) => ({ ...n, degree: clamp(n.degree + (i % 2 ? -1 : 1), 0, 9) }));
    answer[answer.length - 1].degree = rnd() < 0.5 ? 0 : 5; // resolve on the tonic
    return { call, answer };
  }

  // ---- instruments (synthesized: no samples to download) -----------------------------------------------

  function kit(c) {
    const { Tone, out, track } = c;
    const filtered = (type, frequency, Q) => track(new Tone.Filter({ type, frequency, Q })).connect(out);
    const noise = (opts, filter) =>
      track(new Tone.NoiseSynth({ noise: { type: opts.type || "white" }, envelope: { attack: opts.attack || 0.001, decay: opts.decay, sustain: 0, release: 0.02 }, volume: opts.volume })).connect(filter);
    return {
      kick: (o = {}) => track(new Tone.MembraneSynth({ pitchDecay: o.pitchDecay || 0.05, octaves: o.octaves || 6, envelope: { attack: 0.001, decay: o.decay || 0.4, sustain: 0, release: 0.1 }, volume: o.volume ?? -4 })).connect(out),
      snare(o = {}) {
        const body = track(new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 2, envelope: { attack: 0.001, decay: 0.1, sustain: 0, release: 0.05 }, volume: (o.volume ?? -12) - 6 })).connect(out);
        const snap = noise({ decay: o.decay || 0.16, volume: o.volume ?? -12 }, filtered("bandpass", o.freq || 1800, 0.8));
        return { hit: (t, v) => (body.triggerAttackRelease("G3", 0.05, t, v), snap.triggerAttackRelease(0.05, t, v)) };
      },
      hat: (o = {}) => noise({ decay: o.decay || 0.03, volume: (o.volume ?? -22) - 4 }, filtered("highpass", o.freq || 7000, 0.5)),
      shaker: (o = {}) => noise({ decay: 0.05, attack: 0.008, volume: o.volume ?? -26 }, filtered("bandpass", 6500, 1)),
      rim: (o = {}) => track(new Tone.Synth({ oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.01 }, volume: o.volume ?? -14 })).connect(out),
      conga: (o = {}) => track(new Tone.MembraneSynth({ pitchDecay: 0.008, octaves: 1.6, envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.05 }, volume: o.volume ?? -12 })).connect(out),
      guiro(o = {}) {
        const s = noise({ decay: 0.011, volume: o.volume ?? -16 }, filtered("bandpass", 4200, 1.5));
        return { scrape: (t, ticks, span, v) => { for (let i = 0; i < ticks; i++) s.triggerAttackRelease(0.01, t + (i * span) / ticks, v * (0.7 + 0.3 * (i / ticks))); } };
      },
      clap(o = {}) {
        const s = noise({ decay: 0.12, volume: o.volume ?? -14 }, filtered("bandpass", 1500, 0.7));
        return { hit: (t, v) => { for (let i = 0; i < 3; i++) s.triggerAttackRelease(0.02, t + i * 0.011, v); } };
      },
      ride: (o = {}) => noise({ decay: 0.45, volume: o.volume ?? -27 }, filtered("bandpass", 6800, 0.6)),
      brush: (o = {}) => noise({ type: "pink", attack: 0.06, decay: 0.16, volume: o.volume ?? -24 }, filtered("bandpass", 3600, 0.8)),
      crackle(o = {}) {
        const hissGain = track(new Tone.Gain(o.hiss ?? 0.0012)).connect(out);
        const hiss = track(new Tone.Filter({ type: "bandpass", frequency: 3500, Q: 0.7 })).connect(hissGain);
        track(new Tone.Noise("pink")).connect(hiss).start();
        return noise({ decay: 0.003, volume: o.volume ?? -34 }, filtered("bandpass", 2500, 0.8));
      },
    };
  }

  function rhodes(c, volume = -14) {
    const { Tone, out, track } = c;
    const trem = track(new Tone.Tremolo(3.2, 0.25).start()).connect(out);
    const p = track(new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 1, modulationIndex: 6, oscillator: { type: "sine" }, modulation: { type: "sine" },
      envelope: { attack: 0.003, decay: 2.2, sustain: 0.15, release: 1.2 },
      modulationEnvelope: { attack: 0.002, decay: 0.35, sustain: 0.05, release: 0.4 }, volume,
    })).connect(trem);
    p.maxPolyphony = 10;
    return p;
  }

  function nylon(c) {
    const { Tone, out, track } = c;
    const filter = track(new Tone.Filter(2800, "lowpass")).connect(out);
    const voices = Array.from({ length: 5 }, () => track(new Tone.PluckSynth({ attackNoise: 0.8, dampening: 2600, resonance: 0.95, release: 1, volume: -3 })).connect(filter));
    let i = 0;
    return { strum: (notes, t, spread) => notes.forEach((m, k) => voices[i++ % voices.length].triggerAttack(mtof(m), t + k * spread)) };
  }

  function bass(c, kind) {
    const { Tone, out, track } = c;
    const presets = {
      upright: { oscillator: { type: "triangle" }, envelope: { attack: 0.006, decay: 0.4, sustain: 0.2, release: 0.25 }, filterEnvelope: { attack: 0.002, decay: 0.2, sustain: 0.2, release: 0.3, baseFrequency: 110, octaves: 2.6 }, volume: -5 },
      round: { oscillator: { type: "sine" }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.2 }, filterEnvelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.2, baseFrequency: 300, octaves: 1 }, volume: -13 },
      punch: { oscillator: { type: "square" }, envelope: { attack: 0.004, decay: 0.2, sustain: 0.35, release: 0.12 }, filterEnvelope: { attack: 0.002, decay: 0.15, sustain: 0.2, release: 0.2, baseFrequency: 160, octaves: 2.2 }, volume: -10 },
      synth: { oscillator: { type: "sawtooth" }, envelope: { attack: 0.004, decay: 0.2, sustain: 0.25, release: 0.1 }, filterEnvelope: { attack: 0.002, decay: 0.18, sustain: 0.1, release: 0.2, baseFrequency: 90, octaves: 3.4 }, volume: -11 },
    };
    return track(new Tone.MonoSynth({ filter: { type: "lowpass", rolloff: -24, Q: 1 }, ...presets[kind] })).connect(out);
  }

  function lead(c, kind) {
    const { Tone, out, delay, track } = c;
    if (kind === "vibes") {
      const trem = track(new Tone.Tremolo(5, 0.35).start()).connect(out);
      trem.connect(delay);
      return track(new Tone.FMSynth({ harmonicity: 4, modulationIndex: 1.6, envelope: { attack: 0.001, decay: 1.4, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.001, decay: 0.25, sustain: 0, release: 0.2 }, volume: -13 })).connect(trem);
    }
    const presets = {
      flute: [{ oscillator: { type: "sine" }, envelope: { attack: 0.05, decay: 0.2, sustain: 0.7, release: 0.35 }, volume: -12 }, 4.8, 0.07, 5000],
      accordion: [{ oscillator: { type: "fatsawtooth", count: 2, spread: 16 }, envelope: { attack: 0.025, decay: 0.2, sustain: 0.85, release: 0.18 }, volume: -22 }, 5.5, 0.06, 2300],
      melodica: [{ oscillator: { type: "square" }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.2 }, volume: -23 }, 5, 0.05, 1500],
      pluck: [{ oscillator: { type: "square" }, envelope: { attack: 0.002, decay: 0.16, sustain: 0, release: 0.1 }, volume: -20 }, 0.1, 0, 3200],
    };
    const [options, rate, depth, cutoff] = presets[kind];
    const filter = track(new Tone.Filter(cutoff, "lowpass")).connect(out);
    filter.connect(delay);
    const vib = track(new Tone.Vibrato(rate, depth)).connect(filter);
    return track(new Tone.Synth(options)).connect(vib);
  }

  function chords(c, kind) {
    const { Tone, out, track } = c;
    const presets = {
      stab: [{ oscillator: { type: "sawtooth" }, envelope: { attack: 0.008, decay: 0.12, sustain: 0, release: 0.08 }, volume: -24 }, 2400, "lowpass"],
      skank: [{ oscillator: { type: "square" }, envelope: { attack: 0.002, decay: 0.09, sustain: 0, release: 0.05 }, volume: -24 }, 500, "highpass"],
      pad: [{ oscillator: { type: "sawtooth" }, envelope: { attack: 0.6, decay: 0.5, sustain: 0.7, release: 1.6 }, volume: -27 }, 1400, "lowpass"],
    };
    const [options, cutoff, type] = presets[kind];
    const filter = track(new Tone.Filter(cutoff, type)).connect(out);
    const p = track(new Tone.PolySynth(Tone.Synth, options)).connect(filter);
    p.maxPolyphony = 8;
    return p;
  }

  // ---- genres ------------------------------------------------------------------------------------------
  // Each genre: progressions for daytime vibes (chill, upbeat) and for night, its swing, its instruments and
  // what it plays on every 16th step. p = { s, bar, t, six, beat, chord, next, sec, V, rnd, leadNote }.

  const prog = (mode, ...c) => ({ mode, chords: c });

  const GENRES = {
    lofi: {
      level: 0.9,
      day: [prog("major", [0, "maj9"], [9, "m9"], [2, "m9"], [7, "9"]), prog("major", [5, "maj9"], [4, "m7"], [2, "m9"], [0, "maj9"]), prog("major", [2, "m9"], [7, "13"], [0, "maj9"], [0, "maj9"])],
      night: [prog("minor", [0, "m9"], [5, "m9"], [10, "9"], [3, "maj9"]), prog("minor", [0, "m9"], [8, "maj7"], [5, "m7"], [7, "7b9"])],
      swing: (s) => (s % 2 ? 0.28 : 0),
      leadOctave: 0,
      build(c) {
        const k = kit(c);
        return { kick: k.kick({ decay: 0.35, octaves: 5, volume: -5 }), snare: k.snare({ freq: 1400, decay: 0.2, volume: -13 }), hat: k.hat({ volume: -25 }), crackle: k.crackle(), keys: rhodes(c, -13), bass: bass(c, "upright"), lead: lead(c, "flute") };
      },
      play(i, p) {
        const { s, t, six, beat, chord, sec, V, rnd } = p;
        if (sec.kick) {
          if (s === 0 || s === 10 || (s === 7 && rnd() < 0.35)) i.kick.triggerAttackRelease("C1", "8n", t, s === 0 ? 0.9 : 0.7);
          if (s === 4 || s === 12) i.snare.hit(t, 0.75 * V.energy);
          if (s === 15 && rnd() < 0.2) i.snare.hit(t, 0.18);
        }
        if (rnd() < sec.drums && (s % 2 === 0 || rnd() < 0.15 * V.energy)) i.hat.triggerAttackRelease(0.02, t, (s % 4 === 0 ? 0.5 : s % 2 ? 0.16 : 0.32) * V.energy);
        if (rnd() < 0.22) i.crackle.triggerAttackRelease(0.003, t + rnd() * six * 0.5, 0.2 + rnd() * 0.5);
        if (s === 0) i.keys.triggerAttackRelease(chord.notes.map(mtof), beat * 1.8, t, 0.42);
        if (s === 10 && rnd() < 0.5) i.keys.triggerAttackRelease(chord.notes.slice(-3).map(mtof), beat * 1.2, t, 0.28);
        if (sec.bass) {
          if (s === 0) i.bass.triggerAttackRelease(mtof(chord.bass), six * 6, t, 0.8);
          if (s === 10) i.bass.triggerAttackRelease(mtof(chord.bass + (rnd() < 0.5 ? 7 : 12)), six * 4, t, 0.65);
          if (s === 14 && rnd() < 0.3) i.bass.triggerAttackRelease(mtof(p.next.bass - 1), six * 2, t, 0.5);
        }
      },
    },

    bossa: {
      level: 0.9,
      day: [prog("major", [2, "m9"], [7, "9"], [0, "maj9"], [9, "7b9"]), prog("major", [0, "maj7"], [0, "6"], [2, "m7"], [7, "9"]), prog("major", [0, "maj9"], [5, "maj7"], [4, "m7"], [9, "7"])],
      night: [prog("minor", [0, "m6"], [0, "m6"], [2, "m7b5"], [7, "7b9"]), prog("minor", [0, "m9"], [5, "m9"], [2, "m7b5"], [7, "7b9"])],
      swing: (s) => (s % 2 ? 0.06 : 0),
      leadOctave: 0,
      build(c) {
        const k = kit(c);
        return { kick: k.kick({ decay: 0.3, octaves: 4, volume: -10 }), rim: k.rim({ volume: -16 }), shaker: k.shaker({ volume: -25 }), guitar: nylon(c), bass: bass(c, "upright"), lead: lead(c, "flute") };
      },
      play(i, p) {
        const { s, bar, t, six, chord, sec, V, rnd } = p;
        const comp = bar % 2 === 0 ? [0, 3, 6, 10, 13] : [2, 5, 8, 12];
        if (comp.includes(s)) i.guitar.strum(chord.low, t, 0.016);
        if (sec.bass) {
          const hits = { 0: [0, 6], 6: [7, 2], 8: [7, 6], 14: [0, 2] };
          if (hits[s]) i.bass.triggerAttackRelease(mtof(chord.bass + hits[s][0]), six * hits[s][1], t, 0.75);
        }
        if (sec.kick && (s === 0 || s === 8)) i.kick.triggerAttackRelease("D1", "8n", t, 0.5);
        if (sec.kick && (s === 6 || s === 14)) i.kick.triggerAttackRelease("D1", "16n", t, 0.25);
        const clave = bar % 2 === 0 ? [0, 6, 12] : [4, 10];
        if (clave.includes(s) && rnd() < sec.drums + 0.3) i.rim.triggerAttackRelease(1650, 0.03, t, 0.55 * V.energy);
        if (rnd() < sec.drums) i.shaker.triggerAttackRelease(0.04, t, (s % 4 === 0 ? 0.4 : s % 2 === 0 ? 0.26 : 0.15) * V.energy);
      },
    },

    cumbia: {
      level: 1.1,
      day: [prog("minor", [0, "min"], [5, "min"], [7, "7"], [0, "min"]), prog("minor", [0, "min"], [10, "maj"], [8, "maj"], [7, "7"]), prog("major", [0, "maj"], [5, "maj"], [7, "7"], [0, "maj"])],
      night: [prog("minor", [0, "min"], [8, "maj"], [5, "min"], [7, "7"]), prog("minor", [0, "m7"], [5, "m7"], [7, "7"], [0, "m7"])],
      swing: () => 0,
      leadOctave: 0,
      build(c) {
        const k = kit(c);
        return { kick: k.kick({ decay: 0.3, volume: -6 }), guiro: k.guiro(), conga: k.conga(), rim: k.rim({ volume: -15 }), stabs: chords(c, "stab"), bass: bass(c, "punch"), lead: lead(c, "accordion") };
      },
      play(i, p) {
        const { s, t, six, chord, sec, V, rnd } = p;
        if (rnd() < sec.drums + 0.4) {
          if (s % 4 === 0) i.guiro.scrape(t, 6, six * 0.9, 0.7 * V.energy);
          if (s % 4 === 2 || s % 4 === 3) i.guiro.scrape(t, 2, six * 0.3, 0.5 * V.energy);
        }
        if (sec.kick && (s === 0 || s === 8)) i.kick.triggerAttackRelease("E1", "8n", t, 0.8);
        if (sec.kick && rnd() < V.energy) {
          if (s === 6 || s === 7) i.conga.triggerAttackRelease("A3", "16n", t, 0.55);
          if (s === 14 || s === 15) i.conga.triggerAttackRelease("D4", "16n", t, 0.6);
          if ((s === 4 || s === 12) && V.energy > 0.8) i.rim.triggerAttackRelease(1500, 0.03, t, 0.6);
        }
        if (s % 4 === 2) i.stabs.triggerAttackRelease(chord.notes.map(mtof), six * 0.8, t, 0.5 * (0.6 + 0.4 * V.energy));
        if (sec.bass) {
          const hits = { 0: [0, 3], 6: [12, 1], 8: [7, 3], 14: [7, 1] };
          if (hits[s]) i.bass.triggerAttackRelease(mtof(chord.bass + hits[s][0]), six * hits[s][1], t, 0.8);
        }
      },
    },

    reggae: {
      level: 0.95,
      day: [prog("major", [0, "maj"], [5, "maj"], [0, "maj"], [5, "maj"]), prog("major", [0, "maj"], [7, "maj"], [9, "min"], [5, "maj"])],
      night: [prog("minor", [0, "min"], [5, "min"], [0, "min"], [5, "min"]), prog("minor", [0, "min"], [10, "maj"], [0, "min"], [10, "maj"])],
      swing: (s) => (s % 4 === 2 ? 0.2 : 0),
      leadOctave: 0,
      build(c) {
        const k = kit(c);
        const riff = [];
        const slots = [2, 3, 6, 8, 10, 11, 14, 18, 22, 24, 27, 30];
        for (const step of slots) if (c.rnd() < 0.55) riff.push({ step, interval: pickOf(c.rnd, [0, 0, 7, 12, 3, 5, 10]), len: 2 + Math.floor(c.rnd() * 2) });
        return { riff, kick: k.kick({ decay: 0.45, volume: -4 }), rim: k.rim({ volume: -12 }), hat: k.hat({ volume: -24 }), open: k.hat({ decay: 0.22, volume: -28 }), skank: chords(c, "skank"), bass: bass(c, "round"), lead: lead(c, "melodica") };
      },
      play(i, p) {
        const { s, bar, t, six, chord, sec, V, rnd } = p;
        if (sec.kick) {
          const steppers = V.energy > 0.8;
          if (s === 8 || (steppers && s % 4 === 0)) i.kick.triggerAttackRelease("D1", "8n", t, 0.85);
          if (s === 8) i.rim.triggerAttackRelease(1600, 0.03, t, 0.7);
          if (sec.last && s >= 12 && rnd() < 0.4) i.rim.triggerAttackRelease(1600, 0.03, t, 0.4);
        }
        if (rnd() < sec.drums && s % 2 === 0) i.hat.triggerAttackRelease(0.02, t, (s % 4 === 2 ? 0.42 : 0.3) * V.energy);
        if (s === 14 && rnd() < 0.25 * sec.drums) i.open.triggerAttackRelease(0.1, t, 0.35);
        if (s === 4 || s === 12 || (s === 6 && V.energy > 0.8 && rnd() < 0.5)) i.skank.triggerAttackRelease(chord.high.map(mtof), six * 0.6, t, 0.6);
        if (sec.bass) {
          const pos = (bar % 2) * 16 + s;
          for (const n of i.riff) if (n.step === pos) i.bass.triggerAttackRelease(mtof(chord.bass + n.interval), six * n.len, t, 0.85);
        }
      },
    },

    electronic: {
      level: 1.05,
      day: [prog("minor", [9, "m9"], [5, "maj9"], [0, "maj9"], [7, "sus"]), prog("major", [0, "maj9"], [9, "m9"], [5, "maj9"], [7, "sus"])],
      night: [prog("minor", [0, "m9"], [8, "maj9"], [3, "maj9"], [10, "sus"]), prog("minor", [0, "m9"], [0, "m9"], [5, "m9"], [7, "m9"])],
      swing: (s) => (s % 2 ? 0.04 : 0),
      leadOctave: 0,
      build(c) {
        const { Tone, track } = c;
        const k = kit(c);
        // Sidechain-style pumping: pad and bass duck on every kick.
        const pump = track(new Tone.Gain(1)).connect(c.out);
        const pumped = { ...c, out: pump };
        return { pump, arp: 0, kick: k.kick({ decay: 0.35, octaves: 7, volume: -3 }), clap: k.clap(), rim: k.rim({ volume: -16 }), hat: k.hat({ volume: -26 }), open: k.hat({ decay: 0.18, volume: -25 }), shaker: k.shaker(), pad: chords(pumped, "pad"), bass: bass(pumped, "synth"), lead: lead(c, "pluck") };
      },
      play(i, p) {
        const { s, t, six, beat, chord, sec, V, rnd } = p;
        if (sec.kick && s % 4 === 0) {
          i.kick.triggerAttackRelease("C1", "8n", t, 0.95 * (0.7 + 0.3 * V.energy));
          i.pump.gain.setValueAtTime(0.3, t);
          i.pump.gain.linearRampToValueAtTime(1, t + beat * 0.75);
        }
        if (sec.kick && (s === 4 || s === 12)) {
          if (V.energy > 0.8) i.clap.hit(t, 0.7);
          else if (s === 12 || V.energy > 0.6) i.rim.triggerAttackRelease(1700, 0.03, t, 0.45);
        }
        if (rnd() < sec.drums) {
          if (s % 4 === 2) i.open.triggerAttackRelease(0.08, t, 0.4 * V.energy);
          else if (V.energy > 0.8 && s % 2) i.hat.triggerAttackRelease(0.02, t, 0.18);
          else if (V.energy <= 0.8) i.shaker.triggerAttackRelease(0.04, t, (s % 2 ? 0.12 : 0.22) * V.energy);
        }
        if (s === 0) i.pad.triggerAttackRelease(chord.notes.map(mtof), beat * 3.8, t, 0.4);
        if (sec.bass && s % 4 === 2) i.bass.triggerAttackRelease(mtof(chord.bass + (s === 14 && rnd() < 0.4 ? 12 : 0)), six * 1.6, t, 0.85);
        const arpOn = sec.melody ? s % 2 === 0 || V.energy > 0.8 : s % 4 === 0 && sec.name !== "intro";
        if (arpOn && sec.name !== "break") {
          const notes = chord.notes;
          const up = Math.floor(i.arp / notes.length) % 2 === 0;
          const n = notes[up ? i.arp % notes.length : notes.length - 1 - (i.arp % notes.length)];
          i.arp++;
          i.lead.triggerAttackRelease(mtof(n + 12), six * 0.9, t, 0.3 + 0.15 * V.energy);
        }
      },
      melodyInBreakOnly: true,
    },

    jazz: {
      level: 0.95,
      day: [prog("major", [2, "m9"], [7, "13"], [0, "maj9"], [9, "7b9"]), prog("major", [0, "maj9"], [9, "7"], [2, "m9"], [7, "9"])],
      night: [prog("minor", [2, "m7b5"], [7, "7b9"], [0, "m9"], [0, "m6"]), prog("minor", [0, "m9"], [5, "m9"], [2, "m7b5"], [7, "7b9"])],
      // Swung eighths: the "and" lands two thirds into the beat.
      swing: (s) => (s % 4 === 2 ? 2 / 3 : 0),
      leadOctave: 0,
      build(c) {
        const k = kit(c);
        return { walk: null, comp: [], kick: k.kick({ decay: 0.3, octaves: 3, volume: -16 }), ride: k.ride(), brush: k.brush(), tap: k.hat({ decay: 0.04, freq: 2500, volume: -22 }), hat: k.hat({ decay: 0.03, volume: -27 }), keys: rhodes(c, -15), bass: bass(c, "upright"), lead: lead(c, "vibes") };
      },
      play(i, p) {
        const { s, t, six, chord, next, sec, V, rnd } = p;
        if (rnd() < sec.drums + 0.3) {
          if (V.energy > 0.8) {
            if ([0, 4, 6, 8, 12, 14].includes(s)) i.ride.triggerAttackRelease(0.05, t, s % 4 === 2 ? 0.28 : 0.42);
          } else {
            if (s % 4 === 0) i.brush.triggerAttackRelease(0.1, t, 0.5 * V.energy + 0.2);
            if (s === 6 || s === 14) i.tap.triggerAttackRelease(0.02, t, 0.3);
          }
          if (s === 4 || s === 12) i.hat.triggerAttackRelease(0.02, t, 0.35);
        }
        if (sec.kick && s % 4 === 0) i.kick.triggerAttackRelease("D1", "16n", t, 0.15);
        if (s === 0) i.comp = pickOf(rnd, [[0, 6], [6, 14], [2, 10], [0, 10], [6, 12]]);
        if (i.comp.includes(s) && rnd() < 0.85) i.keys.triggerAttackRelease(chord.notes.map(mtof), six * 1.5, t, 0.32 + rnd() * 0.12);
        if (sec.bass && s % 4 === 0) {
          // Walking bass: root, chord tones, then a chromatic approach to the next root.
          const b = s / 4;
          const third = QUALITIES[chord.quality].includes(3) ? 3 : 4;
          let target = b === 0 ? chord.bass : b === 1 ? chord.bass + pickOf(rnd, [third, 7, 12]) : b === 2 ? chord.bass + pickOf(rnd, [7, 10, third + 12]) : next.bass + pickOf(rnd, [-1, 1, -5]);
          if (i.walk !== null) while (Math.abs(target - i.walk) > 7) target += target > i.walk ? -12 : 12;
          target = clamp(target, 28, 50);
          i.walk = target;
          i.bass.triggerAttackRelease(mtof(target), six * 3.6, t, 0.75);
        }
      },
    },
  };

  const VIBES = {
    chill: { bright: 4200, energy: 0.7, reverb: 0.22, minor: false },
    upbeat: { bright: 10000, energy: 1, reverb: 0.15, minor: false },
    night: { bright: 2000, energy: 0.55, reverb: 0.34, minor: true },
  };

  function barSeconds(bpm) {
    return (60 / bpm) * 4;
  }

  // One genre playing: its instruments, its sequence and its own fader.
  function genreEngine(Tone, name, vibe, seed, bus, reverbIn, delayIn, withIntro) {
    const G = GENRES[name];
    const rnd = seeded(seed * 97 + Object.keys(GENRES).indexOf(name) * 13);
    const transport = Tone.getTransport();
    const nodes = [];
    const track = (node) => (nodes.push(node), node);

    const fader = track(new Tone.Gain(0)).connect(bus);
    const tone = track(new Tone.Filter({ type: "lowpass", frequency: VIBES[vibe].bright, rolloff: -12 })).connect(fader);
    const out = track(new Tone.Gain(G.level)).connect(tone);
    const send = track(new Tone.Gain(VIBES[vibe].reverb)).connect(reverbIn);
    fader.connect(send);
    const delay = track(new Tone.Gain(0)).connect(delayIn);
    const inst = G.build({ Tone, out, delay, track, rnd });

    const key = pickOf(rnd, KEYS);
    const progressions = { day: pickOf(rnd, G.day), night: pickOf(rnd, G.night) };
    const melody = makeMelody(rnd);
    let V = VIBES[vibe];
    let progression = V.minor ? progressions.night : progressions.day;
    let voicing = null;
    let lowVoicing = null;
    let highVoicing = null;

    function chordFor(bar) {
      const [degree, quality] = progression.chords[bar % progression.chords.length];
      const rootPc = (key + degree) % 12;
      let bassRoot = 36 + rootPc;
      if (bassRoot > 43) bassRoot -= 12;
      return { quality, rootPc, bass: bassRoot };
    }

    let step = 0;
    let chord = null;
    const id = transport.scheduleRepeat((time) => {
      const s = step % 16;
      const bar = Math.floor(step / 16);
      step++;
      const six = Tone.Time("16n").toSeconds();
      if (s === 0) {
        if (bar % 4 === 0) progression = V.minor ? progressions.night : progressions.day;
        const c = chordFor(bar);
        voicing = voice(c.rootPc, c.quality, voicing, 55, 74);
        lowVoicing = voice(c.rootPc, c.quality, lowVoicing, 50, 67);
        highVoicing = voice(c.rootPc, c.quality, highVoicing, 62, 79);
        chord = { ...c, notes: voicing, low: lowVoicing, high: highVoicing };
      }
      const sec = sectionAt(bar, withIntro);
      const t = time + G.swing(s) * six + rnd() * 0.004;
      const p = { s, bar, t, six, beat: six * 4, chord, next: chordFor(bar + 1), sec, V, rnd };
      G.play(inst, p);

      // The melody: a call over two bars, the answer over the next two.
      const melodyOn = G.melodyInBreakOnly ? sec.name === "break" : sec.melody;
      if (melodyOn && inst.lead) {
        const pos = (bar % 4) * 16 + s;
        const phrase = pos < 32 ? melody.call : melody.answer;
        const n = phrase.find((m) => m.step === pos % 32);
        if (n && rnd() < 0.9) {
          const scale = SCALES[progression.mode];
          let midi = 60 + key + G.leadOctave + scale[n.degree % 5] + 12 * Math.floor(n.degree / 5);
          if (s % 8 === 0) {
            const tones = QUALITIES[chord.quality].map((i) => (chord.rootPc + i) % 12);
            const near = [0, -1, 1, -2, 2].find((d) => tones.includes((midi + d + 120) % 12));
            if (near !== undefined) midi += near;
          }
          inst.lead.triggerAttackRelease(mtof(midi), six * n.len * 0.95, t, 0.5 + rnd() * 0.2);
        }
      }
    }, "16n", "@1m");

    let fading = false;
    return {
      name,
      setVibe(next) {
        V = VIBES[next];
        const seconds = barSeconds(transport.bpm.value);
        tone.frequency.rampTo(V.bright, seconds);
        send.gain.rampTo(V.reverb, seconds);
      },
      fadeIn(seconds) {
        transport.scheduleOnce((time) => {
          if (fading) return;
          fader.gain.linearRampTo(1, seconds, time);
          delay.gain.linearRampTo(0.35, seconds, time);
        }, "@1m");
      },
      fadeOutAndDispose(seconds) {
        fading = true;
        const now = Tone.now();
        fader.gain.cancelScheduledValues(now);
        delay.gain.cancelScheduledValues(now);
        fader.gain.linearRampTo(0, seconds);
        delay.gain.linearRampTo(0, seconds);
        setTimeout(() => {
          transport.clear(id);
          for (const node of nodes) node.dispose();
        }, (seconds + 4) * 1000);
      },
    };
  }

  function create() {
    let graph = null;
    let music = { genre: "bossa", vibe: "chill", bpm: 84 };
    let seed = 1;
    let engine = null;

    function build() {
      const Tone = root.Tone;
      const limiter = new Tone.Limiter(-1).toDestination();
      const master = new Tone.Gain(2).connect(limiter); // about +6 dB, the limiter catches the peaks
      // Tone shaping on the music: nothing bright can pierce (a radio for hours, often on headphones).
      const air = new Tone.Filter({ type: "lowpass", frequency: 10000, rolloff: -24 }).connect(master);
      const soften = new Tone.Filter({ type: "highshelf", frequency: 4500, gain: -6 }).connect(air);
      const glue = new Tone.Compressor({ threshold: -22, ratio: 3, attack: 0.01, release: 0.25 }).connect(soften);
      const bus = new Tone.Gain(1).connect(glue);
      const reverb = new Tone.Reverb({ decay: 3.2, preDelay: 0.02, wet: 1 }).connect(glue);
      const reverbIn = new Tone.Gain(1).connect(reverb);
      const delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.32, wet: 1 }).connect(reverbIn);
      const delayOut = new Tone.Filter(350, "highpass").connect(bus);
      delay.connect(delayOut);

      // Sea: a low rumble that swells with each breaker, and a hiss for the foam.
      const seaGain = new Tone.Gain(0).connect(master);
      const seaFilter = new Tone.Filter(300, "lowpass").connect(seaGain);
      new Tone.Noise("brown").connect(seaFilter).start();
      const foamGain = new Tone.Gain(0).connect(master);
      const foamFilter = new Tone.Filter(1800, "bandpass").connect(foamGain);
      new Tone.Noise("pink").connect(foamFilter).start();

      const transport = Tone.getTransport();
      transport.bpm.value = music.bpm;
      transport.start();
      graph = { Tone, transport, bus, reverbIn, delay, seaGain, seaFilter, foamGain };
      engine = genreEngine(Tone, music.genre, music.vibe, seed, bus, reverbIn, delay, true);
      engine.fadeIn(barSeconds(music.bpm));
    }

    function swapEngine(bars, withIntro) {
      if (!graph) return;
      const old = engine;
      const seconds = bars * barSeconds(music.bpm);
      engine = genreEngine(graph.Tone, music.genre, music.vibe, seed, graph.bus, graph.reverbIn, graph.delay, withIntro);
      engine.fadeIn(seconds);
      old.fadeOutAndDispose(seconds + barSeconds(music.bpm));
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
      set(next) {
        const previous = music;
        music = { ...next };
        if (!graph) return;
        if (next.bpm !== previous.bpm) {
          graph.transport.scheduleOnce((time) => graph.transport.bpm.linearRampTo(next.bpm, 4, time), "@1m");
        }
        if (next.genre !== previous.genre) swapEngine(2, false);
        else if (next.vibe !== previous.vibe) graph.transport.scheduleOnce(() => engine.setVibe(next.vibe), "@1m");
      },
      newTrack(number) {
        if (number === seed) return;
        seed = number;
        swapEngine(2, true);
      },
      sea(level, waves) {
        if (!graph) return;
        graph.seaGain.gain.rampTo(0.006 + 0.035 * level * (0.45 + waves), 0.15);
        graph.seaFilter.frequency.rampTo(180 + 420 * level, 0.15);
        graph.foamGain.gain.rampTo(0.001 + 0.006 * level * waves, 0.15);
      },
    };
  }

  FM.music = { create, GENRES, VIBES };
})(typeof self !== "undefined" ? self : this);
