// Builds scene/samples/ from CC0 libraries: VSCO 2 Community Edition and the Versilian Community Sample Library
// (VCSL) by Versilian Studios for the melodic instruments and the percussion, and, for the drum kits and the
// basses (velocity layers × round robins), Virtuosity Drums (Versilian Studios and Karoryfer Samples) and
// Karoryfer Samples' Swirly Drums (brushes), Sneakybass (upright) and Swagbass (electric, flatwounds).
// Dev-time only: the scene never fetches anything at runtime.
// It downloads the chosen WAVs (pinned to a commit of each library), trims them, makes them mono OGG and writes
// scene/samples/samples.js, the map Tone.Sampler reads, and scene/samples/INVENTORY.json, the license record of
// every file (source URL, license, author, checksums) kept as evidence against false copyright claims.
// The Latin instruments (#372) come from more FreePats banks (button accordion, fingered electric bass, clean
// electric guitar, and a square synth lead turned into the cumbia/cuarteto keyboard patch here), VSCO's solo
// violin, and Freesound for what no CC0 library has (timbales, güira, bombo legüero): each Freesound sound
// pinned by its id, its uploader, its page and the sha256 of the preview downloaded, which the build checks.
// Estelita's barks (#371) are Freesound recordings too, CC0 on their pages: short takes cut from them (BARKS).
// Usage: node scripts/build-samples.js [--check] [--inventory] [--force]   (needs ffmpeg with libvorbis)
//   --check      verifies each pitched sample's pitch against its note name
//   --inventory  only rewrites INVENTORY.json for the files already built
//   --force      rebuilds every file; without it a file already shipped and matching its inventory entry is
//                kept as is (an ffmpeg of another version would encode the same source to other bytes)
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "scene", "samples");
const CACHE = path.join(require("node:os").tmpdir(), "diluxone-fm-samples-cache");
// Every library is CC0 1.0 (public domain dedication; its LICENSE file says so), pinned to the commit used.
const LIBRARIES = {
  vsco: {
    name: "VSCO 2 Community Edition",
    repo: "https://github.com/sgossner/VSCO-2-CE",
    commit: "440300901dfe9275fd84e0b7763af1f8443ae62e",
    author: "Versilian Studios (Sam Gossner and contributors)",
  },
  vcsl: {
    name: "Versilian Community Sample Library (VCSL)",
    repo: "https://github.com/sgossner/VCSL",
    commit: "c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e",
    author: "Versilian Studios (Sam Gossner and contributors)",
  },
  virtuosity: {
    name: "Virtuosity Drums",
    repo: "https://github.com/sfzinstruments/virtuosity_drums",
    commit: "9f04cf9a734527edfbb0a4eee1f674e45bbf71bc",
    author: "Versilian Studios and Karoryfer Samples",
    licenseFile: "LICENSE",
  },
  swirly: {
    name: "Swirly Drums",
    repo: "https://github.com/sfzinstruments/karoryfer.swirly-drums",
    commit: "c40dafe0011cb2e54c0c220ff0fa308a11fc60f5",
    author: "Karoryfer Samples",
    licenseFile: "license",
  },
  sneaky: {
    name: "Sneakybass",
    repo: "https://github.com/sfzinstruments/karoryfer.sneakybass",
    commit: "cc1a67e5c913678b85eaad1a3b5cb180d3be3e2d",
    author: "Karoryfer Samples",
    licenseFile: "LICENSE",
  },
  freepats: {
    name: "FreePats Spanish classical guitar",
    repo: "https://github.com/freepats/spanish-classical-guitar",
    commit: "6f4eb1b092acc88f5448cea1a0001bd07b971af8",
    author: "Roberto Gordo Saez (FreePats project)",
    licenseFile: "LICENSE",
  },
  accordion: {
    name: "FreePats Button Accordion HN",
    repo: "https://github.com/freepats/button-accordion-HN",
    commit: "d70d16456fd99305d1c24c612b205ab38846eb0f",
    author: "Jeff Stauffer (recording) and michael02022 (processing), FreePats project",
    licenseFile: "LICENSE.txt",
  },
  fingerBass: {
    name: "FreePats Finger Bass YR",
    repo: "https://github.com/freepats/electric-bass-YR",
    commit: "8dcb7ea9116f417273ef8c030d15e7b3aa654301",
    author: "Andrea Biasior (FreePats project)",
    licenseFile: "LICENSE.txt",
  },
  cleanGuitar: {
    name: "FreePats Electric Guitar FSBS (clean)",
    repo: "https://github.com/freepats/electric-guitar-FSBS-clean",
    commit: "192cf0d9bf2c4ba6ead8e3524ba3f78818e4fe91",
    author: "FreePats project",
    licenseFile: "LICENSE.txt",
  },
  square: {
    name: "FreePats Synth Lead Square",
    repo: "https://github.com/freepats/synth-square",
    commit: "6d204b085af42f023770a3add2eeea9f9dbc5f14",
    author: "Roberto Gordo Saez (FreePats project)",
    licenseFile: "LICENSE.txt",
  },
  swag: {
    name: "Swagbass",
    repo: "https://github.com/sfzinstruments/karoryfer.swagbass",
    commit: "9d10fcae71af1975988ddecd5af1c95d372c7355",
    author: "Karoryfer Samples (D. Smolken)",
    licenseFile: "LICENSE",
  },
};
const LICENSE = { id: "CC0-1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" };
// Freesound sounds, each CC0 on its page when it was built (`checked`): the public HQ preview (no credential),
// pinned by the sound's id and the preview's sha256. A preview whose bytes differ stops the build.
const FREESOUND = {
  name: "Freesound",
  site: "https://freesound.org",
  checked: "2026-11-26",
  sounds: {
    533095: { user: "Sassaby", userId: 2771755, title: "Timbales - High (Macho)", sha256: "13c34f3b8d60ddf9d0f53feb0f822b4105a3cace8b5559300f4a5f54c2130376" },
    533094: { user: "Sassaby", userId: 2771755, title: "Timbales Low (Hembra)", sha256: "0a3904e6108937e47342b4a4ca81231040436708b6c4d2b504bae1395027708c" },
    533089: { user: "Sassaby", userId: 2771755, title: "Timbales High Rimshot (Macho)", sha256: "84263112754d80ab92b93025f110648ded9765a6b1684dd708fca93c9d14bc49" },
    496968: { user: "PhonosUPF", userId: 10350281, title: "guiro metal 2", sha256: "6dbb193f7f9d1e8610c2cfa0ea6073846c5e9148831f0a9260630cb7f047863f" },
    754166: { user: "Patitodilluvio_", userId: 15920725, title: "bombo_legüero_3/4_processed", sha256: "1dcb55795f9aee74813453b461a746947be0b338f80f0deaf3eb06c72fffc1ec" },
    // Estelita's barks (#371): medium-sized dogs, a spaniel's playful bark for the yip, a low one for the night.
    535457: { user: "exe2be", userId: 2587400, title: "Single bark of a dog", sha256: "080c24eec8eca155087e54e51ec48c4a2576501e51ae7278b86daeae816b4f9a" },
    420447: { user: "Mrthenoronha", userId: 2402876, title: "Barking 4.wav", sha256: "880bb6a77eae6488acb8a9dfa3061fb9a34058847fd16441e398d7aa0391e544" },
    630648: { user: "haulaway", userId: 7228277, title: "single bark - small to medium dog", sha256: "b96d8cc6c8a3636ad0e8f27238ae604688a1c4d3e05dd8366f7804ab895711f0" },
    155309: { user: "Jace", userId: 60285, title: "Dog Double Bark", sha256: "879e9e2f1c7a51d59bc67aa703ce5f09d1ea9aed7b35288f94ccbe3a26d8a15f" },
    502655: { user: "JovianSounds", userId: 9561949, title: "Single Dog Bark (King Charles Spaniel)", sha256: "784a9ba51453d30f0ea9fc52bbf15f0444a53a96f27fc3d4e05648f4bc3410b9" },
    699822: { user: "8bitmyketison", userId: 15173053, title: "Dog Bark.wav", sha256: "f206c60d7f796ccba85773d42f6f96f6b7b53384ebcfbfb65b2ea1cd497504d0" },
  },
};
const soundPage = (id) => `${FREESOUND.site}/people/${FREESOUND.sounds[id].user}/sounds/${id}/`;
const soundPreview = (id) => `https://cdn.freesound.org/previews/${Math.floor(id / 1000)}/${id}_${FREESOUND.sounds[id].userId}-hq.mp3`;
const encodePath = (file) => file.split("/").map(encodeURIComponent).join("/");
const rawUrl = (lib, file) => `${LIBRARIES[lib].repo.replace("https://github.com/", "https://raw.githubusercontent.com/")}/${LIBRARIES[lib].commit}/${encodePath(file)}`;
const blobUrl = (lib, file) => `${LIBRARIES[lib].repo}/blob/${LIBRARIES[lib].commit}/${encodePath(file)}`;
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Pitched instruments: note → [library, path]. About one sample every 4 to 7 semitones, one velocity layer.
// Both libraries name notes with middle C = C3, so they sound an octave above their name in scientific
// pitch (middle C = C4): `octave` shifts the name (checked with --check). The harp is the exception.
const PITCHED = {
  piano: { seconds: 4, files: Object.fromEntries(["C2", "G2", "C3", "G3", "C4", "G4", "C5", "G5", "C6"].map((n) => [n, ["vcsl", `Chordophones/Zithers/Upright Piano, Yamaha/Sustains/Upright1_Sus_${n}_vl2_rr1.wav`]])) },
  vibes: { seconds: 3.5, files: Object.fromEntries(["F2", "A2", "C3", "E3", "G3", "B3", "D4", "F4", "A4", "C5", "E5"].map((n) => [n, ["vcsl", `Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/Vibes_soft_${n}_${n === "F2" ? "v2" : "v1"}_${n === "C3" || n === "E3" ? "rr2" : "rr1"}_Main.wav`]])) },
  marimba: { seconds: 2, files: Object.fromEntries(["C2", "G2", "F3", "C4", "G4", "F5", "C6"].map((n) => [n, ["vsco", `Percussion/Marimba/Marimba_hit_Outrigger_${n}_loud_01.wav`]])) },
  flute: { seconds: 2.5, files: Object.fromEntries(["C4", "E4", "A4", "C5", "E5", "A5", "C6"].map((n) => [n, ["vsco", `Woodwinds/Flute/susvib/LDFlute_susvib_${n}_v1_1.wav`]])) },
  clarinet: { seconds: 2.5, files: Object.fromEntries(["D3", "F3", "A#3", "D4", "F4", "A#4", "D5"].map((n) => [n, ["vsco", `Woodwinds/Clarinet/susLong/DCClar_susLong_${n}_v2_rr1_sum.wav`]])) },
  trumpet: { seconds: 2.5, files: Object.fromEntries(["C3", "D3", "G3", "A#3", "D4", "F4", "A4"].map((n) => [n, ["vsco", `Brass/Trumpet/straightM-sus/Sum_SHTrumpet_straightM-sus_${n}_v1_rr1.wav`]])) },
  sax: { seconds: 2.5, files: { C3: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_C3_var1.wav"], E3: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_E3_var3.wav"], "A#3": ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_A#3_var3.wav"], D4: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_D4_var1.wav"], G4: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_G4_var3.wav"], C5: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_C5_var2.wav"] } },
  harp: { seconds: 3, octave: 0, files: Object.fromEntries(["A2", "C3", "E3", "G3", "B3", "D4", "F4", "A4", "C5", "E5"].map((n) => [n, ["vsco", `Strings/Harp/KSHarp_${n}_mf.wav`]])) },
  // The Latin instruments (#372), named in scientific pitch (checked with --check). The button accordion (cumbia
  // clásica, colombiana, santafesina, cuarteto), the fingered electric bass (one octave recorded: the rest is
  // repitched), the clean electric guitar on its bridge pickup (chicha, pop), VSCO's solo violin (the violín
  // santiagueño's role in chacarera and zamba) and the cumbia keyboard ("teclado"): a square lead through a
  // light chorus, a slow vibrato and a band-limited brassy filter (`process`).
  // The accordion's files are named an octave above what sounds (its sfz plays "B3" on MIDI 47) and run about
  // 17 cents sharp (the sfz tunes them down): `process` brings them back to A = 440.
  accordion: {
    seconds: 2.5,
    octave: -1,
    process: "aresample=44100,asetrate=44100*0.99023,aresample=44100",
    files: Object.fromEntries(["F#4", "A4", "C5", "E5", "G5", "C6", "E6", "G6"].map((n) => [n, ["accordion", `Button Accordion HN ${n}.flac`]])),
  },
  finger: { seconds: 2, octave: 0, files: Object.fromEntries([["E1", "E"], ["G1", "G"], ["A#1", "A#"], ["B1", "B"], ["C#2", "C#"], ["D#2", "D#"]].map(([n, f]) => [n, ["fingerBass", `samples/finger/${f}.flac`]])) },
  guitar: { seconds: 2.4, octave: 0, files: Object.fromEntries(["C3_s2_02", "E3_s3_01", "G3_s4_01", "B3_s5_01", "E4_s6_01", "G4_s6_01", "B4_s6_01", "D5_s6_01"].map((f) => [f.split("_")[0], ["cleanGuitar", `samples/bridge/small/${f}.flac`]])) },
  violin: { seconds: 2.5, octave: 0, files: Object.fromEntries(["G3", "C4", "E4", "A4", "C5", "E5", "G5"].map((n) => [n, ["vsco", `Strings/Solo Violin/Arco Vib/LLVln_ArcoVib_${n}_f.wav`]])) },
  keyboard: {
    seconds: 2,
    octave: 0,
    process: "chorus=0.7:0.9:45|60:0.35|0.3:0.3|0.45:2|1.4,vibrato=f=5.2:d=0.08,highpass=f=220,equalizer=f=1250:t=q:w=1.2:g=4,lowpass=f=3400,lowpass=f=3400",
    files: Object.fromEntries(["C3", "E3", "G#3", "C4", "E4", "G#4", "C5", "E5"].map((n) => [n, ["square", `samples/${n}.flac`]])),
  },
  kalimba: { seconds: 2, files: Object.fromEntries([["B2", "k8"], ["D#3", "k6"], ["F#3", "k5"], ["B3", "k3"], ["D#4", "k13"], ["F#4", "k14"], ["B4", "k15"]].map(([n, k]) => [n, ["vcsl", `Idiophones/Plucked Idiophones/Kalimba, Kenya/Mbira6_Normal_MainSpirit_${n}_${k}_vl3_rr2.wav`]])) },
};

// Unpitched hits: name → [library, path, seconds].
const S = "Idiophones/Struck Idiophones/";
const M = "Membranophones/Struck Membranophones/";
const HITS = {
  conga: ["vcsl", `${M}Conga/Conga_HitN_v2_rr1_Sum.wav`, 0.8],
  congaSlap: ["vcsl", `${M}Conga/Conga_HitFM_v2_rr1_Sum.wav`, 0.6],
  quinto: ["vcsl", `${M}Conga/Quinto_HitN_v2_rr1_Sum.wav`, 0.8],
  tumba: ["vcsl", `${M}Conga/Tumba_HitN_v2_rr1_Sum.wav`, 0.9],
  bongoHigh: ["vcsl", `${M}Bongos/BongoH_Hit1_v2_rr1_Mid.wav`, 0.6],
  bongoLow: ["vcsl", `${M}Bongos/BongoL_Hit1_v2_rr1_Mid.wav`, 0.6],
  guiroShort: ["vcsl", `${S}Guiro/Guiro_Hit_rr1_Mid.wav`, 0.4],
  guiroLong: ["vcsl", `${S}Guiro/Guiro_Fast_rr1_Mid.wav`, 0.6],
  claves: ["vcsl", `${S}Claves/Claves1_Hit_v2_rr1_Mid.wav`, 0.5],
  cowbell: ["vcsl", `${S}Cowbells/Cowbell1_Normal_v3_rr1_Mid.wav`, 0.6],
  cowbellMuted: ["vcsl", `${S}Cowbells/Cowbell1_Muted_v2_rr1_Mid.wav`, 0.4],
  clap: ["vcsl", `${S}Claps/Clap_rr1.wav`, 0.6],
  shakerDown: ["vcsl", `${S}Shaker, Small/Mid_ShakerDouble_Down_rr1.wav`, 0.3],
  shakerUp: ["vcsl", `${S}Shaker, Small/Mid_ShakerDouble_Up_rr1.wav`, 0.3],
  tambourine: ["vcsl", `${S}Tambourine 1/Tamb1_Hit_v2_rr1_Mid.wav`, 0.6],
  cajonBass: ["vcsl", `${S}Cajon/Cajon_hit1_f_rr1.wav`, 0.6],
  cajonSlap: ["vcsl", `${S}Cajon/Cajon_hit3_f_rr1.wav`, 0.5],
};
// Hits cut from Freesound recordings: name → [sound id, seconds, where the hit starts in the recording (s),
// "left" to keep the left channel alone]. The timbales are one player's pair (the macho, the hembra and the
// macho's rimshot); the güira is a metal scraper played in slow swelling strokes, cut around a stroke's peak
// into a long and a short one (its channels are out of phase, so summing them to mono cancels it: the left
// alone); the bombo legüero's skin (parche) and its wooden rim (aro) are single hits from a played pattern.
const FREESOUND_HITS = {
  timbaleta: [533095, 0.8, 0],
  timbaletaLow: [533094, 1.2, 0],
  timbalRim: [533089, 0.8, 0],
  guiraLong: [496968, 0.32, 0.8, "left"],
  guiraShort: [496968, 0.12, 0.86, "left"],
  bomboParche: [754166, 0.4, 0.38],
  bomboAro: [754166, 0.18, 1.83],
};
// Estelita's barks (scene/sfx.js), cut from Freesound recordings: take → [sound id, set, seconds, where the bark
// starts (s), peak (dBFS), low-pass (Hz)]. The sets: single barks, a double bark, a playful yip (fetch) and a soft,
// low one for the night (quieter and darker). Each is band-limited (a high-pass at 250 Hz, a low-pass at 5 kHz or
// less: nothing harsh above 5 kHz) and peak-normalized: a bark is too short for the loudness filter's window.
const BARKS = {
  single1: [535457, "single", 0.42, 0, -3, 5000],
  single2: [420447, "single", 0.45, 0, -3, 5000],
  single3: [630648, "single", 0.55, 0.7, -3, 5000],
  double1: [155309, "double", 0.95, 0.06, -3, 5000],
  yip1: [502655, "yip", 0.42, 0.04, -5, 5000],
  soft1: [699822, "soft", 0.3, 0, -9, 3000],
};

// Multisampled kits and basses: velocity layers (soft → hard), each with its round robins. A group keeps its
// real dynamics: one gain for the whole group (from its loudest file), never a loudness per file. Where a
// library has many velocities and no round robins, neighbouring velocities serve as round robins.
const sub = (template, values) => values.map((v) => Object.entries(v).reduce((t, [k, x]) => t.replace(`{${k}}`, x), template));
const grid = (template, vls, rrs) => vls.map((vl) => sub(template, rrs.map((rr) => ({ vl, rr }))));
const near = (template, groups) => groups.map((g) => sub(template, g.map((vl) => ({ vl }))));
const KITS = {
  // A studio kit, close mics for kick and snare, overheads for the cymbals.
  studio: {
    kick: ["virtuosity", 0.7, grid("Samples/kickmic/kick/kickmic_kick_snoff_vl{vl}_rr{rr}.flac", [1, 3, 4], [1, 2, 3])],
    snare: ["virtuosity", 0.7, near("Samples/snaremic/snare/snaremic_snare_center_vl{vl}.flac", [[5, 6, 7], [17, 18, 19], [30, 31, 32]])],
    rim: ["virtuosity", 0.35, near("Samples/snaremic/snare/snaremic_snare_crossstick_vl{vl}.flac", [[3, 4, 5], [9, 10, 11], [14, 15, 16]])],
    hat: ["virtuosity", 0.4, grid("Samples/oh/hh/oh_hh_closed_vl{vl}_rr{rr}.flac", [1, 2, 4], [1, 2, 3])],
    hatOpen: ["virtuosity", 1.4, grid("Samples/oh/hh/oh_hh_open_vl{vl}_rr{rr}.flac", [1, 3], [1, 2])],
    hatPedal: ["virtuosity", 0.4, grid("Samples/oh/hh/oh_hh_pedal_vl{vl}_rr{rr}.flac", [1, 3], [1, 2])],
    ride: ["virtuosity", 2.2, grid("Samples/oh/ride/oh_ride_ride_vl{vl}_rr{rr}.flac", [1, 2, 3], [1, 2])],
    rideBell: ["virtuosity", 1.8, grid("Samples/oh/ride/oh_ride_bell_vl{vl}_rr{rr}.flac", [2, 3], [1, 2])],
    crash: ["virtuosity", 2.8, grid("Samples/oh/crash/oh_crash_crash_vl{vl}_rr{rr}.flac", [2, 3], [1, 2])],
  },
  // Brushes (bossa, jazz): what it does not have comes from the studio kit.
  brushes: {
    snare: ["swirly", 0.7, grid("Samples/snare_main/snare_hit_vl{vl}_rr{rr}_top.wav", [3, 7, 11], [1, 2, 3])],
    brush: ["swirly", 1.0, grid("Samples/snare_stir/stir_dl{vl}_rr{rr}.wav", [2, 4], [1, 2])],
    hat: ["swirly", 0.4, grid("Samples/hat_closed/hh_closed_vl{vl}_rr{rr}.wav", [3, 7, 11], [1, 2])],
    hatPedal: ["swirly", 0.4, grid("Samples/hat_foot/hh_foot_vl{vl}_rr{rr}.wav", [3, 6, 9], [1, 2])],
    ride: ["swirly", 2.2, grid("Samples/ride/ride_vl{vl}_rr{rr}.wav", [4, 9, 14], [1, 2])],
  },
};
// Layered basses: note → velocity layers → round robins. Both libraries name notes an octave ABOVE what
// sounds in scientific pitch (sneakybass e2 is the open E string, E1; checked with --check).
const notesEvery3 = (from, count) => {
  const names = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"];
  const [, n, o] = /^([a-g]b?)(\d)$/.exec(from);
  return Array.from({ length: count }, (_, i) => {
    const k = names.indexOf(n) + 3 * i;
    return `${names[k % 12]}${Number(o) + Math.floor(k / 12)}`;
  });
};
const LAYERED = {
  // Fingered pizzicato at late-night practice volume: one layer, the velocity is the gain.
  upright: { lib: "sneaky", seconds: 1.8, octave: -1, notes: notesEvery3("e2", 10), layers: (n) => [sub(`Samples/finger/sneakybass_${n}_finger_rr{rr}.wav`, [1, 2, 3].map((rr) => ({ rr })))] },
  // Nylon-string classical guitar (bossa's batida): one sample per note, the velocity is the gain. Named in
  // scientific pitch (E2 is the low E string; checked with --check).
  nylon: { lib: "freepats", seconds: 2.4, octave: 0, notes: ["E2", "G2", "A2", "C3", "D3", "E3", "G3", "A3", "C4", "D4", "E4", "G4", "A4", "C5"], name: (n) => n, layers: (n) => [[`samples/${n}.flac`]] },
  // Electric bass with flatwounds, neck pickup: soft and medium picking.
  electric: { lib: "swag", seconds: 2.2, octave: -1, notes: notesEvery3("a1", 10), layers: (n) => ["p", "f"].map((dyn) => sub(`notes/${n}_${dyn}_rr{rr}.wav`, [1, 2].map((rr) => ({ rr })))) },
};
const flatToSharp = (n) => {
  const [, l, b, o] = /^([a-g])(b?)(\d)$/.exec(n);
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const k = (NOTE[l.toUpperCase()] + (b ? 11 : 0)) % 12;
  return `${names[k]}${Number(o) - (b && l === "c" ? 1 : 0)}`;
};

const NOTE = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };
const midiOf = (n) => {
  const [, name, oct] = /^([A-G]#?)(-?\d)$/.exec(n);
  return (Number(oct) + 1) * 12 + NOTE[name];
};
const shift = (n, octaves) => n.replace(/-?\d$/, (o) => String(Number(o) + octaves));

async function download(lib, file) {
  const local = path.join(CACHE, LIBRARIES[lib].commit, file);
  if (fs.existsSync(local)) return local;
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const url = rawUrl(lib, file);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(local, Buffer.from(await res.arrayBuffer()));
  return local;
}

// The loudest point of a file (dBFS, mono).
function peakDb(input) {
  const out = spawnSync("ffmpeg", ["-v", "info", "-i", input, "-ac", "1", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  return Number(/max_volume: (-?[\d.]+) dB/.exec(out)[1]);
}

// A multisample: mono, onset trimmed, cut to `seconds` with a short fade, the group's gain, OGG Vorbis.
function encodeLayer(input, output, seconds, gainDb) {
  const fade = Math.min(0.25, seconds / 4);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", input, "-ac", "1", "-ar", "44100",
    "-af", `silenceremove=start_periods=1:start_threshold=-60dB,atrim=0:${seconds},afade=t=out:st=${seconds - fade}:d=${fade},volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.89`,
    "-c:a", "libvorbis", "-q:a", "3", output]);
}

// Mono, onset trimmed, cut to `seconds` with a short fade, peak-normalized, OGG Vorbis.
// `process`: an ffmpeg filter chain applied after the trim (the keyboard's patch).
function encode(input, output, seconds, process) {
  const fade = Math.min(0.25, seconds / 4);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", input, "-ac", "1", "-ar", "44100",
    "-af", `silenceremove=start_periods=1:start_threshold=-48dB,atrim=0:${seconds},${process ? `${process},` : ""}afade=t=out:st=${seconds - fade}:d=${fade},loudnorm=I=-18:TP=-2:LRA=11,alimiter=limit=0.89`,
    "-c:a", "libvorbis", "-q:a", "3", output]);
}

