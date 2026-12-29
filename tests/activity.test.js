const test = require("node:test");
const assert = require("node:assert/strict");
const activity = require("../scene/activity.js");

test("describes what happens on the beach in plain Spanish", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "dog", breed: "lab", dir: 1, leashed: false }), "Pasa un perro suelto (labrador) →");
  assert.equal(d({ kind: "dog", breed: "dachshund", dir: -1, leashed: true }), "← Pasa un perro con correa (salchicha)");
  assert.equal(d({ kind: "person", style: "jog", dir: 1, greets: false }), "Pasa alguien corriendo →");
  assert.equal(d({ kind: "person", style: "walk", dir: -1, greets: true }), "← Viene alguien a saludar a Estelita");
  assert.equal(d({ kind: "birds", species: "gulls" }), "Aterrizan gaviotas");
  assert.equal(d({ kind: "greet", phase: "petting" }), "Una persona acaricia a Estelita");
  assert.equal(d({ kind: "bark" }), "Estelita ladró");
  assert.equal(d({ kind: "bark", asleep: true }), "Estelita está dormida: no ladra");
  assert.equal(d({ kind: "estelita_state", state: "sleeping", manual: true }), "Estelita: a mano · durmiendo");
  assert.equal(d({ kind: "estelita_state", state: null, manual: false }), "Estelita: automático");
  assert.equal(d({ kind: "music", genre: "cumbia", vibe: "upbeat", bpm: 90, manual: true }), "Música: a mano · cumbia arriba · 90 BPM");
  assert.equal(d({ kind: "wake", action: "zoomies", asleep: true }), "Estelita estaba durmiendo: se despierta y corre como loca");
  assert.equal(d({ kind: "wake", action: "sniff", asleep: false }), "Estelita se levanta y olfatea");
  assert.equal(d({ kind: "visit", visit: "play", name: "Ana", phase: "arriving" }), "Ana entra a la playa para jugar con ella");
  assert.equal(d({ kind: "visit", visit: "play", name: "Ana", phase: "fetched" }), "Estelita le trae la pelota a Ana");
  assert.equal(d({ kind: "visit", visit: "greet", name: "Ana", phase: "pickup" }), "");
  assert.equal(d({ kind: "unknown" }), "");
});

test("listeners hear every event, and a broken listener does not stop the others", () => {
  const bus = activity.createBus();
  const heard = [];
  bus.on(() => {
    throw new Error("boom");
  });
  bus.on((e) => heard.push(e));
  bus.emit({ kind: "bark" });
  assert.equal(heard.length, 1);
  assert.equal(heard[0].text, "Estelita ladró");
  assert.ok(Number.isFinite(heard[0].at));
});

test("group visits and the crowd greeting read well in the feed", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "visit", visit: "greet_group", name: "Leo, Caro y Meli", phase: "arriving" }), "Leo, Caro y Meli entran juntos a saludarla");
  assert.equal(d({ kind: "visit", visit: "greet_group", name: "Leo, Caro y Meli", phase: "with" }), "Estelita va de uno a otro");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", name: "Estelita saluda a Ana, Leo, Caro y 9 más", phase: "greet" }), "Estelita saluda a Ana, Leo, Caro y 9 más");
  assert.equal(d({ kind: "visit", visit: "crowd_greet", phase: "done" }), "");
});

test("the feed says when a composed track starts, or why it was dropped", () => {
  const d = activity.describe;
  assert.equal(d({ kind: "track_started", track: 5, title: "Brisa", genre: "reggae", vibe: "night" }), "Empezó el tema 5 «Brisa» (reggae de noche)");
  assert.equal(
    d({ kind: "track_skipped", track: 4, title: "Neón", genre: "electronic", vibe: "night", playing: { genre: "reggae", vibe: "night" } }),
    "Tema 4 «Neón» descartado: es electrónica de noche y suena reggae de noche",
  );
});

// ---- the beach log (#332) ------------------------------------------------------------------------------------

// A clock and timers the test drives: later(fn, ms) runs when `advance` passes its time.
function fakeTimers() {
  const t = { now: 0, timers: [] };
  t.later = (fn, ms) => t.timers.push({ at: t.now + ms, fn });
  t.advance = (ms) => {
    const end = t.now + ms;
    for (;;) {
      t.timers.sort((a, b) => a.at - b.at);
      const due = t.timers[0];
      if (!due || due.at > end) break;
      t.timers.shift();
      t.now = Math.max(t.now, due.at);
      due.fn();
    }
    t.now = end;
  };
  return t;
}

