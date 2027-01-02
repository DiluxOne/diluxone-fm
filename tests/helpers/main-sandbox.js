// Runs scene/main.js as the browser does, in a vm context with the real file path (so coverage counts it), with
// stubs that record calls for everything it wires together, a fake DOM, timers and frames stepped by hand, and the
// controller link captured so a test can play the controller. The plain-data modules (catalog, messages, dev,
// activity, ws-client, frame-math) are the real ones.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadBrowser } = require("./browser-module.js");
const { FakeNode, fakeDocument } = require("./fake-dom.js");
const { fakeContext } = require("./scene-sandbox.js");

const SCENE = path.join(__dirname, "..", "..", "scene");
const REAL = ["genre-data.js", "genres.js", "catalog.js", "help.js", "strip-messages.js", "sheet.js", "weather-model.js", "messages.js", "dev.js", "group-log.js", "activity.js", "ws-client.js", "frame-math.js", "music-timing.js", "music-report.js"];

const SHEET = { title: "Tema local", genre: "bossa", vibe: "chill", bpm: 84 };

// options: search (the page's query), Tone (a fake Tone with getDestination()), realSocket (use the real
// ws-client.js with a fake WebSocket instead of capturing the link), proposal (what the autopilot proposes).
function mainSandbox(options = {}) {
  const calls = [];
  const record = (name, impl) => (...args) => {
    calls.push([name, ...args]);
    return impl ? impl(...args) : undefined;
  };
  const named = (name) => calls.filter((c) => c[0] === name).map((c) => c.slice(1));

  // Time: Date.now() and the frames' timestamps both start here and move only with advance() and frames().
  const time = { now: 1_700_000_000_000, perf: 1000 };
  class FakeDate extends Date {}
  FakeDate.now = () => time.now;

  const timers = [];
  const setTimer = (repeat) => (fn, ms = 0) => {
    const timer = { fn, ms, at: time.now + ms, repeat, id: timers.length + 1 };
    timers.push(timer);
    return timer.id;
  };
  let rafs = [];

  const doc = fakeDocument(["canvas", "stage", "mute", "panel"]);
  doc.body = new FakeNode("body");
  doc.nodes.canvas.getContext = () => fakeContext();
  doc.nodes.stage.dataset = {};
  // scene/index.html's <html> starts on air (no pointer); main.js removes the class only in dev mode.
  doc.documentElement = new FakeNode("html");
  doc.documentElement.classList.add("on-air");
  const muteListeners = {};
  doc.nodes.mute.addEventListener = (type, fn) => (muteListeners[type] = fn);
  const windowListeners = {};

  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
  }

  const storage = new Map(Object.entries(options.sessionStorage || {}));
  const sessionStorage = options.noStorage
    ? undefined
    : {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => {
          if (options.storageFull) throw new Error("QuotaExceededError");
          storage.set(k, String(v));
        },
      };
  const globals = {
    location: { search: options.search || "", origin: "http://127.0.0.1:8081", reload: record("location.reload") },
    sessionStorage,
    URLSearchParams,
    document: doc,
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: (type, fn) => (windowListeners[type] = fn),
    setInterval: setTimer(true),
    setTimeout: setTimer(false),
    clearTimeout: (id) => {
      const timer = timers.find((t) => t.id === id);
      if (timer) timer.done = true;
    },
    clearInterval: (id) => {
      const timer = timers.find((t) => t.id === id);
      if (timer) timer.done = true;
    },
    removeEventListener: (type, fn) => windowListeners[type] === fn && delete windowListeners[type],
    requestAnimationFrame: (fn) => rafs.push(fn),
    performance: { now: () => time.perf },
    Date: FakeDate,
    WebSocket: FakeWebSocket,
    Tone: options.Tone,
    Promise,
  };
  const ctx = loadBrowser(REAL, globals);
  const FM = ctx.FM;

  // The stubs main.js wires together.
  const PALETTES = { day: { light: 1, name: "day" }, night: { light: 0.2, name: "night" }, dawn: { light: 0.6, name: "dawn" }, dusk: { light: 0.5, name: "dusk" } };
  const sun = {};
  const proposal = options.proposal || { scene: { waves: 0.4, estelita: "watching_sea", time_of_day: "auto" }, music: { genre: "lofi", vibe: "chill", bpm: 80 } };
  const watchdog = { silent: false, options: null };
  const director = { sheet: "play", bridge: false };
  const music = { running: false, level: -20 };
  const estelita = { info: { asleep: false, still: "standing", speed: 0, x: 600, y: 500 }, position: [600, 500] };
  const life = { obstacles: [] };
  let panelApi = null;

  FM.beach = {
    W: 1280,
    H: 720,
    PALETTES,
    mixPalette: (a, b, k) => ({ from: a, to: b, k, light: a.light + (b.light - a.light) * k }),
    // Drawing the beach costs `time.drawMs` (0 unless a test sets it): the frame budget measures it.
    draw: record("beach.draw", () => {
      time.perf += time.drawMs || 0;
    }),
    breaker: record("beach.breaker", () => 0.3),
  };
  FM.clock = {
    argentinaHour: () => 12,
    now: () => new Date(time.now),
    setFake: record("clock.setFake"),
  };
  FM.autopilot = {
    proposal: record("autopilot.proposal", () => JSON.parse(JSON.stringify(proposal))),
    currentBlock: record("autopilot.currentBlock", () => "block"),
  };
  FM.director = {
    watchdog: (o) => ((watchdog.options = o), { hold: record("watchdog.hold"), check: record("watchdog.check", () => (watchdog.silent === true ? "replay" : watchdog.silent)) }),
    reloadAllowed: (last, now) => last === null || now - Number(last) >= 600_000,
    SILENT_DB: -70,
    RELOAD_EVERY_MS: 600_000,
    REBUILD_EVERY_MS: 120_000,
    needsBridge: (before, after) => director.bridge || before.genre !== after.genre || before.vibe !== after.vibe,
    onSheet: record("director.onSheet", () => director.sheet),
  };
  FM.sheet = {
    generate: record("sheet.generate", (o) => ({ ...SHEET, genre: o.genre, vibe: o.vibe, bpm: o.bpm })),
    summary: (s) => s.title,
  };
  FM.weatherModel = { periodAt: record("weatherModel.periodAt", () => options.period || "day") };
  FM.skyWeather = {
    set: record("skyWeather.set"),
    sun: () => sun,
    update: record("skyWeather.update"),
    settled: () => true,
    adjust: (p) => p,
    drawBack: record("skyWeather.drawBack"),
    drawFront: record("skyWeather.drawFront"),
  };
  FM.weather = { onThunder: record("weather.onThunder") };
  FM.space = { ppm: (y) => y / 10 };
  const overlayMethods = ["visit", "playing", "track", "round", "block", "vote", "greetings", "messages", "nap", "weather", "banner", "moveBanner", "tick", "screen", "update"];
  FM.overlay = { create: () => Object.fromEntries(overlayMethods.map((m) => [m, record(`overlay.${m}`)])) };
  FM.sfx = { create: () => ({ thunder: record("sfx.thunder") }) };
  FM.life = {
    create: record("life.create", () => ({
      update: record("life.update"),
      draw: record("life.draw"),
      feet: () => life.feet || [],
      obstacles: () => life.obstacles,
      get stuck() {
        return life.stuck;
      },
      // The resets since the last call (life.freed, an array the test sets), drained as the real beach does.
      freed: () => (life.freed || []).splice(0),
    })),
    interaction: record("life.interaction"),
    trigger: record("life.trigger"),
    setDensity: record("life.setDensity"),
    setBeach: record("life.setBeach"),
    clear: record("life.clear"),
    friend: null,
    visiting: null,
  };
  FM.estelita = {
    create: () => ({
      info: () => estelita.info,
      feet: () => estelita.feet || [],
      get position() {
        return estelita.position;
      },
      update: record("estelita.update"),
      draw: record("estelita.draw"),
      drawShadow: record("estelita.drawShadow"),
      setLiveliness: record("estelita.setLiveliness", () => true),
    }),
    act: record("estelita.act"),
    whim: record("estelita.whim", () => ({ ok: true })),
  };
  FM.music = {
    create: () => ({
      set: record("music.set"),
      playSheet: record("music.playSheet"),
      playLibrary: record("music.playLibrary"),
      restart: record("music.restart", async () => true),
      rebuild: record("music.rebuild", async () => true),
      // The Audio quality (#428): kept as the real engine keeps it, rebuilding when it changes.
      setQuality: record("music.setQuality", async (q) => {
        const same = JSON.stringify(q) === JSON.stringify(music.quality);
        music.quality = { ...q };
        return !same;
      }),
      quality: () => (music.quality ? { ...music.quality } : null),
      built: () => music.built !== false,
      current: () => music.current || null,
      // What sounded lately (#462): the engine's voices, an array the test sets.
      activeVoices: () => music.voices || [],
      behind: () => ({ behind: Boolean(music.behind), ratio: music.behind ? 0.5 : 1 }),
      transportState: () => music.transport || "started",
      level: () => music.level,
      running: () => music.running,
      lateNotes: () => music.late || 0,
      start: record("music.start", async () => {
        music.running = true;
      }),
      sea: record("music.sea"),
    }),
  };
  FM.panel = {
    create: (d, visible, api) => {
      panelApi = api;
      return { sync: record("panel.sync"), close: record("panel.close") };
    },
  };
  const emit = FM.activity.emit;
  FM.activity.emit = (e) => {
    calls.push(["activity.emit", e]);
    emit(e);
  };

  // The controller link: captured, unless the test wants the real ws-client.js over a fake WebSocket.
  const link = { url: null, onMessage: null, onConnection: null, dev: null, sent: [], reported: [] };
  if (!options.realSocket) {
    FM.wsClient = {
      connect(url, onMessage, onConnection, opts) {
        Object.assign(link, { url, onMessage, onConnection, dev: opts.dev });
        return { send: (m) => link.sent.push(m), report: (m) => link.reported.push(m) };
      },
    };
  }

  const filename = path.join(SCENE, "main.js");
  vm.runInContext(fs.readFileSync(filename, "utf8"), ctx, { filename });

  // Fire the timers due within the next `ms` milliseconds, in time order.
  function advance(ms) {
    const end = time.now + ms;
    for (;;) {
      const due = timers.filter((t) => !t.done && t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      time.now = Math.max(time.now, due.at);
      if (due.repeat) due.at += due.ms;
      else due.done = true;
      due.fn();
    }
    time.now = end;
  }
  // Run `n` animation frames, `step` ms apart (Date.now() moves with them).
  function frames(n, step = 1000 / 30) {
    for (let i = 0; i < n; i++) {
      time.perf += step;
      time.now += step;
      const queue = rafs;
      rafs = [];
      for (const fn of queue) fn(time.perf);
    }
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  return {
    ctx, FM, calls, named, time, timers, advance, frames, flush, link, sockets, doc, storage,
    stage: doc.nodes.stage.dataset, mute: doc.nodes.mute, muteListeners, windowListeners,
    music, watchdog, director, estelita, life, PALETTES,
    get panelApi() {
      return panelApi;
    },
    get rafCount() {
      return rafs.length;
    },
    clear() {
      calls.length = 0;
    },
  };
}

module.exports = { mainSandbox, FakeNode };
