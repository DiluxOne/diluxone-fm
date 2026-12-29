// The chat's live vote on screen (scene/vote.js, scene/overlay.js, scene/messages.js): bars per parameter next to
// what is on air, painted with textContent, and out of Estelita's way.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const messages = require("../scene/messages.js");

const IDS = ["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"];
const now = Date.now();
const VOTE = {
  type: "vote",
  endsAt: now + 20 * 60_000,
  closesAt: now + 15 * 60_000,
  fields: [
    { field: "music.genre", onAir: { value: "bossa", label: "bossa nova" }, values: [{ value: "cumbia", label: "cumbia", votes: 3, share: 0.75 }, { value: "jazz", label: "jazz", votes: 1, share: 0.25 }] },
    { field: "music.vibe", onAir: { value: "chill", label: "tranqui" }, values: [] },
    { field: "music.bpm", onAir: { value: "84", label: "84 bpm" }, values: [] },
    { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [{ value: "up", label: "más olas", votes: 2, share: 1 }] },
  ],
};

function world() {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(IDS);
  return { overlay: ctx.FM.overlay.create(doc), doc };
}
const texts = (node) => [node.textContent, ...node.children.flatMap((c) => (c.children ? texts(c) : [c.text]))].filter(Boolean);

test("vote panel: a line per voted parameter with what is on air and one bar per value, as text", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  const node = doc.nodes.vote;
  assert.ok(node.classList.contains("on"));
  const [head, ...rows] = node.children;
  // The head: the one countdown and the music on air (#515).
  assert.match(head.children[0].textContent, /^Votación · cierra en (15:00|14:59)$/);
  assert.equal(head.children[1].textContent, "ahora: bossa nova");
  assert.equal(rows.length, 2); // genre and waves, the most voted first; nobody voted the rest
  const [genre, waves] = rows;
  assert.equal(genre.children[0].textContent, "Música");
  const bars = genre.children.slice(1);
  assert.deepEqual(bars.map((b) => texts(b)), [["cumbia", "3"], ["jazz", "1"]]);
  assert.equal(bars[0].children[0].style.width, "75%");
  assert.deepEqual(waves.children.slice(0, 2).map((c) => c.textContent), ["Olas", "ahora: olas 50 %"]);
  // Nothing is ever parsed as HTML.
  assert.ok(!fs.readFileSync(path.join(__dirname, "..", "scene", "vote.js"), "utf8").includes("innerHTML"));
});

test("vote panel: the headline counts down and says when the vote closed; no votes hides it", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  overlay.update(now + 16 * 60_000, []);
  assert.match(doc.nodes.vote.children[0].children[0].textContent, /^Votación cerrada · cambia en 4:0\d$/);
  overlay.vote(messages.validate({ ...VOTE, fields: VOTE.fields.map((f) => ({ ...f, values: [] })) }));
  assert.ok(!doc.nodes.vote.classList.contains("on"));
  assert.equal(doc.nodes.vote.children.length, 0);
});

test("vote panel: it fades out while it would cover Estelita", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  Object.assign(doc.nodes.vote, { offsetLeft: 40, offsetTop: 400, offsetWidth: 300, offsetHeight: 200 });
  overlay.update(now, [{ x: 100, y: 450, w: 80, h: 60 }]);
  assert.ok(doc.nodes.vote.classList.contains("dodge"));
  overlay.update(now, [{ x: 900, y: 450, w: 80, h: 60 }]);
  assert.ok(!doc.nodes.vote.classList.contains("dodge"));
});

test("vote message: only known parameters, labels and counts get through; anything else is dropped whole", () => {
  assert.equal(messages.validate(VOTE).fields.length, 4);
  const bad = (change) => messages.validate({ ...VOTE, ...change });
  // Estelita is not voted (#619): a count of hers is no known parameter.
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], field: "scene.estelita" }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], field: "scene.time_of_day" }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], field: "scene.wind" }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x".repeat(41), votes: 1, share: 1 }] }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x", votes: 0, share: 1 }] }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x", votes: 1, share: 2 }] }] }), null);
  assert.equal(bad({ fields: "x" }), null);
  assert.equal(bad({ endsAt: "soon" }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], onAir: null }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [null] }] }), null);
  // Extra keys (an author smuggled in) do not survive.
  const kept = messages.validate({ ...VOTE, fields: [{ ...VOTE.fields[0], authors: ["@a"], values: [{ ...VOTE.fields[0].values[0], author: "@a" }] }] });
  assert.ok(!JSON.stringify(kept).includes("@a"));
});

