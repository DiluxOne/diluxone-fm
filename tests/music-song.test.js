// The music engine playing whole songs on a Tone stub: every comp, lead and bass instrument, from samples and
// from their synths, through every section kind, melody development, groove token, fill, feel and surprise.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FM, genre, withTone, played } = require("./helpers/music-sandbox.js");

const base = FM.genres.get("reggae");
const COMPS = ["piano", "rhodes", "vibes", "marimba", "harp", "kalimba", "nylon", "stabs", "skank", "organ", "pad"];
const LEADS = ["flute", "clarinet", "trumpet", "sax", "vibes", "marimba", "kalimba", "accordion", "melodica", "pluck", "piano"];
const BASSES = ["upright", "electric", "round", "punch", "synth"];

// Every lane, every token.
const busy = {
  name: "busy",
  percussion: {
    kick: "x---x---x---x---", snare: "----x-------x---", snareGhost: "..-.-.-.-.-.-.-.", hat: "o-o-o-o-o-o-o-o-", hatSoft: "-o-o-o-o-o-o-o-o",
    hatOpen: "--o---o---o---o-", hatPedal: "----x-------x---", rim: "x--x--x---x--x--x--x--x---x--x--", ride: "x---x---x---x---", rideBell: "--x---x---x---x-",
    clap: "----x-------x---", brush: "x-x-x-x-x-x-x-x-", conga: "x---x---x---x---", congaSlap: "--x---x---x---x-", quinto: "-x-x-x-x-x-x-x-x",
    tumba: "------x-------x-", bongoHigh: "x-x-x-x-x-x-x-x-", bongoLow: "-x-x-x-x-x-x-x-x", guiroShort: "--o---o---o---o-", guiroLong: "x---x---x---x---",
    claves: "x--x--x---x-x---", cowbell: "x---x---x---x---", cowbellMuted: "--x---x---x---x-", shakerDown: "o.o.o.o.o.o.o.o.", shakerUp: "-o-o-o-o-o-o-o-o",
    tambourine: "--o---o---o---o-", cajonBass: "x-------x-------", cajonSlap: "----x-------x---", crash: "x---------------", mystery: "x---------------",
  },
  bass: "R~3-5-7-8-2-4-6-",
  comp: "X~~-x-b-m-x~xbm-",
  bubble: "-x-xx-x--x-xx-x-",
};
function busyPreset(over = {}) {
  return JSON.parse(
    JSON.stringify({
      ...base,
      id: "busy",
      grooves: [busy, { ...busy, name: "walk", bass: "walk", comp: "x--x--x---x--x--x--x--x---x--x--", arp: 2, dub: true }, { ...busy, name: "approach", bass: "R~~~a~~~d~~~N~~~", swing: { type: "swing8", amount: 0.667 } }],
      fills: { snare: "--------o-.-x-oo", kick: "--------x-----x-" },
      fx: { crackle: 1, hatTriplets: 1, dubThrows: 1, arpOwnsMelody: true },
      mix: { ...base.mix, sidechain: { depth: 0.6, buses: ["bass", "comp"] }, buses: { ...base.mix.buses, lead: { ...base.mix.buses.lead, comp: [-20, 3] } } },
      melody: { ...base.melody, sparse: 0.2 },
      vibes: { ...base.vibes, night: { ...base.vibes.night, mute: ["shakerDown", "kick"] } },
      surprises: ["half_time", "double_time"],
      arrangement: [{ section: "intro", bars: 1, layers: ["perc", "bass"], energy: 0.4 }],
      ...over,
    }),
  );
}
function song(id, instruments) {
  return {
    title: "Prueba",
    genre: id,
    vibe: "chill",
    key: "C",
    mode: "dorian",
    tempo_nudge: 2,
    instruments,
    motif: [{ degree: 0, len: 2 }, { degree: null, len: 2 }, { degree: 4, len: 4 }, { degree: 7, len: 4 }, { degree: -2, len: 4 }],
    sections: [
      { name: "intro", bars: 1, chords: ["Cmaj7"], groove: 0, energy: 0.35, melody: "rest", fill: false },
      { name: "A", bars: 2, chords: ["Am7", "D7"], groove: 0, energy: 0.8, melody: "motif", fill: true },
      { name: "B", bars: 2, chords: ["Fmaj7", "E7b9"], groove: 1, energy: 0.9, melody: "answer", fill: false },
      { name: "solo", bars: 2, chords: ["Dm7", "G13"], groove: 2, energy: 0.95, melody: "solo", fill: false },
      { name: "C", bars: 2, chords: ["Bbmaj9", "Em7b5"], groove: 1, energy: 0.6, melody: "sequence_up", fill: false },
      { name: "break", bars: 1, chords: ["Csus"], groove: 0, energy: 0.2, melody: "rhythm_shift", fill: false },
      { name: "A", bars: 2, chords: ["Cm6", "Fdim7"], groove: 2, energy: 0.7, melody: "invert", fill: false },
      { name: "B", bars: 1, chords: ["C9"], groove: 0, energy: 0.75, melody: "sequence_down", fill: false },
      { name: "A", bars: 1, chords: ["Cm9"], groove: 0, energy: 0.8, melody: "vary", fill: false },
      { name: "outro", bars: 1, chords: ["C6"], groove: 0, energy: 0.4, melody: "motif", fill: false },
    ],
    surprises: [{ bar: 1, kind: "key_up" }, { bar: 2, kind: "stop_time" }, { bar: 3, kind: "half_time" }, { bar: 5, kind: "double_time" }, { bar: 9, kind: "drum_break" }, { bar: 12, kind: "key_down" }],
  };
}

