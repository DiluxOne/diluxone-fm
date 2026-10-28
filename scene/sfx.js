// Sound effects that sit under the music. Synthesized with Tone.js, so nothing is loaded from the internet.
// A bark is a short voiced burst: a sawtooth whose pitch jumps up and falls, shaped by two mouth formants,
// with a breathy noise attack and a little grit. Each voice has its own size (pitch, length, formants).
// A thunder is a low rumble: brown noise through a low-pass that darkens as it rolls away, louder and longer
// the stronger the flash.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const VOICES = {
    estelita: { pitch: 470, length: 0.15, formants: [950, 2100], grit: 0.35, level: 0.9 },
    small: { pitch: 720, length: 0.11, formants: [1300, 2800], grit: 0.25, level: 0.6 },
    medium: { pitch: 400, length: 0.17, formants: [850, 1900], grit: 0.4, level: 0.7 },
    big: { pitch: 240, length: 0.22, formants: [600, 1400], grit: 0.55, level: 0.8 },
  };
  const MASTER_DB = -13; // under the music
  // level ≤ 1 keeps the thunder at or under the bus; the cutoffs stay well under 5 kHz (nothing harsh).
  const THUNDER = { level: 0.85, cutoff: 900, tail: 250, length: [2.5, 6] };

  function create() {
    let out = null;

    function ready() {
      const Tone = root.Tone;
      if (!Tone || Tone.getContext().state !== "running") return null;
      if (!out) out = new Tone.Volume(MASTER_DB).toDestination();
      return Tone;
    }

    return {
      // kind: one of VOICES; pan -1..1; distance 0 (here) .. 1 (far down the beach).
      bark(kind, opts) {
        const Tone = ready();
        if (!Tone) return;
        const voice = VOICES[kind] || VOICES.medium;
        const o = opts || {};
        const distance = Math.max(0, Math.min(1, o.distance || 0));
        const now = Tone.now() + 0.01;
        const len = voice.length * (0.9 + Math.random() * 0.25);
        const pitch = voice.pitch * (0.94 + Math.random() * 0.12);

        const panner = new Tone.Panner(Math.max(-1, Math.min(1, o.pan || 0))).connect(out);
        const level = new Tone.Gain(voice.level * (1 - 0.75 * distance)).connect(panner);
        const air = new Tone.Filter(5200 - 3200 * distance, "lowpass").connect(level);
        const f1 = new Tone.Filter({ type: "bandpass", frequency: voice.formants[0], Q: 2.2 }).connect(air);
        const f2 = new Tone.Filter({ type: "bandpass", frequency: voice.formants[1], Q: 3 }).connect(air);
        const grit = new Tone.Distortion(voice.grit).fan(f1, f2);
        const env = new Tone.AmplitudeEnvelope({ attack: 0.004, decay: len * 0.55, sustain: 0.25, release: len * 0.5 }).connect(grit);
        const osc = new Tone.Oscillator({ type: "sawtooth", frequency: pitch * 0.82 }).connect(env);
        osc.frequency.exponentialRampTo(pitch * 1.25, 0.025, now);
        osc.frequency.exponentialRampTo(pitch * 0.7, len, now + 0.03);
        const breathEnv = new Tone.AmplitudeEnvelope({ attack: 0.002, decay: 0.05, sustain: 0, release: 0.03 }).connect(f2);
        const breath = new Tone.Noise("white").connect(breathEnv);

        osc.start(now);
        breath.start(now);
        env.triggerAttackRelease(len * 0.6, now);
        breathEnv.triggerAttackRelease(0.04, now);
        osc.stop(now + len + 0.2);
        breath.stop(now + 0.2);
        setTimeout(() => {
          for (const node of [osc, breath, env, breathEnv, grit, f1, f2, air, level, panner]) node.dispose();
        }, (len + 0.6) * 1000);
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

  FM.sfx = { create, VOICES, THUNDER };
})(typeof self !== "undefined" ? self : this);