test("the scene page has the vote panel and loads its script before the overlay", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.match(html, /<div id="vote" class="vote"><\/div>/);
  assert.ok(html.indexOf('src="vote.js"') < html.indexOf('src="overlay.js"'));
});

test("the round message keeps the music's style only when its genre has it (C4)", () => {
  const round = (music) => messages.validate({ type: "round", round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { vibe: "chill", bpm: 90, ...music }, screen: "" });
  assert.equal(round({ genre: "cumbia", style: "villera" }).music.style, "villera");
  assert.ok(!("style" in round({ genre: "jazz", style: "villera" }).music));
  assert.ok(!("style" in round({ genre: "cumbia", style: "<b>x</b>" }).music));
});

// ---- the closed vote (#486): the numbered options with their live counts ----------------------------------------

const OPTIONS = [
  { n: 1, value: "cumbia", label: "Cumbia", votes: 4 },
  { n: 2, value: "rock", label: "Rock", votes: 2 },
  { n: 3, value: "pop", label: "Pop", votes: 0 },
];
const CLOSED = { ...VOTE, options: OPTIONS, fields: VOTE.fields.map((f) => (f.field === "music.genre" ? { ...f, values: [{ value: "cumbia/villera", label: "cumbia villera", votes: 3, share: 0.6 }, { value: "cumbia", label: "cumbia", votes: 1, share: 0.2 }, { value: "rock", label: "rock", votes: 2, share: 0.2 }] } : f)) };

// Every node under `node` with the class `cls`, in order.
const all = (node, cls) => (node.children || []).flatMap((c) => [...(c.classList && c.classList.contains(cls) ? [c] : []), ...all(c, cls)]);
const one = (node, cls) => all(node, cls)[0];
// The options as the panel paints them: [badge, genre, count] each.
const optionTexts = (node) => all(node, "vote-option").map((o) => [one(o, "vote-badge").textContent, one(o, "vote-label").textContent, one(o, "vote-count").textContent]);

test("C3: the overlay shows the numbered options with their live counts, no author", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, author: "@Rogelio" })) }), now);
  const node = doc.nodes.vote;
  assert.ok(node.classList.contains("on"));
  assert.equal(all(node, "vote-options").length, 1, "the options row");
  assert.deepEqual(optionTexts(node), [["1", "Cumbia", "4 votos"], ["2", "Rock", "2 votos"], ["3", "Pop", "0 votos"]]);
  assert.equal(one(node, "vote-now").textContent, "ahora: bossa nova");
  // The genre's own bars give way to the options: no bar for cumbia villera.
  assert.ok(!all(node, "vote-label").some((n) => n.textContent === "cumbia villera"));
  assert.ok(!JSON.stringify(texts(node)).includes("Rogelio"));
});

test("C3: with the options and no vote yet the panel shows them from the moment the vote opens", () => {
  const { overlay, doc } = world();
  const empty = { ...VOTE, options: OPTIONS.map((o) => ({ ...o, votes: 0 })), fields: VOTE.fields.map((f) => ({ ...f, values: [] })) };
  overlay.vote(messages.validate(empty), now);
  assert.ok(doc.nodes.vote.classList.contains("on"));
  assert.deepEqual(optionTexts(doc.nodes.vote).map((o) => o[2]), ["0 votos", "0 votos", "0 votos"]);
});

test("C3: the strip's vote line lists the numbered options with their counts and the time left", () => {
  const stripMessages = require("../scene/strip-messages.js");
  assert.equal(stripMessages.voteText(CLOSED, now + 60_000), "Votación: [1] Cumbia 4 votos · [2] Rock 2 votos · [3] Pop 0 votos · cierra en 14:00");
  assert.equal(stripMessages.optionsText(OPTIONS), "[1] Cumbia 4 votos · [2] Rock 2 votos · [3] Pop 0 votos");
  // No votes yet: the options still show, at 0.
  assert.match(stripMessages.voteText({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, votes: 0 })), fields: [] }, now), /^Votación: \[1\] Cumbia 0 votos · \[2\] Rock 0 votos · \[3\] Pop 0 votos · cierra en/);
});

