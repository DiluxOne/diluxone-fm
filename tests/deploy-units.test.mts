// The deploy's units (#584): fm-deploy.timer fires 5 minutes after boot and 5 minutes after each run on every target and starts fm-deploy.service, a
// root oneshot that runs infra/deploy.sh, one fixed command with no argument, from no file the controller writes.
// provision.sh installs both and enables the timer; verify.sh checks it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeStubs, seedToken } from "./helpers/infra-stubs.mjs";

const REPO = path.join(import.meta.dirname, "..");

function keys(file: string) {
  const out: Record<string, string[]> = {};
  for (const line of fs.readFileSync(path.join(REPO, "infra/systemd", file), "utf8").split("\n")) {
    const m = line.match(/^([A-Za-z]+)=(.*)$/);
    if (m) (out[m[1]] ||= []).push(m[2]);
  }
  return out;
}

test("C4: fm-deploy.service runs infra/deploy.sh as one fixed root command, with no argument and nothing from a file", () => {
  const unit = keys("fm-deploy.service");
  assert.deepEqual(unit.Type, ["oneshot"]);
  assert.deepEqual(unit.ExecStart, ["/opt/diluxone/fm/infra/deploy.sh"], "one fixed command, no argument");
  assert.deepEqual(unit.TimeoutStartSec, ["45min"]);
  assert.equal(unit.User, undefined, "root: it provisions");
  // Nothing that could bring an argument or a command from a file the service user can write.
  for (const key of ["EnvironmentFile", "Environment", "ExecStartPre", "ExecStartPost", "ExecCondition", "WorkingDirectory"]) assert.equal(unit[key], undefined, key);
  assert.doesNotMatch(unit.ExecStart[0], /[$%]/, "no variable or specifier");
  assert.equal(unit.WantedBy, undefined, "started only by its timer");
  // deploy.sh is executable, so systemd runs it as it is: the checked-out file's mode, and git's recorded mode where
  // the tree is a repository (a copy of the tree without .git, as some sandboxes run it, has only the file's own).
  assert.ok((fs.statSync(path.join(REPO, "infra/deploy.sh")).mode & 0o111) !== 0, "infra/deploy.sh is executable");
  const mode = spawnSync("git", ["ls-files", "-s", "infra/deploy.sh"], { cwd: REPO, encoding: "utf8" }).stdout || "";
  if (mode) assert.match(mode, /^100755 /);
});

test("C4: fm-deploy.timer fires 5 minutes after boot and 5 minutes after each run ends, never right after a long run", () => {
  const timer = keys("fm-deploy.timer");
  assert.deepEqual(timer.OnBootSec, ["5min"]);
  // Counted from the end of the last run: a rollback lasts over 10 minutes, and OnUnitActiveSec (from its start)
  // would start the next run at once, overwriting the rollback's status before the controller read it.
  assert.deepEqual(timer.OnUnitInactiveSec, ["5min"]);
  assert.equal(timer.OnUnitActiveSec, undefined);
  assert.deepEqual(timer.Unit, ["fm-deploy.service"]);
  assert.deepEqual(timer.WantedBy, ["timers.target"]);
});

test("C4: provision.sh installs both units and enables the timer, never starting a deploy itself; verify.sh checks it", (t) => {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  const first = s.run("provision.sh", ["--home"]);
  assert.equal(first.status, 0, first.stderr);
  for (const unit of ["fm-deploy.service", "fm-deploy.timer"]) {
    assert.equal(fs.readFileSync(path.join(s.root, "etc/systemd/system", unit), "utf8"), fs.readFileSync(path.join(REPO, "infra/systemd", unit), "utf8"), unit);
  }
  assert.deepEqual(s.state().units["fm-deploy.timer"], { enabled: true, active: true });
  assert.equal(s.state().units["fm-deploy.service"], undefined, "started only by the timer");
  assert.ok(!s.calls().some((c) => / fm-deploy\.service/.test(c) && c.startsWith("systemctl")), "provision.sh never starts a deploy");
  s.reset();
  const again = s.run("provision.sh", ["--home"]);
  assert.match(again.stdout, /\nfm-deploy\.timer: waiting\n/);
  assert.match(again.stdout, /\nchanged: 0\n$/);
  const ok = s.run("verify.sh", ["deploy"]);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /^ok: deploy: fm-deploy\.timer is enabled and active, 5 minutes after each run$/m);
  assert.match(ok.stdout, /^ok: deploy: fm-deploy\.service runs only infra\/deploy\.sh$/m);
  s.setState((st: any) => (st.units["fm-deploy.timer"].active = false));
  const bad = s.run("verify.sh", ["deploy"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAIL: deploy: fm-deploy\.timer is not enabled and active: run provision\.sh again$/m);
  // It is part of the default run and of the home target's.
  const verify = fs.readFileSync(path.join(REPO, "infra/verify.sh"), "utf8");
  assert.match(verify, /checks=\(stations restart display pointer ports secrets music deploy\)/);
  assert.match(verify, /expanded\+=\(keepalive bindings upload ingest display pointer ports secrets music deploy\)/);
});
