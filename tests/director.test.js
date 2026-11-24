// Never silence: a change of music plays a bridge at once, a stale sheet is dropped, and the watchdog starts the
// generator after 2 s without sound.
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

test("the watchdog fires after 2 s of silence while the audio runs, and only then", () => {
  const dog = director.watchdog();
  const quiet = { db: -90, running: true, muted: false };
  assert.equal(dog.check({ at: 0, ...quiet }), false);
  assert.equal(dog.check({ at: 1500, ...quiet }), false);
  assert.equal(dog.check({ at: 1600, ...quiet, db: -20 }), false, "sound resets it");
  assert.equal(dog.check({ at: 2000, ...quiet }), false);
  assert.equal(dog.check({ at: 4000, ...quiet }), true);
  assert.equal(dog.check({ at: 4100, ...quiet }), false, "one rescue, then another 2 s");
  const muted = director.watchdog();
  assert.equal(muted.check({ at: 0, ...quiet, muted: true }), false);
  assert.equal(muted.check({ at: 5000, ...quiet, muted: true }), false, "muted is not silence");
  const fresh = director.watchdog();
  fresh.hold(0, 8000); // a track coming in from silence
  assert.equal(fresh.check({ at: 0, ...quiet }), false);
  assert.equal(fresh.check({ at: 7000, ...quiet }), false, "held while the new track fades in");
  assert.equal(fresh.check({ at: 8500, ...quiet }), false);
  assert.equal(fresh.check({ at: 10600, ...quiet }), true);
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
