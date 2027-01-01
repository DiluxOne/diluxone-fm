// #443: the bottom of the screen always carries the radio's activity: what is playing, the vote, how to take part,
// and the greetings, sooner and longer, with a summary when many arrive.
const test = require("node:test");
const assert = require("node:assert/strict");

const ticker = require("../scene/ticker.js");
const help = require("../scene/help.js");
const stripMessages = require("../scene/strip-messages.js");

const T0 = 1_000_000;

// The strip as the overlay builds it (scene/overlay.js): the default messages and the music on air.
function onAir(music = { genre: "cumbia", vibe: "chill" }) {
  const strip = ticker.createStrip({ start: T0, tips: help.tip });
  strip.setMessages(stripMessages.defaults(), T0);
  strip.playing(stripMessages.playingText(music));
  return strip;
}

// What the strip shows each second for `seconds`, from `from`.
function timeline(strip, from, seconds, each) {
  const out = [];
  for (let s = 0; s < seconds; s++) {
    if (each) each(from + s * 1000, s);
    const c = strip.current(from + s * 1000);
    out.push(c ? c.text : null);
  }
  return out;
}

// Every 60-second window of the timeline holds a line that passes `is`.
function everyMinute(shown, is, what) {
  for (let s = 0; s + 60 <= shown.length; s++) {
    assert.ok(shown.slice(s, s + 60).some((t) => t && is(t)), `no ${what} between ${s} s and ${s + 60} s`);
  }
}

const isHowto = (t) => stripMessages.HOWTO.includes(t);

test("C1: with no chat at all, every minute shows what is playing and how to take part", () => {
  const strip = onAir();
  const shown = timeline(strip, T0, 2 * 60 * 60);
  everyMinute(shown, (t) => t === "Suena: cumbia tranqui", "playing line");
  everyMinute(shown, isHowto, "how to take part");
  // The strip is not left empty for more than the gap between two lines.
  let blank = 0;
  for (const t of shown) {
    blank = t ? 0 : blank + 1;
    assert.ok(blank <= 2, "the strip stays empty for more than 2 s");
  }
  // The how-to lines name real things to write.
  // The closed vote (#486): the music is chosen by number.
  assert.ok(stripMessages.HOWTO.includes("Escribí 1, 2 o 3 para elegir la música que sigue"));
  assert.ok(stripMessages.HOWTO.some((t) => /tranqui/.test(t)));
  assert.ok(stripMessages.HOWTO.some((t) => /Estelita "que juegue con otro perro"/.test(t)));
  assert.ok(stripMessages.HOWTO.some((t) => /Salud/.test(t) && /Estelita/.test(t)));
});

test("C1: the nap note and the rotating messages still come, and the activity lines too", () => {
  const strip = onAir({ genre: "cumbia", style: "villera", vibe: "night" });
  strip.nap(true, T0);
  const shown = timeline(strip, T0, 30 * 60);
  assert.ok(shown.includes("Estelita está de siesta · la radio sigue sola"));
  assert.ok(shown.includes("Esta música es creada con inteligencia artificial en tiempo real"));
  everyMinute(shown, (t) => t === "Suena: cumbia villera de noche", "playing line");
  everyMinute(shown, isHowto, "how to take part");
});

test("C1: a kind switched off leaves the idle cycle; with all of them off the strip can rest", () => {
  const strip = onAir();
  const off = stripMessages.defaults().map((m) => (m.id === "howto" ? { ...m, enabled: false } : m));
  strip.setMessages(off, T0);
  const shown = timeline(strip, T0, 10 * 60);
  assert.ok(!shown.some(isHowto));
  everyMinute(shown, (t) => t.startsWith("Suena:"), "playing line");

  const quiet = onAir();
  quiet.setMessages(stripMessages.defaults().map((m) => ({ ...m, enabled: ["ai"].includes(m.id) })), T0);
  const rest = timeline(quiet, T0, 10 * 60);
  assert.ok(rest.filter(Boolean).length / rest.length < 0.1);
});

test("C1: without music on air yet the playing line is skipped", () => {
  const strip = ticker.createStrip({ start: T0, tips: help.tip });
  strip.setMessages(stripMessages.defaults(), T0);
  const shown = timeline(strip, T0, 5 * 60);
  assert.ok(!shown.some((t) => t && t.startsWith("Suena:")));
  everyMinute(shown, isHowto, "how to take part");
  assert.equal(stripMessages.playingText(null), null);
  assert.equal(stripMessages.playingText({ genre: "nope", vibe: "chill" }), null);
});