// A hit cut out of a longer recording at `start`, with a 4 ms attack (the güira's strokes start inside a scrape),
// peak-normalized to -3 dBFS: a cut is too short for the loudness filter's window.
function encodeCut(input, output, start, seconds, channel) {
  const fade = Math.min(0.25, seconds / 4);
  const range = ["-ss", String(start), "-t", String(seconds), "-i", input];
  const mono = channel === "left" ? "pan=mono|c0=c0," : "";
  const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(spawnSync("ffmpeg", ["-v", "info", ...range, "-ac", "1", "-af", `${mono}volumedetect`, "-f", "null", "-"], { encoding: "utf8" }).stderr)[1]);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...range, "-ac", "1", "-ar", "44100",
    "-af", `${mono}afade=t=in:d=0.004,afade=t=out:st=${seconds - fade}:d=${fade},volume=${(-3 - peak).toFixed(2)}dB,alimiter=limit=0.89`,
    "-c:a", "libvorbis", "-q:a", "3", output]);
}

async function downloadSound(id) {
  const local = path.join(CACHE, "freesound", `${id}.mp3`);
  if (!fs.existsSync(local)) {
    fs.mkdirSync(path.dirname(local), { recursive: true });
    const res = await fetch(soundPreview(id));
    if (!res.ok) throw new Error(`${res.status} ${soundPreview(id)}`);
    fs.writeFileSync(local, Buffer.from(await res.arrayBuffer()));
  }
  if (sha256(local) !== FREESOUND.sounds[id].sha256) throw new Error(`Freesound ${id}: the preview changed since it was pinned (${sha256(local)})`);
  return local;
}

