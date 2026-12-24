// Access (#584): infra/deploy.sh provisions as root, so only root may run it. Any other user (the `diluxone` service
// user, an admin without sudo) is refused before it takes the lock, fetches, backs up or provisions anything, and
// writes no status or state. Its only caller is fm-deploy.service, a root unit with one fixed command
// (tests/deploy-units.test.mts).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeStubs, seedToken } from "./helpers/infra-stubs.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);

test("Access: a user who is not root is refused by deploy.sh, which fetches, backs up, provisions and writes nothing", { skip: process.getuid?.() === 0 ? "runs as root: no unauthorised user to be" : false }, (t) => {
  const s = makeStubs({ commands: ["sleep"] });
  t.after(s.cleanup);
  seedToken(s);
  const r = s.root;
  // A provisioned radio with A on air and main moved to B: a deploy that ran would provision B.
  fs.mkdirSync(path.join(r, "opt/diluxone/fm/.git"), { recursive: true });
  fs.writeFileSync(path.join(r, "opt/diluxone/.fm-deployed"), `commit ${A}\n`);
  fs.writeFileSync(path.join(r, "etc/diluxone/deploy-state"), "target home\n");
  fs.mkdirSync(path.join(r, "run/diluxone"), { recursive: true });
  s.setState((st: any) => (st.remote.main = B));
  const stateBefore = fs.readFileSync(path.join(r, "etc/diluxone/deploy-state"), "utf8");

  // The real paths, as fm-deploy.service runs it (no test root), by this test's own non-root user.
  const out = s.run("deploy.sh", [], { env: { FM_PROVISION_ROOT: "" } });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /^deploy\.sh: run it as root$/m);
  assert.deepEqual(s.calls(), [], "no git fetch, flock, backup or provision ran");
  assert.ok(!fs.existsSync(path.join(r, "run/diluxone/deploy-status.json")), "no status written");
  assert.equal(fs.readFileSync(path.join(r, "etc/diluxone/deploy-state"), "utf8"), stateBefore, "the state is untouched");
  assert.doesNotMatch(out.stdout + out.stderr, /provision|backup|fetch/);

  // The same radio, run as root would (the test root stands for it), does deploy B: the refusal above is the user's.
  const root = s.run("deploy.sh");
  assert.ok(s.calls().some((c) => c.startsWith("provision ")), root.stdout + root.stderr);
});
