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
  assert.deepEqual(music.samples(), { ready: 0, total: 0, failed: 0 });
  assert.equal(music.level(), -Infinity);
  music.sea(1, 1); // nothing to do yet
  await music.start();
  assert.equal(stub.transport.events.filter((e) => e.repeat).length, 1, "the sheet's step loop");
  assert.ok(music.samples().total > 0);
  assert.equal(music.level(), -20);
  assert.equal(music.running(), true);
});

test("#389: samples() counts the sample files that failed to load; their instruments stay on synths", async () => {
  const stub = withTone({ loads: (url) => (/\/piano\//.test(url) ? "error" : true) });
  const music = FM.music.create({ samples: "/scene/samples/" });
  await music.start();
  for (let i = 0; i < 5; i++) await Promise.resolve(); // the buffers answer in microtasks
  const piano = Object.keys(FM.samples.pitched.piano).length;
  const s = music.samples();
  assert.equal(s.failed, piano, "every piano note refused");
  assert.equal(s.ready, s.total - 1, "every other instrument loaded");
  assert.ok(stub);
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

test("C2 (#462): the leaving track keeps its level until the arriving one's first bar and fades out over that bar", async (t) => {
  const { stub, music } = await engineWith(sheetOf("reggae"));
  // A track's fader: the first gain it builds that ramps up to 1.
  const fader = (from) => stub.nodes.slice(from).find((n) => n.type === "Gain" && n.params.gain && n.params.gain.events.some((e) => e[0] === "linearRampTo" && e[1] === 1));
  const leaving = fader(0);
  stub.clock.now = 10; // the leaving track came in long ago
  const built = stub.nodes.length;
  music.playSheet(sheetOf("reggae", { chords: ["F"] }));
  const arriving = fader(built);
  const comesIn = arriving.params.gain.events.find((e) => e[0] === "linearRampTo")[3];
  assert.equal(comesIn, 10.5, "the arriving track comes in on the next bar line");
  const out = leaving.params.gain.events.slice(-2);
  assert.deepEqual(out[0], ["hold", 10], "the leaving track's level held from now, no ramp cancelled back to an older value");
  assert.deepEqual(out[1], ["linearRampTo", 0, 3, 10.5], "to silence over the arriving track's first bar (80 bpm), from its bar line");
  // Disposed only once that bar is over.
  t.mock.timers.tick(3_400);
  assert.equal(leaving.disposed, false);
  t.mock.timers.tick(10_000);
  assert.equal(leaving.disposed, true);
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

// A sample bank that has every hit and nothing else: each drum lane is its own Sampler (named after it), the
// kick its synth, and the bass, comp and lead their synths, so what each role plays can be told apart.
function laneBank() {
  return { load() {}, pitched: () => null, layered: () => null, hasLayered: () => false, kit: () => null, hit: (name) => ({ name }), ready: () => 0, total: () => 0 };
}
// What sounded, by role (kick, each lane, "bass", "comp"), as [bar, step] onsets.
// `laneOf` names the lane a hit came from, where a lane plays another hit's samples (the güira, the timbales).
function onsetsByRole(stub, laneOf = (hit) => hit) {
  const six = 60 / stub.transport.bpm.value / 4;
  const roles = {};
  for (const e of stub.log) {
    const n = e.node;
    let role = null;
    if (e.method === "triggerAttack" && n.type === "Sampler") role = laneOf(n.options.urls.C4.name);
    else if (e.method !== "triggerAttackRelease") continue;
    else if (n.type === "MembraneSynth" && n.options.octaves === 6) role = "kick";
    else if (n.type === "NoiseSynth" && n.options.noise.type === "pink") role = "brush";
    else if (n.type === "MonoSynth") role = "bass";
    else if (n.type === "PolySynth" && n.args[1] && n.args[1].modulationIndex === 5) role = "comp"; // the rhodes
    if (!role) continue;
    // triggerAttack(note, time) and a noise's triggerAttackRelease(duration, time); the others (note, duration, time).
    const at = Math.floor((e.args[e.method === "triggerAttack" || role === "brush" ? 1 : 2] + 1e-9) / six);
    (roles[role] ||= []).push([Math.floor(at / 16), at % 16]);
  }
  return roles;
}
const onsetsOf = (line) => [...line].flatMap((c, i) => (c === "-" || c === "~" ? [] : [i]));
const inBar = (list, bar) => (list || []).filter(([b]) => b === bar).map(([, s]) => s);
const barOf = (line, bar) => (line.length === 32 ? line.slice((bar % 2) * 16, (bar % 2) * 16 + 16) : line);

test("every preset and groove: bar 1 plays the preset's grid per role, and the bass or comp varies within the 4-bar phrase (C2)", async () => {
  const saved = FM.instruments.create;
  FM.instruments.create = laneBank;
  try {
    for (const id of FM.genres.ORDER.filter(FM.genres.composable)) {
      const real = FM.genres.get(id);
      for (let gi = 0; gi < real.grooves.length; gi++) {
        const groove = real.grooves[gi];
        const label = `${id} ${groove.name}`;
        // The preset as is, without its random extras (crackle, hat triplets, dub throws) or a form that leaves a part out.
        genre("c2", JSON.parse(JSON.stringify({ ...real, id: "c2", fx: {}, arrangement: [] })));
        const stub = withTone({ bpm: real.tempo.sweet });
        const music = FM.music.create();
        music.set({ genre: "c2", vibe: "upbeat", bpm: real.tempo.sweet });
        await music.start();
        music.playSheet({ ...sheetOf("c2", { bars: 4, chords: ["C"], groove: gi, energy: 1, melody: "rest" }), vibe: "upbeat", instruments: { comp: "rhodes", lead: "flute", bass: "round" } });
        stub.step(64);
        // The güira's strokes come from the scraper lanes, the timbal's rimshot and hembra from the timbaleta lane.
        const lanes = Object.keys(groove.percussion);
        const laneOf = (hit) => (/^guira/.test(hit) ? (lanes.includes("guira") ? "guira" : hit.replace("guira", "guiro")) : /^timbal/.test(hit) ? "timbaleta" : hit);
        const roles = onsetsByRole(stub, laneOf);
        const muted = new Set(real.vibes.upbeat.mute);
        for (const [lane, line] of Object.entries(groove.percussion)) {
          if (muted.has(lane)) continue;
          assert.deepEqual(inBar(roles[lane], 0), onsetsOf(barOf(line, 0).slice(0, 16)), `${label}: ${lane} on bar 1`);
        }
        assert.deepEqual(inBar(roles.comp, 0), onsetsOf(barOf(groove.comp, 0)), `${label}: comp on bar 1`);
        if (groove.bass !== "walk") assert.deepEqual(inBar(roles.bass, 0), onsetsOf(groove.bass), `${label}: bass on bar 1`);
        // Bars 2-4 play the phrase's lines, and at least one of them is not bar 1 again.
        let varied = false;
        for (let bar = 1; bar < 4; bar++) {
          const comp = inBar(roles.comp, bar);
          assert.deepEqual(comp, onsetsOf(barOf(FM.music.phraseLine(groove, "comp", bar), bar)), `${label}: comp on bar ${bar + 1}`);
          if (JSON.stringify(comp) !== JSON.stringify(inBar(roles.comp, 0))) varied = true;
          if (groove.bass === "walk") continue;
          const bass = inBar(roles.bass, bar);
          assert.deepEqual(bass, onsetsOf(FM.music.phraseLine(groove, "bass", bar)), `${label}: bass on bar ${bar + 1}`);
          if (JSON.stringify(bass) !== JSON.stringify(inBar(roles.bass, 0))) varied = true;
        }
        assert.ok(varied, `${label}: the bass or the comp varies within the phrase`);
      }
    }
  } finally {
    FM.instruments.create = saved;
  }
});

test("phraseLine: the base on bars 1 and 3, the first variation on bar 2, the last on bar 4, the base when a role has none", () => {
  const groove = { bass: "R~~~~~~~--------", comp: "--x---x---x---x-", variations: [{ bass: "R~~~~~~~5~~~----" }, { bass: "R~~~~~~~5~~~--N-", comp: "--x---x---x-x-x-" }] };
  const lines = [0, 1, 2, 3].map((b) => FM.music.phraseLine(groove, "bass", b));
  assert.deepEqual(lines, ["R~~~~~~~--------", "R~~~~~~~5~~~----", "R~~~~~~~--------", "R~~~~~~~5~~~--N-"]);
  assert.equal(FM.music.phraseLine(groove, "comp", 1), "--x---x---x---x-", "bar 2's variation has no comp");
  assert.equal(FM.music.phraseLine(groove, "comp", 7), "--x---x---x-x-x-");
  assert.equal(FM.music.phraseLine({ bass: "walk", comp: "x-------", variations: [{ bass: "R~~~~~~~~~~~~~~~" }] }, "bass", 1), "walk", "a walking bass stays a walk");
  assert.equal(FM.music.phraseLine({ bass: "R", comp: "x" }, "bass", 3), "R", "no variations");
  // Three variations: bar 2 alternates the first two, bar 4 the last.
  const three = { bass: "A", comp: "x", variations: [{ bass: "B" }, { bass: "C" }, { bass: "D" }] };
  assert.deepEqual([1, 3, 5, 7].map((b) => FM.music.phraseLine(three, "bass", b)), ["B", "D", "C", "D"]);
});

test("named fills: each section end plays one of the genre's fills, picked in turn by the seeded dice", async () => {
  const saved = FM.instruments.create;
  FM.instruments.create = laneBank;
  try {
    genre("fills", preset({ fills: [{ name: "conga", lines: { conga: "--------xxxx----" } }, { name: "tumba", lines: { tumba: "------------xxxx" } }] }));
    const stub = withTone({ bpm: 80 });
    const music = FM.music.create();
    music.set({ genre: "fills", vibe: "chill", bpm: 80 });
    await music.start();
    const sections = Array.from({ length: 12 }, () => ({ name: "A", bars: 1, chords: ["C"], groove: 0, energy: 0.9, melody: "rest", fill: true }));
    music.playSheet({ ...sheetOf("fills"), sections });
    stub.step(12 * 16);
    const roles = onsetsByRole(stub);
    assert.ok(roles.conga && roles.tumba, "both fills play");
    for (const [bar, s] of [...roles.conga, ...roles.tumba]) assert.ok(s >= 8, `a fill starts at step 8 (bar ${bar} step ${s})`);
    const bars = (lane) => new Set(roles[lane].map(([b]) => b));
    for (const b of bars("conga")) assert.ok(!bars("tumba").has(b), `one fill per section end (bar ${b})`);
  } finally {
    FM.instruments.create = saved;
  }
});

// Whether a node's output reaches `target` through its connections (the stub connects its proxies, while the
// log and the node list keep the nodes themselves: a node is known by a mark set on it).
let marks = 0;
function reaches(node, target, seen = new Set()) {
  target.mark ||= `node${++marks}`;
  if (!node || typeof node !== "object" || seen.has(node)) return false;
  if (node.mark === target.mark) return true;
  seen.add(node);
  return (node.connected || []).some((next) => reaches(next, target, seen));
}
const midiOf = (f) => Math.round(69 + 12 * Math.log2(f / 440));

// The notes that reached the lead bus, grouped by the instant they start: [[midi, ...], ...].
async function leadChords(genreId, instruments) {
  const saved = FM.instruments.create;
  FM.instruments.create = laneBank;
  try {
    const stub = withTone({ bpm: 90 });
    const music = FM.music.create();
    music.set({ genre: genreId, vibe: "chill", bpm: 90 });
    await music.start();
    const motif = [{ degree: 0, len: 2 }, { degree: 2, len: 2 }, { degree: 4, len: 4 }, { degree: 5, len: 2 }, { degree: 7, len: 2 }, { degree: null, len: 2 }, { degree: 3, len: 2 }];
    music.playSheet({ ...sheetOf(genreId, { bars: 4, chords: ["Am", "Dm", "E7", "Am"], energy: 0.9, melody: "motif" }, { instruments }), key: "A", mode: "minor", motif });
    const leadBus = stub.nodes.filter((n) => n.type === "EQ3")[3]; // the buses: drums, bass, comp, lead
    stub.step(64);
    const byTime = new Map();
    for (const e of stub.log) {
      if (e.method !== "triggerAttackRelease" || !reaches(e.node, leadBus)) continue;
      const key = e.args[2].toFixed(6);
      byTime.set(key, [...(byTime.get(key) || []), ...[].concat(e.args[0]).map(midiOf)]);
    }
    return { stub, chords: [...byTime.values()] };
  } finally {
    FM.instruments.create = saved;
  }
}

test("cumbia's second voice: every lead note has another a third or a sixth under it, at the same time (C4)", async () => {
  const preset = FM.genres.get("cumbia");
  assert.equal(preset.melody.secondVoice.interval, "third");
  assert.equal(preset.melody.secondVoice.below, true);
  const { chords } = await leadChords("cumbia", { comp: "piano", lead: "clarinet", bass: "electric" });
  assert.ok(chords.length >= 16, `${chords.length} lead notes`);
  for (const notes of chords) {
    const top = Math.max(...notes);
    const under = notes.filter((m) => m !== top).map((m) => top - m);
    assert.ok(under.some((d) => [3, 4, 8, 9].includes(d)), `lead ${top} with ${JSON.stringify(notes)}`);
  }
});

test("a genre without a second voice plays its lead alone, and a sixth sounds 8 or 9 semitones under", async () => {
  const alone = await leadChords("reggae", { comp: "piano", lead: "melodica", bass: "electric" });
  assert.ok(alone.chords.length > 0);
  for (const notes of alone.chords) assert.equal(notes.length, 1, JSON.stringify(notes));
  genre("sixths", preset({ melody: { ...base.melody, sparse: 0, secondVoice: { interval: "sixth", below: true, prob: 1 } } }));
  const { chords } = await leadChords("sixths", { comp: "piano", lead: "flute", bass: "electric" });
  assert.ok(chords.length >= 16);
  for (const notes of chords) assert.ok([8, 9].includes(Math.max(...notes) - Math.min(...notes)), JSON.stringify(notes));
});

test("the accordion, the keyboard stabs and the second voice reach the master through the 4.5 kHz shelf and the 10 kHz low-pass (C6)", async () => {
  const preset = FM.genres.get("cumbia");
  // The keyboard's synth stand-in (until its samples load) is the keyboard stabs.
  assert.ok(preset.instruments.comp.includes("keyboard") && preset.instruments.lead.includes("accordion"));
  assert.ok(FM.genres.get("cuarteto").instruments.comp.includes("keyboard"));
  const { stub } = await leadChords("cumbia", { comp: "keyStabs", lead: "accordion", bass: "electric" });
  const of = (type) => stub.nodes.filter((n) => n.type === type);
  const shelf = of("Filter").find((f) => f.options.type === "highshelf" && f.options.frequency === 4500 && f.options.gain === -6);
  const air = of("Filter").find((f) => f.options.type === "lowpass" && f.options.frequency === 10000);
  assert.ok(shelf && air, "the master's tone shaping");
  assert.ok(reaches(shelf, air) && reaches(air, of("WaveShaper").find((n) => n.connected.includes("destination"))), "shelf → low-pass → the speakers");
  const [, , compBus, leadBus] = of("EQ3");
  const sources = (bus) => [...new Set(stub.log.filter((e) => e.method === "triggerAttackRelease" && reaches(e.node, bus)).map((e) => e.node))];
  // The accordion: an FM reed and a musette saw layered, through its formants, a low-pass at 3.2 kHz at most and the bellows (an LFO on a gain).
  const lead = sources(leadBus);
  const fm = lead.filter((n) => n.type === "FMSynth");
  assert.equal(fm.length, 2, "the accordion's FM reed: one for the lead, one for its second voice");
  assert.ok(lead.some((n) => n.type === "Synth" && n.options.oscillator.type === "fatsawtooth"), "the musette layer");
  const formant = of("Filter").find((f) => f.options.type === "peaking" && f.options.frequency === 850);
  const reedLow = of("Filter").find((f) => f.options.type === "lowpass" && f.options.frequency <= 3200 && reaches(f, leadBus) && lead.some((n) => reaches(n, f)));
  const bellows = of("Gain").find((g) => reaches(g, leadBus) && of("LFO").some((l) => l.connected.includes(g.params.gain)));
  assert.ok(formant && reedLow && bellows && reaches(reedLow, bellows), "formants, low-pass and the bellows");
  // The keyboard stabs: a short layered chord (a square body and a sawtooth bite) on a fixed bank of mono synths,
  // built once: no FM voice and no polyphonic layer on the comp's busy grid.
  const comp = sources(compBus);
  assert.ok(comp.length >= 2 && comp.length <= 12 && comp.every((n) => n.type === "Synth"), `the keyboard stabs played (${comp.map((n) => n.type)})`);
  assert.ok(comp.some((n) => n.options.oscillator.type === "square") && comp.some((n) => n.options.oscillator.type === "sawtooth"), "a body and a bite");
  for (const stab of comp) assert.ok(stab.options.envelope.sustain === 0 && stab.options.envelope.decay <= 0.3, "short");
  assert.equal(of("PolySynth").filter((n) => reaches(n, compBus)).length, 0, "no polyphonic layer");
  for (const node of [...lead, ...comp]) assert.ok(reaches(node, shelf) && reaches(node, air), `${node.type} goes through the tone shaping`);
});

// A second accordion for the second voice doubled every note's work on the page's main thread, and polyphonic
// layers built and connected a voice every few notes (each connection walks the whole graph): either stalled the
// scene when the page runs slower (the end-to-end suite under coverage). The lead and the third under it each
// play their own mono reeds, built once, into the lead's one accordion body.
test("the accordion's second voice plays on the lead's own accordion: one bellows, one set of formants, mono reeds", async () => {
  const { stub, chords } = await leadChords("cumbia", { comp: "piano", lead: "accordion", bass: "electric" });
  const of = (type) => stub.nodes.filter((n) => n.type === type);
  const leadBus = of("EQ3")[3];
  assert.equal(of("LFO").length, 1, "one bellows");
  assert.equal(of("Filter").filter((f) => f.options.type === "peaking" && f.options.frequency === 850).length, 1, "one body formant");
  const layers = [...new Set(stub.log.filter((e) => e.method === "triggerAttackRelease" && reaches(e.node, leadBus)).map((e) => e.node))];
  assert.ok(layers.length > 0 && layers.length <= 6 && layers.every((n) => n.type === "FMSynth" || n.type === "Synth"), `mono reeds, three a part (${layers.map((n) => n.type)})`);
  assert.equal(of("PolySynth").filter((n) => reaches(n, leadBus)).length, 0, "no polyphonic layer");
  const withThird = chords.filter((notes) => {
    const top = Math.max(...notes);
    return notes.some((m) => [3, 4].includes(top - m));
  });
  assert.ok(withThird.length >= 16, `the second voice still plays a third under the lead (${withThird.length} of ${chords.length})`);
});