// ---- #515 C6: options that read as options, and the result after the close ------------------------------------------

const RESULT = {
  value: "pop",
  label: "Pop",
  n: 3,
  options: [
    { n: 1, value: "cumbia", label: "Cumbia", votes: 0 },
    { n: 2, value: "rock", label: "Rock", votes: 1 },
    { n: 3, value: "pop", label: "Pop", votes: 2 },
  ],
  fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa nova" }, values: [{ value: "pop", label: "pop", votes: 2, share: 0.67 }, { value: "rock", label: "rock", votes: 1, share: 0.33 }] }],
};
// Closed at now + 15 min, with the next vote's options (at 0) already open and the closed one's result kept.
const DECIDED = {
  ...VOTE,
  fields: VOTE.fields.map((f) => ({ ...f, values: [] })),
  options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "jazz", label: "Jazz", votes: 0 }, { n: 3, value: "rock", label: "Rock", votes: 0 }],
  result: RESULT,
  decidedAt: now + 15 * 60_000,
};

test("C6: while the vote is open each option is a number badge, its genre and its count apart, with how to vote", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate({ ...CLOSED, options: OPTIONS.map((o, i) => (i ? o : { ...o, votes: 1 })) }), now);
  const node = doc.nodes.vote;
  assert.deepEqual(optionTexts(node), [["1", "Cumbia", "1 voto"], ["2", "Rock", "2 votos"], ["3", "Pop", "0 votos"]]);
  assert.equal(one(node, "vote-hint").textContent, "Votá en el chat: el número o el nombre");
  // Nothing is ever parsed as HTML.
  assert.ok(!fs.readFileSync(path.join(__dirname, "..", "scene", "vote.js"), "utf8").includes("innerHTML"));
});

test("C6: how to vote sits right under the options, before any other parameter's row, so the panel's height cap never clips it", () => {
  const { overlay, doc } = world();
  const withVibe = CLOSED.fields.map((f) =>
    f.field === "music.vibe" ? { ...f, values: [{ value: "chill", label: "tranqui", votes: 2, share: 1 }] } : f.field === "music.bpm" ? { ...f, values: [{ value: "faster", label: "más rápido", votes: 1, share: 1 }] } : f,
  );
  overlay.vote(messages.validate({ ...CLOSED, fields: withVibe }), now);
  const kinds = doc.nodes.vote.children.map((c) => c.className);
  assert.deepEqual(kinds.slice(0, 3), ["vote-head", "vote-options", "vote-hint"]);
  assert.ok(kinds.slice(3).length >= 2 && kinds.slice(3).every((k) => k === "vote-row"), "the other parameters' rows come after, the first to be cut");
});

test("C6: the band's vote line keeps the badges and the counts apart, dropping the votos words before anything else", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const long = [
    { n: 1, value: "electronica", label: "Electrónica", votes: 120 },
    { n: 2, value: "chacarera", label: "Chacarera", votes: 99 },
    { n: 3, value: "cuarteto", label: "Cuarteto", votes: 88 },
  ];
  const line = stripMessages.voteText({ ...CLOSED, options: long }, now + 60_000);
  assert.equal(line, "Votación: [1] Electrónica 120 · [2] Chacarera 99 · [3] Cuarteto 88 · cierra en 14:00");
  assert.ok(line.length <= stripMessages.LIMITS.textMax);
});

test("C6: after the close the panel keeps the final counts and says the winner, never the next vote's zeros", () => {
  const { overlay, doc } = world();
  const decided = messages.validate(DECIDED);
  assert.ok(decided, "the vote message with its result validates");
  overlay.vote(decided, now + 15 * 60_000);
  overlay.update(now + 16 * 60_000, []);
  const node = doc.nodes.vote;
  assert.match(one(node, "vote-when").textContent, /^Ganó: Pop · empieza en 4:0\d$/);
  assert.deepEqual(optionTexts(node), [["1", "Cumbia", "0 votos"], ["2", "Rock", "1 voto"], ["3", "Pop", "2 votos"]]);
  assert.ok(all(node, "vote-option")[2].classList.contains("win"), "the winner stands out");
  assert.equal(all(node, "vote-hint").length, 0, "no how-to once the vote closed");
  // The band says the same: the final counts, the one countdown and what comes next.
  const stripMessages = require("../scene/strip-messages.js");
  assert.equal(stripMessages.voteText(decided, now + 16 * 60_000), "Votación cerrada: [1] Cumbia 0 · [2] Rock 1 · [3] Pop 2 · cambia en 4:00 · sigue Pop");
});