test("beach log: the beach's kinds are told from their templates; the dev-only kinds are not told", () => {
  const b = activity.beachLine;
  assert.equal(b({ kind: "person", style: "mate", dir: 1, greets: false }), "Pasa alguien con el mate →");
  assert.equal(b({ kind: "dog", breed: "lab", dir: -1, leashed: true }), "← Pasa un perro con correa (labrador)");
  assert.equal(b({ kind: "birds", species: "gulls" }), "Aterrizan gaviotas");
  assert.equal(b({ kind: "fisherman" }), "Llega un pescador al muelle");
  assert.equal(b({ kind: "wake", action: "sniff", asleep: false }), "Estelita se levanta y olfatea");
  // A track: the genre and the vibe from the catalog, never its title.
  assert.equal(b({ kind: "track_started", track: 4, title: "Mar de Juan", genre: "bossa", vibe: "chill" }), "Empezó un tema nuevo (bossa tranqui)");
  assert.equal(b({ kind: "track_started", title: "x", genre: "polka", vibe: "chill" }), "");
  // A field the templates do not know never reaches the line.
  assert.equal(b({ kind: "estelita_action", action: "Juan dice hola" }), "");
  assert.equal(b({ kind: "dog", breed: "Firulais de Juan", dir: 1 }), "Pasa un perro suelto (perro) →");
  for (const kind of ["watchdog", "music", "estelita_state", "clock", "track_skipped", "track_bridge", "friend", "stuck", "clear", undefined]) {
    assert.equal(b({ kind, name: "Ana", text: "hola" }), "", String(kind));
  }
  assert.equal(b(null), "");
});

test("beach log: every line it can say is in its kind's list, and only those pass", () => {
  for (const [kind, lines] of Object.entries(activity.BEACH_LINES)) {
    assert.ok(lines.length > 0, kind);
    for (const line of lines) assert.ok(activity.isBeachLine(kind, line), line);
  }
  assert.ok(activity.isBeachLine("person", "Pasa alguien con el mate →"));
  assert.equal(activity.isBeachLine("person", "Aterrizan gaviotas"), false);
  assert.equal(activity.isBeachLine("person", "Juan pasa caminando"), false);
  assert.equal(activity.isBeachLine("watchdog", "Sin música por 2 s"), false);
  assert.equal(activity.isBeachLine("toString", "x"), false);
  assert.equal(activity.isBeachLine(undefined, "x"), false);
});

test("beach log: lines go out from a timer, at most one a second, and a burst never builds a long wait", () => {
  const t = fakeTimers();
  const sent = [];
  const log = activity.createBeachLog({ send: (l) => sent.push({ ...l, at: t.now }), now: () => t.now, later: t.later });
  log.push({ kind: "fisherman" });
  assert.deepEqual(sent, [], "nothing is sent inside the frame that queued it");
  t.advance(0);
  assert.deepEqual(sent, [{ kind: "fisherman", text: "Llega un pescador al muelle", at: 0 }]);
  log.push({ kind: "bark" });
  log.push({ kind: "birds", species: "gulls" });
  log.push({ kind: "watchdog" }); // not the beach's: never queued
  t.advance(5000);
  assert.deepEqual(sent.map((l) => [l.kind, l.at]), [["fisherman", 0], ["bark", 1000], ["birds", 2000]]);
  // A burst: BEACH_BACKLOG wait, the rest are not queued behind them but told once, as a summary.
  for (let i = 0; i < 8; i++) log.push({ kind: "person", style: "walk", dir: 1 });
  t.advance(20_000);
  const people = sent.filter((l) => l.kind === "person");
  assert.equal(people.length, activity.BEACH_BACKLOG + 1);
  assert.equal(people.at(-1).text, "Pasaron varias personas");
  const gaps = sent.slice(1).map((l, i) => l.at - sent[i].at);
  assert.ok(gaps.every((g) => g >= activity.BEACH_GAP_MS), String(gaps));
});

