// Estelita's body (#135): a calm pant that never shivers, a shallower forechest, and her size on screen.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const DT = 1 / 30;

test("breathing: the phase advances by the rate, so a sudden change of rate never makes the mouth jump", () => {
  const { estelita } = load(["estelita.js"]);
  const b = { phase: 0.2, rate: 0.3 };
  let prev = estelita.breathe(b, DT, 0, 0, 0);
  let worstPant = 0;
  let worstWave = 0;
  for (let i = 0; i < 30 * 60; i++) {
    // Exertion flips every few frames, the worst case for a phase computed as t × rate.
    const exertion = Math.floor(i / 7) % 2;
    const now = estelita.breathe(b, DT, exertion, i % 3 ? 1 : 0, 0);
    worstPant = Math.max(worstPant, Math.abs(now.pant - prev.pant));
    worstWave = Math.max(worstWave, Math.abs(now.wave - prev.wave));
    assert.ok(now.pant >= 0 && now.pant <= 1, `pant ${now.pant}`);
    assert.ok(now.wave >= -1 && now.wave <= 1, `wave ${now.wave}`);
    assert.ok(b.phase >= 0 && b.phase < 1);
    prev = now;
  }
  // At most π × rate × dt per frame for the pant (rate ≤ 1.55 Hz): about 0.16.
  assert.ok(worstPant < 0.17, `pant moved ${worstPant.toFixed(3)} in one frame`);
  assert.ok(worstWave < 0.33, `chest moved ${worstWave.toFixed(3)} in one frame`);
});

test("breathing is calm and slow: a breath every few seconds at rest, about one and a half a second after a run", () => {
  const { estelita } = load(["estelita.js"]);
  const settle = (exertion, moving, sleep) => {
    const b = { phase: 0, rate: 0.3 };
    for (let i = 0; i < 30 * 30; i++) estelita.breathe(b, DT, exertion, moving, sleep);
    return b.rate;
  };
  assert.ok(Math.abs(settle(0, 0, 0) - 0.3) < 0.01);
  assert.ok(settle(1, 1, 0) <= 1.56 && settle(1, 1, 0) > 1.4, `after a run ${settle(1, 1, 0)}`);
  assert.ok(Math.abs(settle(0, 0, 1) - 0.15) < 0.01, "asleep, half as fast");
  // The rate eases toward its target: one frame after a sprint starts it has barely changed.
  const b = { phase: 0, rate: 0.3 };
  estelita.breathe(b, DT, 1, 1, 0);
  assert.ok(b.rate < 0.36, `rate jumped to ${b.rate}`);
  // The pant opens and closes on an eased curve: closed at the start of the cycle, open at its middle.
  assert.equal(estelita.breathe({ phase: 0, rate: 0 }, 0, 0, 0, 0).pant, 0);
  assert.equal(estelita.breathe({ phase: 0.5, rate: 0 }, 0, 0, 0, 0).pant, 1);
});

test("the pant jaw: a little open always, wider and deeper after a run", () => {
  const { estelita } = load(["estelita.js"]);
  assert.equal(estelita.pantJaw(0, 0), 1.3);
  assert.ok(estelita.pantJaw(1, 0) > estelita.pantJaw(0, 0));
  assert.ok(estelita.pantJaw(1, 1) > estelita.pantJaw(1, 0));
  assert.ok(estelita.pantJaw(1, 1) <= 2.6, "never gaping");
});

// Hours on air: the scene's clock is in the millions of milliseconds, where t × rate used to shake the jaw.
function jawSeries(update, sample, frames, t0) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    update(t0 + i * FRAME);
    out.push(sample());
  }
  return out;
}

// A smooth curve bends a little from frame to frame; a shiver flips direction by a lot. The share of frames
// whose second difference is bigger than `limit`.
function shiver(series, limit) {
  let n = 0;
  for (let i = 1; i < series.length - 1; i++) if (Math.abs(series[i + 1] - 2 * series[i] + series[i - 1]) > limit) n++;
  return n / (series.length - 2);
}