// ---- #587: a close nobody voted says what stays, never "nadie votó" -------------------------------------------------

const POP = { value: "pop", label: "Pop" };
const onAirPop = (m) => ({ ...m, fields: m.fields.map((f) => (f.field === "music.genre" ? { ...f, onAir: POP } : f)) });

test("C4: a closed vote with no votes and Pop on air says Seguimos con Pop with the countdown, in the panel and the band", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const { overlay, doc } = world();
  // The closed vote (#486): three options, none voted.
  const quiet = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, value: "pop", label: "Pop", n: 3, options: RESULT.options.map((o) => ({ ...o, votes: 0 })), fields: [] } }));
  assert.ok(quiet, "the vote message with its result validates");
  overlay.vote(quiet, now + 15 * 60_000);
  overlay.update(now + 16 * 60_000, []);
  assert.equal(one(doc.nodes.vote, "vote-when").textContent, "Seguimos con Pop · cambia en 4:00");
  assert.equal(stripMessages.voteText(quiet, now + 16 * 60_000), "Seguimos con Pop · cambia en 4:00");
  // The open vote: nobody voted the genre.
  const open = messages.validate(onAirPop({ ...DECIDED, options: null, result: { ...RESULT, value: "pop", label: "Pop", n: null, options: null, fields: [] } }));
  assert.ok(open);
  assert.equal(stripMessages.voteText(open, now + 16 * 60_000 + 56_000), "Seguimos con Pop · cambia en 3:04");
  const { overlay: o2, doc: d2 } = world();
  o2.vote(open, now + 15 * 60_000);
  o2.update(now + 16 * 60_000 + 56_000, []);
  assert.equal(one(d2.nodes.vote, "vote-when").textContent, "Seguimos con Pop · cambia en 3:04");
  // No on-air text says nobody voted.
  for (const t of [...texts(doc.nodes.vote), ...texts(d2.nodes.vote), stripMessages.voteText(quiet, now + 16 * 60_000)]) assert.ok(!/nadie vot/i.test(t), t);
  for (const file of ["strip-messages.js", "vote.js", "vote-panel.js", "ticker.js", "overlay.js"]) {
    assert.ok(!/nadie vot/i.test(fs.readFileSync(path.join(__dirname, "..", "scene", file), "utf8")), `scene/${file} never says nadie votó`);
  }
});

test("C5: a closed vote with votes keeps today's texts, Ganó with the counts; only a vote nobody voted says Seguimos con", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const at = now + 16 * 60_000;
  const panelText = (m) => {
    const { overlay, doc } = world();
    overlay.vote(m, now + 15 * 60_000);
    overlay.update(at, []);
    return one(doc.nodes.vote, "vote-when").textContent;
  };
  const voted = messages.validate(onAirPop(DECIDED));
  assert.equal(panelText(voted), "Ganó: Pop · empieza en 4:00");
  assert.equal(stripMessages.voteText(voted, at), "Votación cerrada: [1] Cumbia 0 · [2] Rock 1 · [3] Pop 2 · cambia en 4:00 · sigue Pop");
  // The open vote with votes: its most voted values, as today.
  const open = messages.validate(onAirPop({ ...DECIDED, options: null, result: { ...RESULT, value: "rock", label: "rock", n: null, options: null, fields: [{ ...RESULT.fields[0], values: [{ value: "rock", label: "rock", votes: 2, share: 1 }] }] } }));
  assert.ok(open);
  assert.match(panelText(open), /^Ganó: rock · empieza en 4:00$/);
  assert.equal(stripMessages.voteText(open, at), "Votación cerrada: rock 2 · cambia en 4:00 · sigue rock");
  // The same close with nobody voting: what stays.
  const quiet = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, options: RESULT.options.map((o) => ({ ...o, votes: 0 })) } }));
  assert.equal(panelText(quiet), "Seguimos con Pop · cambia en 4:00");
  assert.equal(stripMessages.voteText(quiet, at), "Seguimos con Pop · cambia en 4:00");
});

