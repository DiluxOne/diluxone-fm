// The music engine (scene/music.js) in Node, on a Tone stub: the master chain, a sheet's notes step by step
// (grooves, tokens, fills, feels, arrangement), the mix, the tempo, the crossfade and the loudness steering.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FM, genre, withTone, played } = require("./helpers/music-sandbox.js");

// A preset to test with: reggae's, with lines we choose.
const base = FM.genres.get("reggae");
function preset(over = {}) {
  return JSON.parse(JSON.stringify({ ...base, ...over, id: "t" }));
}
// A sheet of `bars` bars of one section, chord C.
function sheetOf(genreId, section = {}, extra = {}) {
  return {
    title: "Prueba",
    genre: genreId,
    vibe: "chill",
    key: "C",
    mode: "major",
    tempo_nudge: 0,
    instruments: { comp: "piano", lead: "flute", bass: "upright", ...(extra.instruments || {}) },
    motif: [{ degree: 0, len: 4 }, { degree: 2, len: 4 }, { degree: 4, len: 8 }],
    sections: [{ name: "A", bars: 4, chords: ["C", "G7"], groove: 0, energy: 0.8, melody: "motif", fill: false, ...section }],
    surprises: extra.surprises || [],
  };
}

async function engineWith(sheet, options = {}) {
  const stub = withTone({ bpm: 80, ...options.tone });
  const music = FM.music.create();
  music.set({ genre: sheet.genre, vibe: sheet.vibe, bpm: 80 });
  await music.start();
  music.playSheet(sheet, options.onStart);
  return { stub, music };
}

const urls = (stub, part) => played(stub).filter((p) => p.url.includes(part));

test.beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] }));
test.afterEach((t) => t.mock.timers.reset());

test("the master: room, glue, warmth, the tone shaping, a limiter and a -1 dBFS ceiling to the speakers", async () => {
  const { stub } = await engineWith(sheetOf("reggae"));
  const of = (type) => stub.nodes.filter((n) => n.type === type);
  const ceiling = of("WaveShaper").find((n) => n.connected.includes("destination"));
  assert.ok(ceiling, "the soft clip goes to the speakers");
  assert.ok(Math.abs(ceiling.args[0](10)) <= 0.89 + 1e-9, "nothing passes -1 dBFS");
  assert.deepEqual(of("Limiter")[0].args, [-2]);
  const shelf = of("Filter").find((f) => f.options.type === "highshelf");
  assert.equal(shelf.options.frequency, 4500);
  assert.equal(shelf.options.gain, -6, "the #28 shaping");
  assert.ok(of("Filter").some((f) => f.options.type === "lowpass" && f.options.frequency === 10000));
  // The room is an impulse response made here: early reflections and a tail, both channels.
  const room = of("Convolver")[0].args[0].get();
  for (const ch of [0, 1]) assert.ok(room.getChannelData(ch).some((x) => x !== 0), `channel ${ch}`);
});

test("a sheet before the audio starts waits, and plays when it starts", async () => {
  const stub = withTone();
  const music = FM.music.create();
  const sheet = sheetOf("reggae");
  music.playSheet(sheet);
  assert.equal(music.current(), sheet);
  assert.deepEqual(music.samples(), { ready: 0, total: 0 });
  assert.equal(music.level(), -Infinity);
  music.sea(1, 1); // nothing to do yet
  await music.start();
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 1, "the sheet's step loop");
  assert.ok(music.samples().total > 0);
  assert.equal(music.level(), -20);
  assert.equal(music.running(), true);
});

test("the track fades in from the next bar on the audio clock, and says when it started", async (t) => {
  let started = 0;
  const { stub } = await engineWith(sheetOf("reggae"), { onStart: () => started++ });
  const fader = stub.nodes.find((n) => n.type === "Gain" && n.params.gain && n.params.gain.events.some((e) => e[0] === "linearRampTo" && e[1] === 1));
  const ramp = fader.params.gain.events.find((e) => e[0] === "linearRampTo");
  assert.equal(ramp[3], 0.5, "from the next bar line (no transport callback)");
  assert.equal(started, 0);
  stub.clock.now = 0.5;
  t.mock.timers.tick(600);
  assert.equal(started, 1);
});

test("the next bar too far away (a broken clock) starts the track right away", async () => {
  const { stub } = await engineWith(sheetOf("reggae"), { tone: { nextBar: 99 } });
  const fader = stub.nodes.find((n) => n.type === "Gain" && n.params.gain && n.params.gain.events.some((e) => e[0] === "linearRampTo" && e[1] === 1));
  const ramp = fader.params.gain.events.find((e) => e[0] === "linearRampTo");
  assert.ok(ramp[3] < 1, `starts at ${ramp[3]}`);
});