test("her mouth does not tremble: the pant opens and closes smoothly, hours into the stream", () => {
  const FM = load(["estelita.js"]);
  const dog = FM.estelita.create({ random: seeded(5) });
  const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1 };
  const ctx = fakeContext();
  const t0 = 5 * 3600 * 1000;
  // Trotting about and stopping, so exertion keeps changing.
  const jaw = jawSeries((t) => {
    dog.update(DT, t, env);
    dog.draw(ctx, t, env);
  }, () => dog.sample().jaw, 30 * 90, t0);
  // Barks open the mouth on purpose, now and then; the pant itself never shivers.
  const share = shiver(jaw.slice(30 * 10), 0.1);
  assert.ok(share < 0.03, `${(share * 100).toFixed(1)}% of frames shivered`);
});

test("other dogs pant the same calm way", () => {
  const FM = load(["estelita.js"]);
  const rig = FM.estelita.createRig(FM.estelita.BREEDS.street, seeded(9));
  const t0 = 3 * 3600 * 1000;
  const jaw = jawSeries((t) => {
    const speed = (Math.floor(t / 2000) % 2) * 380; // sprinting and stopping every two seconds
    rig.update(DT, t, { speed, heading: 0, still: "stand" });
  }, () => rig.jaw, 30 * 60, t0);
  assert.equal(shiver(jaw, 0.1), 0);
  assert.ok(rig.exertion > 0, "it got tired running");
});

// The forechest before #135, to compare with.
const OLD_KEYS = [[58, -3, 25.5, 15.5], [66, -1, 24.5, 15.5], [72, 1.5, 22, 14.5], [77, 3.5, 17.5, 13], [81, 5, 11, 10]];
const OLD_CAP = 9;
function oldSection(s) {
  let i = 0;
  while (i < OLD_KEYS.length - 2 && OLD_KEYS[i + 1][0] < s) i++;
  const a = OLD_KEYS[i];
  const b = OLD_KEYS[i + 1];
  const u = Math.max(0, Math.min(1, (s - a[0]) / (b[0] - a[0])));
  const k = u * u * (3 - 2 * u);
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

// The profile area of the chest in front of the front legs (s past the shoulder at 66), plus its rounded front.
function forechest(section, cap) {
  let area = 0;
  for (let s = 66; s <= 80; s += 0.5) area += 2 * section(s)[1] * 0.5;
  const last = section(80);
  return area + (Math.PI / 2) * cap * last[1];
}

test("the forechest sticks out about a third less than before, and the body stays continuous", () => {
  const { estelita } = load(["estelita.js"]);
  const now = forechest((s) => estelita.sectionAt(s).slice(0, 2), estelita.CHEST_CAP);
  const before = forechest(oldSection, OLD_CAP);
  const less = 1 - now / before;
  assert.ok(less > 0.25 && less < 0.45, `${(less * 100).toFixed(0)}% less`);
  // How far the chest reaches past the shoulder, including its rounded front.
  const reach = 80 + estelita.CHEST_CAP - 66;
  const reachBefore = 80 + OLD_CAP - 66;
  assert.ok(reach < reachBefore * 0.85 && reach > reachBefore * 0.6, `reach ${reach} vs ${reachBefore}`);
  // The barrel behind the shoulder (and so the withers) is untouched.
  assert.deepEqual([...estelita.sectionAt(50)], [-3, 24, 15]);
  assert.deepEqual([...estelita.sectionAt(58)], [-3, 25.5, 15.5]);
  // Smooth along the spine: no step between neighbouring sections.
  for (let s = -16; s < 81; s += 0.5) {
    const a = estelita.sectionAt(s);
    const b = estelita.sectionAt(s + 0.5);
    assert.ok(Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1.2 && Math.abs(a[2] - b[2]) < 1, `step at s = ${s}`);
  }
  // Past both ends it holds the end sections.
  assert.deepEqual([...estelita.sectionAt(-40)], [...estelita.sectionAt(-16)]);
  assert.deepEqual([...estelita.sectionAt(120)], [...estelita.sectionAt(81)]);
});

test("she is a little bigger on screen: about 12% more than before, still well under a standing adult", () => {
  const FM = load(["estelita.js"]);
  const y = 600;
  const before = 0.68 * FM.space.ppm(y);
  const now = FM.estelita.WITHERS_UNITS * FM.estelita.scaleAt(y);
  const k = now / before;
  assert.ok(k > 1.1 && k < 1.15, `scale ${k.toFixed(3)}`);
  assert.ok(FM.space.SIZE.adult[0] / FM.space.SIZE.estelitaWithers > 2, "an adult is more than twice her withers");
});
