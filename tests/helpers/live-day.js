// #391: the beach driven the way the live page drives it (scene/main.js's frame), for the stuck harness
// (tests/stuck.test.js). The #368 harness (busyDay) passed with no reset while the watchdog fired 25-46 times an
// hour on air; this one feeds the scene the live inputs:
// - the real scene/beach.js (umbrella, dune, the real shoreline), the pier's piles, the fetch ball, the friends;
// - the hour of Argentina moving on with the scene time, its period (dawn, day, dusk, night) and so the night's
//   rates and no friends at night;
// - Estelita's state at every 5-minute pass as the controller sends it (scene/autopilot.js estelitaAt, a block a
//   pass) and the waves of the period (autopilot WAVES), eased toward their target as main.js eases them;
// - the frame's env as main.js builds it (no `weather`: the scene reads FM.weather), Estelita updated before the
//   beach's life, and both drawn every frame (on a canvas that draws nothing);
// - a long page uptime: the scene's clock starts days in;
// - viewers' visits (fetch among them) every few minutes while the day lasts.
const path = require("node:path");
const { load, seeded, fakeContext } = require("./scene-sandbox.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const autopilot = require(path.join("..", "..", "scene", "autopilot.js"));
const clock = require(path.join("..", "..", "scene", "clock.js"));

const PASS_S = 300; // a pass: the controller sends Estelita's state (and the waves) every 5 minutes
const VISIT_S = 540; // a viewer's visit every 9 minutes or so
const VISITS = ["play", "greet", "treat", "pet", "play"];

// options: seed, hours (6), startHour (Argentina, 14), step (s per frame, 1/15), uptime (s the page has run, 3
// days), density (1), visits (true), estelita (her state instead of the pass's: a name, or a function of the
// seconds run), schedule ([{ at: seconds, run(sim) }]), onFrame(sim), setup(sim).
// Returns { sim, events, freed: the watchdog's `stuck` events }.
function liveDay(options = {}) {
  const o = { seed: 1, hours: 6, startHour: 14, step: 1 / 15, uptime: 3 * 86400, density: 1, visits: true, schedule: [], ...options };
  // The scene's unseeded draws (scene/human.js through the shared Math) seeded too: the same seed, the same day.
  const random = Math.random;
  Math.random = seeded(o.seed + 7919);
  try {
    return run(o);
  } finally {
    Math.random = random;
  }
}

function run(o) {
  const FM = load(FILES, { beach: true });
  const events = [];
  FM.activity = { emit: (e) => events.push(e) };
  const life = FM.life.create({ random: seeded(o.seed) });
  const dog = FM.estelita.create({ random: seeded(o.seed + 1) });
  FM.life.setDensity(o.density);
  const ctx = fakeContext();
  const sim = { FM, life, dog, t: 0, step: o.step, env: null, her: null, events, hour: o.startHour };
  if (o.setup) o.setup(sim);
  const rnd = seeded(o.seed + 31);
  let waves = autopilot.proposal(o.startHour, 0).scene.waves;
  let target = { waves, estelita: "watching_sea" };
  let nextPass = 0;
  let nextVisit = 60 + rnd() * VISIT_S;
  let visit = 0;
  const plan = [...o.schedule].sort((a, b) => a.at - b.at);
  const frames = Math.round((o.hours * 3600) / o.step);
  const t0 = o.uptime * 1000;
  for (let i = 0; i < frames; i++) {
    const s = i * o.step;
    const t = t0 + s * 1000;
    sim.t = t;
    const h = (o.startHour + s / 3600) % 24;
    sim.hour = h;
    const period = clock.periodAt(h);
    if (s >= nextPass) {
      // The pass: the controller's decision (the autopilot's, as when nobody voted), a new block each pass.
      // scene/autopilot.js's block (150 s) at the pass's time, as controller/autopilot.ts computes it.
      const block = Math.floor((o.uptime + s) / 150);
      target = autopilot.proposal(h, block).scene;
      nextPass += PASS_S;
    }
    while (plan.length && plan[0].at <= s) plan.shift().run(sim);
    if (!o.visits) nextVisit = Infinity;
    else if (s >= nextVisit && period !== "night") {
      life.interaction({ kind: VISITS[visit++ % VISITS.length], name: "Ana" });
      nextVisit = s + VISIT_S * (0.5 + rnd());
    } else if (s >= nextVisit) nextVisit = s + VISIT_S;
    waves += (target.waves - waves) * (1 - Math.exp(-o.step / 1.6));
    const P = FM.beach.PALETTES[period];
    const estelita = o.estelita === undefined ? target.estelita : typeof o.estelita === "function" ? o.estelita(s) : o.estelita;
    const env = { estelita, waves, bpm: 90, light: P.light, period, life, palette: P };
    sim.env = env;
    dog.update(o.step, t, env);
    life.update(o.step, t, env, dog.info());
    sim.her = dog.info();
    life.draw(ctx, t, env, "shadows");
    dog.drawShadow(ctx);
    life.draw(ctx, t, env, "back", dog.position[1]);
    dog.draw(ctx, t, env);
    life.draw(ctx, t, env, "front", dog.position[1]);
    if (o.onFrame) o.onFrame(sim);
  }
  return { sim, events, freed: events.filter((e) => e.kind === "stuck") };
}

module.exports = { liveDay };
