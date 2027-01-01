// The music engine: it plays track sheets (schema/track.schema.json), written by Claude through the controller
// or by scene/sheet.js. A sheet brings the form, the chords, a groove per section, the instruments, a motif and
// how to develop it, fills, surprises and the dynamics; the engine turns it into notes with real CC0 samples
// (scene/samples/, loaded without blocking; synths until they are ready) and synths where they sound better
// (kick, basses, pads, organ, accordion). The grooves, fills, swing and the genre's touches (crackle, dub
// throws, sidechain…) come from the genre's preset (presets/genres, scene/genres.js) as readable 16-step lines.
// The vibe changes brightness and energy inside a track; the sea follows the breaker under the music.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // ---- harmony -----------------------------------------------------------------------------------------

  const QUALITIES = {
    maj: [0, 4, 7], min: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], maj9: [0, 4, 7, 11, 14], 6: [0, 4, 7, 9],
    m7: [0, 3, 7, 10], m9: [0, 3, 7, 10, 14], m6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 14], 13: [0, 4, 10, 14, 21],
    "7b9": [0, 4, 7, 10, 13], m7b5: [0, 3, 6, 10], sus: [0, 5, 7, 10], dim7: [0, 3, 6, 9],
  };
  const KEY_PC = { C: 0, "C#": 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mod = (a, n) => ((a % n) + n) % n;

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

  // Close voicing in [low, high] that moves as little as possible from the previous chord.
  function voice(rootPc, quality, prev, low, high) {
    const intervals = QUALITIES[quality];
    const tones = (intervals.length > 4 ? intervals.slice(1) : intervals).map((i) => (rootPc + i) % 12);
    const center = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : (low + high) / 2;
    const notes = tones.map((pc) => {
      let best = null;
      for (let m = low; m <= high; m++) if (m % 12 === pc && (best === null || Math.abs(m - center) < Math.abs(best - center))) best = m;
      return best;
    });
    return [...new Set(notes)].sort((a, b) => a - b);
  }

  // ---- grooves -------------------------------------------------------------------------------------------
  // Grooves live in the presets. Drum lines are 16 (or 32) steps: "x" accent, "o" normal, "." ghost, "-" rest.
  // Bass lines: "R" root, "2"-"8" chord degrees ("3" and "7" follow the chord), "a" chromatic approach to the
  // next root, "d" diatonic approach, "N" the next chord's root played early, "~" hold, "-" rest; "walk" makes
  // a walking bass. Comp lines: "X" long chord, "x" short chord, "b" the low note alone, "m" a muted chop, "~"
  // hold, "-" rest.

  // The line a role ("bass" or "comp") plays on bar `bar` of its section, in 4-bar phrases shaped A A' A A'':
  // the groove's own grid on bars 1 and 3, its first variation on bar 2 (the first two in turn when it has
  // three) and its last on bar 4, which carries the anticipation into the next phrase. A variation without
  // that role, or a groove without variations, plays the base; a walking bass stays a walk.
  function phraseLine(groove, role, bar) {
    const base = groove[role];
    const variations = groove.variations || [];
    const pos = bar % 4;
    if (!variations.length || pos % 2 === 0 || (role === "bass" && base === "walk")) return base;
    const second = variations.length > 2 ? Math.floor(bar / 4) % (variations.length - 1) : 0;
    const pick = pos === 3 ? variations[variations.length - 1] : variations[second];
    return pick[role] || base;
  }

  // A preset's fills as a list of named fills; an older preset's single table is a list of one.
  function fillsOf(preset) {
    return Array.isArray(preset.fills) ? preset.fills : [{ name: "fill", lines: preset.fills || {} }];
  }

  // How late the weak steps fall, in steps: swing16 moves every odd step, swing8 the third step of each beat;
  // triplet plays 12/8 on the 16 steps (folklore): steps 1-3 of each beat are its three triplet eighths.
  const TRIPLET = [0, 1 / 3, 2 / 3, 0];
  function swingOf(swing, s) {
    if (swing.type === "swing16") return s % 2 ? swing.amount : 0;
    if (swing.type === "swing8") return s % 4 === 2 ? swing.amount : 0;
    if (swing.type === "triplet") return TRIPLET[s % 4];
    return 0;
  }

  const VIBES = {
    chill: { bright: 5200, energy: 0.8, reverb: 0.22 },
    upbeat: { bright: 9000, energy: 1, reverb: 0.15 },
    night: { bright: 2600, energy: 0.7, reverb: 0.34 },
  };

  const ACCENT = { x: 1, o: 0.7, ".": 0.32 };
  // Bus levels in dB that each genre's mix moves from.
  const BUS_LEVEL = { drums: 1.6, bass: 2.3, comp: 0.8, lead: 0.4 };
  // A mono sound through an equal-power panner loses 3 dB at the center: given back where things are panned.
  const PAN_LAW = 3;
  const at = (line, step) => (line ? line[step % line.length] : "-");
  // What the graph costs to render (#428, tests/music-render-cost.test.cjs), at the Audio quality setting's defaults
  // (scene/music-timing.js graphCost): the room's length (s), the wave shapers' table size, the amps' oversampling,
  // the plucked strings' stand-ins and the most voices a polyphonic synth keeps. The page builds with the setting's.
  const COST = Object.freeze({ roomSeconds: 2.4, shaperPoints: 2048, oversample: "4x", plucked: "comb", maxPolyphony: 16 });
  const PLUCKED_VOICES = 6;

  // ---- instruments -----------------------------------------------------------------------------------------

  const LEAD_OCTAVE = { flute: 72, clarinet: 62, trumpet: 62, sax: 55, vibes: 67, marimba: 67, kalimba: 67, accordion: 64, melodica: 64, pluck: 72, piano: 72, guitar: 62, violin: 67, keyboard: 67 };
  const COMP_RANGE = { piano: [55, 74], rhodes: [55, 74], vibes: [57, 76], marimba: [60, 79], harp: [55, 79], nylon: [52, 70], stabs: [60, 76], keyStabs: [57, 76], keyboard: [57, 76], skank: [62, 79], organ: [55, 74], pad: [55, 74], kalimba: [60, 79], guitar: [52, 71] };
  // The sampled pitched instruments and their level (dB). The Latin ones (#372): the button accordion, the cumbia
  // keyboard ("teclado"), the fingered electric bass, the clean electric guitar and the solo violin.
  const PITCHED_VOLUME = { piano: -8, vibes: -9, marimba: -9, flute: -10, clarinet: -10, trumpet: -14, sax: -11, harp: -9, kalimba: -9, accordion: -11, keyboard: -13, finger: -6, guitar: -10, violin: -12 };
  // Layered basses (scene/multisample.js): their level, and how long a note rings after it ends.
  const LAYERED = { upright: { volume: -7, release: 0.12 }, electric: { volume: -6, release: 0.08 }, nylon: { volume: -13, release: 0.25, strum: 0.012 } };
  const HIT_VOLUME = {
    kick: -6, hat: -16, hatSoft: -16, hatOpen: -20, hatPedal: -18, snare: -11, snareHard: -11, snareGhost: -11, rim: -13, ride: -16, rideBell: -19, crash: -20, brush: -13,
    conga: -11, congaSlap: -12, quinto: -12, tumba: -11, bongoHigh: -13, bongoLow: -13, guiroShort: -16, guiroLong: -16, claves: -17,
    cowbell: -21, cowbellMuted: -19, clap: -13, shakerDown: -20, shakerUp: -20, tambourine: -19, cajonBass: -9, cajonSlap: -11,
    // Bright ones (the güira, the timbal's rimshot) sit low, under the radio's shelf and its loudness steering.
    guiraLong: -19, guiraShort: -18, timbaleta: -15, timbaletaLow: -14, timbalRim: -18, bomboParche: -9, bomboAro: -15,
  };
  // The sampled percussion a preset can list (instruments.percussion): each instrument and the hits it plays.
  const PERCUSSION = {
    guira: ["guiraLong", "guiraShort"],
    guiro: ["guiroLong", "guiroShort"],
    timbales: ["timbaleta", "timbaletaLow", "timbalRim"],
    bombo: ["bomboParche", "bomboAro"],
    congas: ["conga", "congaSlap", "quinto", "tumba"],
    bongos: ["bongoHigh", "bongoLow"],
    cowbell: ["cowbell", "cowbellMuted"],
    shaker: ["shakerDown", "shakerUp"],
    tambourine: ["tambourine"],
    claves: ["claves"],
  };
  // The groove lanes each one plays: the güira takes the scraper lanes (the grooves of #354 stay as they are).
  const PERCUSSION_LANES = { ...PERCUSSION, guira: ["guiroLong", "guiroShort", "guira"], timbales: ["timbaleta"] };
  // Which hit a lane plays. With the güira listed, the scrapes are the metal güira's; the cuarteto's own "guira"
  // lane is always the güira. A timbal lane plays the macho, an accent on a beat the rimshot, and in a fill the
  // last beat rolls down to the hembra.
  function hitFor(lane, mark, percussion, fill, s) {
    if (lane === "guira" || (percussion.has("guira") && (lane === "guiroLong" || lane === "guiroShort"))) return lane === "guiroLong" || (lane === "guira" && mark === "x") ? "guiraLong" : "guiraShort";
    if (lane === "timbaleta") return fill && s >= 12 ? "timbaletaLow" : mark === "x" && s % 4 === 0 ? "timbalRim" : "timbaleta";
    return lane;
  }

  // A one-voice synth needs each start strictly after the last: two parts on the same instant (a hat and a foot
  // hat on the same stand-in) would throw and cut the rest of the step.
  const lastStart = new WeakMap();
  function later(node, t) {
    const last = lastStart.get(node) ?? -1;
    const at = t <= last ? last + 0.001 : t;
    lastStart.set(node, at);
    return at;
  }

  // A voice from layered multisamples (velocity layers × round robins), its synth until they load.
  function layeredVoice(c, name, makeSynth, options) {
    let synth = null;
    let out = null;
    let last = 0;
    return {
      play(notes, duration, at, velocity) {
        const time = at <= last ? last + 0.003 : at;
        last = time;
        const zones = c.bank.layered(name);
        c.heard(options.part, name, zones ? LAYERED[name].volume : null, options.bus);
        if (!zones) return (synth || (synth = makeSynth())).triggerAttackRelease(Array.isArray(notes) ? notes.map(mtof) : mtof(notes), duration, time, velocity);
        if (!out) out = c.track(new c.Tone.Gain(c.Tone.dbToGain(LAYERED[name].volume))).connect(c.outFor(options.bus));
        const list = Array.isArray(notes) ? notes : [notes];
        const strum = LAYERED[name].strum || 0;
        list.forEach((midi, i) => c.player.note(zones, out, midi, time + i * strum, duration, velocity * (1 - i * 0.04), LAYERED[name].release));
      },
    };
  }

  // A pitched voice that uses its samples once they are loaded and its synth until then: once they are, its synth
  // is never built. `options.chain` (optional) builds the node the samples go through instead of the bus (the
  // guitar's chorus, its amp or its tremolo).
  function pitchedVoice(c, name, makeSynth, options) {
    let synth = null;
    let sampler = null;
    let last = 0;
    return {
      play(notes, duration, at, velocity) {
        // Two parts can land on the same instant (arpeggio and melody); a voice needs strictly later starts.
        const time = at <= last ? last + 0.003 : at;
        last = time;
        if (!sampler && PITCHED_VOLUME[name] !== undefined) {
          const buffers = c.bank.pitched(name);
          if (buffers) sampler = c.track(new c.Tone.Sampler({ urls: buffers, release: (options && options.release) || 0.6, volume: PITCHED_VOLUME[name] })).connect(options && options.chain ? options.chain() : c.outFor(options && options.bus));
        }
        c.heard(options && options.part, name, sampler ? PITCHED_VOLUME[name] : null, options && options.bus);
        const instrument = sampler || synth || (synth = makeSynth());
        const pitches = Array.isArray(notes) ? notes.map(mtof) : mtof(notes);
        instrument.triggerAttackRelease(pitches, duration, time, velocity);
      },
    };
  }

  function synths(c) {
    const { Tone, track, cost } = c;
    // A synth's own polyphony, under the Audio quality setting's cap.
    const voices = (own) => Math.min(own, cost.maxPolyphony || own);
    const to = (node, bus) => node.connect(c.outFor(bus));
    const filtered = (type, frequency, Q, bus) => to(track(new Tone.Filter({ type, frequency, Q })), bus);
    const poly = (voice, options, bus, cutoff) => {
      const p = track(new Tone.PolySynth(voice, options));
      p.maxPolyphony = voices(10);
      if (cutoff) p.connect(filtered(cutoff[0], cutoff[1], 0.7, bus));
      else to(p, bus);
      return p;
    };
    const mono = (Voice, options, bus) => to(track(new Voice(options)), bus);
    // Plucked strings (harp, nylon, the clean guitar) until their samples load: a fixed bank of six voices,
    // strummed `strum` seconds apart. By default (the Audio quality setting's "comb") Tone's PluckSynth, a comb
    // filter in an AudioWorklet: JavaScript on the audio thread that runs every block, sounding or not, the largest
    // single cost the render measured (#428). "synth": native mono synths instead, a bright attack that darkens as
    // it rings (a low-pass that falls from `dampening`).
    const plucked = ({ dampening, ring, volume, attackNoise, resonance }, out, strum) => {
      let i = 0;
      if (cost.plucked !== "synth") {
        const strings = Array.from({ length: PLUCKED_VOICES }, () => track(new Tone.PluckSynth({ attackNoise, dampening, resonance, release: 1, volume })).connect(out));
        return { triggerAttackRelease: (notes, d, t) => [].concat(notes).forEach((f, k) => strings[i++ % strings.length].triggerAttack(f, t + k * strum)) };
      }
      const strings = Array.from({ length: PLUCKED_VOICES }, () =>
        track(new Tone.MonoSynth({
          oscillator: { type: "sawtooth" },
          envelope: { attack: 0.002, decay: ring, sustain: 0, release: 0.3 },
          filter: { type: "lowpass", rolloff: -12, Q: 0.5 },
          filterEnvelope: { attack: 0.001, decay: ring / 4, sustain: 0.15, release: 0.3, baseFrequency: dampening / 8, octaves: 3 },
          volume: volume - 14,
        })).connect(out),
      );
      return {
        triggerAttackRelease: (notes, d, t, v) =>
          [].concat(notes).forEach((f, k) => {
            const voice = strings[i++ % strings.length];
            voice.triggerAttack(f, later(voice, t + k * strum), v);
          }),
      };
    };
    return {
      rhodes: () => {
        // Built inside the step loop: started on the audio clock's origin (already running), never "now".
        const trem = to(track(new Tone.Tremolo(3.2, 0.22).start(0)), "comp");
        const p = track(new Tone.PolySynth(Tone.FMSynth, { harmonicity: 1, modulationIndex: 5, envelope: { attack: 0.003, decay: 2, sustain: 0.15, release: 0.8 }, modulationEnvelope: { attack: 0.002, decay: 0.35, sustain: 0.05, release: 0.4 }, volume: -15 }));
        p.maxPolyphony = voices(16);
        return p.connect(trem);
      },
      piano: (bus) => poly(Tone.Synth, { oscillator: { type: "triangle" }, envelope: { attack: 0.004, decay: 1.4, sustain: 0.05, release: 0.8 }, volume: -16 }, bus),
      vibes: (bus) => poly(Tone.FMSynth, { harmonicity: 4, modulationIndex: 1.6, envelope: { attack: 0.001, decay: 1.4, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.001, decay: 0.25, sustain: 0, release: 0.2 }, volume: -16 }, bus),
      marimba: (bus) => poly(Tone.Synth, { oscillator: { type: "sine" }, envelope: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.2 }, volume: -12 }, bus),
      kalimba: (bus) => poly(Tone.FMSynth, { harmonicity: 5.07, modulationIndex: 3, envelope: { attack: 0.002, decay: 0.8, sustain: 0, release: 0.4 }, modulationEnvelope: { decay: 0.1, sustain: 0 }, volume: -16 }, bus),
      harp: (bus) => {
        return plucked({ dampening: 3800, ring: 1.6, volume: -6, attackNoise: 0.5, resonance: 0.97 }, c.outFor(bus), 0.03);
      },
      nylon: () => {
        return plucked({ dampening: 2600, ring: 1.2, volume: -4, attackNoise: 0.8, resonance: 0.95 }, filtered("lowpass", 2800, 0.7, "comp"), 0.016);
      },
      stabs: () => poly(Tone.Synth, { oscillator: { type: "sawtooth" }, envelope: { attack: 0.008, decay: 0.12, sustain: 0, release: 0.08 }, volume: -25 }, "comp", ["lowpass", 2400]),
      // Keyboard stabs (cumbia, cuarteto): a layered chord, a square body and a sawtooth bite that dies first, gone
      // within a sixteenth or two, under a 3.2 kHz low-pass so the bite stays below the radio's shelf. A fixed bank
      // of plain mono synths, two chords of three per layer, built once: FM voices on the comp's busy grid froze a
      // slow page, and a PolySynth's voices come and go, each new connection walking the whole graph.
      keyStabs: () => {
        const filter = filtered("lowpass", 3200, 0.7, "comp");
        const bank = (options) => Array.from({ length: 6 }, () => track(new Tone.Synth(options)).connect(filter));
        const body = bank({ oscillator: { type: "square" }, envelope: { attack: 0.003, decay: 0.16, sustain: 0, release: 0.08 }, volume: -25 });
        const bite = bank({ oscillator: { type: "sawtooth" }, envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.04 }, volume: -27 });
        let i = 0;
        return {
          triggerAttackRelease(notes, d, t, v) {
            for (const f of [].concat(notes)) {
              body[i % body.length].triggerAttackRelease(f, d, t, v);
              bite[i % bite.length].triggerAttackRelease(f, d, t, v);
              i++;
            }
          },
        };
      },
      // The accordion (docs/music/research/genres.md): an FM reed and a musette pair of detuned saws, with a soft
      // square an octave under, through two formant peaks, a 3.2 kHz low-pass and the bellows (an LFO on a gain).
      // Each part (the lead, the second voice) gets its own mono reeds, built once, into this one body: no
      // polyphonic layers, whose voices come and go every second and each new connection walks the whole graph
      // (the audio library's cycle check), enough to freeze a busy page.
      accordion: () => {
        const bellows = to(track(new Tone.Gain(1)), "lead");
        track(new Tone.LFO(5.5, 0.82, 1)).connect(bellows.gain).start(0);
        const low = track(new Tone.Filter({ type: "lowpass", frequency: 3200, Q: 0.7 })).connect(bellows);
        const upper = track(new Tone.Filter({ type: "peaking", frequency: 2600, Q: 2, gain: 3 })).connect(low);
        const body = track(new Tone.Filter({ type: "peaking", frequency: 850, Q: 1.2, gain: 5 })).connect(upper);
        return {
          part() {
            const reed = track(new Tone.FMSynth({ harmonicity: 1, modulationIndex: 1.4, envelope: { attack: 0.03, decay: 0.2, sustain: 0.85, release: 0.15 }, modulationEnvelope: { attack: 0.02, decay: 0.3, sustain: 0.6, release: 0.15 }, volume: -27 })).connect(body);
            const musette = track(new Tone.Synth({ oscillator: { type: "fatsawtooth", count: 2, spread: 20 }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.85, release: 0.15 }, volume: -27 })).connect(body);
            const bass = track(new Tone.Synth({ oscillator: { type: "square" }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.8, release: 0.15 }, volume: -41 })).connect(body);
            return {
              triggerAttackRelease(note, d, t, v) {
                reed.triggerAttackRelease(note, d, t, v);
                musette.triggerAttackRelease(note, d, t, v);
                bass.triggerAttackRelease(note / 2, d, t, v);
              },
            };
          },
        };
      },
      skank: () => {
        const pan = to(track(new Tone.Panner(0.25)), "comp");
        const low = track(new Tone.Filter({ type: "lowpass", frequency: 3500, Q: 0.5 })).connect(pan);
        const high = track(new Tone.Filter({ type: "highpass", frequency: 700, Q: 0.7 })).connect(low);
        const chop = track(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.03 }, volume: -19 })).connect(high);
        chop.maxPolyphony = voices(8);
        const scratch = track(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.02, sustain: 0, release: 0.01 }, volume: -34 })).connect(high);
        return {
          triggerAttackRelease: (notes, d, t, v) => {
            chop.triggerAttackRelease(notes, 0.07, t, v);
            scratch.triggerAttackRelease(0.02, t, v * 0.6);
          },
        };
      },
      // Hammond-like organ for the bubble: short, round, under everything.
      bubble: () => poly(Tone.Synth, { oscillator: { type: "custom", partials: [1, 0.9, 0.7, 0, 0.45, 0, 0.2] }, envelope: { attack: 0.004, decay: 0.08, sustain: 0, release: 0.05 }, volume: -29 }, "comp", ["lowpass", 2500]),
      organ: () => poly(Tone.Synth, { oscillator: { type: "custom", partials: [1, 0.6, 0.35, 0, 0.2, 0, 0.1] }, envelope: { attack: 0.01, decay: 0.1, sustain: 0.8, release: 0.08 }, volume: -24 }, "comp", ["lowpass", 3000]),
      pad: () => poly(Tone.Synth, { oscillator: { type: "sawtooth" }, envelope: { attack: 0.6, decay: 0.5, sustain: 0.7, release: 1.6 }, volume: -28 }, "comp", ["lowpass", 1400]),
      // Clean electric guitar (rock ballads, pop): plucked strings through a chorus, strummed.
      guitar: () => {
        const filter = filtered("lowpass", 3800, 0.6, "comp");
        const chorus = track(new Tone.Chorus({ frequency: 1.2, delayTime: 3.5, depth: 0.45, wet: 0.45 }).start()).connect(filter);
        return plucked({ dampening: 4200, ring: 1.4, volume: -6, attackNoise: 1.2, resonance: 0.96 }, chorus, 0.012);
      },
      // Overdriven rhythm guitar (rock): power chords through a soft-clipping amp and a closed cabinet that
      // rolls off above 3 kHz, so it bites without anything harsh above 5 kHz. Short notes are palm mutes.
      drive: () => {
        const cabinet = filtered("lowpass", 3000, 0.9, "comp");
        const body = track(new Tone.Filter({ type: "peaking", frequency: 900, Q: 0.8, gain: 3 })).connect(cabinet);
        const tight = track(new Tone.Filter({ type: "highpass", frequency: 90, Q: 0.7 })).connect(body);
        const amp = track(new Tone.Distortion({ distortion: 0.75, oversample: cost.oversample, wet: 1 })).connect(tight);
        const p = track(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fatsawtooth", count: 2, spread: 12 }, envelope: { attack: 0.003, decay: 0.4, sustain: 0.55, release: 0.12 }, volume: -30 }));
        p.maxPolyphony = voices(12);
        p.connect(amp);
        return { triggerAttackRelease: (notes, d, t, v) => p.triggerAttackRelease(notes, d < 0.08 ? 0.06 : d, t, d < 0.08 ? v * 0.8 : v) };
      },
      // What the sampled clean guitar goes through: the comp's chorus; rock's lead through an amp like the synth's;
      // any other lead (the chicha's) through a tremolo and a short dark echo, a spring reverb's color.
      guitarChain: (part, genre) => {
        if (part === "comp") return track(new Tone.Chorus({ frequency: 1.2, delayTime: 3.5, depth: 0.45, wet: 0.45 }).start()).connect(filtered("lowpass", 3800, 0.6, "comp"));
        if (genre === "rock") return track(new Tone.Distortion({ distortion: 0.55, oversample: cost.oversample, wet: 1 })).connect(filtered("lowpass", 2800, 0.9, "lead"));
        const spring = track(new Tone.FeedbackDelay({ delayTime: 0.032, feedback: 0.45, wet: 0.22 })).connect(filtered("lowpass", 3000, 0.7, "lead"));
        return track(new Tone.Tremolo(6, 0.35).start(0)).connect(spring);
      },
      // Overdriven lead guitar: a sustained line with vibrato through the same kind of amp.
      guitarLead: () => {
        const cabinet = filtered("lowpass", 2800, 0.9, "lead");
        const amp = track(new Tone.Distortion({ distortion: 0.55, oversample: cost.oversample, wet: 1 })).connect(cabinet);
        const vib = track(new Tone.Vibrato(5.2, 0.05)).connect(amp);
        return track(new Tone.Synth({ oscillator: { type: "fatsawtooth", count: 2, spread: 8 }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.7, release: 0.3 }, volume: -28 })).connect(vib);
      },
      lead: (kind) => {
        const presets = {
          flute: [{ oscillator: { type: "sine" }, envelope: { attack: 0.05, decay: 0.2, sustain: 0.7, release: 0.35 }, volume: -13 }, 4.8, 0.07, 5000],
          clarinet: [{ oscillator: { type: "square" }, envelope: { attack: 0.04, decay: 0.2, sustain: 0.7, release: 0.3 }, volume: -24 }, 4.5, 0.03, 1800],
          trumpet: [{ oscillator: { type: "sawtooth" }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.2 }, volume: -25 }, 5, 0.04, 2200],
          sax: [{ oscillator: { type: "sawtooth" }, envelope: { attack: 0.04, decay: 0.2, sustain: 0.7, release: 0.25 }, volume: -25 }, 5, 0.05, 1600],
          melodica: [{ oscillator: { type: "square" }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.2 }, volume: -25 }, 5, 0.05, 1500],
          pluck: [{ oscillator: { type: "square" }, envelope: { attack: 0.002, decay: 0.16, sustain: 0, release: 0.1 }, volume: -21 }, 0.1, 0, 3200],
          violin: [{ oscillator: { type: "fatsawtooth", count: 2, spread: 10 }, envelope: { attack: 0.09, decay: 0.2, sustain: 0.8, release: 0.3 }, volume: -26 }, 5.6, 0.07, 2600],
          // The cumbia keyboard until its samples load: a square lead with a slow vibrato.
          keyboard: [{ oscillator: { type: "square" }, envelope: { attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.15 }, volume: -25 }, 5.2, 0.05, 3200],
        };
        const [options, rate, depth, cutoff] = presets[kind] || presets.flute;
        const filter = filtered("lowpass", cutoff, 0.7, "lead");
        const vib = track(new Tone.Vibrato(rate, depth)).connect(filter);
        return track(new Tone.Synth(options)).connect(vib);
      },
      bass: (kind) => {
        const presets = {
          electric: { oscillator: { type: "triangle" }, envelope: { attack: 0.005, decay: 0.3, sustain: 0.5, release: 0.15 }, filterEnvelope: { attack: 0.002, decay: 0.2, sustain: 0.4, release: 0.2, baseFrequency: 140, octaves: 2 }, volume: -8 },
          upright: { oscillator: { type: "triangle" }, envelope: { attack: 0.006, decay: 0.4, sustain: 0.2, release: 0.25 }, filterEnvelope: { attack: 0.002, decay: 0.2, sustain: 0.2, release: 0.3, baseFrequency: 110, octaves: 2.6 }, volume: -6 },
          round: { oscillator: { type: "sine" }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.2 }, filterEnvelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.2, baseFrequency: 300, octaves: 1 }, volume: -13 },
          punch: { oscillator: { type: "square" }, envelope: { attack: 0.004, decay: 0.2, sustain: 0.35, release: 0.12 }, filterEnvelope: { attack: 0.002, decay: 0.15, sustain: 0.2, release: 0.2, baseFrequency: 160, octaves: 2.2 }, volume: -11 },
          synth: { oscillator: { type: "sawtooth" }, envelope: { attack: 0.004, decay: 0.2, sustain: 0.25, release: 0.1 }, filterEnvelope: { attack: 0.002, decay: 0.18, sustain: 0.1, release: 0.2, baseFrequency: 90, octaves: 3.4 }, volume: -12 },
        };
        // The fingered electric bass plays the electric's synth until its samples load.
        return mono(Tone.MonoSynth, { filter: { type: "lowpass", rolloff: -24, Q: 1 }, ...(presets[kind] || presets.electric) }, "bass");
      },
    };
  }

  // Drum and percussion hits. The kit lanes (kick, snare, hats, cymbals, brushes) are multisamples with velocity
  // layers and round robins from the genre's kits (mix.kit, and mix.lanes per lane, the studio kit for the rest);
  // the percussion is one sample per hit; a synth stands in until a sample loads. Each lane sits where the mix
  // pans it. Softer and harder snares and hats are the same lane at another velocity.
  const KIT_ALIAS = { snareGhost: ["snare", 0.35], snareHard: ["snare", 1.25], hatSoft: ["hat", 0.6] };
  function kit(c, mix) {
    const { Tone, track } = c;
    const out = c.outFor("drums");
    const lanes = {};
    // A hit's level (dB): its own, the pan law given back and the mix's level for its lane.
    const hitDb = (name, lane = name) => (HIT_VOLUME[name] ?? -14) + PAN_LAW + ((mix.levels && (mix.levels[lane] ?? mix.levels[name])) || 0);
    const laneOut = (name, lane = name) =>
      lanes[name] || (lanes[name] = track(new Tone.Gain(Tone.dbToGain(hitDb(name, lane)))).connect(track(new Tone.Panner((mix.pan && (mix.pan[lane] ?? mix.pan[name])) || 0)).connect(out)));
    function sampled(name, t, v) {
      const [lane, scale] = KIT_ALIAS[name] || [name, 1];
      const from = (mix.lanes && mix.lanes[lane]) || mix.kit;
      const layers = c.bank.kit(from, lane) || c.bank.kit("studio", lane);
      if (!layers) return false;
      c.player.hit(layers, laneOut(name), t, Math.min(1, v * scale));
      c.heard("perc", c.instrumentOf(name), hitDb(name), "drums");
      return true;
    }
    const samplers = {};
    const filtered = (type, frequency, Q) => track(new Tone.Filter({ type, frequency, Q })).connect(out);
    const noise = (decay, volume, type, frequency, attack) =>
      track(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: attack || 0.001, decay, sustain: 0, release: 0.02 }, volume })).connect(filtered(type, frequency, 0.8));
    const membrane = (decay, volume) => track(new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 1.6, envelope: { attack: 0.001, decay, sustain: 0, release: 0.05 }, volume })).connect(out);
    const click = (volume) => track(new Tone.Synth({ oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.01 }, volume })).connect(out);
    const kick = track(new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 6, envelope: { attack: 0.001, decay: 0.38, sustain: 0, release: 0.1 }, volume: -5 })).connect(out);
    const lazy = {};
    const make = (key, fn) => lazy[key] || (lazy[key] = fn());
    // Synth stand-ins, built only when a hit is needed before its sample is ready.
    const stand = {
      hat: () => make("hat", () => noise(0.03, -27, "highpass", 7000)),
      open: () => make("open", () => noise(0.2, -30, "highpass", 6500)),
      snare: () => make("snare", () => noise(0.16, -15, "bandpass", 1800)),
      ride: () => make("ride", () => noise(0.4, -29, "bandpass", 6000)),
      crash: () => make("crash", () => noise(1.2, -30, "bandpass", 5000)),
      shaker: () => make("shaker", () => noise(0.05, -29, "bandpass", 6500, 0.008)),
      guiro: () => make("guiro", () => noise(0.011, -20, "bandpass", 4200)),
      clap: () => make("clap", () => noise(0.12, -16, "bandpass", 1500)),
      drum: () => make("drum", () => membrane(0.22, -13)),
      bombo: () => make("bombo", () => track(new Tone.MembraneSynth({ pitchDecay: 0.03, octaves: 2.5, envelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.1 }, volume: -7 })).connect(out)),
      timbal: () => make("timbal", () => membrane(0.12, -14)),
      click: () => make("click", () => click(-16)),
      brush: () => make("brush", () => track(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.06, decay: 0.16, sustain: 0, release: 0.02 }, volume: -25 })).connect(filtered("bandpass", 3600, 0.8))),
      crackle: () => make("crackle", () => noise(0.003, -36, "bandpass", 2500)),
    };
    const FALLBACK = {
      hat: "hat", hatSoft: "hat", hatPedal: "hat", hatOpen: "open", snare: "snare", snareHard: "snare", snareGhost: "snare", clap: "clap",
      ride: "ride", rideBell: "ride", crash: "crash", shakerDown: "shaker", shakerUp: "shaker", tambourine: "shaker",
      guiroShort: "guiro", guiroLong: "guiro", conga: "drum", congaSlap: "drum", quinto: "drum", tumba: "drum", bongoHigh: "drum", bongoLow: "drum",
      cajonBass: "drum", cajonSlap: "drum", rim: "click", claves: "click", cowbell: "click", cowbellMuted: "click",
      // Folklore's bombo legüero (the skin, and the wooden rim), cuarteto's güira and timbaleta.
      bomboParche: "bombo", bomboAro: "click", guira: "guiro", timbaleta: "timbal",
      guiraLong: "guiro", guiraShort: "guiro", timbaletaLow: "timbal", timbalRim: "click",
    };
    const DRUM_PITCH = { conga: "D3", congaSlap: "F3", quinto: "G3", tumba: "A2", bongoHigh: "D4", bongoLow: "A3", cajonBass: "C2", cajonSlap: "G2", bomboParche: "D2", timbaleta: "E4", timbaletaLow: "B3" };
    const CLICK_PITCH = { rim: 1650, claves: 2500, cowbell: 800, cowbellMuted: 560, bomboAro: 1150, timbalRim: 2100 };

    return {
      kick(t, v, note) {
        if (mix.kick === "sample" && sampled("kick", t, v)) return;
        c.heard("perc", "kick", null, "drums");
        kick.triggerAttackRelease(note || "C1", "8n", later(kick, t), v);
      },
      // `lane`: the groove's lane the hit comes from (its pan and level), when it plays another hit's samples.
      hit(name, t, v, lane) {
        if (sampled(name, t, v)) return;
        if (name === "brush") return stand.brush().triggerAttackRelease(0.1, later(stand.brush(), t), v);
        if (name === "crackle") return stand.crackle().triggerAttackRelease(0.003, later(stand.crackle(), t), v);
        if (!samplers[name]) {
          const buffer = c.bank.hit(name);
          if (buffer) samplers[name] = track(new Tone.Sampler({ urls: { C4: buffer }, release: 0.4 })).connect(laneOut(name, lane));
        }
        c.heard("perc", c.instrumentOf(name), samplers[name] ? hitDb(name, lane) : null, "drums");
        if (samplers[name]) return samplers[name].triggerAttack("C4", t, v);
        const f = FALLBACK[name];
        if (!f) return;
        if (f === "drum" || f === "bombo" || f === "timbal") return stand[f]().triggerAttackRelease(DRUM_PITCH[name], "16n", later(stand[f](), t), v);
        if (f === "click") return stand.click().triggerAttackRelease(CLICK_PITCH[name], 0.03, later(stand.click(), t), v);
        if (f === "guiro") {
          const ticks = name === "guiroLong" ? 6 : name === "guira" ? 3 : 2;
          for (let i = 0; i < ticks; i++) stand.guiro().triggerAttackRelease(0.01, later(stand.guiro(), t + i * 0.018), v);
          return;
        }
        stand[f]().triggerAttackRelease(f === "crash" ? 0.5 : 0.05, later(stand[f](), t), v);
      },
    };
  }

  // ---- the room ------------------------------------------------------------------------------------------

  // The volumes an admin sets (#529, controller/settings.ts MIX_RANGES), and how long a change ramps.
  const MIX_RANGE = [-24, 6];
  const MIX_RAMP_SECONDS = 1;
  // The level (RMS dBFS of the music before the master) the radio steers toward: about -14 LUFS on air.
  const LOUDNESS_TARGET = -25;
  // A library track (#485) comes normalized to −16 LUFS (its gainDb); this brings it to the composed music's level at
  // the meter (LOUDNESS_TARGET), so switching kinds never jumps in level.
  const LIBRARY_TRIM_DB = LOUDNESS_TARGET + 16;
  const LIBRARY_CROSSFADE = 4;
  const SHEET_FADE_MAX = 8;

  // A small warm room as an impulse response, made here (no recording, nothing to license): early reflections
  // a little different left and right, then a dense tail that loses its highs as it decays.
  function roomImpulse(Tone, seconds) {
    const rate = Tone.getContext().sampleRate;
    const length = Math.floor(seconds * rate);
    const buffer = Tone.getContext().createBuffer(2, length, rate);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const REFLECTIONS = [[0.011, 0.5], [0.017, 0.42], [0.023, 0.36], [0.029, 0.3], [0.037, 0.26], [0.046, 0.21], [0.057, 0.17], [0.069, 0.13]];
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        // RT60 about 1.7 s for the body, the brightness gone in about 0.6 s.
        const n = rnd();
        low += (n - low) * (0.08 + 0.5 * Math.exp(-t / 0.18));
        const tail = t < 0.012 ? 0 : low * Math.exp((-6.9 * t) / 1.7) * Math.min(1, (t - 0.012) / 0.03);
        data[i] = tail * 0.5;
      }
      for (const [at, gain] of REFLECTIONS) {
        const i = Math.floor((at + ch * 0.0023 * (1 + at * 10)) * rate);
        if (i < length) data[i] += gain * (ch ? -1 : 1) * (0.8 + 0.2 * rnd());
      }
    }
    return new Tone.ToneAudioBuffer(buffer);
  }

  // ---- the sheet player -------------------------------------------------------------------------------------

  function barSeconds(bpm) {
    return (60 / bpm) * 4;
  }

  // Bar-by-bar plan of a sheet: section, chord, key shift and the surprise of each bar.
  function planOf(sheet) {
    const bars = [];
    let shift = 0;
    const surprises = new Map(sheet.surprises.map((s) => [s.bar, s.kind]));
    sheet.sections.forEach((section, index) => {
      for (let b = 0; b < section.bars; b++) {
        const n = bars.length;
        const kind = surprises.get(n);
        if (kind === "key_up") shift += 2;
        if (kind === "key_down") shift -= 2;
        const chord = FM.sheet.parseChord(section.chords[b % section.chords.length]);
        bars.push({ index, section, inSection: b, last: b === section.bars - 1, chord: { pc: mod(chord.pc + shift, 12), quality: chord.quality }, shift, surprise: kind || null });
      }
    });
    // Half and double time last a whole section.
    for (const bar of bars) {
      if (bar.surprise === "half_time" || bar.surprise === "double_time") for (const b of bars) if (b.index === bar.index) b.feel = bar.surprise;
    }
    const firstBody = bars.findIndex((b) => b.section.name !== "intro");
    const outro = bars.findIndex((b) => b.section.name === "outro");
    return { bars, loopFrom: Math.max(0, firstBody), loopTo: outro > firstBody ? outro : bars.length };
  }

  // The motif developed the way a section asks.
  function develop(motif, how, rnd) {
    const notes = motif.map((n) => ({ ...n }));
    const pitched = notes.filter((n) => n.degree !== null);
    if (how === "answer") {
      pitched.forEach((n, i) => (n.degree += i >= pitched.length / 2 ? -1 : 0));
      if (pitched.length) pitched[pitched.length - 1].degree = 0;
    } else if (how === "vary") pitched.forEach((n, i) => i % 2 && (n.degree += Math.round((rnd() * 2 - 1) * 2)));
    else if (how === "invert" && pitched.length) {
      const axis = pitched[0].degree;
      pitched.forEach((n) => (n.degree = axis - (n.degree - axis)));
    }
    let step = how === "rhythm_shift" ? 2 : 0;
    const total = motif.reduce((n, m) => n + m.len, 0) <= 16 ? 16 : 32;
    return { total, notes: notes.map((n) => ({ ...n, step: (step += n.len) - n.len })).filter((n) => n.step < total) };
  }

  // The next bar line as an explicit transport tick. Never "@1m": Tone 15 turns it into the next bar's
  // AudioContext time read as transport seconds at the current bpm, which after an hour at another tempo is a tick
  // minutes ahead of the transport (the night the music went quiet, #347).
  function nextBarTicks(Tone, transport) {
    const bar = transport.PPQ * 4;
    const ticks = transport.getTicksAtTime(Tone.now());
    return `${Math.ceil(ticks / bar - 1e-9) * bar}i`;
  }

  function sheetEngine(Tone, sheet, opts) {
    const { bus, reverbIn, delayIn, bank } = opts;
    const preset = FM.genres.get(sheet.genre, sheet.style);
    const fx = preset.fx;
    const rnd = seeded(opts.seed);
    const transport = Tone.getTransport();
    // The context the track was built on: its clock times the track's fades even after a rebuild made another one
    // current (the old room keeps playing until the new one comes in).
    const context = transport.context;
    const nodes = [];
    const track = (node) => (nodes.push(node), node);

    const fader = track(new Tone.Gain(0)).connect(bus);
    const tone = track(new Tone.Filter({ type: "lowpass", frequency: VIBES[opts.vibe].bright, rolloff: -12 })).connect(fader);
    const delay = track(new Tone.Gain(0)).connect(delayIn);
    const wet = track(new Tone.Gain(0)).connect(reverbIn); // the reverb sends, faded with the track
    // Each part's bus, as the genre's mix asks: EQ → compressor → pan → duck (under the kick) → level → the
    // vibe's tone filter, with its own reverb and delay sends.
    const mix = preset.mix;
    const sends = [];
    const ducks = [];
    const buses = {};
    for (const name of ["drums", "bass", "comp", "lead"]) {
      const m = mix.buses[name];
      // The drums arrive in stereo (each lane panned); the other parts are mono into an equal-power panner.
      const level = track(new Tone.Gain(Tone.dbToGain(BUS_LEVEL[name] + m.level + (name === "drums" ? 0 : PAN_LAW)))).connect(tone);
      const duck = track(new Tone.Gain(1)).connect(level);
      if (mix.sidechain && mix.sidechain.buses.includes(name)) ducks.push(duck);
      let head = track(new Tone.Panner(m.pan || 0)).connect(duck);
      if (m.comp) head = track(new Tone.Compressor({ threshold: m.comp[0], ratio: m.comp[1], attack: 0.008, release: 0.2 })).connect(head);
      if (name !== "bass") head = track(new Tone.Filter({ type: "peaking", frequency: 320, Q: 1, gain: -2.5 })).connect(head); // no mud in 200–500 Hz
      buses[name] = track(new Tone.EQ3({ low: m.eq[0], mid: m.eq[1], high: m.eq[2], lowFrequency: 220, highFrequency: 2800 })).connect(head);
      const reverbSend = track(new Tone.Gain(VIBES[opts.vibe].reverb * m.reverb)).connect(wet);
      level.connect(reverbSend);
      sends.push([reverbSend, m.reverb]);
      if (m.delay) level.connect(track(new Tone.Gain(m.delay)).connect(delay));
    }
    // A voice connects only to one of these buses, built above in a fixed order before any voice: any other name
    // is a bug, never an undefined node handed to the audio library (#366). The pad's pump is the mix's sidechain.
    const outFor = (name = "comp") => {
      if (!Object.hasOwn(buses, name)) throw new Error(`unknown bus "${name}"`);
      return buses[name];
    };
    // What sounded lately (activeVoices): each part's instrument, from its samples or its synth, and its level
    // after the mix (the voice's own, its bus's and the genre's bus level; null for a synth stand-in).
    const percussion = new Set((preset.instruments && preset.instruments.percussion) || []);
    const heardVoices = new Map();
    let step = 0;
    const busDb = (name) => BUS_LEVEL[name] + mix.buses[name].level + (name === "drums" ? 0 : PAN_LAW);
    const instrumentOf = (hit) => [...percussion].find((p) => PERCUSSION[p].includes(hit)) || hit;
    const heard = (part, instrument, db, busName) => {
      heardVoices.set(`${part}:${instrument}`, { part, instrument, source: db === null ? "synth" : "sample", gainDb: db === null ? null : db + busDb(busName || "comp"), step });
    };
    const cost = opts.cost || COST;
    const c = { Tone, track, bank, player: opts.player, outFor, heard, instrumentOf, cost };

    const make = synths(c);
    // Reggae extras: the organ bubble and a dub delay for the throws at phrase ends.
    let bubble = null;
    let dub = null;
    function dubThrow(notes, t, v) {
      if (!dub) {
        const out = track(new Tone.Filter({ type: "lowpass", frequency: 2200, Q: 0.5 })).connect(tone);
        const hp = track(new Tone.Filter({ type: "highpass", frequency: 500, Q: 0.5 })).connect(out);
        const echo = track(new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.55, wet: 1 })).connect(hp);
        dub = track(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.07, sustain: 0, release: 0.03 }, volume: -20 })).connect(echo);
      }
      dub.triggerAttackRelease(notes, 0.07, t, v);
    }
    const drums = kit(c, mix);
    const { comp: compName, lead: leadName, bass: bassName } = sheet.instruments;
    const compSynth = { rhodes: make.rhodes, piano: () => make.piano("comp"), vibes: () => make.vibes("comp"), marimba: () => make.marimba("comp"), harp: () => make.harp("comp"), kalimba: () => make.kalimba("comp"), nylon: make.nylon, stabs: make.stabs, keyStabs: make.keyStabs, keyboard: make.keyStabs, skank: make.skank, organ: make.organ, pad: make.pad, guitar: make.guitar, drive: make.drive }[compName];
    // The sampled guitar's chain, one per part, built with its sampler.
    const guitarChain = (part) => {
      let node = null;
      return () => node || (node = make.guitarChain(part, sheet.genre));
    };
    const comp = (bank.hasLayered(compName) ? layeredVoice : pitchedVoice)(c, compName, compSynth, { bus: "comp", part: "comp", chain: compName === "guitar" ? guitarChain("comp") : null });
    let accordion = null; // one a track: the lead and its second voice each play a part of it
    const leadSynth = { piano: () => make.piano("lead"), vibes: () => make.vibes("lead"), marimba: () => make.marimba("lead"), kalimba: () => make.kalimba("lead"), guitar: make.guitarLead, accordion: () => (accordion || (accordion = make.accordion())).part() }[leadName] || (() => make.lead(leadName));
    const leadChain = leadName === "guitar" ? guitarChain("lead") : null;
    const lead = pitchedVoice(c, leadName, leadSynth, { bus: "lead", part: "lead", release: 0.3, chain: leadChain });
    let harmony = null; // the second lead voice, built when the genre first asks for it
    const bassVoice = (bank.hasLayered(bassName) ? layeredVoice : pitchedVoice)(c, bassName, () => make.bass(bassName), { bus: "bass", part: "bass", release: 0.2 });

    const plan = planOf(sheet);
    // Which parts play in each kind of section (the preset's arrangement); a section it does not list plays all.
    const LAYERS = {};
    for (const a of preset.arrangement || []) if (!LAYERS[a.section]) LAYERS[a.section] = new Set(a.layers);
    const plays = (section, part) => !LAYERS[section.name] || LAYERS[section.name].has(part);
    const key = KEY_PC[sheet.key];
    const scale = FM.sheet.MODES[sheet.mode];
    const grooves = preset.grooves;
    const fills = fillsOf(preset);
    let fillLines = fills[0].lines;
    let V = VIBES[opts.vibe];
    let muted = new Set(preset.vibes[opts.vibe].mute);
    let voicing = null;
    let walk = null;
    let arp = 0;
    let developed = null;
    let developedFor = -1;
    let loops = 0;
    let lastSection = -1;

    function barAt(n) {
      if (n < plan.bars.length) return plan.bars[n];
      const span = Math.max(1, plan.loopTo - plan.loopFrom);
      loops = Math.floor((n - plan.bars.length) / span) + 1;
      return plan.bars[plan.loopFrom + ((n - plan.bars.length) % span)];
    }

    function bassRoot(chord) {
      let m = 36 + chord.pc;
      if (m > 43) m -= 12;
      return m;
    }

    // A power chord (root, fifth, octave) for the overdriven guitar.
    function power(chord) {
      const r = bassRoot(chord) + 12;
      return [r, r + 7, r + 12];
    }

    // The note a diatonic third (3 or 4 semitones) or sixth (8 or 9) under `midi`: the one in the key, else
    // the one in the bar's chord, else the minor one.
    function under(midi, interval, bar) {
      const options = interval === "sixth" ? [8, 9] : [3, 4];
      const tones = QUALITIES[bar.chord.quality].map((i) => (bar.chord.pc + i) % 12);
      const pick = options.find((d) => scale.includes(mod(midi - d - key - bar.shift, 12))) ?? options.find((d) => tones.includes(mod(midi - d, 12))) ?? options[0];
      return midi - pick;
    }

    function degreeToMidi(degree, shift) {
      const base = LEAD_OCTAVE[leadName] || 67;
      return base + key + shift + scale[mod(degree, 7)] + 12 * Math.floor(degree / 7);
    }

    const late = opts.late;
    const id = transport.scheduleRepeat((time) => {
      // A track left on a context a rebuild replaced plays out its last bars: a voice it would build now belongs to
      // the new context and cannot connect to its own nodes, so that note is dropped, never the step loop.
      if (Tone.getContext() === context) return stepAt(time);
      try {
        stepAt(time);
      } catch {
        // the note of a voice that could not be built on the old context
      }
    }, "16n", nextBarTicks(Tone, transport));

    function stepAt(time) {
      // A step whose time has already passed on the audio clock is a late note (scene/music-timing.js).
      if (late && Tone.getContext() === context) late.noteAt(time, context.immediate());
      const s = step % 16;
      const n = Math.floor(step / 16);
      step++;
      const bar = barAt(n);
      const section = bar.section;
      const next = barAt(n + 1);
      const groove = grooves[section.groove % grooves.length];
      const bassLine = phraseLine(groove, "bass", bar.inSection);
      const compLine = phraseLine(groove, "comp", bar.inSection);
      const swing = groove.swing || preset.swing;
      const energy = clamp(section.energy * (0.75 + 0.25 * V.energy), 0, 1);
      const six = transport.toSeconds("16n");
      const beat = six * 4;
      const human = (swing.humanize ?? 0.007) * rnd();
      const t = time + swingOf(swing, s) * six + human;
      // Parts the genre keeps straight (reggae's skank and bubble) skip the swing.
      const straight = (part) => (swing.straight && swing.straight.includes(part) ? time + human : t);
      const vel = (v) => clamp(v * (0.55 + 0.45 * energy) * (0.88 + rnd() * 0.24), 0.05, 1);

      if (s === 0) {
        voicing = voice(bar.chord.pc, bar.chord.quality, voicing, ...(COMP_RANGE[compName] || [55, 74]));
        if (bar.index !== lastSection) {
          lastSection = bar.index;
          // At the callback's own time, as an approach: no ramp from "now" that could cross another one.
          tone.frequency.setTargetAtTime(V.bright * (0.55 + 0.45 * energy), time, beat * 0.7);
        }
      }
      const stop = bar.surprise === "stop_time";
      const breakBar = bar.surprise === "drum_break";

      // Drums: the groove, its feel, the fill at the end of the section, a crash into a new one.
      const drumsIn = plays(section, "perc");
      const fill = section.fill && bar.last && s >= 8;
      if (fill && s === 8) fillLines = fills[Math.floor(rnd() * fills.length)].lines; // one of the genre's fills
      const g = bar.feel === "half_time" ? (n % 2) * 8 + Math.floor(s / 2) : bar.feel === "double_time" ? (s * 2) % 16 : s;
      const onGrid = bar.feel !== "half_time" || s % 2 === 0;
      if (drumsIn && s === 0 && bar.inSection === 0 && n > 0 && energy > 0.5 && rnd() < 0.8) drums.hit("crash", t, vel(0.7));
      if (stop) {
        if (s === 0) {
          drums.kick(t, vel(1));
          drums.hit("crash", t, vel(0.8));
        }
      } else if (onGrid && (drumsIn || fill)) {
        const lines = fill ? { ...groove.percussion, ...fillLines } : groove.percussion;
        for (const [voiceName, line] of Object.entries(lines)) {
          if (muted.has(voiceName) && !(fill && voiceName in fillLines)) continue; // the vibe leaves it out
          const mark = at(line, voiceName === "rim" && line.length === 32 ? (n % 2) * 16 + g : g);
          if (mark === "-") continue;
          if (mark === "." && energy < 0.4) continue;
          const v = vel(ACCENT[mark]);
          if (voiceName === "kick") {
            if (energy < 0.3 && !fill) continue;
            drums.kick(t, v, preset.kick);
            // The sidechain: what the mix ducks dips on every kick and comes back within the beat.
            for (const duck of ducks) {
              duck.gain.setValueAtTime(1 - mix.sidechain.depth, t);
              duck.gain.linearRampToValueAtTime(1, t + beat * 0.75);
            }
          } else drums.hit(hitFor(voiceName, mark, percussion, fill, g), t, v, voiceName);
        }
        if (fx.crackle && rnd() < fx.crackle) drums.hit("crackle", t + rnd() * six * 0.5, 0.2 + rnd() * 0.5);
        // Now and then a hi-hat triplet on beat 4 (reggae).
        if (fx.hatTriplets && s === 12 && rnd() < fx.hatTriplets * energy) for (let k = 0; k < 3; k++) drums.hit("hat", time + (k * beat) / 3 + 0.001, vel(0.45));
      }
      if (breakBar) return;

      // Bass.
      const root = bassRoot(bar.chord);
      if (plays(section, "bass") && energy >= 0.25 && (!stop || s === 0)) {
        if (groove.bass === "walk" && s % 4 === 0) {
          const b = s / 4;
          const third = QUALITIES[bar.chord.quality].includes(3) ? 3 : 4;
          let target = b === 0 ? root : b === 1 ? root + [third, 7, 12][Math.floor(rnd() * 3)] : b === 2 ? root + [7, 10, third + 12][Math.floor(rnd() * 3)] : bassRoot(next.chord) + [-1, 1, -5][Math.floor(rnd() * 3)];
          if (walk !== null) while (Math.abs(target - walk) > 7) target += target > walk ? -12 : 12;
          walk = clamp(target, 28, 52);
          bassVoice.play(walk, six * 3.6, t, vel(0.8));
        } else if (groove.bass !== "walk") {
          const mark = at(bassLine, s);
          if (mark !== "-" && mark !== "~") {
            let len = 1;
            while (len < 16 - s && at(bassLine, s + len) === "~") len++;
            const tones = QUALITIES[bar.chord.quality];
            const third = tones.includes(3) ? 3 : 4;
            const seventh = tones.includes(10) ? 10 : 11;
            const nextRoot = bassRoot(next.chord);
            // A diatonic approach: the scale tone just below the next root (else a whole step under it).
            const below = [1, 2].find((d) => scale.includes(mod(nextRoot - d - key - bar.shift, 12))) || 2;
            const interval = { R: 0, 2: 2, 3: third, 4: 5, 5: 7, 6: 9, 7: seventh, 8: 12, a: nextRoot - 1 - root, d: nextRoot - below - root, N: nextRoot - root }[mark] || 0;
            bassVoice.play(root + interval, six * len * 0.95, straight("bass"), vel(0.85));
          }
        }
      }

      // Comping: hits from the groove; electronic plays an arpeggio over the pad.
      const compMark = at(compLine, compLine.length === 32 ? (n % 2) * 16 + s : s);
      const compIn = plays(section, "comp");
      if (compIn && compMark !== "-" && compMark !== "~" && (!stop || s === 0)) {
        let len = 1;
        while (len < 16 - s && at(compLine, s + len) === "~") len++;
        const tc = straight("comp");
        if (compMark === "b") comp.play([bassRoot(bar.chord) + 12], six * Math.max(1, len) * 0.9, tc, vel(0.5)); // the thumb: the low note alone
        else if (compMark === "m") comp.play(compName === "drive" ? power(bar.chord) : voicing.slice(-3), 0.03, tc, vel(0.3)); // a muted chop
        else {
          const notes = compName === "drive" ? power(bar.chord) : compName === "skank" || compName === "stabs" || compName === "keyStabs" || compName === "keyboard" ? voicing.slice(-3) : voicing;
          comp.play(notes, compMark === "X" ? six * Math.max(len, 8) : six * Math.max(1, len) * 0.9, tc, vel(compName === "pad" ? 0.45 : 0.55));
        }
      }
      // The organ bubble (reggae): short double chops under the skank.
      if (compIn && groove.bubble && energy >= 0.45 && at(groove.bubble, s) === "x" && (!stop || s === 0)) {
        if (!bubble) bubble = make.bubble();
        bubble.triggerAttackRelease(voice(bar.chord.pc, bar.chord.quality, null, 55, 70).map(mtof), six * 0.6, straight("bubble"), vel(0.4));
      }
      // Dub throws: the last skank of a phrase goes into a long delay.
      if (fx.dubThrows && bar.last && s === 12 && rnd() < (groove.dub ? 0.9 : fx.dubThrows)) dubThrow(voicing.slice(-3).map(mtof), straight("comp"), vel(0.5));
      if (groove.arp && energy >= 0.45 && s % groove.arp === 0 && section.melody !== "solo") {
        const up = Math.floor(arp / voicing.length) % 2 === 0;
        const note = voicing[up ? arp % voicing.length : voicing.length - 1 - (arp % voicing.length)] + 12;
        arp++;
        lead.play(note, six * 0.9, t, vel(0.35));
      }

      // Melody: the motif and its development, or a solo over the chords.
      if (section.melody === "rest" || stop || !plays(section, "lead")) return;
      if (section.melody === "solo") {
        if (s % 2 === 0 && rnd() < 0.45 + energy * 0.4) {
          const tones = QUALITIES[bar.chord.quality].map((i) => (bar.chord.pc + i) % 12);
          const base = (LEAD_OCTAVE[leadName] || 67) + 2;
          const choices = [];
          for (let m = base - 7; m <= base + 9; m++) if (tones.includes(m % 12) || scale.includes(mod(m - key - bar.shift, 12))) choices.push(m);
          const pick = choices[Math.floor(rnd() * choices.length)];
          lead.play(pick, six * (rnd() < 0.3 ? 4 : 2) * 0.9, t, vel(0.6));
        }
        return;
      }
      if (groove.arp && fx.arpOwnsMelody && section.melody === "motif" && section.name !== "break" && energy > 0.7) return;
      if (developedFor !== bar.index * 100 + (loops % 2)) {
        const how = loops % 2 && section.melody === "motif" ? "vary" : section.melody.startsWith("sequence") ? "motif" : section.melody;
        developed = develop(sheet.motif, how, rnd);
        developedFor = bar.index * 100 + (loops % 2);
      }
      const pos = bar.inSection * 16 + s;
      const rep = Math.floor(pos / developed.total);
      const note = developed.notes.find((m) => m.step === pos % developed.total);
      if (!note || note.degree === null) return;
      if (preset.melody.sparse && rnd() < preset.melody.sparse) return; // space is part of the style (reggae's melodica)
      const seq = section.melody === "sequence_up" ? rep % 4 : section.melody === "sequence_down" ? -(rep % 4) : 0;
      let midi = degreeToMidi(note.degree + seq, bar.shift);
      if (s % 8 === 0) {
        const tones = QUALITIES[bar.chord.quality].map((i) => (bar.chord.pc + i) % 12);
        const near = [0, -1, 1, -2, 2].find((d) => tones.includes(mod(midi + d, 12)));
        if (near !== undefined) midi += near;
      }
      lead.play(midi, six * note.len * 0.92, t, vel(0.62));
      // The second voice (the accordion's terceras paralelas): the same note a diatonic third or sixth under, softer.
      const second = preset.melody.secondVoice;
      if (second && rnd() < second.prob) {
        if (!harmony) harmony = pitchedVoice(c, leadName, leadSynth, { bus: "lead", part: "lead", release: 0.3, chain: leadChain });
        harmony.play(under(midi, second.interval, bar), six * note.len * 0.92, t, vel(0.62) * 0.6);
      }
    }

    let fading = false;
    let disposed = false;
    return {
      sheet,
      // The voices that sounded in the last `bars` bars (4 by default): { part, instrument, source, gainDb }.
      activeVoices(bars = 4) {
        return [...heardVoices.values()].filter((v) => v.step >= step - bars * 16).map(({ step: _, ...v }) => v);
      },
      setVibe(next, time) {
        V = VIBES[next];
        muted = new Set(preset.vibes[next].mute);
        const seconds = barSeconds(transport.bpm.value);
        tone.frequency.setTargetAtTime(V.bright, time, seconds / 3);
        for (const [g, amount] of sends) g.gain.setTargetAtTime(V.reverb * amount, time, seconds / 3);
      },
      // Returns when it starts coming in (its context's time), for the track it replaces to hold until then.
      fadeIn(seconds, onStart) {
        // From the next bar line, scheduled on the audio clock itself: no transport callback has to arrive for the
        // track to come in (one that never did was silence). Within a bar and a half, whatever the tempo does.
        const now = context.now();
        let at = transport.nextSubdivision("1m");
        if (!(at > now) || at - now > barSeconds(transport.bpm.value) * 1.5) at = now + 0.05;
        fader.gain.linearRampTo(1, seconds, at);
        delay.gain.linearRampTo(1, seconds, at);
        wet.gain.linearRampTo(1, seconds, at);
        // A timer, not Tone.Draw: Draw rides requestAnimationFrame, which a hidden or scrolled-away iframe
        // pauses, and drops late callbacks, so the "it started" line would never come.
        if (onStart) setTimeout(() => fading || onStart(), (at - now) * 1000);
        return at;
      },
      // Out over `seconds`, from `from` (its context's time; now when it is past or not given), holding its level
      // until then (#462: the leaving track keeps playing until the arriving one's first bar), then disposed.
      fadeOutAndDispose(seconds, from) {
        fading = true;
        const now = context.now();
        const start = Number.isFinite(from) && from > now ? from : now;
        for (const g of [fader.gain, delay.gain, wet.gain]) {
          g.cancelAndHoldAtTime(now);
          g.linearRampTo(0, seconds, start);
        }
        setTimeout(dispose, (start - now + seconds + 4) * 1000);
        return start - now + seconds;
      },
      dispose,
    };
    // Its step loop and every node, once (a fade's timer and an engine restart may both ask).
    function dispose() {
      if (disposed) return;
      disposed = true;
      fading = true;
      transport.clear(id);
      for (const node of nodes) node.dispose();
    }
  }

  // The radio's room on the context current now (the live one, or an OfflineAudioContext for scene/render-cost.js):
  // the master and its tone shaping, the reverb, the delay and the sea. The track engines connect to `bus`,
  // `reverbIn` and `delay`; `dispose()` frees every node.
  function buildGraph(Tone, cost = COST) {
    const nodes = [];
    const n = (node) => (nodes.push(node), node);
    // The radio master: a soft clipper keeps every peak under -1 dBFS after the limiter.
    const ceiling = n(new Tone.WaveShaper((x) => 0.89 * Math.tanh(x / 0.89), cost.shaperPoints)).toDestination();
    const limiter = n(new Tone.Limiter(-2)).connect(ceiling);
    const master = n(new Tone.Gain(2)).connect(limiter); // about +6 dB, the limiter catches the peaks
    // The music's volume (#529, settings.json's mix.musicDb, −24 to +6 dB): a trim after the tone shaping and before
    // the master, so the shelf, the low-pass and the loudness steering are untouched and the limiter still holds.
    // Library tracks reach the master through it too; the meter hears the music before it.
    const trim = n(new Tone.Gain(1)).connect(master);
    // Tone shaping on the music: nothing bright can pierce (a radio for hours, often on headphones).
    const air = n(new Tone.Filter({ type: "lowpass", frequency: 10000, rolloff: -24 })).connect(trim);
    const soften = n(new Tone.Filter({ type: "highshelf", frequency: 4500, gain: -6 })).connect(air);
    // Warmth: a touch of body under 110 Hz and a little tape-like saturation in parallel.
    const warm = n(new Tone.Filter({ type: "lowshelf", frequency: 110, gain: 1.5 })).connect(soften);
    const tape = n(new Tone.WaveShaper((x) => Math.tanh(1.6 * x) / Math.tanh(1.6), cost.shaperPoints));
    tape.connect(n(new Tone.Gain(0.18)).connect(warm));
    // The music's level, steered slowly toward a steady loudness (about -14 LUFS on air): quiet genres come
    // up, loud ones down, like a radio's processor. The sea keeps its own level.
    const autoGain = n(new Tone.Gain(1)).connect(warm);
    autoGain.connect(tape);
    const level = n(new Tone.Gain(0.68)).connect(autoGain);
    const meter = n(new Tone.Meter({ smoothing: 0.8 }));
    level.connect(meter);
    const glue = n(new Tone.Compressor({ threshold: -20, ratio: 2, attack: 0.03, release: 0.3, knee: 12 })).connect(level);
    const bus = n(new Tone.Gain(1)).connect(glue);
    // One room for the whole band: every part sends to the same space, each at its own amount (the mix).
    const reverb = n(new Tone.Convolver(roomImpulse(Tone, cost.roomSeconds))).connect(n(new Tone.Filter(180, "highpass")).connect(n(new Tone.Filter(6500, "lowpass")).connect(glue)));
    const reverbIn = n(new Tone.Gain(1)).connect(reverb);
    const delay = n(new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.32, wet: 1 })).connect(reverbIn);
    const delayOut = n(new Tone.Filter(350, "highpass")).connect(bus);
    delay.connect(delayOut);

    // Sea: a low rumble that swells with each breaker, and a hiss for the foam.
    const seaGain = n(new Tone.Gain(0)).connect(master);
    const seaFilter = n(new Tone.Filter(300, "lowpass")).connect(seaGain);
    n(new Tone.Noise("brown")).connect(seaFilter).start();
    const foamGain = n(new Tone.Gain(0)).connect(master);
    const foamFilter = n(new Tone.Filter(1800, "bandpass")).connect(foamGain);
    n(new Tone.Noise("pink")).connect(foamFilter).start();
    return {
      bus, reverbIn, delay, seaGain, seaFilter, foamGain, meter, autoGain, soften, air, trim, master,
      dispose() {
        for (const node of nodes.splice(0)) node.dispose();
      },
    };
  }

  // A new audio context for the music, made current (scene/music-timing.js CONTEXT_OPTIONS): the browser's own,
  // at `sampleRate` (the Audio quality setting's; Tone.Context does not pass one on), wrapped by Tone. Tone's previous context is
  // disposed and its audio closed, so the page runs one audio context, not two audio threads and two tickers; with
  // `keepOld` (a rebuild, #462) the previous one keeps playing, and whoever asked closes it once the new one sounds.
  function newContext(Tone, rate, keepOld = false) {
    const timing = FM.musicTiming;
    if (!timing || typeof Tone.setContext !== "function" || typeof Tone.Context !== "function") return null;
    const { latencyHint, lookAhead } = timing.CONTEXT_OPTIONS;
    const sampleRate = rate || timing.CONTEXT_OPTIONS.sampleRate;
    const Native = root.AudioContext || root.webkitAudioContext;
    let native = null;
    if (typeof Native === "function") {
      try {
        native = new Native({ latencyHint, sampleRate });
      } catch {
        native = null; // a browser that refuses the rate: Tone's own context, at the device's
      }
    }
    const context = native ? new Tone.Context({ context: native, latencyHint, lookAhead }) : new Tone.Context({ ...timing.CONTEXT_OPTIONS, sampleRate });
    context.lookAhead = lookAhead;
    Tone.setContext(context, !keepOld);
    return context;
  }

  // `options.samples`: where scene/samples/ is served ("samples/" next to the scene; the control page's Listening
  // room loads it from elsewhere).
  function create(options) {
    const samplesUrl = (options && options.samples) || "samples/";
    let graph = null;
    let music = { genre: "bossa", vibe: "chill", bpm: 84 };
    let engine = null;
    const retiring = new Set(); // tracks fading out, until they are disposed
    let pending = null;
    let pendingStart = null;
    // The library's voice (#485): a recorded track playing from an <audio> element, or null.
    let lib = null;
    let pendingLib = null;
    let seed = 1;
    // The late notes of every track, over the last minute (null without scene/music-timing.js).
    const late = FM.musicTiming ? FM.musicTiming.lateCounter() : null;

    // Whether the context keeps up (scene/music-timing.js behindMeter), sampled by the watchdog (null without it).
    const lag = FM.musicTiming && FM.musicTiming.behindMeter ? FM.musicTiming.behindMeter() : null;
    let bank = null;
    // The Audio quality setting (scene/music-timing.js, #428): the context's rate and the graph's costs. The
    // controller sends it (`audio`); until then, and without scene/music-timing.js, the defaults.
    let quality = FM.musicTiming ? FM.musicTiming.quality(options && options.quality) : null;
    const cost = () => (quality ? FM.musicTiming.graphCost(quality) : COST);
    // The music's volume in dB (#529, the controller's `mix`): kept across rebuilds, ramped over MIX_RAMP_SECONDS.
    let musicDb = 0;

    // The music's own audio context, the room on it and the transport at the audience's tempo. The sample bank is
    // made once: its decoded buffers belong to no context, so a rebuilt one plays them as they are.
    function setup(keepOld = false) {
      const Tone = root.Tone;
      // Room for the music (scene/music-timing.js, #370): a context made for playback that schedules each note
      // well ahead, set before any node is made (every node belongs to the context current when it is made).
      newContext(Tone, quality && quality.sampleRate, keepOld);
      const room = buildGraph(Tone, cost());
      if (!bank) {
        bank = FM.instruments.create(Tone, samplesUrl);
        bank.load();
      }
      const transport = Tone.getTransport();
      transport.bpm.value = music.bpm;
      transport.start();
      room.trim.gain.value = Tone.dbToGain(musicDb);
      graph = { ...room, Tone, transport, bank, player: FM.multisample.create(Tone) };
      if (lag) lag.reset();
      // The late notes were timed on the old context's clock; the new one starts near 0.
      if (late && late.reset) late.reset();
    }

    function build() {
      setup();
      // The loudness steering: every half second, a small step toward the target, within -8…+3 dB (it brings
      // loud genres down more than it pushes quiet ones up: a pause must never be pumped up). It follows the room
      // a rebuild makes.
      let gainDb = 0;
      setInterval(() => {
        if (!graph) return;
        const db = graph.meter.getValue();
        if (!(db > -50)) return; // silence or a pause: hold
        gainDb = Math.max(-8, Math.min(3, gainDb + (LOUDNESS_TARGET - (db + gainDb)) * 0.03));
        graph.autoGain.gain.setTargetAtTime(graph.Tone.dbToGain(gainDb), graph.Tone.now(), 1.5);
      }, 500);
      if (pendingLib) {
        const p = pendingLib;
        pendingLib = null;
        playLibrary({ ...p.msg, crossfadeSeconds: 0 }, p.onStart, p.onEnd);
      } else if (pending) play(pending, 1, pendingStart);
    }

    // ---- the library's voice (#485) ------------------------------------------------------------------------
    // A recorded track: an <audio> element (its URL from the controller, by the track's id) → a gain at the track's
    // gainDb (its loudness to −16 LUFS, measured on import) → the master, after the music bus, so the tone shaping
    // made for the synthesized music never touches it; and into the meter, so level(), the watchdogs and music_state
    // hear it like the composed music. It fades in over crossfadeSeconds, and whatever played fades out meanwhile.
    function libraryVoice(msg, fade, onStart, onEnd) {
      const { Tone } = graph;
      const el = new root.Audio(msg.url);
      el.crossOrigin = "anonymous";
      el.preload = "auto";
      const context = Tone.getContext();
      const raw = context.rawContext || context;
      const source = raw.createMediaElementSource(el);
      const gain = new Tone.Gain(0);
      source.connect(gain.input);
      gain.connect(graph.trim); // the music's volume, then the master: no tone shaping
      gain.connect(graph.meter);
      gain.gain.linearRampTo(Tone.dbToGain(msg.gainDb + LIBRARY_TRIM_DB), Math.max(0.05, fade), Tone.now());
      const voice = { msg, el, source, gain, onStart, onEnd, done: false };
      const end = (why) => {
        if (voice.done || lib !== voice) return;
        voice.done = true;
        if (onEnd) onEnd(why);
      };
      el.addEventListener("ended", () => end("ended"));
      el.addEventListener("error", () => end("error"));
      Promise.resolve(el.play())
        .then(() => lib === voice && onStart && onStart())
        .catch(() => end("error"));
      return voice;
    }
    // `from`: when the fade starts, in seconds from now (now by default).
    function fadeOutVoice(voice, seconds, from = 0) {
      if (!voice) return;
      voice.done = true;
      try {
        // On its own context's clock: after a rebuild it is not the current one.
        voice.gain.gain.linearRampTo(0, Math.max(0.05, seconds), voice.gain.context.now() + from);
      } catch {
        // a node of a context that already broke
      }
      setTimeout(() => disposeVoice(voice), (from + Math.max(0.05, seconds) + 0.5) * 1000);
    }
    function disposeVoice(voice) {
      voice.done = true;
      try {
        voice.el.pause();
        voice.el.removeAttribute("src");
        voice.source.disconnect();
        voice.gain.dispose();
      } catch {
        // already gone with its context
      }
    }
    function playLibrary(msg, onStart, onEnd) {
      if (!graph) {
        pendingLib = { msg, onStart, onEnd };
        pending = null;
        return;
      }
      const fade = Number.isFinite(msg.crossfadeSeconds) ? msg.crossfadeSeconds : LIBRARY_CROSSFADE;
      if (lib) fadeOutVoice(lib, fade);
      if (engine) {
        const old = engine;
        engine = null;
        retiring.add(old);
        old.fadeOutAndDispose(Math.max(0.05, fade));
        setTimeout(() => retiring.delete(old), (fade + 5) * 1000);
      }
      pending = null;
      lib = libraryVoice(msg, fade, onStart, onEnd);
    }

    // Every track's step loop and nodes, at once.
    function disposeTracks() {
      if (lib) disposeVoice(lib);
      for (const e of [engine, ...retiring]) if (e) e.dispose();
      retiring.clear();
      engine = null;
      clearTimeout(rampLater);
      rampEnds = 0;
    }

    // The room a rebuild replaced (#462): its context, its graph, its tracks and its library voice, playing until
    // the new room comes in, then faded out and closed. One at a time: a rebuild during a handover closes the last.
    let handover = null;
    const HANDOVER_CHECK = 0.25;
    const HANDOVER_LATE_MAX = 3;
    function closeRoom(room) {
      if (!room) return;
      if (handover === room) handover = null;
      clearTimeout(room.timer);
      if (room.lib) disposeVoice(room.lib);
      for (const e of room.engines) e.dispose();
      try {
        room.graph.dispose();
      } catch {
        // a node of a context that already broke: it goes with the context
      }
      try {
        room.context.dispose(); // its audio closed: the page is back to one audio thread
      } catch {
        // already closed
      }
    }
    // The old room keeps playing for `after` seconds (until the new one's first bar), then fades out over `fade`.
    // The fade runs on the old context's clock, which may lag real time (what the watchdogs rebuild for): the room is
    // closed once that clock is past it, and at most HANDOVER_LATE_MAX seconds late, so a stopped one never holds it.
    function handOver(room, after, fade) {
      const faded = room.context.now() + after + fade;
      for (const e of room.engines) e.fadeOutAndDispose(fade, room.context.now() + after);
      if (room.lib) fadeOutVoice(room.lib, fade, after);
      let waited = 0;
      const close = () => {
        if (room.context.now() >= faded || waited >= HANDOVER_LATE_MAX) return closeRoom(room);
        waited += HANDOVER_CHECK;
        room.timer = setTimeout(close, HANDOVER_CHECK * 1000);
      };
      room.timer = setTimeout(close, (after + fade + 0.5) * 1000);
    }

    // The watchdogs' first step (#428, scene/director.js and the controller's music_rebuild), and a new Audio
    // quality: the room built again on a new context at the scene's rate and `sheet` played from the first bar,
    // while the old room keeps playing (#462); once the new one comes in, the old one fades out over that bar, and
    // its tracks, its nodes and its audio context are closed. A context whose audio thread fell behind, or stopped
    // reaching the air while it said "running", is gone with it; the browser keeps running.
    async function rebuild(sheet, onStart) {
      if (!graph) return false;
      closeRoom(handover);
      const replay = lib; // a library track replays from its start on the new context
      const room = { graph, context: graph.Tone.getContext(), engines: [engine, ...retiring].filter(Boolean), lib, timer: null };
      engine = null;
      retiring.clear();
      lib = null;
      clearTimeout(rampLater);
      rampEnds = 0;
      graph = null;
      setup(true);
      handover = room;
      const { Tone, transport } = graph;
      await Promise.race([Promise.resolve(Tone.start()).catch(() => {}), new Promise((r) => setTimeout(r, 500))]);
      if (handover !== room) return true; // another rebuild came meanwhile: it closed this one's old room
      if (replay) {
        lib = libraryVoice({ ...replay.msg }, 0.05, replay.onStart, replay.onEnd);
        handOver(room, 0, 0.5);
        return true;
      }
      if (!sheet) {
        closeRoom(room); // nothing played yet: the room alone, for the next sheet
        return true;
      }
      tempo = FM.genres.clampBpm(sheet.genre, music.bpm + (sheet.tempo_nudge || 0), sheet.style, music.vibe);
      transport.bpm.value = tempo;
      const arrives = play(sheet, 1, onStart);
      handOver(room, Math.max(0, arrives - Tone.now()), barSeconds(tempo));
      return true;
    }

    // A new Audio quality (the controller's `audio`): kept, and when the room is built, the music is rebuilt on a new
    // context with it, the current sheet (if any) from its first bar. Resolves whether it rebuilt.
    async function setQuality(raw) {
      if (!FM.musicTiming) return false;
      const next = FM.musicTiming.quality(raw);
      if (JSON.stringify(next) === JSON.stringify(quality)) return false;
      quality = next;
      if (!graph) return false;
      return rebuild(engine ? engine.sheet : null);
    }

    // Returns when the new track comes in (the context's time), or null while the room is not built.
    function play(sheet, bars, onStart) {
      if (!graph) {
        pending = sheet;
        pendingStart = onStart;
        pendingLib = null;
        return null;
      }
      if (lib) {
        // A sheet after a library track comes from a change of the music's source or a library that cannot play
        // (#569): the recorded voice gives way within SHEET_FADE_MAX seconds, whatever its crossfade.
        fadeOutVoice(lib, Math.min(SHEET_FADE_MAX, Number.isFinite(lib.msg.crossfadeSeconds) ? lib.msg.crossfadeSeconds : LIBRARY_CROSSFADE));
        lib = null;
      }
      const old = engine;
      const seconds = bars * barSeconds(music.bpm);
      engine = sheetEngine(graph.Tone, sheet, { bus: graph.bus, reverbIn: graph.reverbIn, delayIn: graph.delay, bank: graph.bank, player: graph.player, vibe: music.vibe, seed: ++seed, late, cost: cost() });
      const arrives = engine.fadeIn(seconds, onStart);
      // The leaving track keeps its level until the arriving one's first bar and fades out over it (#462): the bus
      // is never left to a track that has not come in yet.
      if (old) {
        retiring.add(old);
        const gone = old.fadeOutAndDispose(barSeconds(music.bpm), arrives);
        setTimeout(() => retiring.delete(old), (gone + 5) * 1000);
      }
      rampTempo();
      return arrives;
    }

    // The watchdog's second step (scene/director.js): the context resumed if the browser suspended it, the
    // transport stopped, cleared, back at bar 0 at the sheet's tempo and started again, every track disposed, and
    // `sheet` played from the first bar. Whatever broke the transport's timeline is gone with it.
    async function restart(sheet, onStart) {
      if (!graph) return false;
      const { Tone, transport } = graph;
      const context = Tone.getContext();
      if (context.state !== "running" && typeof context.resume === "function") {
        await Promise.race([context.resume(), new Promise((r) => setTimeout(r, 500))]).catch(() => {});
      }
      transport.stop();
      transport.cancel(0);
      transport.position = 0;
      disposeTracks();
      tempo = FM.genres.clampBpm(sheet.genre, music.bpm + (sheet.tempo_nudge || 0), sheet.style, music.vibe);
      transport.bpm.cancelScheduledValues(0);
      transport.bpm.value = tempo;
      transport.start();
      play(sheet, 1, onStart);
      return true;
    }

    // The sheet may nudge the tempo a little around the audience's bpm. One ramp at a time: a change during a ramp
    // waits for it to end. A new track's loop starts at an explicit tick (nextBarTicks), so a ramp never moves it.
    let tempo = music.bpm;
    let rampEnds = 0;
    let rampLater = null;
    const RAMP_SECONDS = 4;
    function rampTempo() {
      if (!graph || !engine) return;
      // Each genre has its tempo range (reggae 64–80, house up to 110): the audience's bpm moves inside it.
      const target = FM.genres.clampBpm(engine.sheet.genre, music.bpm + (engine.sheet.tempo_nudge || 0), engine.sheet.style, music.vibe);
      if (target === tempo) return;
      const now = graph.Tone.now();
      if (now < rampEnds) {
        clearTimeout(rampLater);
        rampLater = setTimeout(rampTempo, (rampEnds - now) * 1000 + 20);
        return;
      }
      tempo = target;
      rampEnds = now + RAMP_SECONDS;
      graph.transport.bpm.rampTo(target, RAMP_SECONDS, now);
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
      // How loud the music is right now (dBFS, the sea apart), for the watchdog: during a rebuild's handover, the
      // louder of the old room still playing and the new one coming in.
      level() {
        const now = graph ? graph.meter.getValue() : -Infinity;
        return handover ? Math.max(now, handover.graph.meter.getValue()) : now;
      },
      // Late notes in the last minute, for the scene's music report (0 before the music starts).
      lateNotes: () => (graph && late ? late.perMinute(graph.Tone.immediate()) : 0),
      // A new track: crossfades on the next bar into the sheet; onStart runs when it really starts.
      playSheet(sheet, onStart) {
        play(sheet, 2, onStart);
      },
      current: () => (lib ? { kind: "library", id: lib.msg.id, title: lib.msg.title } : engine ? engine.sheet : pendingLib ? { kind: "library", id: pendingLib.msg.id, title: pendingLib.msg.title } : pending),
      // A recorded track of the library (#485): { id, title, gainDb, crossfadeSeconds, url }; onStart when it sounds,
      // onEnd("ended" | "error") when it ends or cannot play.
      playLibrary,
      // What the current track sounded with lately (scene/music.js sheetEngine activeVoices).
      activeVoices: (bars) => (engine ? engine.activeVoices(bars) : []),
      restart,
      rebuild,
      // Whether the room is built: before it is, a new quality only waits for it and nothing is rebuilt.
      built: () => graph !== null,
      setQuality,
      // The Audio quality the music runs with (null without scene/music-timing.js).
      quality: () => (quality ? { ...quality } : null),
      // Whether the audio context keeps up: { behind, ratio } (scene/music-timing.js behindMeter), sampled now.
      behind() {
        if (!graph || !lag) return { behind: false, ratio: null };
        const context = graph.Tone.getContext();
        return lag.sample({ contextTime: context.currentTime, now: performance.now(), running: context.state === "running", late: late ? late.perMinute(graph.Tone.immediate()) : 0 });
      },
      // "started", "stopped" or "paused", for the scene's music report.
      transportState: () => (graph ? graph.transport.state : "stopped"),
      // The audience's music: bpm and vibe apply inside the current track; a genre change needs a new sheet.
      set(next) {
        const previous = music;
        music = { ...next };
        if (!graph) return;
        if (next.bpm !== previous.bpm) rampTempo();
        if (engine && next.vibe !== previous.vibe) graph.transport.scheduleOnce((time) => engine.setVibe(next.vibe, time), nextBarTicks(graph.Tone, graph.transport));
      },
      // failed: sample files that did not load; their instruments keep their synths (#389).
      samples: () => (graph ? { ready: graph.bank.ready(), total: graph.bank.total(), failed: graph.bank.failed() } : { ready: 0, total: 0, failed: 0 }),
      // The music's volume (#529): a dB in MIX_RANGE, ramped over MIX_RAMP_SECONDS (parameters never jump).
      setVolume(db) {
        if (typeof db !== "number" || !Number.isFinite(db)) return;
        musicDb = Math.max(MIX_RANGE[0], Math.min(MIX_RANGE[1], db));
        if (graph) graph.trim.gain.rampTo(graph.Tone.dbToGain(musicDb), MIX_RAMP_SECONDS);
      },
      volume: () => musicDb,
      sea(level, waves) {
        if (!graph) return;
        graph.seaGain.gain.rampTo(0.006 + 0.035 * level * (0.45 + waves), 0.15);
        graph.seaFilter.frequency.rampTo(180 + 420 * level, 0.15);
        graph.foamGain.gain.rampTo(0.001 + 0.006 * level * waves, 0.15);
      },
    };
  }

  FM.music = { create, buildGraph, MIX_RANGE, MIX_RAMP_SECONDS, sheetEngine, COST, LIBRARY_TRIM_DB, VIBES, phraseLine, fillsOf, PERCUSSION, PERCUSSION_LANES };
})(typeof self !== "undefined" ? self : this);