test.beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] }));
test.afterEach((t) => t.mock.timers.reset());

for (const loads of [true, false]) {
  for (let i = 0; i < COMPS.length; i++) {
    const instruments = { comp: COMPS[i], lead: LEADS[i], bass: BASSES[i % BASSES.length] };
    test(`a whole song plays (${loads ? "samples" : "synths"}): ${instruments.comp}, ${instruments.lead}, ${instruments.bass}`, async () => {
      genre("busy", busyPreset());
      const stub = withTone({ bpm: 80, loads });
      const music = FM.music.create();
      music.set({ genre: "busy", vibe: "chill", bpm: 80 });
      await music.start();
      music.playSheet(song("busy", instruments));
      stub.step(16 * 20); // past the outro: the song loops from its first body section
      const notes = stub.log.filter((e) => /^trigger/.test(e.method)).length + played(stub).length;
      assert.ok(notes > 100, `${notes} notes`);
      // A vibe change applies on the next bar (the night mutes the kick and the shaker).
      music.set({ genre: "busy", vibe: "night", bpm: 80 });
      stub.fireOnce(stub.clock.now + 1);
      stub.step(16 * 2);
      music.set({ genre: "busy", vibe: "night", bpm: 80 }); // nothing changed: nothing to do
      assert.equal(stub.transport.events.filter((e) => !e.repeat).length, 0);
    });
  }
}

test("the arpeggio takes over the melody in loud sections when the genre says so", async () => {
  genre("arp", busyPreset({ grooves: [{ ...busy, arp: 1 }, busy, busy] }));
  const stub = withTone({ bpm: 80 });
  const music = FM.music.create();
  music.set({ genre: "arp", vibe: "upbeat", bpm: 80 });
  await music.start();
  const s = song("arp", { comp: "pad", lead: "pluck", bass: "synth" });
  s.sections = [{ name: "A", bars: 2, chords: ["Am"], groove: 0, energy: 1, melody: "motif", fill: false }];
  s.surprises = [];
  music.playSheet(s);
  stub.step(32);
  assert.ok(stub.log.some((e) => e.type === "Synth" || e.type === "PolySynth"));
});
