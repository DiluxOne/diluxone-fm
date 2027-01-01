// A stand-in for Tone.js in Node: every node records what it was asked to do, the transport runs only when a
// test steps it, and time is a number the test moves. Enough to test the music engine's decisions (what plays,
// when, how loud, through which bus) without a Web Audio implementation.
//
// `options.timeline`: the transport keeps Tone 15's tick timeline (PPQ 192, the tempo curve with its ramps, a
// repeat that fires only once the transport reaches its start tick, "@1m" quantised the way Tone 15 does it: the
// next bar's AudioContext time read as transport seconds at the current bpm). Without it a repeat fires on every
// step, as before.
// While a transport callback runs, a node or parameter call with no time is flagged in `untimed` (Tone warns
// "Events scheduled inside of scheduled callbacks should use the passed in scheduling time").
"use strict";

const PPQ = 192;
// Where the time goes in each timed call (Tone's signatures).
const TIME_ARG = {
  triggerAttackRelease: 2, triggerAttack: 1, triggerRelease: 0, start: 0, stop: 0, restart: 0,
  setValueAtTime: 1, linearRampToValueAtTime: 1, exponentialRampToValueAtTime: 1, setTargetAtTime: 1,
  linearRampTo: 2, exponentialRampTo: 2, rampTo: 2, cancelScheduledValues: 0, cancelAndHoldAtTime: 0,
};

const PARAMS = new Set(["gain", "frequency", "Q", "playbackRate", "bpm", "volume", "detune", "pan", "threshold", "ratio", "delayTime", "feedback", "wet", "low", "mid", "high"]);

