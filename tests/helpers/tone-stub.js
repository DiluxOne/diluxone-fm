// A stand-in for Tone.js in Node: every node records what it was asked to do, the transport runs only when a
// test steps it, and time is a number the test moves. Enough to test the music engine's decisions (what plays,
// when, how loud, through which bus) without a Web Audio implementation.
"use strict";

const PARAMS = new Set(["gain", "frequency", "Q", "playbackRate", "bpm", "volume", "detune", "pan", "threshold", "ratio", "delayTime", "feedback", "wet", "low", "mid", "high"]);

function createTone(options = {}) {
  const clock = { now: 0 };
  const log = []; // every trigger: { node, method, args }
  const nodes = [];

  class Param {
    constructor(value) {
      this.value = value;
      this.events = [];
    }
    record(kind, ...args) {
      this.events.push([kind, ...args]);
      return this;
    }
    setValueAtTime(v, t) {
      this.value = v;
      return this.record("set", v, t);
    }
    linearRampToValueAtTime(v, t) {
      this.value = v;
      return this.record("linear", v, t);
    }
    exponentialRampToValueAtTime(v, t) {
      this.value = v;
      return this.record("exponential", v, t);
    }
    linearRampTo(v, d, t) {
      this.value = v;
      return this.record("linearRampTo", v, d, t);
    }
    exponentialRampTo(v, d, t) {
      this.value = v;
      return this.record("exponentialRampTo", v, d, t);
    }
    rampTo(v, d, t) {
      this.value = v;
      return this.record("rampTo", v, d, t);
    }
    setTargetAtTime(v, t, c) {
      this.value = v;
      return this.record("target", v, t, c);
    }
    cancelScheduledValues(t) {
      return this.record("cancel", t);
    }
  }

  // Any node: connects, disposes, and records every other call; parameters are Params.
  function nodeClass(type) {
    return class {
      constructor(...args) {
        this.type = type;
        this.args = args;
        this.options = typeof args[0] === "object" && args[0] !== null ? args[0] : {};
        this.connected = [];
        this.disposed = false;
        this.params = {};
        this.mute = false;
        nodes.push(this);
        const self = this;
        return new Proxy(this, {
          get(target, key) {
            if (key in target) return target[key];
            if (typeof key !== "string") return undefined;
            if (PARAMS.has(key)) return (target.params[key] ||= new Param(typeof target.options[key] === "number" ? target.options[key] : type === "Gain" && typeof args[0] === "number" ? args[0] : 1));
            return (...callArgs) => {
              log.push({ node: self, type, method: key, args: callArgs });
              return self;
            };
          },
          set(target, key, value) {
            target[key] = value;
            return true;
          },
        });
      }
      connect(other) {
        this.connected.push(other);
        return this;
      }
      toDestination() {
        this.connected.push("destination");
        return this;
      }
      dispose() {
        this.disposed = true;
        return this;
      }
    };
  }

  const special = {};
  // A buffer that "loads" right away (or never, with options.loads === false).
  special.ToneAudioBuffer = class {
    constructor(url, onload) {
      this.url = url;
      this.loaded = options.loads !== false;
      if (typeof url === "object") this.audio = url;
      // Like the real one, the callback comes after the constructor returns.
      if (this.loaded && typeof onload === "function") queueMicrotask(() => onload(this));
    }
    get() {
      return this.audio || { url: this.url, duration: 1 };
    }
  };
  special.ToneBufferSource = class extends nodeClass("ToneBufferSource") {
    start(t) {
      log.push({ node: this, type: "ToneBufferSource", method: "start", args: [t] });
      return this;
    }
    stop(t) {
      log.push({ node: this, type: "ToneBufferSource", method: "stop", args: [t] });
      return this;
    }
  };
  special.Meter = class extends nodeClass("Meter") {
    getValue() {
      return options.meter ?? -20;
    }
  };

  const transport = {
    bpm: new Param(options.bpm ?? 90),
    state: "stopped",
    position: "0:0:0",
    events: [],
    nextId: 1,
    start() {
      this.state = "started";
    },
    scheduleRepeat(callback, interval, startTime) {
      const id = this.nextId++;
      this.events.push({ id, callback, interval, startTime, repeat: true });
      return id;
    },
    scheduleOnce(callback, time) {
      const id = this.nextId++;
      this.events.push({ id, callback, time, repeat: false });
      return id;
    },
    clear(id) {
      this.events = this.events.filter((e) => e.id !== id);
    },
    nextSubdivision() {
      return clock.now + (options.nextBar ?? 0.5);
    },
  };

  const destination = new (nodeClass("Destination"))();
  const context = {
    sampleRate: 8000,
    state: options.contextState ?? "running",
    createBuffer(channels, length, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (c) => data[c] };
    },
  };

  const Tone = new Proxy(
    {
      now: () => clock.now,
      getTransport: () => transport,
      getContext: () => context,
      getDestination: () => destination,
      getDraw: () => ({ schedule: (fn) => fn() }),
      start: () => Promise.resolve(),
      dbToGain: (db) => Math.pow(10, db / 20),
      gainToDb: (g) => 20 * Math.log10(g),
      Time: (value) => ({ toSeconds: () => (value === "16n" ? 60 / transport.bpm.value / 4 : value === "8n" ? 60 / transport.bpm.value / 2 : 60 / transport.bpm.value) }),
      Frequency: (value) => ({ toFrequency: () => value }),
    },
    {
      get(target, key) {
        if (key in target) return target[key];
        if (key in special) return special[key];
        if (typeof key === "string" && /^[A-Z]/.test(key)) return (special[key] = nodeClass(key));
        return undefined;
      },
    },
  );

  // Runs the repeating events step by step: `steps` sixteenths from `from` seconds.
  function step(steps, from = clock.now) {
    const six = 60 / transport.bpm.value / 4;
    for (let i = 0; i < steps; i++) {
      const time = from + i * six;
      clock.now = time;
      for (const e of transport.events.filter((x) => x.repeat)) e.callback(time);
    }
  }
  // Fires the one-off events (the "@1m" ones) at `time`.
  function fireOnce(time = clock.now) {
    const once = transport.events.filter((e) => !e.repeat);
    transport.events = transport.events.filter((e) => e.repeat);
    for (const e of once) e.callback(time);
  }

  return { Tone, clock, log, nodes, transport, destination, step, fireOnce, Param };
}

module.exports = { createTone };
