// #611 C6: a rest started from the Laboratorio's "Descanso" never reads as a frozen scene. The real browser run is
// e2e/lab-estelita.spec.ts; this file runs the same chain under node:test, so a required check runs it: the
// development config offers the routine, the Laboratorio's button sends it, and the scene, given that command, starts
// a rest whose pose signature (FM.life.friend.pose, the one FM.debug.state().friend.pose reports) differs 4 s apart.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { openSimulator } = require("./helpers/simulator-page");
const { dogMoved, ownerMoved } = require("./helpers/stuck-sim.js");

const STEP = 1 / 30;

test("C6: the development config offers the rest routine, and the Laboratorio's Descanso sends it", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "controller", "simulate.ts"), "utf8");
  const routines = source.match(/routines:\s*\[([^\]]*)\]/);
  assert.ok(routines, "controller/simulate.ts names no dev routines");
  assert.ok(/"rest"/.test(routines[1]), `the dev routines leave the rest out: [${routines[1]}]`);

  const p = openSimulator({ scripts: ["ui.js", "api.js", "traffic.js", "lab.js"], routes: { "POST /api/dev": { ok: true } } });
  const config = {
    catalog: { estelita: ["sitting", "watching_sea"], timesOfDay: ["auto"], genres: ["cumbia"], vibes: ["chill"], genreLabels: { cumbia: "Cumbia" }, vibeLabels: { chill: "Tranqui" }, genreMoods: {}, tempo: { cumbia: { range: [80, 110], real: "♩ = 1" } } },
    dev: { actions: ["bark"], routines: ["wrestle", "rest"], kinds: ["friend"], plans: {} },
    ranges: { bpm: [60, 180] }, weatherDescriptions: ["despejado"], weatherPresets: {}, mode: "development", scenePort: 8081, wsPort: 8082,
  };
  p.window.FMLab.init({
    state: { config, brain: { on: true }, block: { number: 1, passMinutes: 5 }, running: false, nextAt: Date.now() + 30_000, lastReport: null,
      sceneState: { estelita: { manual: false, state: "watching_sea", pose: "stand" }, music: { manual: false, genre: "cumbia", vibe: "chill", bpm: 90 }, clock: { forced: false, hour: null, speed: 1 }, mode: "normal" }, weather: null },
    on: () => {}, isLab: () => true, sceneUrl: (embed) => `http://localhost:8081/?embed=${embed}`, blockLine: () => "", brainLine: () => "",
  });
  const button = [...p.$("actions").querySelectorAll("button")].find((b) => b.textContent.includes("Descanso"));
  assert.ok(button, "the Laboratorio has no Descanso button");
  p.click(button);
  assert.deepEqual(p.sent("POST", "/api/dev").at(-1).body, { command: "friend_routine", routine: "rest" });
});

test("C6: a rest started by the Laboratorio's command shows the dogs' or the owner's pose changed 4 s apart", () => {
  for (const seed of [11, 23, 37]) {
    const FM = load(["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"], { random: seeded(seed + 7919) });
    const life = FM.life.create({ random: seeded(seed) });
    const dog = FM.estelita.create({ random: seeded(seed + 1) });
    FM.life.setDensity(0);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
    // What scene/main.js does with the Laboratorio's friend_routine command: a friend comes for it.
    assert.equal(FM.life.trigger("friend_routine", { routine: "rest" }), true);
    let first = null;
    let second = null;
    for (let i = 0; i < 90 / STEP && !second; i++) {
      const t = i * STEP * 1000;
      dog.update(STEP, t, env);
      life.update(STEP, t, env, dog.info());
      const f = life.friend;
      if (!f || f.phase !== "play" || f.routine !== "rest") continue;
      assert.ok(f.pose && f.pose.her && f.pose.friend && f.pose.owner, `seed ${seed}: the friend's state has no pose signature`);
      if (!first) first = { t, pose: f.pose };
      else if (t - first.t >= 4000) second = { t, pose: f.pose };
    }
    assert.ok(first, `seed ${seed}: the rest never started`);
    assert.ok(second, `seed ${seed}: the rest ended before 4 s`);
    const moved = dogMoved(first.pose.her, second.pose.her) || dogMoved(first.pose.friend, second.pose.friend) || ownerMoved(first.pose.owner, second.pose.owner);
    assert.ok(moved, `seed ${seed}: no visible change in 4 s: ${JSON.stringify({ first: first.pose, second: second.pose })}`);
  }
});