// #605: a close with no votes hands the next block to the schedule; when its music is another, the panel and the band
// say what comes next, never "Seguimos con".
test("#605 C4: a close with no votes that changes the music says Ahora with what comes next, in the panel and the band", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const at = now + 16 * 60_000;
  // The panel at `when`; on screen at its result moment (scene/vote-panel.js: 15 s from the decision by default).
  const panel = (m, when = at) => {
    const { overlay, doc } = world();
    overlay.vote(m, now + 15 * 60_000);
    overlay.update(when, []);
    return { when: one(doc.nodes.vote, "vote-when").textContent, on: doc.nodes.vote.classList.contains("on") };
  };
  const zero = RESULT.options.map((o) => ({ ...o, votes: 0 }));
  // The closed vote's options, none voted; Pop arriba on air, Rock tranqui next.
  const changes = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, value: "rock", label: "Rock", n: 2, options: zero, kept: false, next: "Rock tranqui" } }));
  assert.ok(changes, "the vote message with kept and next validates");
  assert.equal(changes.result.kept, false);
  assert.equal(changes.result.next, "Rock tranqui");
  assert.deepEqual(panel(changes, now + 15 * 60_000 + 5000), { when: "Ahora: Rock tranqui · empieza en 4:55", on: true }, "the result moment shows what comes next");
  assert.equal(panel(changes).when, "Ahora: Rock tranqui · empieza en 4:00");
  assert.equal(stripMessages.voteText(changes, at), "Ahora: Rock tranqui · empieza en 4:00");
  // The open vote, nobody voted the genre.
  const open = messages.validate(onAirPop({ ...DECIDED, options: null, result: { ...RESULT, value: "rock", label: "rock", n: null, options: null, fields: [], kept: false, next: "Rock tranqui" } }));
  assert.equal(panel(open).when, "Ahora: Rock tranqui · empieza en 4:00");
  assert.equal(stripMessages.voteText(open, at), "Ahora: Rock tranqui · empieza en 4:00");
  for (const t of [panel(changes).when, stripMessages.voteText(changes, at), panel(open).when, stripMessages.voteText(open, at)]) assert.ok(!/Seguimos/.test(t), t);
  // The music really stays (one eligible bucket, or no library): Seguimos con, as today; and so does a result with no
  // `kept` (an older controller).
  const kept = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, options: zero, kept: true, next: "Pop arriba" } }));
  assert.equal(panel(kept).when, "Seguimos con Pop · cambia en 4:00");
  assert.equal(stripMessages.voteText(kept, at), "Seguimos con Pop · cambia en 4:00");
  const older = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, options: zero } }));
  assert.equal(panel(older).when, "Seguimos con Pop · cambia en 4:00");
  // A vote that decided keeps Ganó, whatever kept says.
  const voted = messages.validate(onAirPop({ ...DECIDED, result: { ...RESULT, kept: false, next: "Pop tranqui" } }));
  assert.equal(panel(voted).when, "Ganó: Pop · empieza en 4:00");
  assert.match(stripMessages.voteText(voted, at), /^Votación cerrada: /);
  // `kept` only as a boolean and `next` only as a label: anything else drops the message whole.
  assert.equal(messages.validate({ ...DECIDED, result: { ...RESULT, kept: "no" } }), null);
  assert.equal(messages.validate({ ...DECIDED, result: { ...RESULT, next: "" } }), null);
  assert.equal(messages.validate({ ...DECIDED, result: { ...RESULT, next: 3 } }), null);
});