test("C4: a library track's name follows the template in the playing line; without one it reads as before", () => {
  const music = { genre: "pop", vibe: "chill" };
  const plain = stripMessages.playingText(music);
  assert.match(plain, /^Suena: \S+ tranqui$/i);
  assert.equal(stripMessages.playingText(music, "Brisa en la rambla"), `${plain} · Brisa en la rambla`);
  assert.equal(stripMessages.playingText(music, ""), plain);
  assert.equal(stripMessages.playingText(music, null), plain);
  assert.equal(stripMessages.playingText(null, "Brisa en la rambla"), null);
  const strip = onAir(music);
  strip.playing(stripMessages.playingText(music, "Brisa en la rambla"));
  const shown = timeline(strip, T0, 3 * 60);
  assert.ok(shown.some((t) => t === `${plain} · Brisa en la rambla`), "the strip shows the named line");
});

// A vote message as controller/block.ts sends it: labels and counts only.
function voteMessage(at) {
  return {
    type: "vote",
    endsAt: at + 20 * 60_000,
    closesAt: at + 15 * 60_000,
    fields: [
      { field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia", label: "cumbia", votes: 4, share: 0.67 }, { value: "reggae", label: "reggae", votes: 2, share: 0.33 }] },
      { field: "music.vibe", onAir: { value: "chill", label: "tranqui" }, values: [{ value: "upbeat", label: "arriba", votes: 1, share: 1 }] },
    ],
  };
}

test("C2: with votes in the open block, every minute shows the vote with its counts and the time left", () => {
  const strip = onAir();
  const vote = voteMessage(T0);
  strip.vote((now) => stripMessages.voteText(vote, now), T0);
  // A busy chat: a round line each pass and a new track every few minutes, the nap note now and then.
  const shown = timeline(strip, T0, 15 * 60, (now, s) => {
    if (s % 300 === 100) strip.round("Ronda · más olas", now);
    if (s % 240 === 30) strip.track("♪ Cumbia tranqui · Médano", now);
    if (s === 400) strip.nap(true, now);
  });
  everyMinute(shown, (t) => /^Votación: cumbia 4 · reggae 2 · cierra en \d+:\d\d$/.test(t), "vote line");
  everyMinute(shown, (t) => t.startsWith("Suena:"), "playing line");
  // The countdown runs while the line is on.
  const at = shown.findIndex((t) => t && t.startsWith("Votación:"));
  assert.notEqual(shown[at], shown[at + 2]);
  assert.equal(stripMessages.voteText(vote, T0 + 60_000), "Votación: cumbia 4 · reggae 2 · cierra en 14:00");
});

test("C2: the vote line carries labels and counts only, and says when the music changes once it is closed", () => {
  const vote = voteMessage(T0);
  const text = stripMessages.voteText({ ...vote, fields: vote.fields.map((f) => ({ ...f, author: "Rogelio", values: f.values.map((v) => ({ ...v, author: "Rogelio" })) })) }, T0);
  assert.ok(!/Rogelio/.test(text));
  assert.equal(stripMessages.voteText(vote, vote.closesAt + 1000), "Votación: cumbia 4 · reggae 2 · cambia en 4:59");
  assert.equal(stripMessages.voteText({ ...vote, fields: [] }, T0), null);
  assert.equal(stripMessages.voteText(null, T0), null);
  // Long labels are cut down to what fits in the strip.
  const long = { ...vote, fields: [{ ...vote.fields[0], values: [1, 2, 3].map((n) => ({ value: `v${n}`, label: "x".repeat(30), votes: n, share: 0.3 })) }] };
  assert.ok(stripMessages.voteText(long, T0).length <= stripMessages.LIMITS.textMax);
});

test("C2: with no votes the vote line is skipped; a vote on screen ends when the votes go", () => {
  const strip = onAir();
  const vote = voteMessage(T0);
  strip.vote((now) => stripMessages.voteText(vote, now), T0);
  const shown = timeline(strip, T0, 60);
  const at = shown.findIndex((t) => t && t.startsWith("Votación:"));
  assert.ok(at >= 0);
  strip.vote(null, T0 + at * 1000 + 1000);
  const after = timeline(strip, T0 + at * 1000 + 1000, 5 * 60);
  assert.ok(!after.some((t) => t && t.startsWith("Votación:")));
});

// The greeting bubbles as the overlay builds them, with the Mensajes en pantalla settings.
function bubbles(settings = stripMessages.defaults()) {
  const g = ticker.createGreetings({ start: T0 });
  g.configure(settings.find((m) => m.kind === "greetings"));
  return g;
}
// When each greeting key is on screen, second by second.
function onScreen(g, from, seconds) {
  const seen = new Map();
  for (let s = 0; s < seconds; s++) {
    for (const b of g.visible(from + s * 1000).bubbles) {
      const at = seen.get(b.key) || { first: s, last: s };
      at.last = s;
      seen.set(b.key, at);
    }
  }
  return seen;
}

test("C3: a greeting that passed the filter shows within 10 seconds and stays at least 8", () => {
  const g = bubbles();
  g.visible(T0);
  const arrives = T0 + 30_000;
  g.feed([{ author: "Lean", text: "saludos desde Córdoba!" }], arrives);
  const seen = onScreen(g, arrives, 60);
  const at = seen.get("Lean|saludos desde Córdoba!");
  assert.ok(at, "the greeting showed");
  assert.ok(at.first <= 10, `shown after ${at.first} s`);
  assert.ok(at.last - at.first + 1 >= 8, `stayed ${at.last - at.first + 1} s`);
  // Longer than the old 6 seconds by default.
  assert.equal(stripMessages.defaults().find((m) => m.kind === "greetings").showSec, 10);
});

test("C3: a second greeting while one shows still comes within 10 seconds; the shortest setting is 8 seconds", () => {
  const g = bubbles(stripMessages.defaults().map((m) => (m.kind === "greetings" ? { ...m, showSec: 8 } : m)));
  g.feed([{ author: "Ana", text: "hola!" }], T0);
  g.visible(T0);
  g.feed([{ author: "Leo", text: "buenas desde Lima" }], T0 + 1000);
  const seen = onScreen(g, T0 + 1000, 40);
  const leo = seen.get("Leo|buenas desde Lima");
  assert.ok(leo.first <= 10);
  assert.ok(leo.last - leo.first + 1 >= 8);
  assert.deepEqual(stripMessages.showRange("greetings"), [8, 120]);
});

test("C3: with greetings switched off no bubble shows, and the ones on screen go", () => {
  const g = bubbles();
  g.feed([{ author: "Ana", text: "hola!" }], T0);
  assert.equal(g.visible(T0).bubbles.length, 1);
  g.configure({ enabled: false, showSec: 10 });
  assert.equal(g.visible(T0 + 1000).bubbles.length, 0);
  g.feed([{ author: "Leo", text: "buenas" }], T0 + 2000);
  assert.equal(onScreen(g, T0 + 2000, 30).size, 0);
});

const crowd = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ author: `Viewer ${from + i}`, text: `hola desde la ciudad ${from + i}` }));