// Fundamental with YIN (cumulative mean normalized difference, first dip under 0.15) over 0.1–0.6 s,
// in MIDI notes (fractional). Unlike plain autocorrelation it does not jump to the second harmonic.
function detectMidi(file) {
  const rate = 22050;
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(rate), "-ss", "0.1", "-t", "0.5", "-f", "f32le", "-"]);
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const W = 4096;
  const maxLag = Math.min(1000, x.length - W - 1);
  const d = new Float64Array(maxLag);
  for (let lag = 1; lag < maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const v = x[i] - x[i + lag];
      s += v * v;
    }
    d[lag] = s;
  }
  let running = 0;
  let lag = -1;
  const cmnd = new Float64Array(maxLag);
  cmnd[0] = 1;
  for (let t = 1; t < maxLag; t++) {
    running += d[t];
    cmnd[t] = (d[t] * t) / (running || 1);
  }
  for (let t = 10; t < maxLag - 1; t++) {
    if (cmnd[t] < 0.15) {
      while (t + 1 < maxLag && cmnd[t + 1] < cmnd[t]) t++;
      lag = t;
      break;
    }
  }
  if (lag < 0) {
    let best = Infinity;
    for (let t = 10; t < maxLag; t++) if (cmnd[t] < best) (best = cmnd[t]), (lag = t);
  }
  // Parabolic interpolation around the dip.
  const a = cmnd[lag - 1];
  const b = cmnd[lag];
  const c = cmnd[lag + 1];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  const f = rate / (lag + shift);
  return 69 + 12 * Math.log2(f / 440);
}

