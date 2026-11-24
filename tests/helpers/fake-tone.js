// A Tone.js stand-in for Node: every node accepts any call and records what was built and what was played, and
// the transport hands its repeating callback to the test, which drives the engine step by step.
function createFakeTone() {
  const built = []; // { type, options, node }
  const played = []; // { type, method, notes, duration, time, velocity, node }
  const repeats = [];
  const onces = [];

  // A param or a method that accepts anything and keeps chaining.
  const param = () =>
    new Proxy(function () {}, {
      get: (target, key) => (key === "value" ? 120 : param()),
      apply: () => param(),
    });

  class Node {
    constructor(type, args) {
      this.type = type;
      this.options = args[0];
      this.args = args;
      this.maxPolyphony = 0;
      built.push(this);
    }
    connect() {
      return this.proxy;
    }
    toDestination() {
      return this.proxy;
    }
    start() {
      return this.proxy;
    }
    dispose() {}
    get(key) {
      return { duration: 1 };
    }
    triggerAttackRelease(notes, duration, time, velocity) {
      played.push({ type: this.type, method: "triggerAttackRelease", notes, duration, time, velocity, node: this });
    }
    triggerAttack(notes, time, velocity) {
      played.push({ type: this.type, method: "triggerAttack", notes, time, velocity, node: this });
    }
  }
  const NODE_KEYS = new Set(["type", "options", "args", "maxPolyphony", "connect", "toDestination", "start", "dispose", "triggerAttackRelease", "triggerAttack", "constructor", "proxy"]);
  const make = (type) =>
    class {
      constructor(...args) {
        const node = new Node(type, args);
        return (node.proxy = new Proxy(node, {
          get: (t, key) => (NODE_KEYS.has(key) || typeof key === "symbol" ? (typeof t[key] === "function" ? t[key].bind(t) : t[key]) : (t[key] ??= param())),
          set: (t, key, value) => ((t[key] = value), true),
        }));
      }
    };

  const transport = {
    bpm: { value: 100, rampTo() {} },
    start() {},
    scheduleRepeat(cb) {
      repeats.push(cb);
      return repeats.length;
    },
    scheduleOnce(cb) {
      onces.push(cb);
      return onces.length;
    },
    clear() {},
    nextSubdivision: () => 0.05,
    PPQ: 192,
    getTicksAtTime: () => 0,
  };
  const TYPES = ["Gain", "Filter", "Tremolo", "LFO", "FMSynth", "Synth", "PolySynth", "PluckSynth", "Panner", "NoiseSynth", "Chorus", "Distortion", "Vibrato", "MonoSynth", "MembraneSynth", "Sampler", "FeedbackDelay", "Limiter", "Compressor", "Reverb", "Noise", "ToneAudioBuffer", "Meter", "WaveShaper", "Convolver", "EQ3"];
  const Tone = Object.fromEntries(TYPES.map((t) => [t, make(t)]));
  Object.assign(Tone, {
    getTransport: () => transport,
    Time: (v) => ({ toSeconds: () => (v === "16n" ? 0.15 : 0.6) }),
    now: () => 0,
    dbToGain: (db) => 10 ** (db / 20),
    start: () => Promise.resolve(),
    getContext: () => ({ state: "running", sampleRate: 8000, createBuffer: (ch, n) => ({ getChannelData: () => new Float32Array(Math.min(n, 64)) }) }),
  });
  return { Tone, built, played, repeats, onces, transport };
}

module.exports = { createFakeTone };
