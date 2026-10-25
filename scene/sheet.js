// Track sheets (schema/track.schema.json): what the music engine plays for one track. Claude writes them
// through the controller (prompts/track.md); when Claude is off, slow or wrong, this procedural generator
// writes one in the same format, so the engine always plays from a sheet. Shared by the scene (standalone
// fallback, validation of `track_sheet` messages) and the controller.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).sheet = mod;
})(typeof self !== "undefined" ? self : this, function (catalog) {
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

  // What each genre may play, nothing else (first = default): the instruments that belong to the style, so no
  // harp in a cumbia or kalimba in a reggae. The composer must pick from these; validate() enforces it.
  // Every name exists in the engine (scene/music.js).
  const PALETTES = {
    lofi: { comp: ["rhodes", "piano"], lead: ["flute", "vibes", "sax"], bass: ["upright", "round"] },
    bossa: { comp: ["nylon", "piano"], lead: ["flute", "sax", "clarinet"], bass: ["upright"] },
    cumbia: { comp: ["stabs", "piano"], lead: ["accordion", "clarinet", "trumpet"], bass: ["punch"] },
    reggae: { comp: ["skank", "organ"], lead: ["melodica", "trumpet", "sax"], bass: ["round"] },
    electronic: { comp: ["pad", "piano"], lead: ["pluck", "kalimba", "marimba"], bass: ["synth"] },
    jazz: { comp: ["piano", "rhodes"], lead: ["sax", "trumpet", "vibes", "piano"], bass: ["upright"] },
  };
  // The tempo each genre lives in (bpm): the audience's bpm moves inside it (reggae never at 94).
  const TEMPO = { lofi: [70, 92], bossa: [76, 104], cumbia: [84, 106], reggae: [64, 78], electronic: [96, 110], jazz: [74, 110] };
  // How many groove variants the engine has per genre.
  const GROOVES = { lofi: 6, bossa: 5, cumbia: 6, reggae: 5, electronic: 6, jazz: 5 };

  // Progressions as scale degrees (0 = I); the chord quality comes from the mode and the complexity.
  const PROGRESSIONS = {
    lofi: [[0, 5, 1, 4], [3, 2, 1, 0], [1, 4, 0, 0], [0, 3, 1, 4], [5, 3, 0, 4], [3, 4, 2, 5], [0, 2, 3, 3]],
    bossa: [[1, 4, 0, 5], [0, 0, 1, 4], [0, 3, 2, 5], [1, 4, 0, 0], [3, 6, 2, 5], [0, 5, 1, 4]],
    cumbia: [[0, 3, 4, 0], [0, 6, 5, 4], [0, 4, 4, 0], [0, 3, 0, 4], [0, 5, 3, 4], [0, 6, 0, 4]],
    // I–IV, i–iv, I–bVII (degree 6 of mixolydian or minor), and a few longer turns.
    reggae: [[0, 3], [0, 3, 0, 4], [0, 6], [0, 6, 3, 0], [0, 3, 4, 3]],
    electronic: [[5, 3, 0, 4], [0, 5, 2, 6], [0, 0, 3, 4], [0, 6, 5, 6], [3, 4, 5, 5], [0, 2, 5, 3]],
    jazz: [[1, 4, 0, 0], [0, 5, 1, 4], [2, 5, 1, 4], [0, 3, 2, 5], [1, 4, 2, 5], [3, 6, 2, 5]],
  };
  // Slow harmony: each chord lasts two bars.
  const SLOW = { lofi: false, bossa: false, cumbia: false, reggae: true, electronic: true, jazz: false };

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

  // A sheet plays only over the music it was written for: a sheet never changes the genre or the vibe.
  function fits(sheet, music) {
    return Boolean(sheet && music) && sheet.genre === music.genre && sheet.vibe === music.vibe;
  }

  // The bpm moved into the genre's range.
  function genreTempo(genre, bpm) {
    const [low, high] = TEMPO[genre] || [catalog.BPM_MIN, catalog.BPM_MAX];
    return clamp(bpm, low, high);
  }

  function targetBars(bpm, minutes) {
    return Math.round((minutes * 60) / ((60 / bpm) * 4));
  }

  // The diatonic chord on a degree of the mode, extended by the complexity.
  function diatonic(keyPc, mode, degree, complexity, genre, rnd) {
    const scale = MODES[mode];
    const at = (i) => scale[i % 7] + 12 * Math.floor(i / 7);
    const root = at(degree);
    const third = (at(degree + 2) - root + 12) % 12;
    const fifth = (at(degree + 4) - root + 12) % 12;
    const seventh = (at(degree + 6) - root + 12) % 12;
    let kind = third === 4 ? (seventh === 11 ? "major" : "dominant") : fifth === 6 ? "half" : "minor";
    // Minor keys borrow the dominant V.
    if ((mode === "minor" || mode === "dorian") && degree === 4 && rnd() < 0.8) kind = "dominant";
    const level = rnd() < complexity ? (rnd() < complexity ? 2 : 1) : genre === "jazz" || genre === "bossa" || genre === "lofi" ? 1 : 0;
    const table = {
      major: [level === 0 ? "maj" : level === 1 ? (rnd() < 0.3 && genre !== "electronic" ? "6" : "maj7") : "maj9"],
      dominant: [level === 0 ? "7" : level === 1 ? "7" : genre === "jazz" || genre === "bossa" ? (rnd() < 0.5 ? "13" : "7b9") : "9"],
      minor: [level === 0 ? "min" : level === 1 ? (rnd() < 0.2 && (genre === "bossa" || genre === "jazz") ? "m6" : "m7") : "m9"],
      half: ["m7b5"],
    };
    let quality = table[kind][0];
    if (genre === "electronic" && degree === 4 && rnd() < 0.4) quality = "sus";
    if (genre === "cumbia" && level === 0 && kind === "dominant") quality = "7";
    return { pc: (keyPc + root) % 12, quality };
  }

  // A progression from the genre's bank, reharmonized by creativity.
  function progression(genre, keyPc, mode, settings, rnd, avoid) {
    // Reggae in major has no bVII of its own: those turns are for mixolydian and minor.
    const bank = genre === "reggae" && mode === "major" ? PROGRESSIONS[genre].filter((p) => !p.includes(6)) : PROGRESSIONS[genre];
    let degrees = bank[Math.floor(rnd() * bank.length)];
    for (let i = 0; i < 4 && avoid && avoid.has(degrees.join()); i++) degrees = bank[Math.floor(rnd() * bank.length)];
    let chords = degrees.map((d) => diatonic(keyPc, mode, d, settings.complexity, genre, rnd));
    if (rnd() < settings.creativity * 0.7) {
      const i = Math.floor(rnd() * chords.length);
      const next = chords[(i + 1) % chords.length];
      const move = rnd();
      if (move < 0.35) chords[i] = { pc: (next.pc + 7) % 12, quality: settings.complexity > 0.5 ? "9" : "7" }; // secondary dominant
      else if (move < 0.55 && (genre === "jazz" || genre === "bossa" || genre === "lofi")) chords[i] = { pc: (next.pc + 1) % 12, quality: "7" }; // tritone substitute
      else if (move < 0.75 && mode === "major") chords[i] = { pc: (keyPc + 5) % 12, quality: settings.complexity > 0.5 ? "m6" : "min" }; // borrowed iv
      else if (move < 0.9) chords[i] = { pc: (keyPc + 10) % 12, quality: settings.complexity > 0.5 ? "maj7" : "maj" }; // bVII
      else if (genre !== "reggae") chords[i] = { pc: (chords[i].pc + 3) % 12, quality: "dim7" }; // a passing dim7 (not in reggae)
    }
    let names = chords.map((c) => chordName(c.pc, c.quality));
    if (SLOW[genre]) names = names.flatMap((n) => [n, n]).slice(0, 8);
    return { degrees, names };
  }

  function makeMotif(genre, mode, settings, rnd) {
    const total = rnd() < 0.5 + settings.repetition * 0.3 ? 16 : 32;
    const notes = [];
    let used = 0;
    let degree = 2 + Math.floor(rnd() * 3);
    const syncopation = 0.2 + settings.complexity * 0.5;
    const maxLeap = 1 + Math.round(settings.creativity * 3);
    while (used < total && notes.length < 16) {
      const left = total - used;
      let len = rnd() < syncopation ? (rnd() < 0.5 ? 1 : 3) : rnd() < 0.6 ? 2 : 4;
      if (genre === "jazz" && rnd() < 0.4) len = 2;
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

  function generate(context) {
    const { genre, vibe, bpm, minutes } = context;
    const settings = { creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.4, ...(context.settings || {}) };
    const history = context.history || [];
    const rnd = seeded((context.seed || 1) * 7919 + catalog.GENRES.indexOf(genre) * 101 + catalog.VIBES.indexOf(vibe) * 13);

    // Key and mode: away from the last tracks.
    const recentKeys = new Set(history.slice(-2).map((h) => h.key));
    let key = KEYS[Math.floor(rnd() * 12)];
    for (let i = 0; i < 12 && recentKeys.has(key); i++) key = KEYS[(KEYS.indexOf(key) + 5) % 12];
    let mode = vibe === "night" ? "minor" : genre === "cumbia" && rnd() < 0.6 ? "minor" : "major";
    // Reggae lives in major, minor and mixolydian (its bVII); never a diminished vii.
    if (genre === "reggae" && mode === "major" && rnd() < 0.5) mode = "mixolydian";
    if (rnd() < settings.creativity * 0.6) {
      // Reggae's colors are its own: dorian's i–IV and mixolydian's bVII, never a dreamy lydian.
      const colors = genre === "reggae" ? ["dorian", "mixolydian"] : vibe === "night" ? ["dorian", "minor", "lydian"] : ["mixolydian", "dorian", "lydian"];
      mode = colors[Math.floor(rnd() * colors.length)];
    }
    const keyPc = KEYS.indexOf(key);
    const avoid = new Set(history.slice(-2).map((h) => (h.degrees || []).join()));

    const progA = progression(genre, keyPc, mode, settings, rnd, avoid);
    let progB = progression(genre, keyPc, mode, settings, rnd, new Set([progA.degrees.join(), ...avoid]));
    // The bridge leans to the subdominant area.
    const progC = progression(genre, (keyPc + 5) % 12, mode === "minor" ? "minor" : "major", { ...settings, complexity: Math.min(1, settings.complexity + 0.2) }, rnd, null);
    if (progB.names.join() === progA.names.join()) progB = { ...progB, names: [...progB.names.slice(1), progB.names[0]] };

    const grooves = GROOVES[genre];
    const pickGroove = () => Math.floor(rnd() * grooves);
    const grooveA = pickGroove();
    const grooveB = rnd() < settings.creativity ? pickGroove() : grooveA;

    // Form sized to the track length.
    let names = FORMS[Math.floor(rnd() * FORMS.length)].slice();
    if (settings.repetition > 0.7 && rnd() < 0.5) names = names.map((n) => (n === "C" ? "A" : n));
    if (settings.creativity < 0.2) names = names.map((n) => (n === "solo" || n === "C" ? "B" : n));
    const target = targetBars(bpm, minutes);
    const lengthOf = (n) => (n === "intro" || n === "outro" || n === "break" ? 4 : n === "C" ? 4 : 8);
    let bars = names.map(lengthOf);
    let sum = () => bars.reduce((a, b) => a + b, 0);
    while (sum() < target * 0.9 && names.length < 14) {
      const at = Math.max(1, names.length - 1);
      const extra = rnd() < 0.5 ? "A" : "B";
      names.splice(at, 0, extra);
      bars.splice(at, 0, 8);
    }
    for (let i = bars.length - 1; sum() > target * 1.12 && i >= 0; i--) if (bars[i] === 8) bars[i] = 4;
    while (sum() > target * 1.12 && names.length > 3) {
      const i = names.lastIndexOf("A") > 0 ? names.lastIndexOf("A") : names.length - 2;
      names.splice(i, 1);
      bars.splice(i, 1);
    }

    const ENERGY = { intro: 0.35, A: 0.6, B: 0.8, C: 0.7, break: 0.3, solo: 0.9, outro: 0.4 };
    const vibeShift = vibe === "upbeat" ? 0.1 : vibe === "night" ? -0.1 : 0;
    let seenA = 0;
    const sections = names.map((name, i) => {
      const last = i === names.length - 1;
      const firstChords = progA.names.slice(0, 2);
      const chords = name === "B" || name === "solo" ? progB.names : name === "C" ? progC.names : name === "intro" ? firstChords : name === "outro" ? [...progA.names.slice(-2), progA.names[0]] : name === "break" ? (rnd() < 0.5 ? firstChords : [progA.names[0]]) : progA.names;
      const groove = name === "B" || name === "solo" ? grooveB : name === "break" || name === "intro" ? (grooveA + 1) % grooves : name === "C" ? pickGroove() : grooveA;
      const build = (i / names.length) * 0.15;
      const energy = round2(clamp(ENERGY[name] + vibeShift + build + (rnd() - 0.5) * 0.1, 0.1, 1));
      let melody;
      if (name === "A") {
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
      if (s.name === "B" && (genre === "reggae" || genre === "electronic" || genre === "lofi")) options.push("half_time");
      if (s.name === "solo" && genre === "jazz") options.push("double_time");
      if (s.name === "C") options.push("key_down");
      const kind = options[Math.floor(rnd() * options.length)];
      const bar = kind === "stop_time" ? starts[i] + s.bars - 1 : starts[i];
      if (bar < total && !surprises.some((x) => x.bar === bar)) surprises.push({ bar, kind });
    }
    surprises.sort((a, b) => a.bar - b.bar);

    const palette = PALETTES[genre];
    const pick = (list) => (rnd() < 0.45 + (1 - settings.creativity) * 0.35 ? list[0] : list[Math.floor(rnd() * list.length)]);
    const tempo = clamp(Math.round((rnd() * 2 - 1) * 4 * settings.creativity), -4, 4);

    return {
      title: makeTitle(vibe, rnd, history),
      genre,
      vibe,
      key,
      mode,
      tempo_nudge: tempo === 0 ? 0 : tempo,
      instruments: { comp: pick(palette.comp), lead: pick(palette.lead), bass: pick(palette.bass) },
      motif: makeMotif(genre, mode, settings, rnd),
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

  // Normalizes a sheet from the controller or from Claude; null when it cannot be played.
  function validate(raw, context) {
    if (!isObject(raw)) return null;
    if (!catalog.GENRES.includes(raw.genre) || !catalog.VIBES.includes(raw.vibe)) return null;
    if (typeof raw.title !== "string" || raw.title.trim().length < 3) return null;
    if (!KEYS.includes(raw.key) || !Object.hasOwn(MODES, raw.mode)) return null;
    const genre = context && context.genre ? context.genre : raw.genre;
    const vibe = context && context.vibe ? context.vibe : raw.vibe;
    const palette = PALETTES[genre];
    const ins = isObject(raw.instruments) ? raw.instruments : {};
    const role = (r) => (palette[r].includes(ins[r]) ? ins[r] : palette[r][0]);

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
      const groove = Number.isInteger(s.groove) && s.groove >= 0 ? s.groove % GROOVES[genre] : 0;
      const energy = typeof s.energy === "number" && Number.isFinite(s.energy) ? round2(clamp(s.energy, 0, 1)) : 0.6;
      sections.push({ name: s.name, bars: s.bars, chords, groove, energy, melody: MELODIES.includes(s.melody) ? s.melody : "motif", fill: s.fill === true });
    }
    const total = sections.reduce((n, s) => n + s.bars, 0);
    if (total > 200) return null;
    const surprises = (Array.isArray(raw.surprises) ? raw.surprises : [])
      .filter((x) => isObject(x) && Number.isInteger(x.bar) && x.bar >= 0 && x.bar < total && SURPRISES.includes(x.kind))
      .slice(0, 6)
      .map((x) => ({ bar: x.bar, kind: x.kind }));
    const nudge = Number.isInteger(raw.tempo_nudge) ? clamp(raw.tempo_nudge, -4, 4) : 0;

    return {
      title: raw.title.trim().slice(0, 48),
      genre,
      vibe,
      key: raw.key,
      mode: raw.mode,
      tempo_nudge: nudge,
      instruments: { comp: role("comp"), lead: role("lead"), bass: role("bass") },
      motif,
      sections,
      surprises,
    };
  }

  return { KEYS, MODES, PALETTES, TEMPO, GROOVES, genreTempo, fits, parseChord, chordName, targetBars, generate, summary, validate };
});
