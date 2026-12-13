// Never silence: a change of music plays a bridge at once, a stale sheet is dropped, and the watchdog climbs a
// ladder while the music stays silent: a replay at 2 s, a restart of the music engine 10 s later, a page reload
// 30 s after that (at most once every 10 minutes).
const test = require("node:test");
const assert = require("node:assert/strict");
const director = require("../scene/director.js");
const sheets = require("../scene/sheet.js");
const genres = require("../scene/genres.js");

test("a new genre or vibe needs a bridge; a bpm change does not", () => {
  assert.equal(director.needsBridge({ genre: "cumbia", vibe: "chill" }, { genre: "cumbia", vibe: "upbeat", bpm: 98 }), true);
  assert.equal(director.needsBridge({ genre: "cumbia", vibe: "upbeat" }, { genre: "lofi", vibe: "upbeat", bpm: 88 }), true);
  assert.equal(director.needsBridge({ genre: "cumbia", vibe: "upbeat" }, { genre: "cumbia", vibe: "upbeat", bpm: 100 }), false);
});

test("a sheet plays only if it is for what plays now", () => {
  const sheet = sheets.generate({ genre: "cumbia", vibe: "chill", bpm: 88, minutes: 4, seed: 1 });
  assert.equal(director.onSheet(sheet, { genre: "cumbia", vibe: "chill" }), "play");
  assert.equal(director.onSheet(sheet, { genre: "cumbia", vibe: "upbeat" }), "skip");
});

test("the watchdog replays after 2 s of silence while the audio runs, and only then", () => {
  const dog = director.watchdog();
  const quiet = { db: -90, running: true, muted: false };
  assert.equal(dog.check({ at: 0, ...quiet }), false);
  assert.equal(dog.check({ at: 1500, ...quiet }), false);
  assert.equal(dog.check({ at: 1600, ...quiet, db: -20 }), false, "sound resets it");
  assert.equal(dog.check({ at: 2000, ...quiet }), false);
  assert.equal(dog.check({ at: 4000, ...quiet }), "replay");
  assert.equal(dog.check({ at: 4100, ...quiet }), false, "one rescue, then it waits for the next step");
  const muted = director.watchdog();
  assert.equal(muted.check({ at: 0, ...quiet, muted: true }), false);
  assert.equal(muted.check({ at: 5000, ...quiet, muted: true }), false, "muted is not silence");
  const fresh = director.watchdog();
  fresh.hold(0, 8000); // a track coming in from silence
  assert.equal(fresh.check({ at: 0, ...quiet }), false);
  assert.equal(fresh.check({ at: 7000, ...quiet }), false, "held while the new track fades in");
  assert.equal(fresh.check({ at: 8500, ...quiet }), false);
  assert.equal(fresh.check({ at: 10600, ...quiet }), "replay");
  const off = director.watchdog();
  assert.equal(off.check({ at: 0, ...quiet, running: false }), false);
  assert.equal(off.check({ at: 5000, ...quiet, running: false }), false, "audio not started yet");
});

// Every connected scene runs its own watchdog and reports to the same feed: the one playing music never fires,
// so no watchdog line comes from it, while a silent one does and says which scene it is.
test("two scenes side by side: the one playing music yields no watchdog report, the silent one does", () => {
  const activity = require("../scene/activity.js");
  const scenes = [
    { source: { id: "a3f9", embed: "monitor" }, audio: { db: director.SILENT_DB + 30, running: true }, dog: director.watchdog() },
    { source: { id: "b7c2", embed: "lab" }, audio: { db: -Infinity, running: true }, dog: director.watchdog() },
  ];
  const bus = activity.createBus();
  const reports = [];
  bus.on((e) => reports.push(activity.report(e)));
  const fired = { a3f9: 0, b7c2: 0 };
  for (let at = 0; at <= 10_000; at += 250) {
    for (const { source, audio, dog } of scenes) {
      if (!dog.check({ at, ...audio, muted: false })) continue;
      fired[source.id]++;
      bus.emit({ kind: "watchdog", genre: "cumbia", vibe: "chill", scene: source, db: activity.roundDb(audio.db), running: audio.running });
    }
  }
  assert.equal(fired.a3f9, 0, "the scene playing music never fires");
  assert.ok(fired.b7c2 >= 1, "the silent scene fires");
  assert.ok(reports.length >= 1);
  assert.ok(reports.every((r) => r.kind === "watchdog" && r.scene.id === "b7c2"), "no watchdog report from the scene playing music");
  assert.ok(reports.every((r) => r.db === null && r.running === true));
});

// Pablo's log: rounds ping-pong cumbia/lofi every 25-60 s, Claude takes 40 s per sheet. The scene's rule
// (bridge on every change, composer's sheet only if it still fits) never leaves the current music without a
// sheet for more than the bar a crossfade waits for.
test("rapid changes with a 40 s composer: the music never waits more than a bar", () => {
  const rounds = [[0, "cumbia", "chill"], [28, "cumbia", "upbeat"], [86, "lofi", "upbeat"], [126, "cumbia", "upbeat"], [150, "lofi", "chill"], [175, "cumbia", "upbeat"], [190, "lofi", "upbeat"]];
  const events = [];
  for (const [at, genre, vibe] of rounds) {
    events.push({ at, kind: "round", music: { genre, vibe, bpm: genres.get(genre).vibes[vibe].bpm } });
    events.push({ at: at + 40, kind: "sheet", sheet: sheets.generate({ genre, vibe, bpm: 90, minutes: 4, seed: at + 1 }) });
  }
  events.sort((a, b) => a.at - b.at || (a.kind === "round" ? -1 : 1));
  let playing = null; // what the scene plays: { genre, vibe, from, source }
  let target = null;
  let worstWait = 0;
  let stale = 0;
  for (const e of events) {
    if (e.kind === "round") {
      const before = target;
      target = e.music;
      if (director.needsBridge(before, target)) {
        const bar = (60 / target.bpm) * 4;
        playing = { genre: target.genre, vibe: target.vibe, from: e.at + bar, source: "bridge" };
        worstWait = Math.max(worstWait, playing.from - e.at);
      }
    } else if (director.onSheet(e.sheet, target) === "play") playing = { genre: e.sheet.genre, vibe: e.sheet.vibe, from: e.at, source: "composer" };
    else stale++;
    assert.equal(playing.genre, target.genre);
    assert.equal(playing.vibe, target.vibe);
  }
  assert.ok(worstWait <= (60 / 64) * 4, `the longest wait is ${worstWait.toFixed(2)} s, at most one bar`);
  assert.ok(stale >= 3, "the stale compositions were dropped");
});

