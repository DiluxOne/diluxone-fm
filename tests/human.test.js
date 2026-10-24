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