function inventoryEntry(shipped, lib, file, src, seconds, processing) {
  return {
    file: shipped,
    sha256: sha256(path.join(OUT, shipped)),
    bytes: fs.statSync(path.join(OUT, shipped)).size,
    license: LICENSE.id,
    author: LIBRARIES[lib].author,
    source: { library: LIBRARIES[lib].name, url: blobUrl(lib, file), sha256: sha256(src) },
    processing: processing || `trimmed to ${seconds} s from the onset, mono 44.1 kHz, loudness-normalized, OGG Vorbis q3`,
  };
}

// A bark cut out of a recording at `start`: mono 44.1 kHz, a 4 ms attack, band-limited, peak-normalized.
function encodeBark(input, output, start, seconds, peakDbfs, lowpass) {
  const fade = Math.min(0.12, seconds / 4);
  const range = ["-ss", String(start), "-t", String(seconds), "-i", input];
  const band = `highpass=f=250,lowpass=f=${lowpass},lowpass=f=${lowpass}`;
  const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(spawnSync("ffmpeg", ["-v", "info", ...range, "-ac", "1", "-af", `${band},volumedetect`, "-f", "null", "-"], { encoding: "utf8" }).stderr)[1]);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...range, "-ac", "1", "-ar", "44100",
    "-af", `${band},afade=t=in:d=0.004,afade=t=out:st=${seconds - fade}:d=${fade},volume=${(peakDbfs - peak).toFixed(2)}dB,alimiter=limit=0.89`,
    "-c:a", "libvorbis", "-q:a", "3", output]);
}