test("a new style of the same genre needs a bridge too (C4)", () => {
  assert.equal(director.needsBridge({ genre: "cumbia", vibe: "chill" }, { genre: "cumbia", style: "villera", vibe: "chill", bpm: 98 }), true);
  assert.equal(director.needsBridge({ genre: "cumbia", style: "villera", vibe: "chill" }, { genre: "cumbia", style: "villera", vibe: "chill", bpm: 99 }), false);
});

test("the ladder: replay at 2 s, the music rebuilt on a new audio context 10 s later (#428), the page reloaded 30 s after that", () => {
  const dog = director.watchdog();
  const quiet = { db: -90, running: true, muted: false };
  const stages = [];
  for (let at = 0; at <= 60_000; at += 250) {
    const stage = dog.check({ at, ...quiet });
    if (stage) stages.push([stage, at]);
    if (stage === "replay") dog.hold(at, 8000); // the replay's fade-in hold does not stop the ladder
  }
  assert.deepEqual(stages, [["replay", 2000], ["rebuild", 12_000], ["reload", 42_000]]);
  assert.equal(director.REPLAY_SECONDS, 2);
  assert.equal(director.RESTART_SECONDS, 10);
  assert.equal(director.RELOAD_SECONDS, 30);
});

test("sound coming back resets the ladder", () => {
  const dog = director.watchdog();
  const quiet = { db: -90, running: true, muted: false };
  assert.equal(dog.check({ at: 0, ...quiet }), false);
  assert.equal(dog.check({ at: 2000, ...quiet }), "replay");
  assert.equal(dog.check({ at: 3000, ...quiet, db: -20 }), false, "the replay sounds");
  assert.equal(dog.check({ at: 3250, ...quiet }), false);
  assert.equal(dog.check({ at: 5250, ...quiet }), "replay", "a new silence starts from the first step");
});

test("a page reloads at most once every 10 minutes: else the music is rebuilt again", () => {
  assert.equal(director.reloadAllowed(null, 0), true);
  assert.equal(director.reloadAllowed(1000, 1000 + 9 * 60_000), false);
  assert.equal(director.reloadAllowed(1000, 1000 + director.RELOAD_EVERY_MS), true);
  assert.equal(director.reloadAllowed("garbage", 5000), true, "an unreadable stamp does not block it");
  const dog = director.watchdog({ canReload: () => false });
  const quiet = { db: -90, running: true, muted: false };
  const stages = [];
  for (let at = 0; at <= 80_000; at += 250) {
    const stage = dog.check({ at, ...quiet });
    if (stage) stages.push([stage, at]);
  }
  assert.deepEqual(stages, [["replay", 2000], ["rebuild", 12_000], ["rebuild", 42_000], ["rebuild", 72_000]]);
});

// The engine itself, on the Tone stub: a transport stuck (paused, its ticks frozen) plays nothing, whatever the
// replay does; restart() starts it again from bar 0 and the current sheet's notes play again.
test("restart() on a stuck transport: the notes play again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { FM, withTone } = require("./helpers/music-sandbox.js");
  const stub = withTone({ timeline: true, bpm: 88 });
  const music = FM.music.create();
  music.set({ genre: "cumbia", vibe: "chill", bpm: 88 });
  await music.start();
  const sheet = sheets.generate({ genre: "cumbia", vibe: "chill", bpm: 88, minutes: 2, seed: 3 });
  music.playSheet(sheet);
  stub.step(16);
  assert.ok(stub.fired.length > 0, "it plays");
  stub.transport.pause();
  assert.equal(music.transportState(), "paused");
  let before = stub.fired.length;
  stub.step(32);
  assert.equal(stub.fired.length, before, "stuck: nothing plays");
  music.playSheet(sheet); // the replay goes through the same stuck transport
  stub.step(32);
  assert.equal(stub.fired.length, before, "the replay alone does not help");
  stub.Tone.getContext().state = "suspended";
  await music.restart(sheet);
  const tranqui = FM.genres.clampBpm("cumbia", 88 + (sheet.tempo_nudge || 0), sheet.style, "chill");
  assert.equal(stub.transport.bpm.at(stub.Tone.now()), tranqui, "restarted at cumbia tranqui's tempo, not ramping to it from the genre's");
  assert.equal(stub.Tone.getContext().state, "running", "the context resumed");
  assert.equal(music.transportState(), "started");
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 1, "only the new loop: the old ones are gone");
  before = stub.fired.length;
  stub.step(32);
  assert.ok(stub.fired.length - before >= 16, "the notes play again");
  assert.equal(stub.transport.bpm.value, FM.genres.clampBpm("cumbia", 88 + (sheet.tempo_nudge || 0), sheet.style, "chill"), "at the sheet's tempo");
  assert.ok(stub.transport.bpm.value <= 94, "inside cumbia tranqui's own range");
  t.mock.timers.reset();
});