test("beach log: a send that throws never stops the log", () => {
  const t = fakeTimers();
  let calls = 0;
  const log = activity.createBeachLog({
    send: () => {
      calls++;
      throw new Error("socket gone");
    },
    now: () => t.now,
    later: t.later,
  });
  log.push({ kind: "fisherman" });
  log.push({ kind: "bark" });
  assert.doesNotThrow(() => t.advance(3000));
  assert.equal(calls, 2);
});

// C2: a viewer's visit, greeting or group is told with one fixed line, never their name or words.
test("C2: a greeting from a viewer named in the event is told as «Alguien del chat saludó a Estelita», no name or words", () => {
  const b = activity.beachLine;
  const named = { kind: "visit", visit: "greet", name: "Ana Pérez", text: "hola estelita te amo", phase: "arriving" };
  assert.equal(b(named), "Alguien del chat saludó a Estelita");
  for (const visit of ["greet", "play", "treat", "pet", "greet_group", "crowd_greet"]) {
    const line = b({ kind: "visit", visit, name: "Ana Pérez y Leo", phase: "arriving" });
    assert.equal(line, "Alguien del chat saludó a Estelita", visit);
  }
  // Only once a visit: its other steps (each would carry the name) say nothing.
  for (const phase of ["queued", "waiting", "with", "throw", "fetched", "treat_given", "bye", "greet", "done"]) {
    assert.equal(b({ kind: "visit", visit: "play", name: "Ana", phase }), "", phase);
  }
  assert.ok(activity.isBeachLine("visit", "Alguien del chat saludó a Estelita"));
  assert.equal(activity.isBeachLine("visit", "Ana entra a la playa para saludarla"), false);
  // Through the scene's log, the sent line has no trace of the viewer.
  const sent = [];
  const t = fakeTimers();
  const log = activity.createBeachLog({ send: (l) => sent.push(l), now: () => t.now, later: t.later });
  log.push({ ...named, text: describeFor(named) });
  t.advance(1000);
  assert.deepEqual(sent, [{ kind: "visit", text: "Alguien del chat saludó a Estelita" }]);
  assert.doesNotMatch(JSON.stringify(sent), /Ana|Pérez|hola|amo/);
});
const describeFor = (e) => activity.describe(e);

// C3: a burst is paced and summarized, and the log groups it into one line.
test("C3: 20 events in 10 s become one grouped line, sent within the rate limit", () => {
  const { groupLog, format } = require("../scene/group-log.js");
  const t = fakeTimers();
  const sent = [];
  const log = activity.createBeachLog({ send: (l) => sent.push({ ...l, at: t.now }), now: () => t.now, later: t.later });
  const styles = ["walk", "jog", "mate", "chair"];
  for (let i = 0; i < 20; i++) {
    log.push({ kind: "person", style: styles[i % 4], dir: i % 2 ? 1 : -1 });
    t.advance(500);
  }
  t.advance(30_000);
  // The rate limit: one a second at most, so never more than BEACH_LIMIT in any 10 s; the burst's tail is one summary.
  assert.ok(sent.length < 20, `${sent.length} lines sent`);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i].at - sent[i - 1].at >= activity.BEACH_GAP_MS);
  for (const line of sent) assert.ok(sent.filter((l) => l.at >= line.at && l.at < line.at + activity.BEACH_WINDOW_MS).length <= activity.BEACH_LIMIT);
  assert.equal(sent.at(-1).text, "Pasaron varias personas");
  for (const line of sent) assert.ok(activity.isBeachLine(line.kind, line.text), line.text);
  // The log shows one grouped line for the burst, not 20.
  const groups = groupLog(sent);
  assert.equal(groups.length, 1);
  assert.deepEqual({ ...groups[0], at: undefined }, { at: undefined, kind: "person", text: "Pasaron varias personas", count: sent.length });
  assert.equal(format(groups[0]), `Pasaron varias personas ×${sent.length}`);
});

