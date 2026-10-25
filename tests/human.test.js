const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers/scene-sandbox.js");

function person(FM) {
  const look = { ...FM.human.randomLook(() => 0.4, false), H: 1.75 / FM.estelita.UNIT_M };
  return FM.human.create(look);
}

// Signed distance (her units) of the knee ahead of the hip–ankle line, in the walking direction.
function kneeAhead(hipF, hipH, ft) {
  const t = (ft.knee[1] - hipH) / (ft.ankle[1] - hipH);
  return ft.knee[0] - (hipF + (ft.ankle[0] - hipF) * t);
}

test("knees bend forward, never backward: walking, jogging, crouching and sitting", () => {
  const FM = load(["estelita.js", "human.js"]);
  const cases = [
    ["walk", 1.2, {}],
    ["jog", 2.8, {}],
    ["walk", 0, { crouch: 1 }],
    ["walk", 0, { sit: 1 }],
  ];
  for (const [style, ms, pose] of cases) {
    const p = person(FM);
    const speed = ms / FM.estelita.UNIT_M;
    for (let i = 0; i < 90; i++) p.step(1 / 30, speed, style);
    const stride = p.strideFor(Math.max(speed, 1));
    for (let k = 0; k < 40; k++) {
      const { feet, hipH, hipF } = p.legs(pose);
      for (const ft of feet) {
        const ahead = kneeAhead(hipF, hipH, ft);
        assert.ok(ahead > -0.01, `${style} ${JSON.stringify(pose)} phase ${p.phase.toFixed(2)}: knee ${ahead.toFixed(2)} behind the leg line`);
      }
      if (speed > 0) p.step(stride / (40 * speed), speed, style);
    }
  }
});

test("a walking foot is planted in stance: it moves back exactly as far as the body goes forward", () => {
  const FM = load(["estelita.js", "human.js"]);
  const H = 1.75 / FM.estelita.UNIT_M;
  const stride = 0.8 * H;
  const duty = 0.6;
  for (let q = 0.02; q < duty - 0.05; q += 0.05) {
    const a = FM.human.foot(q, stride, duty, H, false);
    const b = FM.human.foot(q + 0.01, stride, duty, H, false);
    assert.ok(Math.abs(a[0] - b[0] - stride * 0.01) < 1e-9, `phase ${q.toFixed(2)}`);
  }
});

// Every action and every heading: the knee sits in front of the hip–ankle line along the direction the pelvis
// faces, on screen too, and the torso never twists more than 30° away from the pelvis.
test("knees point where the pelvis faces, and the torso follows the pelvis, in every action and heading", () => {
  const FM = load(["estelita.js", "human.js"]);
  const walk = 1.2 / FM.estelita.UNIT_M;
  const actions = {
    walk: { style: "walk", speed: walk, o: {} },
    jog: { style: "jog", speed: 2.8 / FM.estelita.UNIT_M, o: {} },
    approach: { style: "walk", speed: walk * 0.3, o: {} },
    stop: { style: "walk", speed: 0, o: {} },
    greet: { style: "walk", speed: 0, o: { wave: 1 } },
    wave: { style: "walk", speed: walk * 0.5, o: { wave: 1 } },
    crouch: { style: "walk", speed: 0, o: { crouch: 1 } },
    pet: { style: "walk", speed: 0, o: { crouch: 1, pet: 0.4 } },
    chair: { style: "walk", speed: 0, o: { sit: 1, prop: "chair" } },
    leave: { style: "walk", speed: walk, o: { wave: 0.3 } },
    turnaround: { style: "walk", speed: 0, turn: 2.4, o: {} },
  };
  const headings = Array.from({ length: 16 }, (_, i) => -Math.PI + (i * Math.PI) / 8);
  for (const [name, a] of Object.entries(actions)) {
    const p = person(FM);
    for (let i = 0; i < 60; i++) p.step(1 / 30, a.speed, a.style, a.turn);
    for (let k = 0; k < 24; k++) {
      const L = p.legs(a.o);
      assert.ok(Math.abs(L.shoulderYaw - L.pelvisYaw) <= Math.PI / 6, `${name}: torso twisted ${(L.shoulderYaw - L.pelvisYaw).toFixed(2)} rad`);
      for (const heading of headings) {
        const pelvis = heading + L.pelvisYaw;
        const facing = [Math.cos(pelvis), Math.sin(pelvis) * FM.human.K];
        for (const ft of L.feet) {
          // In the body's own side view.
          assert.ok(kneeAhead(L.hipF, L.hipH, ft) > -0.01, `${name} heading ${heading.toFixed(2)}: knee behind`);
          // On screen: the knee's offset from the hip–ankle line goes along the pelvis facing vector.
          const t = (ft.knee[1] - L.hipH) / (ft.ankle[1] - L.hipH);
          const lineF = L.hipF + (ft.ankle[0] - L.hipF) * t;
          const k = FM.human.project(ft.knee[0], 0, ft.knee[1], pelvis);
          const q = FM.human.project(lineF, 0, ft.knee[1], pelvis);
          const along = (k[0] - q[0]) * facing[0] + (k[1] - q[1]) * facing[1];
          assert.ok(along > -1e-6, `${name} heading ${heading.toFixed(2)}: knee points away from where the pelvis faces`);
        }
      }
      p.step(1 / 30 * 4, a.speed, a.style, a.turn);
    }
  }
});
