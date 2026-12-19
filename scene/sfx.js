// Sound effects that sit under the music. Nothing is loaded from the internet.
// A bark is a recorded take (scene/samples/barks/, CC0, built by scripts/build-samples.js), loaded in the
// background: until a take of the set it needs has loaded, a bark is skipped (never a synth). Each bark picks a
// take (weighted toward single barks), a pitch on a grid of ±1 semitone and a gain within about ±2 dB, never the
// same take at the same pitch twice in a row; a voice's size is a fixed pitch offset. It plays through a gain, a
// low-pass of 5 kHz or less (darker with distance) and a panner onto the bus under the music.
// A thunder is a low rumble: brown noise through a low-pass that darkens as it rolls away, louder and longer
// the stronger the flash.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // semitones: the voice's size against the recordings (medium-sized dogs); level ≤ 1 keeps it under the bus
  // with the +2 dB of variation.
  const VOICES = {
    estelita: { semitones: 0, level: 0.75 },
    small: { semitones: 4, level: 0.5 },
    medium: { semitones: 0, level: 0.6 },
    big: { semitones: -4, level: 0.7 },
  };
  // Which set a mood plays, and how often each set is picked when there are several.
  const MOODS = { play: ["yip"], night: ["soft"] };
  const BARK = { sets: ["single", "double"], weights: { single: 3, double: 1 }, steps: [-1, -0.5, 0, 0.5, 1], gainDb: 2, cutoff: 5000, far: 3000 };
  const MASTER_DB = -13; // under the music
  const EFFECTS_RANGE = [-24, 6]; // the admin's effects volume (controller/settings.ts MIX_RANGES)
  // level ≤ 1 keeps the thunder at or under the bus; the cutoffs stay well under 5 kHz (nothing harsh).
  const THUNDER = { level: 0.85, cutoff: 900, tail: 250, length: [2.5, 6] };

  // options.baseUrl: where scene/samples/ is served ("samples/" next to the scene); options.takes: the bark map
  // (FM.samples.barks); options.random: for a seeded test.
  function create(options) {
    const o = options || {};
    const baseUrl = o.baseUrl || "samples/";
    const takes = o.takes || (FM.samples && FM.samples.barks) || {};
    const rnd = o.random || Math.random;
    const loaded = {}; // set → [{ file, buffer }] once loaded
    let loading = false;
    let last = null; // the take and pitch step of the last bark
    let out = null;
    // The effects volume (#529, the controller's `mix.effectsDb`, −24 to +6 dB) on top of MASTER_DB, ramped over 1 s.
    let effectsDb = 0;

    function load() {
      const Tone = root.Tone;
      if (loading || !Tone || !Tone.ToneAudioBuffer) return;
      loading = true;
      for (const [set, files] of Object.entries(takes)) {
        for (const file of files) {
          const buffer = new Tone.ToneAudioBuffer(baseUrl + file, () => (loaded[set] = loaded[set] || []).push({ file, buffer }), () => {});
        }
      }
    }
    load();

    // Tone, once the audio runs; null before.
    function running() {
      const Tone = root.Tone;
      return Tone && Tone.getContext().state === "running" ? Tone : null;
    }
    // The bus under the music, made once the first sound plays.
    function bus(Tone) {
      if (!out) out = new Tone.Volume(MASTER_DB + effectsDb).toDestination();
      return out;
    }
    function ready() {
      const Tone = running();
      if (Tone) bus(Tone);
      return Tone;
    }

    // A take and a pitch step, never the same pair as the last bark.
    function pick(sets) {
      const pool = sets.flatMap((set) => (loaded[set] || []).map((take) => ({ take, weight: BARK.weights[set] || 1 })));
      if (!pool.length) return null;
      const total = pool.reduce((n, p) => n + p.weight, 0);
      const draw = () => {
        let r = rnd() * total;
        const { take } = pool.find((p) => (r -= p.weight) < 0) || pool[pool.length - 1];
        const step = BARK.steps[Math.min(BARK.steps.length - 1, Math.floor(rnd() * BARK.steps.length))];
        return { take, step };
      };
      let choice = draw();
      for (let i = 0; i < 8 && last && choice.take.file === last.file && choice.step === last.step; i++) choice = draw();
      if (last && choice.take.file === last.file && choice.step === last.step) {
        // A stuck random: the next pitch step on the grid.
        choice = { take: choice.take, step: BARK.steps[(BARK.steps.indexOf(choice.step) + 1) % BARK.steps.length] };
      }
      last = { file: choice.take.file, step: choice.step };
      return choice;
    }

    return {
      // The effects volume in dB (#529): barks and thunder together, ramped so it never jumps.
      setVolume(db) {
        if (typeof db !== "number" || !Number.isFinite(db)) return;
        effectsDb = Math.max(EFFECTS_RANGE[0], Math.min(EFFECTS_RANGE[1], db));
        if (out) out.volume.rampTo(MASTER_DB + effectsDb, 1);
      },
      volume: () => effectsDb,
      // kind: one of VOICES; pan -1..1; distance 0 (here) .. 1 (far down the beach); mood: "play" (the yip),
      // "night" (the soft one), else a single or a double bark.
      bark(kind, opts) {
        const Tone = running();
        if (!Tone) return;
        load();
        const voice = VOICES[kind] || VOICES.medium;
        const p = opts || {};
        const choice = pick(MOODS[p.mood] || BARK.sets);
        if (!choice) return; // nothing loaded yet: skipped, no node made
        bus(Tone);
        const distance = Math.max(0, Math.min(1, p.distance || 0));
        const now = Tone.now() + 0.01;
        const rate = Math.pow(2, (voice.semitones + choice.step) / 12);
        const vary = Math.pow(10, ((rnd() * 2 - 1) * BARK.gainDb) / 20);

        const panner = new Tone.Panner(Math.max(-1, Math.min(1, p.pan || 0))).connect(out);
        const air = new Tone.Filter(BARK.cutoff - (BARK.cutoff - BARK.far) * distance, "lowpass").connect(panner);
        const level = new Tone.Gain(Math.min(1, voice.level * (1 - 0.75 * distance) * vary)).connect(air);
        const source = new Tone.ToneBufferSource({ url: choice.take.buffer, playbackRate: rate }).connect(level);
        source.start(now);
        const seconds = (choice.take.buffer.duration || 1) / rate;
        setTimeout(() => {
          for (const node of [source, level, air, panner]) node.dispose();
        }, (seconds + 0.5) * 1000);
      },

      // strength 0..1, from the lightning flash (scene/sky-weather.js onThunder).
      thunder(strength) {
        const Tone = ready();
        if (!Tone) return;
        const k = Math.max(0, Math.min(1, Number(strength) || 0));
        const now = Tone.now() + 0.01;
        const len = THUNDER.length[0] + (THUNDER.length[1] - THUNDER.length[0]) * k;

        const level = new Tone.Gain(k * THUNDER.level).connect(out);
        const filter = new Tone.Filter(THUNDER.cutoff, "lowpass").connect(level);
        filter.frequency.exponentialRampTo(THUNDER.tail, len, now + 0.2);
        const env = new Tone.AmplitudeEnvelope({ attack: 0.12, decay: len * 0.35, sustain: 0.4, release: len * 0.6 }).connect(filter);
        const noise = new Tone.Noise("brown").connect(env);

        noise.start(now);
        env.triggerAttackRelease(len * 0.4, now);
        noise.stop(now + len + 0.2);
        setTimeout(() => {
          for (const node of [noise, env, filter, level]) node.dispose();
        }, (len + 0.6) * 1000);
      },
    };
  }

  FM.sfx = { create, VOICES, MOODS, BARK, THUNDER, MASTER_DB };
})(typeof self !== "undefined" ? self : this);