function soundEntry(shipped, id, src, seconds, start, channel, processing) {
  const sound = FREESOUND.sounds[id];
  return {
    file: shipped,
    sha256: sha256(path.join(OUT, shipped)),
    bytes: fs.statSync(path.join(OUT, shipped)).size,
    license: LICENSE.id,
    author: sound.user,
    source: { library: FREESOUND.name, sound: Number(id), title: sound.title, url: soundPage(id), preview: soundPreview(id), sha256: src ? sha256(src) : sound.sha256, licenseChecked: FREESOUND.checked },
    processing: processing || `cut at ${start} s for ${seconds} s from the HQ preview, mono 44.1 kHz${channel === "left" ? " (the left channel)" : ""}, peak-normalized to -3 dBFS, OGG Vorbis q3`,
  };
}

function writeInventory(entries) {
  const inventory = {
    note: "Every audio file in scene/samples/. All of them are CC0 1.0 (public domain); kept as evidence against false copyright claims. Generated by scripts/build-samples.js.",
    license: LICENSE,
    libraries: Object.values(LIBRARIES).map(({ licenseFile, ...l }) => ({ ...l, license: LICENSE.id, ...(licenseFile && { licenseText: `${l.repo}/blob/${l.commit}/${licenseFile}` }) })),
    freesound: { name: FREESOUND.name, site: FREESOUND.site, license: LICENSE.id, licenseChecked: FREESOUND.checked, sounds: Object.keys(FREESOUND.sounds).map((id) => ({ id: Number(id), title: FREESOUND.sounds[id].title, author: FREESOUND.sounds[id].user, url: soundPage(id), sha256: FREESOUND.sounds[id].sha256 })) },
    files: entries.sort((a, b) => a.file.localeCompare(b.file)),
  };
  fs.writeFileSync(path.join(OUT, "INVENTORY.json"), JSON.stringify(inventory, null, 2) + "\n");
}

