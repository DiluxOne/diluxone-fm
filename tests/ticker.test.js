const test = require("node:test");
const assert = require("node:assert/strict");

const ticker = require("../scene/ticker.js");
const help = require("../scene/help.js");
const catalog = require("../scene/catalog.js");

const T0 = 1_000_000;
const tips = (i) => `tip ${i % 3}`; // only three, to catch repeats

// What the strip shows each second for `seconds`, from `from`.
function timeline(strip, from, seconds) {
  const out = [];
  for (let s = 0; s < seconds; s++) {
    const c = strip.current(from + s * 1000);
    out.push(c ? `${c.kind}:${c.text}` : null);
  }
  return out;
}

test("the strip is hidden most of the time: a tip now and then, short", () => {
  const strip = ticker.createStrip({ start: T0, tips });
  const shown = timeline(strip, T0, 15 * 60);
  const visible = shown.filter(Boolean).length / shown.length;
  assert.ok(visible > 0 && visible < 0.1, `visible ${visible}`);
  const firstTip = shown.findIndex(Boolean);
  assert.ok(firstTip >= 30, `first tip at ${firstTip} s`);
  // Each tip lasts about 8 seconds.
  const runs = [];
  shown.forEach((k, i) => {
    if (k && !shown[i - 1]) runs.push(0);
    if (k) runs[runs.length - 1]++;
  });
  assert.ok(runs.length >= 3 && runs.every((n) => n >= 7 && n <= 9), runs.join(" "));
});

test("tips never repeat twice in a row", () => {
  const strip = ticker.createStrip({ start: T0, tips });
  const seen = timeline(strip, T0, 60 * 60).filter(Boolean);
  const distinct = seen.filter((t, i) => i === 0 || t !== seen[i - 1]);
  for (let i = 1; i < distinct.length; i++) assert.notEqual(distinct[i], distinct[i - 1]);
  assert.ok(distinct.length > 10);
});

test("a round result interrupts a tip and shows for about 10 seconds", () => {
  const strip = ticker.createStrip({ start: T0, tips, firstTipMs: 0 });
  assert.equal(strip.current(T0 + 1000).kind, "tip");
  strip.round(3, "ganó la cumbia", T0 + 2000);
  assert.deepEqual(
    { kind: strip.current(T0 + 2000).kind, text: strip.current(T0 + 2000).text },
    { kind: "round", text: "Ronda 3 · ganó la cumbia" },
  );
  assert.equal(strip.current(T0 + 11_000).kind, "round");
  assert.equal(strip.current(T0 + 12_500), null);
});

test("a new track is announced, then the strip hides again", () => {
  const strip = ticker.createStrip({ start: T0, tips });
  strip.track("♪ Cumbia arriba · Estelita baila con la espuma", T0 + 5000);
  assert.equal(strip.current(T0 + 5000).text, "♪ Cumbia arriba · Estelita baila con la espuma");
  assert.equal(strip.current(T0 + 14_000).kind, "track");
  assert.equal(strip.current(T0 + 16_000), null);
});

test("queued messages wait their turn; a stale track is dropped", () => {
  const strip = ticker.createStrip({ start: T0, tips });
  strip.round(1, "más olas", T0);
  strip.track("♪ Bossa tranqui · Siesta en el médano", T0 + 1000);
  assert.equal(strip.current(T0 + 5000).kind, "round");
  const next = strip.current(T0 + 12_000);
  assert.equal(next && next.kind, "track");

  const late = ticker.createStrip({ start: T0, tips });
  late.round(1, "a", T0);
  late.track("♪ old", T0);
  late.round(2, "b", T0 + 9000); // keeps the strip busy
  late.round(3, "c", T0 + 18_000);
  const kinds = timeline(late, T0, 60).filter(Boolean).map((k) => k.split(":")[0]);
  assert.ok(!kinds.includes("track"), "a track announcement older than 20 s is not shown");
});

test("the nap note shows when the brain goes down, and again every few minutes", () => {
  const strip = ticker.createStrip({ start: T0, tips, firstTipMs: 10 * 60_000 });
  strip.nap(true, T0);
  assert.equal(strip.current(T0 + 1000).kind, "nap");
  const shown = timeline(strip, T0, 12 * 60).map((k) => (k ? k.split(":")[0] : null));
  const starts = shown.filter((k, i) => k === "nap" && shown[i - 1] !== "nap").length;
  assert.ok(starts >= 2 && starts <= 4, String(starts));
  strip.nap(false, T0 + 12 * 60_000);
  assert.ok(timeline(strip, T0 + 12 * 60_000 + 15_000, 300).every((k) => !k || !k.startsWith("nap")));
});

