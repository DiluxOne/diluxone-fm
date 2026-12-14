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
  assert.ok(stripMessages.HOWTO.some((t) => /cumbia/.test(t)));
  assert.ok(stripMessages.HOWTO.some((t) => /tranqui/.test(t)));
  assert.ok(stripMessages.HOWTO.some((t) => /más rápido/.test(t)));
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
