// The night the music went quiet (#347): after an hour of bossa (64 bpm) the block changed to cumbia, and the
// new tracks never sounded. Tone 15 reads "@1m" as the next bar's AudioContext time and turns it into ticks at
// the current bpm: after an hour at another tempo that tick is minutes ahead of the transport, so the new part's
// step loop waited in silence while the old one faded out. On the Tone stub's tick timeline
// (tests/helpers/tone-stub.js), a block change keeps the music sounding.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FM, withTone } = require("./helpers/music-sandbox.js");

test.beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] }));
test.afterEach((t) => t.mock.timers.reset());

const bar = (bpm) => 240 / bpm;

function sheet(genre, vibe, extra = {}) {
  return FM.sheet.generate({ genre, vibe, bpm: FM.genres.get(genre).vibes[vibe].bpm, minutes: 4, seed: 7, ...extra });
}

// The scene's own pace: one sixteenth at a time, the timers moving with the audio clock.
function runner(t, stub) {
  return function run(seconds) {
    const end = stub.clock.now + seconds;
    while (stub.clock.now < end) {
      const from = stub.clock.now;
      stub.step(1, from);
      stub.fireOnce(from);
      const six = 60 / stub.transport.bpm.at(from) / 4;
      stub.clock.now = from + six;
      t.mock.timers.tick(six * 1000);
    }
  };
}

// The longest stretch with no step loop sounding: a loop sounds from its first step until the next track's
// crossfade (two bars) is over.
function longestSilence(stub, switches, from, to) {
  const audible = [];
  switches.forEach((s, i) => {
    const until = i + 1 < switches.length ? switches[i + 1].at + 2 * bar(switches[i + 1].bpm) : Infinity;
    for (const f of stub.fired) if (f.id === s.id && f.time >= from && f.time <= to && f.time <= until) audible.push(f.time);
  });
  audible.sort((a, b) => a - b);
  let worst = audible.length ? audible[0] - from : to - from;
  for (let i = 1; i < audible.length; i++) worst = Math.max(worst, audible[i] - audible[i - 1]);
  return Math.max(worst, audible.length ? to - audible.at(-1) : 0);
}

async function blockChange(t, toneOptions = {}) {
  const stub = withTone({ timeline: true, bpm: 64, ...toneOptions });
  const run = runner(t, stub);
  const music = FM.music.create();
  music.set({ genre: "bossa", vibe: "chill", bpm: 64 });
  await music.start();
  const switches = [];
  const play = (s) => {
    music.playSheet(s);
    const loops = stub.transport.events.filter((e) => e.repeat);
    switches.push({ id: loops.at(-1).id, at: stub.clock.now, bpm: stub.transport.bpm.value });
  };
  play(sheet("bossa", "chill"));
  run(20);
  // An hour of bossa on air: the transport runs on, its ticks at 64 bpm.
  stub.clock.now = 3600;
  t.mock.timers.tick(3_580_000);
  run(10);
  const change = stub.clock.now;
  // The block closes: cumbia arriba, a bridge at once, then the composer's sheet with its tempo nudge.
  music.set({ genre: "cumbia", vibe: "upbeat", bpm: 98 });
  play(sheet("cumbia", "upbeat"));
  run(25);
  play({ ...sheet("cumbia", "upbeat", { seed: 8 }), tempo_nudge: 3 });
  run(60);
  return { stub, switches, change };
}

test("a block change from bossa to cumbia keeps the music sounding: each new loop plays within 2 bars", async (t) => {
  const { stub, switches, change } = await blockChange(t);
  for (const s of switches.slice(1)) {
    const first = stub.fired.find((f) => f.id === s.id);
    assert.ok(first, `the loop of the track started at ${s.at.toFixed(1)} s never played`);
    const wait = first.time - s.at;
    assert.ok(wait <= 2 * bar(s.bpm) + 1e-6, `the track started at ${s.at.toFixed(1)} s waited ${wait.toFixed(1)} s for its first note`);
  }
  const worst = longestSilence(stub, switches, change, stub.clock.now);
  assert.ok(worst <= 2, `the music bus was silent for ${worst.toFixed(1)} s`);
});

test("the vibe change waits for the next bar, not for a tick minutes ahead", async (t) => {
  const stub = withTone({ timeline: true, bpm: 64 });
  const run = runner(t, stub);
  const music = FM.music.create();
  music.set({ genre: "bossa", vibe: "chill", bpm: 64 });
  await music.start();
  music.playSheet(sheet("bossa", "chill"));
  run(5);
  stub.clock.now = 3600;
  t.mock.timers.tick(3_595_000);
  music.set({ genre: "bossa", vibe: "chill", bpm: 74 });
  run(10); // the tempo ramp is over: the transport plays at 74 now
  music.set({ genre: "bossa", vibe: "upbeat", bpm: 74 });
  const once = stub.transport.events.find((e) => !e.repeat);
  const ahead = once.startTick - stub.transport.getTicksAtTime(stub.clock.now);
  assert.ok(ahead >= 0 && ahead <= stub.PPQ * 4 * 2, `the vibe waits ${ahead.toFixed(0)} ticks`);
});

test("nothing inside a transport callback is scheduled without the callback's time (Tone's warning)", async (t) => {
  // Without samples every part plays on its synth, built inside the step loop (the rhodes with its tremolo).
  for (const loads of [true, false]) {
    const { stub } = await blockChange(t, { loads });
    assert.deepEqual(stub.untimed, [], `with samples ${loads ? "loaded" : "missing"}`);
  }
  const stub = withTone({ timeline: true, bpm: 64, loads: false });
  const music = FM.music.create();
  music.set({ genre: "bossa", vibe: "chill", bpm: 64 });
  await music.start();
  const rhodes = sheet("bossa", "chill");
  music.playSheet({ ...rhodes, instruments: { ...rhodes.instruments, comp: "rhodes" } });
  runner(t, stub)(20);
  assert.deepEqual(stub.untimed, [], "the rhodes' tremolo starts on the callback's clock");
});
