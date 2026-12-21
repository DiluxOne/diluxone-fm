// The radio deploys main by itself (#584): infra/deploy.sh, run by a root timer every 5 minutes, fetches origin/main,
// takes a backup, provisions the new commit with the machine's target flag and gives the radio 10 minutes to prove it
// is on air, rolling back when it does not. These tests run it against the infra stubs (tests/helpers/infra-stubs.mjs):
// a fake origin, a fake provision.sh (git show hands it out), systemctl, the on-air frame's mtime and ffmpeg's
// volumedetect read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeStubs, seedToken } from "./helpers/infra-stubs.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const SERVICES = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
const BACKUP = (short: string) => `systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile=/etc/diluxone/secrets.env -E FM_DATA_DIR=/var/lib/diluxone /usr/bin/npm --prefix /opt/diluxone/fm run data:backup -- ${short}`;

type Radio = ReturnType<typeof makeStubs> & {
  deploy: () => { status: number | null; stdout: string; stderr: string };
  status: () => any;
  provisions: () => string[];
  deployState: () => string;
  frame: string;
};

// A provisioned radio with commit A on air, the target recorded, every service active, a fresh on-air frame and
// music playing; origin's main at `main`.
function radio(t: { after: (fn: () => void) => void }, { target = "home", main = B }: { target?: string; main?: string } = {}): Radio {
  const s = makeStubs({ commands: ["sleep"] });
  t.after(s.cleanup);
  seedToken(s);
  const r = s.root;
  fs.mkdirSync(path.join(r, "opt/diluxone/fm/.git"), { recursive: true });
  fs.writeFileSync(path.join(r, "opt/diluxone/.fm-deployed"), `commit ${A}\nfm-xvfb 0000\n`);
  fs.writeFileSync(path.join(r, "etc/diluxone/deploy-state"), `target ${target}\n`);
  const frame = path.join(r, "run/diluxone/onair/frame.jpg");
  fs.mkdirSync(path.dirname(frame), { recursive: true });
  fs.writeFileSync(frame, "jpeg");
  s.setState((st: any) => {
    st.remote.main = main;
    for (const u of SERVICES) st.units[u] = { enabled: true, active: true };
  });
  return Object.assign(s, {
    frame,
    deploy: () => s.run("deploy.sh"),
    status: () => JSON.parse(fs.readFileSync(path.join(r, "run/diluxone/deploy-status.json"), "utf8")),
    provisions: () => s.calls().filter((c) => c.startsWith("provision ")),
    deployState: () => fs.readFileSync(path.join(r, "etc/diluxone/deploy-state"), "utf8"),
  });
}

test("C1: main moved: deploy.sh backs up, provisions the new commit with the machine's target flag and records it as deployed; again with main unchanged it does nothing", (t) => {
  const s = radio(t);
  s.setState((st: any) => (st.titles = { [B]: "feat: the radio deploys itself (#584)" }));
  const first = s.deploy();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const calls = s.calls();
  const backup = calls.indexOf(BACKUP("bbbbbbb"));
  assert.ok(backup >= 0, `the backup ran as the service user: ${calls.join("\n")}`);
  assert.deepEqual(s.provisions(), [`provision --home --deploy ${B}`]);
  assert.ok(backup < calls.indexOf(`provision --home --deploy ${B}`), "the backup comes first");
  const status = s.status();
  assert.equal(status.result, "deployed");
  assert.equal(status.commit, "bbbbbbb");
  assert.equal(status.previous, "aaaaaaa");
  assert.equal(status.title, "feat: the radio deploys itself (#584)");
  assert.equal(status.hold, null);
  assert.match(status.deployedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.match(status.checkedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.match(s.deployState(), new RegExp(`^previous ${A}$`, "m"));
  assert.match(s.deployState(), /^target home$/m);
  assert.match(fs.readFileSync(path.join(s.root, "opt/diluxone/.fm-deployed"), "utf8"), new RegExp(`^commit ${B}$`, "m"));
  // The status file is world-readable and root's; the token never shows in a call, the log or the status.
  assert.equal(fs.statSync(path.join(s.root, "run/diluxone/deploy-status.json")).mode & 0o777, 0o644);
  const text = first.stdout + first.stderr + s.calls().join("\n") + JSON.stringify(status);
  assert.doesNotMatch(text, /repo-token-for-the-tests/);
  assert.ok(s.state().git.every((g: any) => !g.tokenInArgs && !g.tokenInEnv && !g.helperHoldsToken), "the token reaches git only through the helper");
  // The log says what it did: commits, steps and the result.
  assert.match(first.stdout, /deploy: aaaaaaa -> bbbbbbb/);
  assert.match(first.stdout, /result: deployed/);

  s.reset();
  const again = s.deploy();
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(s.provisions(), []);
  assert.ok(!s.calls().some((c) => c.startsWith("systemd-run")), "no backup");
  assert.equal(s.status().result, "unchanged");
  assert.equal(s.status().commit, "bbbbbbb");
  assert.equal(s.status().deployedAt, status.deployedAt);
});

test("C1: on the VM the deploy provisions with no target flag", (t) => {
  const s = radio(t, { target: "vm" });
  assert.equal(s.deploy().status, 0);
  assert.deepEqual(s.provisions(), [`provision --deploy ${B}`]);
  assert.equal(s.status().result, "deployed");
});

test("C1: a backup that fails stops the deploy before anything is provisioned", (t) => {
  const s = radio(t);
  s.setState((st: any) => st.fail.push("systemd-run"));
  const r = s.deploy();
  assert.notEqual(r.status, 0);
  assert.deepEqual(s.provisions(), []);
  assert.equal(s.status().result, "unchanged");
  assert.equal(s.status().commit, "aaaaaaa");
  assert.match(r.stdout + r.stderr, /backup failed/);
});

test("C1: deploy.sh refuses a deploy-state it cannot trust, and a lock it cannot take", (t) => {
  const s = radio(t);
  fs.writeFileSync(path.join(s.root, "etc/diluxone/deploy-state"), "target ; rm -rf /\n");
  const bad = s.deploy();
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /deploy-state/);
  assert.deepEqual(s.provisions(), []);
  fs.writeFileSync(path.join(s.root, "etc/diluxone/deploy-state"), "target home\n");
  s.setState((st: any) => (st.flockBusy = true));
  const busy = s.deploy();
  assert.notEqual(busy.status, 0);
  assert.deepEqual(s.provisions(), []);
});