function createTone(options = {}) {
  const clock = { now: 0 };
  const log = []; // every trigger: { node, method, args }
  const nodes = [];
  const untimed = []; // calls made with no time inside a transport callback
  const fired = []; // every transport callback that ran: { id, time }
  let inCallback = false;
  function checkTime(type, method, args) {
    if (!inCallback || !(method in TIME_ARG)) return;
    if (args[TIME_ARG[method]] === undefined) untimed.push({ type, method });
  }

  class Param {
    constructor(value) {
      this.value = value;
      this.events = [];
    }
    record(method, kind, args) {
      checkTime("Param", method, args);
      this.events.push([kind, ...args]);
      return this;
    }
    setValueAtTime(v, t) {
      this.value = v;
      return this.record("setValueAtTime", "set", [v, t]);
    }
    linearRampToValueAtTime(v, t) {
      this.value = v;
      return this.record("linearRampToValueAtTime", "linear", [v, t]);
    }
    exponentialRampToValueAtTime(v, t) {
      this.value = v;
      return this.record("exponentialRampToValueAtTime", "exponential", [v, t]);
    }
    linearRampTo(v, d, t) {
      this.value = v;
      return this.record("linearRampTo", "linearRampTo", [v, d, t]);
    }
    exponentialRampTo(v, d, t) {
      this.value = v;
      return this.record("exponentialRampTo", "exponentialRampTo", [v, d, t]);
    }
    rampTo(v, d, t) {
      this.value = v;
      return this.record("rampTo", "rampTo", [v, d, t]);
    }
    setTargetAtTime(v, t, c) {
      this.value = v;
      return this.record("setTargetAtTime", "target", [v, t, c]);
    }
    cancelScheduledValues(t) {
      return this.record("cancelScheduledValues", "cancel", [t]);
    }
    cancelAndHoldAtTime(t) {
      return this.record("cancelAndHoldAtTime", "hold", [t]);
    }
  }

  // The transport's tempo: a curve of points (time, bpm), stepped by a set and linear through a ramp, so the
  // ticks at any time are its integral (Tone's TickSource).
  class Tempo extends Param {
    constructor(value) {
      super(value);
      this.curve = [{ t: -Infinity, v: value }];
    }
    // `bpm.value = x` sets it now, like Tone; the methods keep their target in `value` too.
    get value() {
      return this.target;
    }
    set value(v) {
      this.target = v;
      if (this.quiet || !this.curve) return;
      this.cut(clock.now);
      this.curve.push({ t: clock.now, v });
    }
    quietly(fn) {
      this.quiet = true;
      try {
        return fn();
      } finally {
        this.quiet = false;
      }
    }
    at(t) {
      let v = this.curve[0].v;
      for (let i = 0; i < this.curve.length; i++) {
        const p = this.curve[i];
        if (p.t > t) {
          const q = this.curve[i - 1];
          return q.t === -Infinity || p.t === q.t ? q.v : q.v + ((p.v - q.v) * (t - q.t)) / (p.t - q.t);
        }
        v = p.v;
      }
      return v;
    }
    cut(t) {
      const v = this.at(t);
      this.curve = this.curve.filter((p) => p.t < t);
      this.curve.push({ t, v });
    }
    setValueAtTime(v, t) {
      const when = t ?? clock.now;
      this.cut(when);
      this.curve.push({ t: when, v });
      return this.quietly(() => super.setValueAtTime(v, t));
    }
    rampTo(v, d, t) {
      const when = t ?? clock.now;
      this.cut(when);
      this.curve.push({ t: when + d, v });
      return this.quietly(() => super.rampTo(v, d, t));
    }
    // Ticks from `a` to `b` (exact for a piecewise linear tempo).
    ticks(a, b) {
      if (!(b > a)) return 0;
      const cuts = [a, ...this.curve.map((p) => p.t).filter((t) => t > a && t < b), b];
      let sum = 0;
      for (let i = 1; i < cuts.length; i++) sum += ((this.at(cuts[i - 1]) + this.at(cuts[i])) / 2 / 60) * PPQ * (cuts[i] - cuts[i - 1]);
      return sum;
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
            if (key === "context") return context; // the one context, like Tone's node.context
            if (typeof key !== "string") return undefined;
            if (PARAMS.has(key)) return (target.params[key] ||= new Param(typeof target.options[key] === "number" ? target.options[key] : type === "Gain" && typeof args[0] === "number" ? args[0] : 1));
            return (...callArgs) => {
              checkTime(type, key, callArgs);
              log.push({ node: self, type, method: key, args: callArgs, at: clock.now });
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
  // A buffer that "loads" right away (or never, with options.loads === false, or only the URLs a function
  // options.loads(url) accepts; one it answers "error" for fails, like a file the server refused).
  special.ToneAudioBuffer = class {
    constructor(url, onload, onerror) {
      this.url = url;
      const answer = typeof options.loads === "function" ? options.loads(url) : options.loads !== false;
      this.loaded = answer !== "error" && Boolean(answer);
      if (typeof url === "object") this.audio = url;
      // Like the real one, the callback comes after the constructor returns.
      if (this.loaded && typeof onload === "function") queueMicrotask(() => onload(this));
      if (answer === "error" && typeof onerror === "function") queueMicrotask(() => onerror(new Error(`429 ${url}`)));
    }
    get() {
      return this.audio || { url: this.url, duration: 1 };
    }
  };
  special.ToneBufferSource = class extends nodeClass("ToneBufferSource") {
    start(t) {
      checkTime("ToneBufferSource", "start", [t]);
      log.push({ node: this, type: "ToneBufferSource", method: "start", args: [t], at: clock.now });
      return this;
    }
    stop(t) {
      checkTime("ToneBufferSource", "stop", [t]);
      log.push({ node: this, type: "ToneBufferSource", method: "stop", args: [t], at: clock.now });
      return this;
    }
  };
  special.Meter = class extends nodeClass("Meter") {
    getValue() {
      return typeof options.meter === "function" ? options.meter() : options.meter ?? -20;
    }
  };

  const timeline = Boolean(options.timeline);
  const transport = {
    bpm: new Tempo(options.bpm ?? 90),
    PPQ,
    // Tone's TimeClass on the transport's own context: "16n" and the like at its bpm, a number as seconds.
    toSeconds: (value) => (typeof value === "number" ? value : value === "16n" ? 60 / transport.bpm.value / 4 : value === "8n" ? 60 / transport.bpm.value / 2 : 60 / transport.bpm.value),
    state: "stopped",
    events: [],
    nextId: 1,
    startedAt: null, // the context time the ticks count from
    offset: 0, // the ticks at startedAt
    starts: 0,
    start(time) {
      if (this.state === "started") return this;
      this.state = "started";
      this.startedAt = time ?? clock.now;
      this.starts++;
      return this;
    },
    stop() {
      this.offset = this.getTicksAtTime(clock.now);
      this.state = "stopped";
      this.startedAt = null;
      return this;
    },
    pause() {
      this.stop();
      this.state = "paused";
      return this;
    },
    cancel() {
      this.events = [];
      return this;
    },
    get position() {
      return `${Math.floor(this.ticks / (PPQ * 4))}:0:0`;
    },
    set position(value) {
      this.ticks = value === 0 || value === "0:0:0" ? 0 : this.ticks;
    },
    get ticks() {
      return this.getTicksAtTime(clock.now);
    },
    set ticks(t) {
      this.offset = t;
      if (this.startedAt !== null) this.startedAt = clock.now;
    },
    getTicksAtTime(time) {
      if (this.startedAt === null) return this.offset;
      return this.offset + this.bpm.ticks(this.startedAt, time);
    },
    // The context time the transport reaches `ticks` (the ticks only grow).
    timeOfTicks(ticks) {
      if (this.startedAt === null) return 0;
      let lo = this.startedAt;
      let hi = Math.max(clock.now, lo) + 1;
      while (this.getTicksAtTime(hi) < ticks) hi = lo + (hi - lo) * 2;
      for (let i = 0; i < 80; i++) {
        const mid = (lo + hi) / 2;
        if (this.getTicksAtTime(mid) < ticks) lo = mid;
        else hi = mid;
      }
      return hi;
    },
    // A TransportTime in ticks, the way Tone 15 converts it: "@1m" is the next bar's context time, read as
    // seconds at the current bpm; "123i" is ticks; a number is seconds.
    toTicks(value) {
      const bpm = this.bpm.at(clock.now);
      if (value === undefined) return 0;
      if (typeof value === "number") return (value * bpm * PPQ) / 60;
      const ticks = /^(\d+)i$/.exec(value);
      if (ticks) return Number(ticks[1]);
      if (value.startsWith("@")) return (this.nextSubdivision(value.slice(1)) * bpm * PPQ) / 60;
      return 0;
    },
    scheduleRepeat(callback, interval, startTime) {
      const id = this.nextId++;
      this.events.push({ id, callback, interval, startTime, startTick: this.toTicks(startTime), repeat: true });
      return id;
    },
    scheduleOnce(callback, time) {
      const id = this.nextId++;
      this.events.push({ id, callback, time, startTick: this.toTicks(time), repeat: false });
      return id;
    },
    clear(id) {
      this.events = this.events.filter((e) => e.id !== id);
      return this;
    },
    nextSubdivision() {
      if (!timeline) return clock.now + (options.nextBar ?? 0.5);
      if (this.state !== "started") return 0;
      const bar = PPQ * 4;
      const now = this.getTicksAtTime(clock.now);
      return this.timeOfTicks(now + (bar - (now % bar)));
    },
  };

  const destination = new (nodeClass("Destination"))();
  const context = {
    sampleRate: 8000,
    state: options.contextState ?? "running",
    resume() {
      this.state = "running";
      return Promise.resolve();
    },
    now: () => clock.now,
    immediate: () => clock.immediate ?? clock.now,
    createBuffer(channels, length, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (c) => data[c] };
    },
  };

  transport.context = context;

  // The context the engine sets (Tone.setContext): its options, how many nodes existed when it was set, and whether
  // the one it replaced (Tone's own default context, made when Tone loads) was disposed.
  const contexts = { set: null, nodesBefore: null, disposedOld: false };
  special.Context = class {
    constructor(opts = {}) {
      this.options = opts;
      this.latencyHint = opts.latencyHint ?? "interactive";
      this.lookAhead = opts.lookAhead ?? 0.1;
    }
  };

  const Tone = new Proxy(
    {
      now: () => clock.now,
      // The audio clock with no lookAhead (`clock.immediate` when a test moves it apart from `now`).
      immediate: () => clock.immediate ?? clock.now,
      setContext: (ctx, disposeOld = false) => {
        contexts.set = ctx;
        contexts.disposedOld = disposeOld === true;
        contexts.nodesBefore = nodes.length;
      },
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

  // Calls a transport callback the way Tone does: the warning about calls with no time is armed meanwhile.
  function invoke(callback, time) {
    inCallback = true;
    try {
      callback(time);
    } finally {
      inCallback = false;
    }
  }
  // With the timeline, a repeat fires only once the transport has reached its start tick.
  const due = (e, time) => !timeline || (transport.state === "started" && transport.getTicksAtTime(time) >= e.startTick - 1e-6);

  // Runs the repeating events step by step: `steps` sixteenths from `from` seconds.
  function step(steps, from = clock.now) {
    let time = from;
    for (let i = 0; i < steps; i++) {
      clock.now = time;
      for (const e of transport.events.filter((x) => x.repeat)) if (due(e, time)) {
        fired.push({ id: e.id, time });
        invoke(e.callback, time);
      }
      time += 60 / (timeline ? transport.bpm.at(time) : transport.bpm.value) / 4;
    }
  }
  // Fires the one-off events (the "@1m" ones) at `time` (with the timeline, only those it has reached).
  function fireOnce(time = clock.now) {
    const once = transport.events.filter((e) => !e.repeat && due(e, time));
    transport.events = transport.events.filter((e) => !once.includes(e));
    for (const e of once) {
      fired.push({ id: e.id, time });
      invoke(e.callback, time);
    }
  }

  return { Tone, clock, log, nodes, transport, destination, step, fireOnce, Param, untimed, fired, PPQ, contexts };
}
module.exports = { createTone };