test("clearing the strip empties it", () => {
  const strip = ticker.createStrip({ start: T0, tips });
  strip.round(1, "x", T0);
  strip.clear();
  assert.equal(strip.current(T0 + 1000), null);
});

test("greetings: one bubble at a time, at most two on screen, each for a few seconds", () => {
  const g = ticker.createGreetings({ start: T0 });
  g.feed([{ author: "@a", text: "saludos desde Córdoba" }, { author: "@b", text: "hola desde Rosario" }, { author: "@c", text: "greetings from London" }], T0);
  assert.deepEqual(g.visible(T0).bubbles.map((b) => b.author), ["@a"]);
  assert.deepEqual(g.visible(T0 + 3000).bubbles.map((b) => b.author), ["@a", "@b"]);
  assert.ok(g.visible(T0 + 5000).bubbles.length <= 2);
  const authors = new Set();
  for (let s = 0; s < 30; s++) for (const b of g.visible(T0 + s * 1000).bubbles) authors.add(b.author);
  assert.deepEqual([...authors], ["@a", "@b", "@c"]);
  assert.equal(g.visible(T0 + 30_000).bubbles.length, 0);
});

test("greetings already shown are not shown again when the list repeats", () => {
  const g = ticker.createGreetings({ start: T0 });
  const items = [{ author: "@a", text: "saludos desde Córdoba" }];
  g.feed(items, T0);
  for (let s = 0; s < 20; s++) g.visible(T0 + s * 1000);
  g.feed(items, T0 + 20_000);
  assert.equal(g.visible(T0 + 21_000).bubbles.length, 0);
});

test("the call to greet shows only when it is quiet, briefly and with varied words", () => {
  const g = ticker.createGreetings({ start: T0 });
  const ctas = [];
  let visibleSeconds = 0;
  for (let s = 0; s < 30 * 60; s++) {
    const v = g.visible(T0 + s * 1000);
    if (v.cta) {
      visibleSeconds++;
      if (ctas.at(-1) !== v.cta) ctas.push(v.cta);
    }
  }
  assert.ok(visibleSeconds / (30 * 60) < 0.06, String(visibleSeconds));
  assert.ok(ctas.length >= 3);
  assert.ok(new Set(ctas).size >= 2);
  for (let i = 1; i < ctas.length; i++) assert.notEqual(ctas[i], ctas[i - 1]);

  // Not while greetings are coming in.
  const busy = ticker.createGreetings({ start: T0 });
  for (let s = 0; s < 10 * 60; s++) {
    if (s % 20 === 0) busy.feed([{ author: `@u${s}`, text: "saludos desde Salta" }], T0 + s * 1000);
    assert.equal(busy.visible(T0 + s * 1000).cta, null, `second ${s}`);
  }
});

test("overlap between screen boxes", () => {
  const a = { x: 0, y: 0, w: 100, h: 50 };
  assert.equal(ticker.overlaps(a, { x: 90, y: 40, w: 20, h: 20 }), true);
  assert.equal(ticker.overlaps(a, { x: 100, y: 0, w: 20, h: 20 }), false);
  assert.equal(ticker.overlaps(a, { x: -30, y: 60, w: 20, h: 20 }), false);
});

test("tips are short, one example in quotes, about real things to ask for", () => {
  const labels = [...Object.values(catalog.GENRE_LABELS), ...Object.values(catalog.VIBE_LABELS)];
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const tip = help.tip(i);
    assert.match(tip, /^[^«»]+«[^«»]+»$/, tip);
    assert.ok(tip.length <= 48, tip);
    if (i > 0) assert.notEqual(tip, help.tip(i - 1));
    seen.add(tip);
  }
  assert.ok(seen.size > 12, "tips vary");
  assert.ok([...seen].some((t) => labels.some((l) => t.includes(l))), "some tips are about music");
  assert.ok([...seen].some((t) => t.includes("Estelita")), "some tips are about Estelita");
  assert.ok([...seen].some((t) => t.includes("saludos")), "some tips invite greetings");
  assert.ok([...seen].some((t) => t.includes("?")), "some tips suggest a question");
  assert.ok([...seen].some((t) => t.startsWith("Visitá a Estelita")), "some tips invite a visit");
});

test("Estelita greeting the audience takes the strip right away, for a few seconds", () => {
  const s = ticker.createStrip({ start: 0, tips: () => "tip" });
  s.round(4, "¡Estelita saluda a todos!", 1000);
  s.visit("Estelita saluda a Ana, Leo, Caro y 9 más", 3000);
  assert.equal(s.current(3000).text, "Estelita saluda a Ana, Leo, Caro y 9 más");
  assert.equal(s.current(10_900).kind, "visit");
  assert.notEqual((s.current(11_100) || {}).kind, "visit");
});