(async () => {
  const check = process.argv.includes("--check");
  const onlyInventory = process.argv.includes("--inventory");
  const force = process.argv.includes("--force");
  const inventory = [];
  // The entries of the files already shipped, kept as they are unless --force (or --inventory) rebuilds them.
  const before = fs.existsSync(path.join(OUT, "INVENTORY.json")) ? JSON.parse(fs.readFileSync(path.join(OUT, "INVENTORY.json"), "utf8")).files : [];
  const previous = new Map(before.map((e) => [e.file, e]));
  const kept = (shipped) => {
    const entry = previous.get(shipped);
    const file = path.join(OUT, shipped);
    return !force && !onlyInventory && entry && fs.existsSync(file) && sha256(file) === entry.sha256 ? entry : null;
  };
  fs.mkdirSync(OUT, { recursive: true });
  const map = { pitched: {}, hits: {}, kits: {}, layered: {}, barks: {} };
  // One group (a kit lane or a bass): downloaded, one shared gain, encoded as name/<layer>-<rr>.ogg.
  async function group(dir, lib, seconds, layers) {
    const names = layers.map((layer, l) => layer.map((file, r) => `${dir}/${l + 1}-${r + 1}.ogg`));
    if (names.flat().every(kept)) {
      for (const shipped of names.flat()) inventory.push(kept(shipped));
      return names;
    }
    const sources = [];
    for (const layer of layers) {
      const row = [];
      for (const file of layer) row.push([file, await download(lib, file)]);
      sources.push(row);
    }
    const loudest = Math.max(...sources.flat().map(([, src]) => peakDb(src)));
    const gain = -1 - loudest;
    fs.mkdirSync(path.join(OUT, dir), { recursive: true });
    return sources.map((row, l) =>
      row.map(([file, src], r) => {
        const shipped = `${dir}/${l + 1}-${r + 1}.ogg`;
        if (!onlyInventory) encodeLayer(src, path.join(OUT, shipped), seconds, gain);
        inventory.push(inventoryEntry(shipped, lib, file, src, seconds, `trimmed to ${seconds} s from the onset, mono 44.1 kHz, the group's gain (${gain.toFixed(1)} dB, dynamics kept), OGG Vorbis q3`));
        return shipped;
      }),
    );
  }
  for (const [instrument, def] of Object.entries(PITCHED)) {
    fs.mkdirSync(path.join(OUT, instrument), { recursive: true });
    map.pitched[instrument] = {};
    for (const [note, [lib, file]] of Object.entries(def.files)) {
      const name = `${note.replace("#", "s")}.ogg`;
      const sounding = shift(note, def.octave ?? 1);
      map.pitched[instrument][sounding] = `${instrument}/${name}`;
      if (kept(`${instrument}/${name}`)) {
        inventory.push(kept(`${instrument}/${name}`));
        continue;
      }
      const src = await download(lib, file);
      if (!onlyInventory) encode(src, path.join(OUT, instrument, name), def.seconds, def.process);
      inventory.push(inventoryEntry(`${instrument}/${name}`, lib, file, src, def.seconds, def.process && `trimmed to ${def.seconds} s from the onset, mono 44.1 kHz, processed (${def.process}), loudness-normalized, OGG Vorbis q3`));
      if (check) {
        const found = detectMidi(src);
        const off = found - midiOf(sounding);
        const mod = ((off % 12) + 12) % 12;
        console.log(`${instrument.padEnd(9)} ${note.padEnd(4)} detected ${found.toFixed(2)} offset ${off.toFixed(2)} (mod 12: ${mod.toFixed(2)})`);
      }
    }
  }
  fs.mkdirSync(path.join(OUT, "hits"), { recursive: true });
  for (const [name, [lib, file, seconds]] of Object.entries(HITS)) {
    map.hits[name] = `hits/${name}.ogg`;
    if (kept(`hits/${name}.ogg`)) {
      inventory.push(kept(`hits/${name}.ogg`));
      continue;
    }
    const src = await download(lib, file);
    if (!onlyInventory) encode(src, path.join(OUT, "hits", `${name}.ogg`), seconds);
    inventory.push(inventoryEntry(`hits/${name}.ogg`, lib, file, src, seconds));
  }
  for (const [name, [id, seconds, start, channel]] of Object.entries(FREESOUND_HITS)) {
    map.hits[name] = `hits/${name}.ogg`;
    if (kept(`hits/${name}.ogg`)) {
      inventory.push(kept(`hits/${name}.ogg`));
      continue;
    }
    const src = await downloadSound(id);
    if (!onlyInventory) encodeCut(src, path.join(OUT, "hits", `${name}.ogg`), start, seconds, channel);
    inventory.push(soundEntry(`hits/${name}.ogg`, id, src, seconds, start, channel));
  }
  for (const [kit, lanes] of Object.entries(KITS)) {
    map.kits[kit] = {};
    for (const [lane, [lib, seconds, layers]] of Object.entries(lanes)) map.kits[kit][lane] = await group(`kits/${kit}/${lane}`, lib, seconds, layers);
  }
  for (const [instrument, def] of Object.entries(LAYERED)) {
    map.layered[instrument] = {};
    for (const n of def.notes) {
      const named = def.name ? def.name(n) : flatToSharp(n);
      const sounding = shift(named, def.octave);
      const layers = def.layers(n);
      map.layered[instrument][sounding] = await group(`${instrument}/${named.replace("#", "s")}`, def.lib, def.seconds, layers);
      if (check) {
        const found = detectMidi(await download(def.lib, layers[0][0]));
        console.log(`${instrument.padEnd(9)} ${n.padEnd(4)} → ${sounding.padEnd(4)} detected ${found.toFixed(2)} offset ${(found - midiOf(sounding)).toFixed(2)}`);
      }
    }
  }
  fs.mkdirSync(path.join(OUT, "barks"), { recursive: true });
  for (const [name, [id, set, seconds, start, peak, lowpass]] of Object.entries(BARKS)) {
    const shipped = `barks/${name}.ogg`;
    (map.barks[set] = map.barks[set] || []).push(shipped);
    if (kept(shipped)) {
      inventory.push(kept(shipped));
      continue;
    }
    const src = await downloadSound(id);
    if (!onlyInventory) encodeBark(src, path.join(OUT, shipped), start, seconds, peak, lowpass);
    inventory.push(soundEntry(shipped, id, src, seconds, start, null, `cut at ${start} s for ${seconds} s from the HQ preview, mono 44.1 kHz, high-pass 250 Hz, low-pass ${lowpass} Hz, peak-normalized to ${peak} dBFS, OGG Vorbis q3`));
  }
  const js = `// Generated by scripts/build-samples.js: which file the engine loads for each note, each hit, each kit lane
// (velocity layers × round robins), each layered bass note and each of Estelita's barks (scene/sfx.js).
(function (root) {
  (root.FM = root.FM || {}).samples = ${JSON.stringify(map, null, 2).replace(/\n/g, "\n  ")};
})(typeof self !== "undefined" ? self : this);
`;
  if (!onlyInventory) fs.writeFileSync(path.join(OUT, "samples.js"), js);
  writeInventory(inventory);
  console.log(`done: ${inventory.length} files in the inventory`);
})();