test("C3: grouping folds consecutive lines of one kind, newest first, keeping the last lines only", () => {
  const { groupLog, format, SUMMARIES, MAX_LINES } = require("../scene/group-log.js");
  const line = (at, kind, text) => ({ at, kind, text });
  const groups = groupLog([
    line(1, "bark", "Estelita ladró"),
    line(2, "bark", "Estelita ladró"),
    line(3, "fisherman", "Llega un pescador al muelle"),
    line(4, "dog", "Pasa un perro suelto (labrador) →"),
    line(5, "dog", "← Pasa un perro con correa (salchicha)"),
    line(6, "watchdog", "Sin música por 2 s"),
    line(7, "watchdog", "Sigue sin música"),
    line(8, "watchdog", "Sigue sin música"),
  ]);
  assert.deepEqual(groups, [
    { at: 8, kind: "watchdog", text: "Sigue sin música", count: 2 },
    { at: 6, kind: "watchdog", text: "Sin música por 2 s", count: 1 },
    { at: 5, kind: "dog", text: SUMMARIES.dog, count: 2 },
    { at: 3, kind: "fisherman", text: "Llega un pescador al muelle", count: 1 },
    { at: 2, kind: "bark", text: "Estelita ladró", count: 2 },
  ]);
  assert.equal(format(groups[3]), "Llega un pescador al muelle");
  assert.equal(format(groups[4]), "Estelita ladró ×2");
  const many = Array.from({ length: MAX_LINES + 50 }, (_, i) => line(i, i % 2 ? "bark" : "fisherman", i % 2 ? "Estelita ladró" : "Llega un pescador al muelle"));
  const kept = groupLog(many);
  assert.equal(kept.length, MAX_LINES);
  assert.equal(kept.at(-1).at, 50);
  assert.deepEqual(groupLog([]), []);
  assert.deepEqual(groupLog(null), []);
});

test("C3: a kind given as exact folds only the same line repeated, so a visit's distinct steps stay apart", () => {
  const { groupLog, SUMMARIES } = require("../scene/group-log.js");
  const visits = [
    { at: 1, kind: "visit", text: "Rogelio entra a la playa para jugar con ella" },
    { at: 2, kind: "visit", text: "Rogelio espera a Estelita" },
    { at: 3, kind: "visit", text: "Rogelio espera a Estelita" },
  ];
  assert.deepEqual(groupLog(visits, 0, { exact: ["visit"] }), [
    { at: 3, kind: "visit", text: "Rogelio espera a Estelita", count: 2 },
    { at: 1, kind: "visit", text: "Rogelio entra a la playa para jugar con ella", count: 1 },
  ]);
  // Without it (the public log, whose visit line is already anonymous) the kind folds into its summary.
  assert.deepEqual(groupLog(visits), [{ at: 3, kind: "visit", text: SUMMARIES.visit, count: 3 }]);
});

test("C3: a lone line dropped in a burst is sent as it was; every kind's summary is a line its kind accepts", () => {
  const t = fakeTimers();
  const sent = [];
  const log = activity.createBeachLog({ send: (l) => sent.push(l), now: () => t.now, later: t.later });
  for (let i = 0; i < activity.BEACH_BACKLOG + 1; i++) log.push({ kind: "bark" });
  log.push({ kind: "fisherman" }); // finds the backlog full: alone in the burst, it comes back as it was
  t.advance(30_000);
  assert.ok(sent.some((l) => l.kind === "fisherman" && l.text === "Llega un pescador al muelle"));
  const { SUMMARIES } = require("../scene/group-log.js");
  for (const kind of activity.BEACH_KINDS) {
    assert.ok(SUMMARIES[kind], kind);
    assert.ok(activity.isBeachLine(kind, SUMMARIES[kind]), kind);
  }
});

test("beach log: a beach group's moments are told from fixed templates, the rest of their day says nothing (#577)", () => {
  const b = activity.beachLine;
  assert.equal(b({ kind: "family", phase: "arrive", activity: "sea" }), "Llega una familia a la playa");
  assert.equal(b({ kind: "family", phase: "sea" }), "Se meten al mar");
  assert.equal(b({ kind: "family", phase: "ball" }), "Juegan a la pelota en la orilla");
  assert.equal(b({ kind: "family", phase: "greet", name: "Rogelio" }), "Una familia saluda a Estelita y se va");
  for (const phase of ["sand", "gather", "exit", "toString", undefined]) assert.equal(b({ kind: "family", phase }), "", String(phase));
  assert.equal(activity.describe({ kind: "family", phase: "sea" }), "Se meten al mar");
  assert.ok(activity.BEACH_KINDS.includes("family"));
  assert.deepEqual(activity.BEACH_LINES.family.sort(), [...Object.values(activity.FAMILY), "Hay varias familias en la playa"].sort());
  assert.ok(activity.isBeachLine("family", "Se meten al mar"));
  assert.ok(!activity.isBeachLine("family", "Rogelio se mete al mar"));
});