test("C6: the vote message keeps a result only as labels and counts; a bad one drops the message whole", () => {
  const kept = messages.validate({ ...DECIDED, result: { ...RESULT, author: "@a", options: RESULT.options.map((o) => ({ ...o, author: "@a" })) } });
  assert.deepEqual(kept.result, RESULT);
  assert.equal(kept.decidedAt, DECIDED.decidedAt);
  assert.ok(!JSON.stringify(kept).includes("@a"));
  assert.equal(messages.validate(VOTE).result, null);
  assert.equal(messages.validate(VOTE).decidedAt, null);
  const bad = (change) => messages.validate({ ...DECIDED, ...change });
  assert.equal(bad({ result: "Pop" }), null);
  assert.equal(bad({ result: { ...RESULT, label: "" } }), null);
  assert.equal(bad({ result: { ...RESULT, n: 4 } }), null);
  assert.equal(bad({ result: { ...RESULT, options: RESULT.options.slice(1) } }), null);
  assert.equal(bad({ result: { ...RESULT, fields: [{ ...RESULT.fields[0], field: "scene.time_of_day" }] } }), null);
  assert.equal(bad({ decidedAt: "now" }), null);
});

test("C3: the vote message keeps options only as three numbered labels and counts; anything else drops them whole", () => {
  assert.deepEqual(messages.validate(CLOSED).options, OPTIONS);
  assert.equal(messages.validate(VOTE).options, null);
  assert.equal(messages.validate({ ...CLOSED, options: null }).options, null);
  const bad = (options) => messages.validate({ ...CLOSED, options });
  // #569: one to three options (as many as the library's playable genres).
  assert.deepEqual(messages.validate({ ...CLOSED, options: OPTIONS.slice(0, 2) }).options, OPTIONS.slice(0, 2));
  assert.equal(bad([]), null);
  assert.equal(bad([...OPTIONS, { n: 4, value: "jazz", label: "Jazz", votes: 0 }]), null);
  assert.equal(bad(OPTIONS.map((o) => ({ ...o, n: 1 }))), null);
  assert.equal(bad(OPTIONS.map((o, i) => (i ? o : { ...o, votes: -1 }))), null);
  assert.equal(bad(OPTIONS.map((o, i) => (i ? o : { ...o, label: "" }))), null);
  assert.equal(bad("1 Cumbia"), null);
  assert.ok(!JSON.stringify(messages.validate({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, author: "@a" })) })).includes("@a"));
});

// ---- #515: the panel's "ahora" and the band's "Suena:" both name the music on air -----------------------------------

test("C4: when the music on air changes, the panel's ahora and the band's Suena name it, never the planned music", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const { overlay, doc } = world();
  overlay.messages(stripMessages.defaults().map((m) => (m.id === "playing" ? { ...m, everySec: 10, showSec: 5 } : { ...m, enabled: false })), now);
  // The controller still says bossa (what it planned); lofi de noche is what plays.
  overlay.playing({ genre: "lofi", vibe: "night" });
  overlay.vote(messages.validate(CLOSED), now);
  const ahora = () => texts(doc.nodes.vote).find((t) => t.startsWith("ahora: "));
  const band = (from) => {
    for (let s = 0; s < 30; s++) {
      overlay.update(from + s * 1000, []);
      const t = doc.nodes["strip-text"].textContent;
      if (doc.nodes.strip.classList.contains("on") && t.startsWith("Suena:")) return t;
    }
    return null;
  };
  assert.equal(stripMessages.playingLabel({ genre: "lofi", vibe: "night" }), "lofi de noche");
  assert.equal(ahora(), `ahora: ${stripMessages.playingLabel({ genre: "lofi", vibe: "night" })}`);
  assert.equal(band(now), `Suena: ${stripMessages.playingLabel({ genre: "lofi", vibe: "night" })}`);
  // The music changes: both follow, without a new vote message.
  overlay.playing({ genre: "cumbia", style: "villera", vibe: "chill" });
  assert.equal(ahora(), "ahora: cumbia villera tranqui");
  assert.equal(band(now + 60_000), "Suena: cumbia villera tranqui");
  assert.ok(!JSON.stringify(texts(doc.nodes.vote)).includes("bossa"));
});

test("#562 C5: the panel's invitation says the number or the name works, with two options too, never an order", () => {
  for (const options of [OPTIONS, OPTIONS.slice(0, 2)]) {
    const { overlay, doc } = world();
    overlay.vote(messages.validate({ ...CLOSED, options }), now);
    const hint = one(doc.nodes.vote, "vote-hint").textContent;
    assert.match(hint, /número/);
    assert.match(hint, /nombre/);
    assert.doesNotMatch(hint, /^Escribí/);
  }
});
