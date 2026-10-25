// Builds scene/samples/ from two CC0 libraries by Versilian Studios: VSCO 2 Community Edition and the
// Versilian Community Sample Library (VCSL). Dev-time only: the scene never fetches anything at runtime.
// It downloads the chosen WAVs (pinned to a commit of each library), trims them, makes them mono OGG and writes
// scene/samples/samples.js, the map Tone.Sampler reads, and scene/samples/INVENTORY.json, the license record of
// every file (source URL, license, author, checksums) kept as evidence against false copyright claims.
// Usage: node scripts/build-samples.js [--check] [--inventory]   (needs ffmpeg with libvorbis)
//   --check      verifies each pitched sample's pitch against its note name
//   --inventory  only rewrites INVENTORY.json for the files already built
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "scene", "samples");
const CACHE = path.join(require("node:os").tmpdir(), "diluxone-fm-samples-cache");
// Both libraries are CC0 1.0 (public domain dedication) by Versilian Studios, pinned to the commit used.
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
};
const LICENSE = { id: "CC0-1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" };
const encodePath = (file) => file.split("/").map(encodeURIComponent).join("/");
const rawUrl = (lib, file) => `${LIBRARIES[lib].repo.replace("https://github.com/", "https://raw.githubusercontent.com/")}/${LIBRARIES[lib].commit}/${encodePath(file)}`;
const blobUrl = (lib, file) => `${LIBRARIES[lib].repo}/blob/${LIBRARIES[lib].commit}/${encodePath(file)}`;
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Pitched instruments: note → [library, path]. About one sample every 4 to 7 semitones, one velocity layer.
// Both libraries name notes with middle C = C3, so they sound an octave above their name in scientific
// pitch (middle C = C4): `octave` shifts the name (checked with --check). The harp is the exception.
const PITCHED = {
  piano: { seconds: 4, files: Object.fromEntries(["C2", "G2", "C3", "G3", "C4", "G4", "C5", "G5", "C6"].map((n) => [n, ["vcsl", `Chordophones/Zithers/Upright Piano, Yamaha/Sustains/Upright1_Sus_${n}_vl2_rr1.wav`]])) },
  vibes: { seconds: 3.5, files: Object.fromEntries(["F2", "A2", "C3", "E3", "G3", "B3", "D4", "F4", "A4", "C5", "E5"].map((n) => [n, ["vcsl", `Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/Vibes_soft_${n}_v1_${n === "C3" || n === "E3" ? "rr2" : "rr1"}_Main.wav`]])) },
  marimba: { seconds: 2, files: Object.fromEntries(["C2", "G2", "F3", "C4", "G4", "F5", "C6"].map((n) => [n, ["vsco", `Percussion/Marimba/Marimba_hit_Outrigger_${n}_loud_01.wav`]])) },
  flute: { seconds: 2.5, files: Object.fromEntries(["C4", "E4", "A4", "C5", "E5", "A5", "C6"].map((n) => [n, ["vsco", `Woodwinds/Flute/susvib/LDFlute_susvib_${n}_v1_1.wav`]])) },
  clarinet: { seconds: 2.5, files: Object.fromEntries(["D3", "F3", "A#3", "D4", "F4", "A#4", "D5"].map((n) => [n, ["vsco", `Woodwinds/Clarinet/susLong/DCClar_susLong_${n}_v2_rr1_sum.wav`]])) },
  trumpet: { seconds: 2.5, files: Object.fromEntries(["C3", "D3", "G3", "A#3", "D4", "F4", "A4"].map((n) => [n, ["vsco", `Brass/Trumpet/straightM-sus/Sum_SHTrumpet_straightM-sus_${n}_v1_rr1.wav`]])) },
  sax: { seconds: 2.5, files: { C3: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_C3_var1.wav"], E3: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_E3_var3.wav"], "A#3": ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_A#3_var3.wav"], D4: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_D4_var1.wav"], G4: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_G4_var3.wav"], C5: ["vcsl", "Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_C5_var2.wav"] } },
  upright: { seconds: 1.6, files: Object.fromEntries(["E0", "G0", "C1", "E1", "A1"].map((n) => [n, ["vsco", `Strings/Solo Contrabass/Pizz/BKCtbss_Pizz_${n}_v1_rr1.wav`]])) },
  harp: { seconds: 3, octave: 0, files: Object.fromEntries(["A2", "C3", "E3", "G3", "B3", "D4", "F4", "A4", "C5", "E5"].map((n) => [n, ["vsco", `Strings/Harp/KSHarp_${n}_mf.wav`]])) },
  kalimba: { seconds: 2, files: Object.fromEntries([["B2", "k8"], ["D#3", "k6"], ["F#3", "k5"], ["B3", "k3"], ["D#4", "k13"], ["F#4", "k14"], ["B4", "k15"]].map(([n, k]) => [n, ["vcsl", `Idiophones/Plucked Idiophones/Kalimba, Kenya/Mbira6_Normal_MainSpirit_${n}_${k}_vl3_rr2.wav`]])) },
};

// Unpitched hits: name → [library, path, seconds].
const S = "Idiophones/Struck Idiophones/";
const M = "Membranophones/Struck Membranophones/";
const HITS = {
  hat: ["vcsl", `${S}Hi-Hat Cymbal/HiHat_HitC_v2_rr1_Mid.wav`, 0.4],
  hatSoft: ["vcsl", `${S}Hi-Hat Cymbal/HiHat_HitC_v1_rr1_Mid.wav`, 0.4],
  hatOpen: ["vcsl", `${S}Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav`, 1],
  hatPedal: ["vcsl", `${S}Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav`, 0.4],
  snare: ["vcsl", `${M}Snare Drum, Modern 1/Snare2_HitSN_v5_rr1_Mid.wav`, 0.8],
  snareHard: ["vcsl", `${M}Snare Drum, Modern 1/Snare2_HitSN_v9_rr1_Mid.wav`, 0.8],
  snareGhost: ["vcsl", `${M}Snare Drum, Modern 1/Snare2_taps_v4_rr1_Mid.wav`, 0.4],
  rim: ["vcsl", `${M}Snare Drum, Modern 1/Snare2_stick_v1_rr1_Mid.wav`, 0.4],
  ride: ["vcsl", `${S}Suspended Cymbal 1/susCymb1_hit_stick_mp1.wav`, 2.5],
  rideBell: ["vcsl", `${S}Suspended Cymbal 1/susCymb1_hit_bell_mf1.wav`, 2],
  crash: ["vcsl", `${S}Suspended Cymbal 2/susCymb2_hit_f1.wav`, 3],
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

// Mono, onset trimmed, cut to `seconds` with a short fade, peak-normalized, OGG Vorbis.
function encode(input, output, seconds) {
  const fade = Math.min(0.25, seconds / 4);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", input, "-ac", "1", "-ar", "44100",
    "-af", `silenceremove=start_periods=1:start_threshold=-48dB,atrim=0:${seconds},afade=t=out:st=${seconds - fade}:d=${fade},loudnorm=I=-18:TP=-2:LRA=11,alimiter=limit=0.89`,
    "-c:a", "libvorbis", "-q:a", "3", output]);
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

function inventoryEntry(shipped, lib, file, src, seconds) {
  return {
    file: shipped,
    sha256: sha256(path.join(OUT, shipped)),
    bytes: fs.statSync(path.join(OUT, shipped)).size,
    license: LICENSE.id,
    author: LIBRARIES[lib].author,
    source: { library: LIBRARIES[lib].name, url: blobUrl(lib, file), sha256: sha256(src) },
    processing: `trimmed to ${seconds} s from the onset, mono 44.1 kHz, loudness-normalized, OGG Vorbis q3`,
  };
}

function writeInventory(entries) {
  const inventory = {
    note: "Every audio file in scene/samples/. All of them are CC0 1.0 (public domain); kept as evidence against false copyright claims. Generated by scripts/build-samples.js.",
    license: LICENSE,
    libraries: Object.values(LIBRARIES).map((l) => ({ ...l, license: LICENSE.id })),
    files: entries.sort((a, b) => a.file.localeCompare(b.file)),
  };
  fs.writeFileSync(path.join(OUT, "INVENTORY.json"), JSON.stringify(inventory, null, 2) + "\n");
}

(async () => {
  const check = process.argv.includes("--check");
  const onlyInventory = process.argv.includes("--inventory");
  const inventory = [];
  fs.mkdirSync(OUT, { recursive: true });
  const map = { pitched: {}, hits: {} };
  for (const [instrument, def] of Object.entries(PITCHED)) {
    fs.mkdirSync(path.join(OUT, instrument), { recursive: true });
    map.pitched[instrument] = {};
    for (const [note, [lib, file]] of Object.entries(def.files)) {
      const src = await download(lib, file);
      const name = `${note.replace("#", "s")}.ogg`;
      if (!onlyInventory) encode(src, path.join(OUT, instrument, name), def.seconds);
      inventory.push(inventoryEntry(`${instrument}/${name}`, lib, file, src, def.seconds));
      const sounding = shift(note, def.octave ?? 1);
      map.pitched[instrument][sounding] = `${instrument}/${name}`;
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
    const src = await download(lib, file);
    if (!onlyInventory) encode(src, path.join(OUT, "hits", `${name}.ogg`), seconds);
    inventory.push(inventoryEntry(`hits/${name}.ogg`, lib, file, src, seconds));
    map.hits[name] = `hits/${name}.ogg`;
  }
  const js = `// Generated by scripts/build-samples.js: which file Tone.Sampler loads for each note and each hit.
(function (root) {
  (root.FM = root.FM || {}).samples = ${JSON.stringify(map, null, 2).replace(/\n/g, "\n  ")};
})(typeof self !== "undefined" ? self : this);
`;
  if (!onlyInventory) fs.writeFileSync(path.join(OUT, "samples.js"), js);
  writeInventory(inventory);
  console.log(`done: ${inventory.length} files in the inventory`);
})();
