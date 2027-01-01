// The music watchdogs with a library track on air (#485, C6): music_state reports it as playing when the meter hears
// it, and the page's ladder (silence, `behind`) and the controller's on-air ladder behave as for composed music. A
// silent library track climbs into the page's rebuild, and the rebuild replays the library track from its start on
// the new audio context.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mainSandbox } = require("./helpers/main-sandbox.js");
const director = require("../scene/director.js");

const plain = (v) => JSON.parse(JSON.stringify(v));
const ROUND = { type: "round", round: 7, scene: { waves: 0.8, estelita: "chasing_foam", time_of_day: "auto" }, music: { genre: "jazz", vibe: "chill", bpm: 80 }, screen: "" };
const LIB = { type: "library_track", number: 9, id: "jazz-tranqui-03", title: "Jazz tranqui", gainDb: 1, crossfadeSeconds: 4 };
const fakeTone = () => {
  const destination = { mute: false };
  return { getDestination: () => destination };
};
function onAir() {
  const s = mainSandbox({ Tone: fakeTone() });
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  s.link.onMessage(ROUND);
  s.music.running = true;
  s.link.onMessage({ type: "track", number: LIB.number, title: LIB.title });
  s.link.onMessage(LIB);
  return s;
}

test("C6: a library track the meter hears is reported as playing, and its fade-in holds the watchdog", () => {
  const s = onAir();
  // The watchdog waits for the crossfade (and a margin) before the first step, as for a sheet's fade-in.
  assert.deepEqual(plain(s.named("watchdog.hold").at(-1)), [s.time.now, (LIB.crossfadeSeconds + 3) * 1000]);
  s.music.level = -22;
  s.advance(5000);
  const report = s.link.reported.filter((m) => m.type === "music_state").at(-1);
  assert.equal(report.playing, true);
  assert.equal(report.running, true);
  s.music.level = -Infinity;
  s.advance(5000);
  assert.equal(s.link.reported.filter((m) => m.type === "music_state").at(-1).playing, false);
});

test("C6: a silent library track climbs the page's ladder into the rebuild, and the controller hears it", () => {
  const s = onAir();
  s.music.level = -Infinity;
  s.watchdog.silent = "rebuild";
  s.advance(250);
  assert.equal(s.named("music.rebuild").length, 1, "the page rebuilt its music");
  const report = s.link.reported.at(-1);
  assert.equal(report.type, "music_state");
  assert.deepEqual(plain(report.recovery), { stage: "rebuild", at: s.time.now });
  assert.equal(report.playing, false);
  const line = s.named("activity.emit").map(([e]) => e).find((e) => e.kind === "watchdog");
  assert.equal(line.stage, "rebuild");
  // The controller's music_rebuild reaches the kiosk the same way while a library track plays.
  s.clear();
  s.time.now += director.REBUILD_EVERY_MS;
  s.link.onMessage({ type: "music_rebuild" });
  assert.equal(s.named("music.rebuild").length, 1);
});

test("C6: the page's own ladder, fed by a silent library voice, replays then rebuilds as for composed music", () => {
  const dog = director.watchdog();
  const at = 1_000_000;
  dog.hold(at, (LIB.crossfadeSeconds + 3) * 1000);
  const stages = [];
  for (let t = 0; t <= 30_000; t += 250) {
    const stage = dog.check({ at: at + t, db: -Infinity, running: true, muted: false, behind: false });
    if (stage) stages.push([stage, t]);
  }
  assert.deepEqual(stages.map(([s]) => s), ["replay", "rebuild"]);
  // Nothing during the crossfade's hold; the replay 2 s after it, the rebuild 10 s later.
  assert.equal(stages[0][1], (LIB.crossfadeSeconds + 3) * 1000 + director.REPLAY_SECONDS * 1000);
  assert.equal(stages[1][1] - stages[0][1], director.RESTART_SECONDS * 1000);
  // Behind while it plays: the rebuild comes first.
  assert.equal(director.watchdog().check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
});

test("C6: the engine's rebuild replays the library track from its start on the new context, not a sheet", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { FM, withTone } = require("./helpers/music-sandbox.js");
  const stub = withTone({ meter: () => -Infinity });
  const audios = [];
  const saved = globalThis.self.Audio;
  globalThis.self.Audio = class {
    constructor(src) {
      this.src = src;
      this.listeners = {};
      this.paused = true;
      audios.push(this);
    }
    addEventListener(kind, fn) {
      (this.listeners[kind] ||= []).push(fn);
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute(name) {
      if (name === "src") this.src = "";
    }
  };
  stub.Tone.getContext().createMediaElementSource = () => ({ connect() {}, disconnect() {} });
  try {
    const music = FM.music.create();
    await music.start();
    music.set({ genre: "jazz", vibe: "chill", bpm: 80 });
    const url = "http://127.0.0.1:8081/library/jazz-tranqui-03";
    let ended = null;
    music.playLibrary({ ...LIB, url }, undefined, (why) => (ended = why));
    await new Promise((r) => setImmediate(r));
    assert.equal(music.level(), -Infinity, "silent: the meter hears nothing");
    const rebuilt = music.rebuild(FM.sheet.generate({ genre: "jazz", vibe: "chill", bpm: 80, minutes: 2, seed: 1 }));
    t.mock.timers.tick(600);
    assert.equal(await rebuilt, true);
    await new Promise((r) => setImmediate(r));
    assert.equal(audios.length, 2, "a new element for the same track");
    assert.equal(audios[1].src, url);
    assert.equal(audios[0].paused, false, "the old one plays on while the new one comes in (#462)");
    t.mock.timers.tick(1_100);
    assert.equal(audios[0].paused, true, "the old one stopped once it faded out");
    assert.equal(audios[0].src, "");
    assert.equal(audios[1].paused, false);
    assert.deepEqual(music.current(), { kind: "library", id: LIB.id, title: LIB.title });
    // A track that cannot play says so, once.
    audios[1].listeners.error.forEach((fn) => fn());
    audios[1].listeners.ended.forEach((fn) => fn());
    assert.equal(ended, "error");
  } finally {
    globalThis.self.Audio = saved;
  }
});

test("C6: a library track that cannot play gives way to the generator and tells the controller", () => {
  const s = onAir();
  const [, , onEnd] = s.named("music.playLibrary").at(-1);
  s.clear();
  onEnd("error");
  assert.deepEqual(plain(s.link.reported.filter((m) => m.type === "track_ended")), [{ type: "track_ended", id: LIB.id, number: LIB.number }]);
  assert.equal(s.named("music.playSheet").length, 1, "the generator's track meanwhile");
  // One that ended normally: the controller sends the next, the scene does not fill in.
  const again = onAir();
  const [, , ended] = again.named("music.playLibrary").at(-1);
  again.clear();
  ended("ended");
  assert.equal(again.named("music.playSheet").length, 0);
  assert.equal(again.link.reported.filter((m) => m.type === "track_ended").length, 1);
});