test("C4: more than 5 greetings at once show a summary line with the count, and nothing queues for minutes", () => {
  const g = bubbles();
  g.feed(crowd(12), T0);
  const shown = [];
  let lastAt = 0;
  for (let s = 0; s < 120; s++) {
    for (const b of g.visible(T0 + s * 1000).bubbles) {
      if (!shown.some((x) => x.key === b.key)) shown.push(b);
      lastAt = s;
    }
  }
  const summary = shown.find((b) => b.summary);
  assert.ok(summary, "a summary bubble");
  assert.equal(summary.text, "12 personas saludaron a Estelita");
  assert.equal(shown.indexOf(summary), 0, "the summary comes first");
  // A few of the latest by name, the rest only in the count; all of it gone within half a minute.
  const named = shown.filter((b) => !b.summary);
  assert.ok(named.length <= 3, `${named.length} named bubbles`);
  assert.deepEqual(named.map((b) => b.author), ["Viewer 9", "Viewer 10", "Viewer 11"]);
  assert.ok(lastAt < 30, `bubbles until ${lastAt} s`);
});

test("C4: 4 greetings or fewer show one by one, with no summary", () => {
  const g = bubbles();
  g.feed(crowd(4), T0);
  const keys = onScreen(g, T0, 60);
  assert.equal(keys.size, 4);
  assert.ok(![...keys.keys()].some((k) => k.startsWith("summary")));
});

// Every bubble of a burst shows within 10 s of its arrival and stays at least 8 s; each greeting is either shown by
// name or counted in a summary that showed.
function assertBurst(g, arrivals, seconds = 120) {
  const seen = onScreen(g, T0, seconds);
  const summaries = [...seen.keys()].filter((k) => k.startsWith("summary"));
  for (const [key, at] of seen) {
    const arrived = key.startsWith("summary") ? 0 : arrivals.get(key);
    assert.ok(at.first - arrived <= 10, `${key} waited ${at.first - arrived} s`);
    assert.ok(at.last - at.first + 1 >= 8, `${key} stayed ${at.last - at.first + 1} s`);
  }
  for (const key of arrivals.keys()) assert.ok(seen.has(key) || summaries.length, `${key} neither shown nor counted`);
  return seen;
}

