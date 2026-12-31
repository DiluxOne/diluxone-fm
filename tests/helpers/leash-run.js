// The leash harness of tests/life.test.js and its split stress runs (tests/life-leash-*.test.js, #407): a busy beach
// for three minutes, measuring every leash frame by frame. All its traffic is asked for by hand (density 0): the beach
// alone brings one happening at a time (#655), far less than this.
const { load, seeded } = require("./scene-sandbox.js");

const FRAME = 1000 / 30;

// Pablo's leash across half the beach, and two dogs drawn inside each other: a leash is a physical constraint,
// and every pair keeps its footprint (owner and dog, leashed dogs, the dog friend at play included).
// #116: the person keeps the leash: every frame it stays within its length, and a taut leash never moves its
// dog back against its own heading. With bodies, the overlap between footprints is measured too.
function leashRun(seed, estelita, bodies) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita, waves: 0.5, bpm: 84, light: 1, period: "day", life };
  let longest = 0;
  let worst = 0;
  let pairs = 0;
  let which = "";
  let leashed = 0;
  let taut = 0;
  let back = 0;
  const before = new Map(); // dog → { X, taut } as of the last frame
  for (let i = 0; i < 30 * 60 * 3; i++) {
    const t = i * FRAME;
    if (i % (30 * 15) === 0) for (const k of ["leash", "leash", "dog", "person"]) FM.life.trigger(k);
    if (i % (30 * 30) === 30 * 8) for (const k of ["mate", "dog", "seagulls"]) FM.life.trigger(k);
    if (i % (30 * 30) === 30 * 23) for (const k of ["jogger", "person_greets", "shorebirds"]) FM.life.trigger(k);
    if (i === 30 * 60) FM.life.trigger("friend");
    dog.update(1 / 30, t, env);
    const resets = life.stuck;
    life.update(1 / 30, t, env, dog.info());
    // A frame where the watchdog moved someone held a minute (a person and their dog put at a free spot) is a reset,
    // not the leash: its jump is not measured as a pull (#609).
    const reset = life.stuck !== resets;
    const now = new Map();
    for (const d of life.entities) {
      if (d.kind !== "dog" || !d.leashed || !d.owner) continue;
      const a = FM.space.toGround(d.x, d.y);
      const b = FM.space.toGround(d.owner.x, d.owner.y);
      const length = Math.hypot(a.X - b.X, a.Z - b.Z);
      leashed++;
      longest = Math.max(longest, length);
      const last = before.get(d);
      if (last && last.taut && !reset) {
        taut++;
        back = Math.max(back, (last.X - a.X) * d.dir);
      }
      now.set(d, { X: a.X, taut: length >= FM.life.LEASH_M - 0.1 });
    }
    before.clear();
    for (const [d, v] of now) before.set(d, v);
    if (!bodies) continue;
    // On screen (people waiting to come in off the edge do not show).
    const all = life.obstacles().filter((o) => o.id !== "umbrella" && o.x > 0 && o.x < 1280);
    const me = dog.info();
    all.push({ id: "estelita", x: me.x, y: me.y, r: me.r });
    for (let a = 0; a < all.length; a++) {
      for (let b = a + 1; b < all.length; b++) {
        const ga = FM.space.toGround(all[a].x, all[a].y);
        const gb = FM.space.toGround(all[b].x, all[b].y);
        const o = all[a].r + all[b].r - Math.hypot(ga.X - gb.X, ga.Z - gb.Z);
        if (o > worst) {
          worst = o;
          const kind = (id) => {
            const e = life.entities.find((x) => x.id === id);
            return e ? `${e.kind}${e.leashed ? "(leash)" : ""}${e.friendSession ? "(friend)" : ""}${e.style ? `:${e.style}` : ""}` : id;
          };
          which = `${kind(all[a].id)} / ${kind(all[b].id)}`;
        }
        pairs++;
      }
    }
  }
  return { seed, estelita, longest, worst, which, pairs, leashed, taut, back, max: FM.life.LEASH_M };
}

// The same busy beach over many seeds (#116 peaked near 4 m under stress): Estelita's state follows the seed.
function stressRun(seed) {
  return leashRun(seed, ["sleeping", "trotting", "sitting"][seed % 3], false);
}

module.exports = { leashRun, stressRun };
