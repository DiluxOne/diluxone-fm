// Track sheets (schema/track.schema.json): what the music engine plays for one track. Claude writes them
// through the controller (prompts/track.md); when Claude is off, slow or wrong, this procedural generator
// writes one in the same format, so the engine always plays from a sheet. Shared by the scene (standalone
// fallback, validation of `track_sheet` messages) and the controller. Everything that depends on the genre
// (instruments, grooves, modes, progressions, chord color) comes from its preset (scene/genres.js).
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = isNode ? factory(require("./catalog.js"), require("./genres.js")) : factory(root.FM.catalog, root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).sheet = mod;
})(typeof self !== "undefined" ? self : this, function (catalog, genres) {
  const KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const MODES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
  };
  const QUALITIES = ["maj7", "maj9", "m7b5", "m7", "m9", "m6", "m", "7b9", "13", "9", "7", "6", "sus", "dim7"];
  const CHORD = new RegExp(`^([A-G])(#|b)?(${QUALITIES.join("|")})?$`);
  const SECTION_NAMES = ["intro", "A", "B", "C", "break", "solo", "outro"];
  const MELODIES = ["motif", "answer", "vary", "sequence_up", "sequence_down", "invert", "rhythm_shift", "solo", "rest"];
  const SURPRISES = ["key_up", "key_down", "stop_time", "drum_break", "half_time", "double_time"];

  // Views of the presets other modules read: the instruments each genre may play (first = default), its tempo
  // range and how many grooves the engine has for it.
  const byGenre = (f) => Object.fromEntries(genres.ORDER.map((id) => [id, f(genres.get(id))]));
  const PALETTES = byGenre((p) => p.instruments);
  const TEMPO = byGenre((p) => p.tempo.range);
  const GROOVES = byGenre((p) => p.grooves.length);

  const FORMS = [
    ["intro", "A", "A", "B", "A", "break", "B", "A", "outro"],
    ["intro", "A", "B", "A", "B", "C", "B", "outro"],
    ["intro", "A", "B", "solo", "B", "A", "outro"],
    ["intro", "A", "A", "B", "break", "A", "B", "outro"],
    ["intro", "A", "B", "C", "A", "solo", "B", "outro"],
    ["intro", "B", "A", "break", "A", "B", "B", "outro"],
    ["A", "B", "A", "C", "break", "B", "A", "outro"],
  ];

  const SUBJECTS = ["Estelita", "La espuma", "El médano", "Las gaviotas", "El muelle", "La marea", "El viento sur", "La sombrilla amarilla", "Los caracoles", "La bajamar", "La orilla", "El mate", "La luna", "Las patitas blancas", "Los pescadores", "La arena tibia"];
  const PREDICATES = {
    chill: ["sin apuro", "de las seis", "en la orilla", "a la hora del mate", "con brisa del este", "mirando el mar", "de siesta", "en Mar de Ajó"],
    upbeat: ["persigue la espuma", "a toda carrera", "en la bajada", "contra el viento", "bailando en la orilla", "al sol de la tarde", "y la ola grande", "de fiesta"],
    night: ["bajo la luna", "de madrugada", "con faroles", "en el muelle a oscuras", "que no duerme", "y las estrellas", "de medianoche", "en la marea baja"],
  };

  function seeded(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round2 = (v) => Math.round(v * 100) / 100;
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  function parseChord(symbol) {
    const m = CHORD.exec(symbol);
    if (!m) return null;
    const pc = (PC[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? 11 : 0)) % 12;
    const quality = m[3] === undefined ? "maj" : m[3] === "m" ? "min" : m[3];
    return { pc, quality };
  }

  function chordName(pc, quality) {
    const suffix = quality === "maj" ? "" : quality === "min" ? "m" : quality;
    return KEYS[((pc % 12) + 12) % 12] + suffix;
  }

  // An artist's style (controller/artists.ts styleFor) narrows a role to its instruments the palette has, in the
  // style's order; with none of them, the whole palette. It never widens the palette.
  function allowed(palette, role, artist) {
    const wanted = artist && artist.instruments && Array.isArray(artist.instruments[role]) ? artist.instruments[role] : [];
    const both = wanted.filter((name) => palette[role].includes(name));
    return both.length ? both : palette[role];
  }

  // The nudge that keeps bpm + nudge inside a tempo range (an artist's, or a genre style's), or moves it toward it,
  // 4 at most.
  function styleNudge(nudge, bounds, bpm) {
    const range = bounds && Array.isArray(bounds.tempo) ? bounds.tempo : null;
    if (!range || !Number.isFinite(bpm) || !(range[0] <= range[1])) return nudge;
    return clamp(clamp(nudge, range[0] - bpm, range[1] - bpm), -4, 4);
  }

  // A sheet plays only over the music it was written for: a sheet never changes the genre, its style or the vibe
  // (no style is the genre's first: a cumbia sheet without one is clásica).
  function fits(sheet, music) {
    return Boolean(sheet && music) && sheet.genre === music.genre && sheet.vibe === music.vibe && genres.playing(sheet.genre, sheet.style) === genres.playing(music.genre, music.style);
  }

  function targetBars(bpm, minutes) {
    return Math.round((minutes * 60) / ((60 / bpm) * 4));
  }

  // The diatonic chord on a degree of the mode, extended by the complexity and colored by the genre.
  function diatonic(keyPc, mode, degree, complexity, color, rnd) {
    const scale = MODES[mode];
    const at = (i) => scale[i % 7] + 12 * Math.floor(i / 7);
    const root = at(degree);
    const third = (at(degree + 2) - root + 12) % 12;
    const fifth = (at(degree + 4) - root + 12) % 12;
    const seventh = (at(degree + 6) - root + 12) % 12;
    let kind = third === 4 ? (seventh === 11 ? "major" : "dominant") : fifth === 6 ? "half" : "minor";
    // Minor keys borrow the dominant V (always, cadential, when the genre is not chromatic).
    if ((mode === "minor" || mode === "dorian") && degree === 4 && (rnd() < 0.8 || !color.chromatic)) kind = "dominant";
    const level = Math.min(rnd() < complexity ? (rnd() < complexity ? 2 : 1) : color.minLevel, color.maxLevel ?? 2);
    // A genre that is not chromatic plays its V as a plain triad at the lowest level, unless it asks for the 7.
    const plainV = !color.chromatic && level === 0 && !color.plainDominant;
    const table = {
      major: [level === 0 ? "maj" : level === 1 ? (color.sixths && rnd() < 0.3 ? "6" : "maj7") : "maj9"],
      dominant: [plainV ? "maj" : level < 2 ? "7" : color.richDominants ? (rnd() < 0.5 ? "13" : "7b9") : "9"],
      minor: [level === 0 ? "min" : level === 1 ? (color.minorSixths && rnd() < 0.2 ? "m6" : "m7") : "m9"],
      half: ["m7b5"],
    };
    let quality = table[kind][0];
    if (color.sus && degree === 4 && rnd() < color.sus) quality = "sus";
    return { pc: (keyPc + root) % 12, quality };
  }

  // A progression from the genre's bank (those marked for some modes only there: reggae's bVII is not in
  // major), reharmonized by creativity only in a chromatic genre (`harmony.color.chromatic`: jazz, bossa...);
  // the others (pop, rock, cumbia) play it exactly, diatonic (#442).
  function progression(preset, keyPc, mode, settings, rnd, avoid) {
    const { generator, color } = preset.harmony;
    const fitting = generator.filter((g) => Array.isArray(g) || g.modes.includes(mode)).map((g) => (Array.isArray(g) ? g : g.degrees));
    const bank = fitting.length ? fitting : generator.map((g) => (Array.isArray(g) ? g : g.degrees));
    let degrees = bank[Math.floor(rnd() * bank.length)];
    for (let i = 0; i < 4 && avoid && avoid.has(degrees.join()); i++) degrees = bank[Math.floor(rnd() * bank.length)];
    let chords = degrees.map((d) => diatonic(keyPc, mode, d, settings.complexity, color, rnd));
    if (color.chromatic && rnd() < settings.creativity * 0.7) {
      const i = Math.floor(rnd() * chords.length);
      const next = chords[(i + 1) % chords.length];
      const move = rnd();
      if (move < 0.35) chords[i] = { pc: (next.pc + 7) % 12, quality: settings.complexity > 0.5 ? "9" : "7" }; // secondary dominant
      else if (move < 0.55 && color.tritoneSubs) chords[i] = { pc: (next.pc + 1) % 12, quality: "7" }; // tritone substitute
      else if (move < 0.75 && mode === "major") chords[i] = { pc: (keyPc + 5) % 12, quality: settings.complexity > 0.5 ? "m6" : "min" }; // borrowed iv
      else if (move < 0.9) chords[i] = { pc: (keyPc + 10) % 12, quality: settings.complexity > 0.5 ? "maj7" : "maj" }; // bVII
      else if (color.passingDim) chords[i] = { pc: (chords[i].pc + 3) % 12, quality: "dim7" }; // a passing dim7
    }
    let names = chords.map((c) => chordName(c.pc, c.quality));
    if (color.slow) names = names.flatMap((n) => [n, n]).slice(0, 8); // each chord lasts two bars
    return { degrees, names };
  }

  // A cell's rhythm (16 steps: "x" attack, "~" hold, "-" rest) as motif notes without pitch: each attack lasts
  // until the next attack or rest, each run of rests is one rest (at most 8 sixteenths a note).
  // On the triplet grid (folklore) the 4th step of a beat never sounds: it belongs to what came before it.
  function cellRhythm(cell, triplet) {
    const notes = [];
    for (let i = 0; i < cell.length; i++) {
      const c = cell[i];
      const last = notes[notes.length - 1];
      if (triplet && i % 4 === 3 && last && last.len < 8) {
        last.len++;
        continue;
      }
      const kind = c === "x" ? "note" : c === "~" && last && last.kind === "note" ? "note" : "rest";
      if (c === "x" || !last || last.kind !== kind || last.len === 8) notes.push({ kind, len: 1 });
      else last.len++;
    }
    return notes;
  }

  // The motif's rhythm from the preset's melodic cells (one, or two joined for 32 sixteenths) and a stepwise
  // contour over its attacks, with the generator's leaps and landing. Too many notes for a motif (16 at most):
  // the rests go into the note before them, and then one cell is enough.
  function cellMotif(preset, settings, rnd) {
    const cells = preset.melody.cells;
    const pick = () => cells[Math.floor(rnd() * cells.length)];
    const long = rnd() >= 0.5 + settings.repetition * 0.3;
    const first = pick();
    const triplet = preset.swing.type === "triplet";
    let rhythm = cellRhythm(long ? first + pick() : first, triplet);
    if (rhythm.length > 16) rhythm = rhythm.reduce((out, n) => (n.kind === "rest" && out.length && out[out.length - 1].len + n.len <= 8 ? (out[out.length - 1].len += n.len) : out.push({ ...n }), out), []);
    if (rhythm.length > 16) rhythm = cellRhythm(first, triplet);
    const maxLeap = 1 + Math.round(settings.creativity * 3);
    let degree = 2 + Math.floor(rnd() * 3);
    const notes = rhythm.map((n) => {
      if (n.kind === "rest") return { degree: null, len: n.len };
      degree = clamp(degree + Math.round((rnd() * 2 - 1) * maxLeap), -2, 9);
      return { degree, len: n.len };
    });
    const last = notes.findLastIndex((n) => n.degree !== null);
    if (last >= 0) notes[last].degree = [0, 2, 4, 7][Math.floor(rnd() * 4)];
    return notes;
  }

  function makeMotif(preset, settings, rnd) {
    if (preset.melody.cells && preset.melody.cells.length) return cellMotif(preset, settings, rnd);
    const total = rnd() < 0.5 + settings.repetition * 0.3 ? 16 : 32;
    const notes = [];
    let used = 0;
    let degree = 2 + Math.floor(rnd() * 3);
    const syncopation = 0.2 + settings.complexity * 0.5;
    const maxLeap = 1 + Math.round(settings.creativity * 3);
    while (used < total && notes.length < 16) {
      const left = total - used;
      let len = rnd() < syncopation ? (rnd() < 0.5 ? 1 : 3) : rnd() < 0.6 ? 2 : 4;
      if (preset.melody.eighths && rnd() < preset.melody.eighths) len = 2;
      // 12/8 on the 16 steps (folklore): the 4th step of a beat never sounds, so no note starts there.
      if (preset.swing.type === "triplet") while ((used + len) % 4 === 3) len++;
      len = Math.min(len, left, 8);
      const rest = notes.length > 0 && rnd() < 0.15;
      if (!rest) degree = clamp(degree + Math.round((rnd() * 2 - 1) * maxLeap), -2, 9);
      notes.push({ degree: rest ? null : degree, len });
      used += len;
    }
    // Land the idea on a chord tone.
    const last = notes.findLastIndex((n) => n.degree !== null);
    if (last >= 0) notes[last].degree = [0, 2, 4, 7][Math.floor(rnd() * 4)];
    while (notes.length < 3) notes.push({ degree: 0, len: 1 });
    return notes;
  }

  function makeTitle(vibe, rnd, history) {
    const used = new Set((history || []).map((h) => h.title));
    const words = (s) => s.toLowerCase().split(" ").filter((w) => w.length > 3);
    for (let i = 0; i < 20; i++) {
      const subject = SUBJECTS[Math.floor(rnd() * SUBJECTS.length)];
      const predicate = PREDICATES[vibe][Math.floor(rnd() * PREDICATES[vibe].length)];
      const t = `${subject} ${predicate}`;
      // "La marea en la marea baja" no: the two halves share no word.
      const repeats = words(subject).some((w) => words(predicate).includes(w));
      if (t.length <= 48 && !used.has(t) && !repeats) return t;
    }
    return "Estelita en la orilla";
  }

  // `context.style` (optional): the genre's style ("villera"), whose preset gives the grooves, instruments, modes and
  // tempo; an unknown one is the genre's. `context.artist` (optional): an artist's style; its tempo and lead and comp
  // instruments bound the sheet.
  // `context.references` and `context.avoid` (optional, controller/composer.ts ratedInput): the best-rated sheets of
  // this genre and vibe to lean to (their key, mode and groove, more the lower the creativity), and the traits of the
  // worst-rated to stay away from (key and mode, progression, grooves). Without them, the same seed gives the same sheet.
  function generate(context) {
    const { genre, vibe, bpm, minutes } = context;
    const style = genres.styleOf(genre, context.style);
    const preset = genres.get(genre, style);
    const settings = { creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.4, ...(context.settings || {}) };
    const history = context.history || [];
    const rnd = seeded((context.seed || 1) * 7919 + catalog.GENRES.indexOf(genre) * 101 + catalog.VIBES.indexOf(vibe) * 13);

    // Key and mode: away from the last tracks.
    const recentKeys = new Set(history.slice(-2).map((h) => h.key));
    let key = KEYS[Math.floor(rnd() * 12)];
    for (let i = 0; i < 12 && recentKeys.has(key); i++) key = KEYS[(KEYS.indexOf(key) + 5) % 12];
    // The genre's mode for the vibe; creativity may swap in one of its colors.
    const anyOf = (list) => list[Math.floor(rnd() * list.length)];
    let mode = anyOf(preset.harmony.byVibe[vibe]);
    if (rnd() < settings.creativity * 0.6) mode = anyOf(preset.harmony.colors[vibe]);
    // The ratings: a best-rated track's key (unless it just played), mode (if the genre has it for the vibe) and groove.
    const references = (context.references || []).filter((r) => r && KEYS.includes(r.key));
    const lean = references.length && rnd() < 1 - settings.creativity * 0.7 ? references[Math.floor(rnd() * references.length)] : null;
    if (lean && !recentKeys.has(lean.key)) key = lean.key;
    if (lean && [...preset.harmony.byVibe[vibe], ...preset.harmony.colors[vibe]].includes(lean.mode)) mode = lean.mode;
    const worst = (context.avoid || []).filter(Boolean);
    const badKeyModes = new Set(worst.map((a) => a.key_mode));
    for (let i = 0; i < 12 && badKeyModes.has(`${key} ${mode}`); i++) key = KEYS[(KEYS.indexOf(key) + 5) % 12];
    const badProgressions = new Set(worst.map((a) => a.progression).filter(Boolean));
    const keyPc = KEYS.indexOf(key);
    const avoid = new Set(history.slice(-2).map((h) => (h.degrees || []).join()));

    let progA = progression(preset, keyPc, mode, settings, rnd, avoid);
    for (let i = 0; i < 6 && badProgressions.has(progA.names.join(" ")); i++) progA = progression(preset, keyPc, mode, settings, rnd, new Set([progA.degrees.join(), ...avoid]));
    let progB = progression(preset, keyPc, mode, settings, rnd, new Set([progA.degrees.join(), ...avoid]));
    const chromatic = Boolean(preset.harmony.color.chromatic);
    // The bridge: in a chromatic genre it leans to the subdominant area; otherwise another progression of the
    // bank in the home key.
    const progC = chromatic
      ? progression(preset, (keyPc + 5) % 12, mode === "minor" ? "minor" : "major", { ...settings, complexity: Math.min(1, settings.complexity + 0.2) }, rnd, null)
      : progression(preset, keyPc, mode, settings, rnd, new Set([progA.degrees.join(), progB.degrees.join()]));
    if (chromatic && progB.names.join() === progA.names.join()) progB = { ...progB, names: [...progB.names.slice(1), progB.names[0]] };

    const grooves = preset.grooves.length;
    // The worst-rated grooves are skipped, unless they are all there is.
    const badGrooves = new Set(worst.flatMap((a) => (Array.isArray(a.grooves) ? a.grooves : [])).filter((g) => Number.isInteger(g) && g >= 0 && g < grooves));
    const fine = (g) => {
      for (let i = 0; i < grooves && badGrooves.size < grooves && badGrooves.has(g); i++) g = (g + 1) % grooves;
      return g;
    };
    const pickGroove = () => fine(Math.floor(rnd() * grooves));
    const leanGroove = lean && Array.isArray(lean.grooves) ? lean.grooves.find((g) => Number.isInteger(g) && g >= 0 && g < grooves && !badGrooves.has(g)) : undefined;
    const grooveA = leanGroove !== undefined ? leanGroove : pickGroove();
    const grooveB = rnd() < settings.creativity ? pickGroove() : grooveA;

    // Form sized to the track length. A genre with song forms (`forms`: pop, rock, cumbia, #442) plays one of
    // its own, where B is the chorus: it keeps two at least, and grows by a verse and a chorus at a time.
    const forms = preset.forms;
    const bank = forms || FORMS;
    let names = bank[Math.floor(rnd() * bank.length)].slice();
    if (settings.repetition > 0.7 && rnd() < 0.5) names = names.map((n) => (n === "C" ? "A" : n));
    if (settings.creativity < 0.2) names = names.map((n) => (n === "solo" || n === "C" ? "B" : n));
    const target = targetBars(bpm, minutes);
    const lengthOf = (n) => (n === "intro" || n === "outro" || n === "break" ? 4 : n === "C" ? 4 : 8);
    let bars = names.map(lengthOf);
    let sum = () => bars.reduce((a, b) => a + b, 0);
    while (sum() < target * 0.9 && names.length < (forms ? 13 : 14)) {
      const at = Math.max(1, names.length - 1);
      if (forms) {
        names.splice(at, 0, "A", "B");
        bars.splice(at, 0, 8, 8);
        continue;
      }
      const extra = rnd() < 0.5 ? "A" : "B";
      names.splice(at, 0, extra);
      bars.splice(at, 0, 8);
    }
    for (let i = bars.length - 1; sum() > target * 1.12 && i >= 0; i--) if (bars[i] === 8) bars[i] = 4;
    // What a song form gives up first when the track is short: a verse, the bridge or a break, the intro and
    // outro, a chorus past the second.
    const spare = () => {
      for (const kind of ["A", "C", "solo", "break", "intro", "outro"]) if (names.includes(kind)) return names.lastIndexOf(kind);
      return names.filter((n) => n === "B").length > 2 ? names.lastIndexOf("B") : -1;
    };
    while (sum() > target * 1.12 && names.length > 3) {
      const i = forms ? spare() : names.lastIndexOf("A") > 0 ? names.lastIndexOf("A") : names.length - 2;
      if (i < 0) break;
      names.splice(i, 1);
      bars.splice(i, 1);
    }

    const ENERGY = { intro: 0.35, A: 0.6, B: 0.8, C: 0.7, break: 0.3, solo: 0.9, outro: 0.4 };
    const vibeShift = vibe === "upbeat" ? 0.1 : vibe === "night" ? -0.1 : 0;
    let seenA = 0;
    const sections = names.map((name, i) => {
      const last = i === names.length - 1;
      const firstChords = progA.names.slice(0, 2);
      // A genre that is not chromatic plays a whole progression in every section, the intro and outro too.
      const edge = (cut) => (chromatic ? cut() : progA.names);
      const chords = name === "B" || name === "solo" ? progB.names : name === "C" ? progC.names : name === "intro" ? edge(() => firstChords) : name === "outro" ? edge(() => [...progA.names.slice(-2), progA.names[0]]) : name === "break" ? edge(() => (rnd() < 0.5 ? firstChords : [progA.names[0]])) : progA.names;
      const groove = name === "B" || name === "solo" ? grooveB : name === "break" || name === "intro" ? (grooveA + 1) % grooves : name === "C" ? pickGroove() : grooveA;
      const build = (i / names.length) * 0.15;
      const energy = round2(clamp(ENERGY[name] + vibeShift + build + (rnd() - 0.5) * 0.1, 0.1, 1));
      let melody;
      if (forms && name === "B") melody = "motif"; // the chorus: the hook, every time
      else if (forms && name === "A") melody = rnd() < 0.5 ? "answer" : "vary"; // the verses lead to it
      else if (name === "A") {
        melody = seenA === 0 || rnd() < settings.repetition ? "motif" : ["vary", "answer", "rhythm_shift"][Math.floor(rnd() * 3)];
        seenA++;
      } else if (name === "B") melody = rnd() < settings.repetition * 0.5 ? "motif" : ["answer", "sequence_up", "sequence_down", "invert", "vary"][Math.floor(rnd() * 5)];
      else if (name === "solo") melody = "solo";
      else if (name === "C") melody = rnd() < 0.5 ? "invert" : "sequence_up";
      else if (name === "break") melody = rnd() < 0.5 ? "rest" : "rhythm_shift";
      else melody = name === "intro" ? (rnd() < 0.6 ? "rest" : "motif") : "motif";
      const nextName = names[i + 1];
      const fill = !last && (nextName === "break" || nextName === "solo" || (nextName !== name && rnd() < 0.55 + energy * 0.3));
      return { name, bars: bars[i], chords, groove, energy, melody, fill };
    });

    // Surprises at section edges.
    const total = sections.reduce((n, s) => n + s.bars, 0);
    const starts = [];
    sections.reduce((at, s) => (starts.push(at), at + s.bars), 0);
    const surprises = [];
    const wanted = Math.round(rnd() * (settings.surprises * 4 + settings.creativity * 1.5));
    for (let k = 0; k < wanted && surprises.length < 6; k++) {
      const i = 1 + Math.floor(rnd() * (sections.length - 1));
      const s = sections[i];
      const options = ["stop_time", "drum_break"];
      if (s.name === "A" && i > sections.length / 2) options.push("key_up", "key_up");
      if (s.name === "B" && preset.surprises.includes("half_time")) options.push("half_time");
      if (s.name === "solo" && preset.surprises.includes("double_time")) options.push("double_time");
      if (s.name === "C") options.push("key_down");
      const kind = options[Math.floor(rnd() * options.length)];
      const bar = kind === "stop_time" ? starts[i] + s.bars - 1 : starts[i];
      if (bar < total && !surprises.some((x) => x.bar === bar)) surprises.push({ bar, kind });
    }
    surprises.sort((a, b) => a.bar - b.bar);

    const palette = preset.instruments;
    const pick = (list) => (rnd() < 0.45 + (1 - settings.creativity) * 0.35 ? list[0] : list[Math.floor(rnd() * list.length)]);
    let tempo = styleNudge(clamp(Math.round((rnd() * 2 - 1) * 4 * settings.creativity), -4, 4), context.artist, bpm);
    if (style) tempo = styleNudge(tempo, { tempo: preset.tempo.range }, bpm);

    return {
      title: makeTitle(vibe, rnd, history),
      genre,
      ...(style && { style }),
      vibe,
      key,
      mode,
      tempo_nudge: tempo === 0 ? 0 : tempo,
      instruments: { comp: pick(allowed(palette, "comp", context.artist)), lead: pick(allowed(palette, "lead", context.artist)), bass: pick(palette.bass) },
      motif: makeMotif(preset, settings, rnd),
      sections,
      surprises,
    };
  }

  // What the next composition should not repeat.
  function summary(sheet) {
    const a = sheet.sections.find((s) => s.name === "A") || sheet.sections[0];
    return {
      title: sheet.title,
      key: sheet.key,
      mode: sheet.mode,
      progression: a.chords.join(" "),
      grooves: [...new Set(sheet.sections.map((s) => s.groove))],
      instruments: sheet.instruments,
      motif: sheet.motif.map((n) => (n.degree === null ? "_" : n.degree) + ":" + n.len).join(" "),
    };
  }

  // Normalizes a sheet from the controller or from Claude; null when it cannot be played. Its instruments and
  // mode stay inside the genre's preset (another mode only with creativity above 0.7); a title that names a
  // real artist is never played. Its genre style is the context's, else its own, kept only if the genre has it.
  // With `context.artist` and `context.bpm`, its lead and comp come from the artist style's instruments and
  // bpm + tempo_nudge stays inside its tempo; with a genre style, inside the style's tempo too.
  function validate(raw, context) {
    if (!isObject(raw)) return null;
    if (!catalog.GENRES.includes(raw.genre) || !catalog.VIBES.includes(raw.vibe)) return null;
    if (typeof raw.title !== "string" || raw.title.trim().length < 3 || genres.namesArtist(raw.title)) return null;
    if (!KEYS.includes(raw.key) || !Object.hasOwn(MODES, raw.mode)) return null;
    const genre = context && context.genre ? context.genre : raw.genre;
    const vibe = context && context.vibe ? context.vibe : raw.vibe;
    const style = genres.styleOf(genre, context && context.style ? context.style : raw.style);
    const preset = genres.get(genre, style);
    const mode = preset.harmony.modes.includes(raw.mode) || (context && context.creativity > 0.7) ? raw.mode : preset.harmony.modes[0];
    const palette = preset.instruments;
    const ins = isObject(raw.instruments) ? raw.instruments : {};
    const artist = context && context.artist;
    const role = (r) => {
      const list = allowed(palette, r, artist);
      return list.includes(ins[r]) ? ins[r] : list[0];
    };

    if (!Array.isArray(raw.motif) || raw.motif.length < 3) return null;
    const motif = [];
    let used = 0;
    for (const n of raw.motif.slice(0, 16)) {
      if (!isObject(n) || !Number.isInteger(n.len) || n.len < 1 || n.len > 8) return null;
      if (n.degree !== null && !(Number.isInteger(n.degree) && n.degree >= -7 && n.degree <= 14)) return null;
      if (used + n.len > 32) break;
      motif.push({ degree: n.degree, len: n.len });
      used += n.len;
    }
    if (motif.length < 3) return null;

    if (!Array.isArray(raw.sections) || raw.sections.length < 3) return null;
    const sections = [];
    for (const s of raw.sections.slice(0, 14)) {
      if (!isObject(s) || !SECTION_NAMES.includes(s.name) || !Number.isInteger(s.bars) || s.bars < 1 || s.bars > 16) return null;
      const chords = Array.isArray(s.chords) ? s.chords.filter((c) => typeof c === "string" && parseChord(c)).slice(0, 8) : [];
      if (!chords.length) return null;
      const groove = Number.isInteger(s.groove) && s.groove >= 0 ? s.groove % preset.grooves.length : 0;
      const energy = typeof s.energy === "number" && Number.isFinite(s.energy) ? round2(clamp(s.energy, 0, 1)) : 0.6;
      sections.push({ name: s.name, bars: s.bars, chords, groove, energy, melody: MELODIES.includes(s.melody) ? s.melody : "motif", fill: s.fill === true });
    }
    const total = sections.reduce((n, s) => n + s.bars, 0);
    if (total > 200) return null;
    const surprises = (Array.isArray(raw.surprises) ? raw.surprises : [])
      .filter((x) => isObject(x) && Number.isInteger(x.bar) && x.bar >= 0 && x.bar < total && SURPRISES.includes(x.kind))
      .slice(0, 6)
      .map((x) => ({ bar: x.bar, kind: x.kind }));
    let nudge = styleNudge(Number.isInteger(raw.tempo_nudge) ? clamp(raw.tempo_nudge, -4, 4) : 0, artist, context && context.bpm);
    if (style) nudge = styleNudge(nudge, { tempo: preset.tempo.range }, context && context.bpm);

    return {
      title: raw.title.trim().slice(0, 48),
      genre,
      ...(style && { style }),
      vibe,
      key: raw.key,
      mode,
      tempo_nudge: nudge,
      instruments: { comp: role("comp"), lead: role("lead"), bass: role("bass") },
      motif,
      sections,
      surprises,
    };
  }

  return { KEYS, MODES, PALETTES, TEMPO, GROOVES, fits, parseChord, chordName, targetBars, generate, summary, validate, makeMotif };
});