for (const n of [3, 4, 5, 6, 8, 12]) {
  test(`C3: a burst of ${n} greetings at once: each bubble shows within 10 seconds and stays at least 8`, () => {
    for (const showSec of [8, 10, 120]) {
      const g = bubbles(stripMessages.defaults().map((m) => (m.kind === "greetings" ? { ...m, showSec } : m)));
      const items = crowd(n);
      g.feed(items, T0);
      const seen = assertBurst(g, new Map(items.map((i) => [`${i.author}|${i.text}`, 0])));
      if (n <= 4) assert.equal(seen.size, n, "a few show one by one");
    }
  });
}

test("C3: greetings arriving while two bubbles show still come within 10 seconds", () => {
  const g = bubbles();
  const arrivals = new Map();
  const feeds = [
    [0, crowd(2)],
    [3, crowd(3, 2)],
    [5, crowd(2, 5)],
    [9, crowd(1, 7)],
  ];
  const seen = new Map();
  let fed = 0;
  for (let s = 0; s < 120; s++) {
    while (fed < feeds.length && feeds[fed][0] === s) {
      const [at, items] = feeds[fed++];
      for (const i of items) arrivals.set(`${i.author}|${i.text}`, at);
      g.feed(items, T0 + s * 1000);
    }
    for (const b of g.visible(T0 + s * 1000).bubbles) {
      const at = seen.get(b.key) || { first: s, last: s, arrived: b.summary ? s : arrivals.get(b.key) };
      at.last = s;
      seen.set(b.key, at);
    }
  }
  const summaries = [...seen.keys()].filter((k) => k.startsWith("summary"));
  for (const [key, at] of seen) {
    if (!key.startsWith("summary")) assert.ok(at.first - at.arrived <= 10, `${key} waited ${at.first - at.arrived} s`);
    assert.ok(at.last - at.first + 1 >= 8, `${key} stayed ${at.last - at.first + 1} s`);
  }
  for (const key of arrivals.keys()) assert.ok(seen.has(key) || summaries.length, `${key} neither shown nor counted`);
});

test("C4: one viewer's many greetings are told as one person, never \"1 personas\"", () => {
  const g = bubbles();
  g.feed(Array.from({ length: 7 }, (_, i) => ({ author: "Ana", text: `hola ${i}` })), T0);
  const [summary] = g.visible(T0).bubbles;
  assert.equal(summary.text, "1 persona saludó a Estelita");
  assert.equal(ticker.greetingsSummary(2), "2 personas saludaron a Estelita");
});

test("C4: a crowd arriving over several reads adds up into one summary, and the controller's repeated list counts once", () => {
  const g = bubbles();
  // The controller sends its kept list (the last 10) each time: the repeats are not new.
  const kept = [];
  const shown = [];
  for (let read = 0; read < 4; read++) {
    kept.push(...crowd(4, read * 4));
    g.feed(kept.slice(-10), T0 + read * 3000);
    for (let s = 0; s < 3; s++) for (const b of g.visible(T0 + read * 3000 + s * 1000).bubbles) if (!shown.some((x) => x.key === b.key)) shown.push(b);
  }
  for (let s = 12; s < 120; s++) for (const b of g.visible(T0 + s * 1000).bubbles) if (!shown.some((x) => x.key === b.key)) shown.push(b);
  const summaries = shown.filter((b) => b.summary);
  assert.ok(summaries.length >= 1);
  assert.ok(shown.length <= 10, `${shown.length} bubbles for 16 greetings`);
  const counted = summaries.reduce((n, b) => n + Number(b.text.split(" ")[0]), 0) + shown.filter((b) => !b.summary).length;
  assert.ok(counted >= 16, `${counted} greetings told`);
});

test("C4: the summary line is a fixed template with the count, never an author's name", () => {
  const g = bubbles();
  g.feed(crowd(7), T0);
  const [summary] = g.visible(T0).bubbles;
  assert.equal(summary.text, ticker.greetingsSummary(7));
  assert.equal(summary.author, undefined);
  for (let i = 0; i < 7; i++) assert.ok(!summary.text.includes(`Viewer ${i}`));
  assert.ok(summary.text.length <= stripMessages.LIMITS.textMax);
});
