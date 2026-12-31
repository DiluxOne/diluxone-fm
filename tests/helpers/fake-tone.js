// A Tone.js stand-in for Node: every node accepts any call and records what was built and what was played, and
// the transport hands its repeating callback to the test, which drives the engine step by step.
//
// `createFakeTone({ strict: true })` checks the audio graph the way Tone.js does: a `connect` to anything but a
// node the fake built (or one of its params), or to a disposed node, throws `Cannot connect to undefined node`.
// Every connection is recorded in `connections` either way, and in strict mode every param call (a ramp, a
// value set) in `automation`.
function createFakeTone(options = {}) {
  const strict = Boolean(options.strict);
  const built = []; // { type, options, node }
  const played = []; // { type, method, notes, duration, time, velocity, node }
  const repeats = [];
  const onces = [];
  const cleared = new Set(); // the ids of the repeats the engine cleared
  const connections = []; // { from, to, live }: `to` is a node or a param, `live` if it was built and not disposed
  const automation = []; // { node, path, args }: calls on a node's params (strict mode)
  const nodes = new WeakSet(); // every node the fake built (its proxy)
  const params = new WeakMap(); // param → the node it belongs to
  const clock = { now: 0 };

  // A param or a method that accepts anything and keeps chaining.
  const param = (owner, path) => {
    const children = {};
    const p = new Proxy(function () {}, {
      get: (target, key) => (key === "value" ? 120 : typeof key === "symbol" ? undefined : (children[key] ??= param(owner, `${path}.${key}`))),
      apply: (target, self, args) => {
        if (strict && owner) automation.push({ node: owner, path, args });
        return param(owner, path);
      },
    });
    if (owner) params.set(p, owner);
    return p;
  };

  // The live node a connection lands on (itself, or the owner of a param), or null.
  const nodeOf = (target) => {
    const node = target && (nodes.has(target) ? target : params.get(target));
    return node && !node.disposed ? node : null;
  };

  class Node {
    constructor(type, args) {
      this.type = type;
      this.options = args[0];
      this.args = args;
      this.maxPolyphony = 0;
      this.disposed = false;
      built.push(this);
    }
    connect(target) {
      const live = Boolean(nodeOf(target));
      connections.push({ from: this.proxy, to: target, live });
      if (strict && !live) throw new Error("Cannot connect to undefined node");
      return this.proxy;
    }
    toDestination() {
      connections.push({ from: this.proxy, to: "destination", live: true });
      return this.proxy;
    }
    start() {
      return this.proxy;
    }
    dispose() {
      this.disposed = true;
    }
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
  const NODE_KEYS = new Set(["type", "options", "args", "maxPolyphony", "disposed", "connect", "toDestination", "start", "dispose", "triggerAttackRelease", "triggerAttack", "constructor", "proxy"]);
  const make = (type) =>
    class {
      constructor(...args) {
        const node = new Node(type, args);
        node.proxy = new Proxy(node, {
          get: (t, key) => (NODE_KEYS.has(key) || typeof key === "symbol" ? (typeof t[key] === "function" ? t[key].bind(t) : t[key]) : (t[key] ??= param(node.proxy, key))),
          set: (t, key, value) => ((t[key] = value), true),
        });
        nodes.add(node.proxy);
        return node.proxy;
      }
    };

  const transport = {
    bpm: { value: 100, rampTo() {}, cancelScheduledValues() {} },
    state: "started",
    start() {},
    stop() {},
    cancel() {},
    scheduleRepeat(cb) {
      repeats.push(cb);
      return repeats.length;
    },
    scheduleOnce(cb) {
      onces.push(cb);
      return onces.length;
    },
    clear(id) {
      cleared.add(id);
    },
    nextSubdivision: () => 0.05,
    toSeconds: (v) => Tone.Time(v).toSeconds(),
    PPQ: 192,
    getTicksAtTime: () => 0,
  };
  const TYPES = ["Gain", "Filter", "Tremolo", "LFO", "FMSynth", "Synth", "PolySynth", "PluckSynth", "Panner", "NoiseSynth", "Chorus", "Distortion", "Vibrato", "MonoSynth", "MembraneSynth", "Sampler", "FeedbackDelay", "Limiter", "Compressor", "Reverb", "Noise", "ToneAudioBuffer", "Meter", "WaveShaper", "Convolver", "EQ3"];
  const Tone = Object.fromEntries(TYPES.map((t) => [t, make(t)]));
  Object.assign(Tone, {
    getTransport: () => transport,
    Time: (v) => ({ toSeconds: () => (v === "16n" ? 0.15 : 0.6) }),
    now: () => clock.now,
    dbToGain: (db) => 10 ** (db / 20),
    start: () => Promise.resolve(),
    getContext: () => context,
  });
  // One context, the transport's own (Tone's transport.context), with the audio clock.
  const context = { state: "running", sampleRate: 8000, now: () => clock.now, immediate: () => clock.now, createBuffer: (ch, n) => ({ getChannelData: () => new Float32Array(Math.min(n, 64)) }) };
  transport.context = context;
  return { Tone, built, played, repeats, onces, cleared, connections, automation, nodeOf, transport, clock };
}

module.exports = { createFakeTone };
