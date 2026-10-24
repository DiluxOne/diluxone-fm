const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function load() {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(require.resolve("../scene/estelita.js"), "utf8"), sandbox);
  return sandbox.FM.estelita.gait;
}

test("a planted paw moves back exactly the ground covered, so it never slides", () => {
  const { paw, advance } = load();
  for (const [stride, duty] of [[24, 0.55], [46, 0.38]]) {
    let phase = 0.05;
    let x = paw(0, phase, stride, 10, duty)[0];
    for (let i = 0; i < 20; i++) {
      const ground = 0.6;
      const next = advance(phase, ground, stride, duty);
      if (next >= duty) break; // the paw lifts
      const nx = paw(0, next, stride, 10, duty)[0];
      assert.ok(Math.abs(x - nx - ground) < 1e-9, `stride ${stride}: moved ${x - nx}, ground ${ground}`);
      assert.equal(paw(0, next, stride, 10, duty)[1], 0);
      phase = next;
      x = nx;
    }
  }
});

test("a lifted paw swings forward above the ground and lands where the stance starts", () => {
  const { paw } = load();
  const stride = 30;
  const duty = 0.5;
  for (let p = duty + 0.01; p < 1; p += 0.05) assert.ok(paw(0, p, stride, 10, duty)[1] < 0);
  assert.ok(Math.abs(paw(0, 0.9999, stride, 10, duty)[0] - stride / 2) < 0.01);
  assert.equal(paw(0, 0, stride, 10, duty)[0], stride / 2);
});

test("trot moves the paws in diagonal pairs", () => {
  const { trot } = load();
  for (let p = 0; p < 1; p += 0.1) {
    const pose = trot(p, 24);
    assert.equal(pose.fl[1] === 0, pose.hr[1] === 0, `near front and far hind together at ${p}`);
    assert.equal(pose.fr[1] === 0, pose.hl[1] === 0, `far front and near hind together at ${p}`);
  }
});