test("one-drop reggae: the kick and the rim on beat 3 only, sampled from the studio kit", async () => {
  genre("t1", preset({ grooves: [{ name: "drop", percussion: { kick: "--------x-------", rim: "--------x-------" }, bass: "R~~~~~~~--------", comp: "----x-------x---" }, ...base.grooves.slice(1, 3)], fills: {} }));
  const { stub } = await engineWith(sheetOf("t1"));
  stub.step(16);
  const kicks = urls(stub, "kits/studio/kick");
  assert.equal(kicks.length, 1);
  const six = 60 / 80 / 4;
  assert.ok(Math.abs(kicks[0].at - 8 * six) < 0.02, `kick at ${kicks[0].at}`);
  assert.equal(urls(stub, "kits/studio/rim").length, 1);
});

test("a straight groove: no step is late", async () => {
  genre("t2", preset({ swing: { type: "straight", amount: 0, humanize: 0 }, grooves: [{ name: "s", percussion: { hat: "xxxxxxxxxxxxxxxx" }, bass: "----------------", comp: "----------------" }, ...base.grooves.slice(1, 3)], fills: {} }));
  const { stub } = await engineWith(sheetOf("t2"));
  stub.step(16);
  const six = 60 / 80 / 4;
  const hats = urls(stub, "kits/studio/hat/");
  assert.equal(hats.length, 16);
  hats.forEach((h, i) => assert.ok(Math.abs(h.at - i * six) < 1e-9, `hat ${i} at ${h.at}`));
});

test("a new track crossfades: the old one fades out and is disposed with its step loop", async (t) => {
  const { stub, music } = await engineWith(sheetOf("reggae"));
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 1);
  music.playSheet(sheetOf("reggae", { chords: ["F"] }));
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 2, "both play during the crossfade");
  t.mock.timers.tick(30_000);
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 1, "the old loop is gone");
  assert.ok(stub.nodes.some((n) => n.disposed), "its nodes are disposed");
  // The buffer sources free themselves when they end.
  stub.step(16);
  const source = played(stub)[0].node;
  source.onended();
  assert.ok(source.disposed);
});

test("one tempo ramp at a time: a change during a ramp waits for it to end", async (t) => {
  const { stub, music } = await engineWith(sheetOf("reggae"));
  const ramps = () => stub.transport.bpm.events.filter((e) => e[0] === "rampTo");
  stub.clock.now = 10; // the track's own ramp (into reggae's range) is over
  const before = ramps().length;
  music.set({ genre: "reggae", vibe: "chill", bpm: 70 });
  assert.equal(ramps().length, before + 1);
  stub.clock.now = 11; // still inside the 4 s ramp
  music.set({ genre: "reggae", vibe: "chill", bpm: 66 });
  music.set({ genre: "reggae", vibe: "chill", bpm: 64 });
  assert.equal(ramps().length, before + 1, "no overlapping ramp");
  stub.clock.now = 15;
  t.mock.timers.tick(4100);
  assert.equal(ramps().length, before + 2, "the waiting change ramps after");
  assert.equal(ramps().at(-1)[1], 64);
});

test("the loudness steering: a loud mix comes down, a pause is not pumped up", async (t) => {
  const loud = await engineWith(sheetOf("reggae"), { tone: { meter: -10 } });
  t.mock.timers.tick(5000);
  const auto = (stub) => stub.nodes.find((n) => n.type === "Gain" && n.params.gain && n.params.gain.events.some((e) => e[0] === "target" && e[3] === 1.5));
  const steps = auto(loud.stub).params.gain.events.filter((e) => e[0] === "target");
  assert.ok(steps.at(-1)[1] < 1, "turned down");
  const quiet = await engineWith(sheetOf("reggae"), { tone: { meter: -80 } });
  t.mock.timers.tick(5000);
  assert.equal(auto(quiet.stub), undefined, "a pause holds the gain");
});

test("the sea follows the breakers", async () => {
  const { stub, music } = await engineWith(sheetOf("reggae"));
  music.sea(1, 0.5);
  const ramps = stub.nodes.filter((n) => n.type === "Gain" && n.params.gain && n.params.gain.events.some((e) => e[0] === "rampTo"));
  assert.equal(ramps.length, 2, "the rumble and the foam");
});

test("without Tone (no audio in this page) nothing starts", async () => {
  const { root } = require("./helpers/music-sandbox.js");
  const saved = root.Tone;
  root.Tone = undefined;
  const music = FM.music.create();
  await music.start();
  assert.equal(music.running(), false);
  root.Tone = saved;
});
