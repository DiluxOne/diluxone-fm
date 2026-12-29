// The radio deploys main by itself (#584): infra/deploy.sh, run by a root timer 5 minutes after each run, fetches origin/main,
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

// A frame fm-stream keeps writing: dated a little ahead, so it stays younger than 30 s however slow the stubbed run is
// on a loaded machine (each stubbed command is a node process).
function fresh(frame: string) {
  const ahead = new Date(Date.now() + 600_000);
  fs.utimesSync(frame, ahead, ahead);
}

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
  fresh(frame);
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
  assert.equal(status.refused, null);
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

// The three ways the radio fails to prove it is on air, each holding for the whole 10 minutes.
const FAILURES: Record<string, (s: Radio) => void> = {
  "a service down": (s) => s.setState((st: any) => (st.units["fm-stream"].active = false)),
  "a frame older than 30 s": (s) => {
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(s.frame, old, old);
  },
  "silent music": (s) => s.setState((st: any) => (st.ffmpeg.peak = "-91.0")),
};

for (const [name, breakIt] of Object.entries(FAILURES)) {
  test(`C2: ${name} for the 10 minutes rolls back to the commit that was on air, records it and refuses the bad commit until main moves`, (t) => {
    const s = radio(t);
    breakIt(s);
    const r = s.deploy();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // 20 readings, one every 30 s, counted: the stubbed sleep returns at once.
    assert.equal(s.calls().filter((c) => c.startsWith("sleep ")).length, 20);
    assert.deepEqual(s.provisions(), [`provision --home --deploy ${B}`, `provision --home --deploy ${A}`]);
    const status = s.status();
    assert.equal(status.result, "rolled_back");
    assert.equal(status.commit, "aaaaaaa", "the commit on air again");
    assert.equal(status.previous, "bbbbbbb", "the commit it rolled back from");
    assert.match(status.deployedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(status.refused, "bbbbbbb", "the refused commit, kept in the status for the controller");
    assert.match(s.deployState(), new RegExp(`^refused ${B}$`, "m"));
    assert.match(r.stdout, /step rollback: bbbbbbb -> aaaaaaa/);
    assert.match(r.stdout, /result: rolled_back/);

    // main still at the refused commit: nothing is tried again.
    s.reset();
    assert.equal(s.deploy().status, 0);
    assert.deepEqual(s.provisions(), []);
    assert.ok(!s.calls().some((c) => c.startsWith("systemd-run")));
    assert.equal(s.status().result, "unchanged");
    assert.equal(s.status().refused, "bbbbbbb", "the next run keeps the refused commit and the rollback's time");
    assert.equal(s.status().deployedAt, status.deployedAt);

    // main moved past it: the new commit deploys, and passes once the radio is on air again.
    s.setState((st: any) => {
      st.remote.main = C;
      st.units["fm-stream"].active = true;
      st.ffmpeg.peak = "-12.0";
    });
    fresh(s.frame);
    s.reset();
    assert.equal(s.deploy().status, 0);
    assert.deepEqual(s.provisions(), [`provision --home --deploy ${C}`]);
    assert.equal(s.status().result, "deployed");
    assert.equal(s.status().refused, null);
    assert.doesNotMatch(s.deployState(), /^refused /m);
  });
}

// #599: a commit with the stations fails its proof and the rollback provisions one from before them, whose provision.sh
// knows no template and whose units read only secrets.env.
test("a rollback to a commit from before the stations stops and disables every station's instances and copies the moved keys back into secrets.env", (t) => {
  const s = radio(t, { target: "vm" });
  const stations = path.join(s.root, "etc/diluxone/stations");
  fs.mkdirSync(stations, { recursive: true });
  fs.writeFileSync(path.join(stations, "mar-de-ajo.env"), "FM_STATION_ID=mar-de-ajo\nFM_PULSE_SINK=fm\n");
  fs.writeFileSync(path.join(stations, "mar-de-ajo.secrets.env"), "YT_STREAM_KEY=live-key-of-the-tests\nYT_TEST_STREAM_KEY=\nYT_REFRESH_TOKEN=refresh-of-the-tests\n", { mode: 0o600 });
  fs.writeFileSync(path.join(stations, "b.env"), "FM_STATION_ID=b\nFM_PULSE_SINK=fm-b\n");
  const secrets = path.join(s.root, "etc/diluxone/secrets.env");
  // The migration took the keys out; Dilo's refresh token was typed back by hand and stays as it is.
  fs.writeFileSync(secrets, fs.readFileSync(secrets, "utf8").replace(/^YT_[A-Z_]*=.*\n/gm, "") + "YT_REFRESH_TOKEN=typed-by-hand\n", { mode: 0o600 });
  const insts = ["mar-de-ajo", "b"].flatMap((id) => [...SERVICES.map((u) => `${u}@${id}.service`), ...["browser", "audio", "stack"].map((x) => `fm-${x}-restart@${id}.path`)]);
  s.setState((st: any) => {
    st.stationCommits = [B];
    for (const u of insts) st.units[u] = { enabled: true, active: true };
    st.units["fm-stream@b.service"].active = false;
  });
  const r = s.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(s.provisions(), [`provision --deploy ${B}`, `provision --deploy ${A}`]);
  assert.equal(s.status().result, "rolled_back");
  // Commit B has the templates: nothing was stopped before it; A has none: every instance is off before A's provision.
  const calls = s.calls();
  const off = calls.findIndex((c) => c.startsWith("systemctl disable --now"));
  assert.ok(off > calls.indexOf(`provision --deploy ${B}`) && off < calls.indexOf(`provision --deploy ${A}`), calls.join("\n"));
  for (const u of insts) assert.deepEqual(s.state().units[u], { enabled: false, active: false }, u);
  // The old fm-stream and fm-round find the keys in secrets.env again, 600, a hand-typed one left as it is.
  const text = fs.readFileSync(secrets, "utf8");
  assert.match(text, /^YT_STREAM_KEY=live-key-of-the-tests$/m);
  assert.doesNotMatch(text, /^YT_TEST_STREAM_KEY=/m, "an empty key is not copied");
  assert.deepEqual(text.match(/^YT_REFRESH_TOKEN=.*$/gm), ["YT_REFRESH_TOKEN=typed-by-hand"]);
  assert.match(text, /^FM_REPO_TOKEN=/m);
  assert.equal(fs.statSync(secrets).mode & 0o777, 0o600);
  assert.doesNotMatch(r.stdout + r.stderr + calls.join("\n"), /live-key-of-the-tests|refresh-of-the-tests/);
  assert.match(r.stdout, /stations: 18 instances stopped and disabled/);
});

test("C2: the deploy passes once all three hold for 5 readings in a row, and fails when the last 5 do not", (t) => {
  // The music comes back after a few silent readings: 5 good ones in a row pass, before the 10 minutes end.
  const s = radio(t);
  s.setState((st: any) => (st.ffmpeg.peak = "-inf"));
  const ffmpeg = path.join(s.bin, "ffmpeg");
  // After the third reading the peak is audible again (the wrapper counts its own calls).
  fs.writeFileSync(ffmpeg, `#!/bin/sh\nn=$(cat "${s.dir}/reads" 2>/dev/null || echo 0); n=$((n + 1)); echo $n >"${s.dir}/reads"\nif [ $n -gt 3 ]; then printf '%s\\n' "[Parsed_volumedetect_0 @ 0x1] max_volume: -20.5 dB" >&2; exit 0; fi\nexec "${process.execPath}" "${path.join(import.meta.dirname, "helpers/infra-stubs.mjs")}" ffmpeg "$@"\n`, { mode: 0o755 });
  const r = s.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(s.status().result, "deployed");
  assert.equal(s.calls().filter((c) => c.startsWith("sleep ")).length, 8, "3 silent, then 5 in a row");
  assert.match(r.stdout, /health 1\/20: .*music: silent/);

  // A failed read counts as silent, never as sound; a provision that fails rolls back at once.
  const u = radio(t);
  u.setState((st: any) => (st.ffmpeg.peak = null));
  assert.equal(u.deploy().status, 0);
  assert.equal(u.status().result, "rolled_back");
  const v = radio(t);
  v.setState((st: any) => (st.provisionFails = [B]));
  assert.equal(v.deploy().status, 0);
  assert.equal(v.status().result, "rolled_back");
  assert.equal(v.calls().filter((c) => c.startsWith("sleep ")).length, 0, "no health window for a provision that failed");
});

test("C3: with a pin in /etc/diluxone/deploy-hold, deploy.sh deploys nothing though main moved, and says held", (t) => {
  const s = radio(t);
  fs.writeFileSync(path.join(s.root, "etc/diluxone/deploy-hold"), "feat/523-vote-panel\n");
  const r = s.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(s.provisions(), []);
  assert.ok(!s.calls().some((c) => c.startsWith("systemd-run") || c.includes(" fetch ")), "no backup, no fetch");
  const status = s.status();
  assert.equal(status.result, "held");
  assert.equal(status.hold, "feat/523-vote-panel");
  assert.equal(status.commit, "aaaaaaa");
  assert.match(r.stdout, /held at feat\/523-vote-panel/);
  // A pin it cannot read still holds, shown with no ref.
  fs.writeFileSync(path.join(s.root, "etc/diluxone/deploy-hold"), "$(reboot)\n");
  assert.equal(s.deploy().status, 0);
  assert.deepEqual(s.provisions(), []);
  assert.equal(s.status().result, "held");
  assert.equal(s.status().hold, null);
  // A ref longer than the status allows (200) still holds, shown with no ref, and the status stays valid for Inicio.
  fs.writeFileSync(path.join(s.root, "etc/diluxone/deploy-hold"), `feat/${"x".repeat(250)}\n`);
  assert.equal(s.deploy().status, 0);
  assert.deepEqual(s.provisions(), []);
  assert.equal(s.status().result, "held");
  assert.equal(s.status().hold, null);
  // Released: main deploys.
  fs.rmSync(path.join(s.root, "etc/diluxone/deploy-hold"));
  assert.equal(s.deploy().status, 0);
  assert.equal(s.status().result, "deployed");
});

test("C3: provision.sh by hand pins any ref but main, releases with main or none, records the target, and takes the lock; with --deploy it does neither", (t) => {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  s.setState((st: any) => (st.remote["feat/523-vote-panel"] = C));
  const hold = path.join(s.root, "etc/diluxone/deploy-hold");
  const state = path.join(s.root, "etc/diluxone/deploy-state");
  const provision = (args: string[]) => {
    s.reset();
    const r = s.run("provision.sh", args);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };

  const pinned = provision(["--home", "feat/523-vote-panel"]);
  assert.equal(fs.readFileSync(hold, "utf8"), "feat/523-vote-panel\n");
  assert.equal(fs.statSync(hold).mode & 0o777, 0o644);
  assert.equal(s.state().owners[hold], "root:root");
  assert.match(pinned, /deploy-hold: pinned at feat\/523-vote-panel/);
  assert.match(fs.readFileSync(state, "utf8"), /^target home$/m);
  assert.ok(s.calls().includes("flock -w 900 9"), "a hand provision takes the deploy lock");

  // A sha by hand pins too.
  provision([B]);
  assert.equal(fs.readFileSync(hold, "utf8"), `${B}\n`);
  assert.match(fs.readFileSync(state, "utf8"), /^target vm$/m);
  assert.doesNotMatch(fs.readFileSync(state, "utf8"), /^target home$/m);

  // Called by deploy.sh: no lock, the pin untouched.
  provision(["--deploy", A]);
  assert.equal(fs.readFileSync(hold, "utf8"), `${B}\n`);
  assert.ok(!s.calls().some((c) => c.startsWith("flock")), "deploy.sh holds the lock");
  assert.equal(s.run("provision.sh", ["--deploy", "main"]).status, 1, "--deploy takes a full commit only");

  // main releases it, and so does no ref.
  const released = provision(["--home", "main"]);
  assert.ok(!fs.existsSync(hold));
  assert.match(released, /deploy-hold: released/);
  fs.writeFileSync(hold, "x\n");
  provision([]);
  assert.ok(!fs.existsSync(hold));
  // The other lines of deploy-state stay.
  fs.writeFileSync(state, `target vm\nprevious ${A}\nrefused ${B}\n`);
  provision(["--home"]);
  assert.equal(fs.readFileSync(state, "utf8"), `target home\nprevious ${A}\nrefused ${B}\n`);
  // The lock held elsewhere for 15 minutes: nothing is provisioned.
  s.setState((st: any) => (st.flockBusy = true));
  const busy = s.run("provision.sh", []);
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /fm-deploy\.lock/);
});

test("C1: a link the service user planted as the status file is replaced, never followed", (t) => {
  const s = radio(t);
  const target = path.join(s.dir, "root-owned.txt");
  fs.writeFileSync(target, "keep\n");
  fs.symlinkSync(target, path.join(s.root, "run/diluxone/deploy-status.json"));
  assert.equal(s.deploy().status, 0);
  assert.equal(fs.readFileSync(target, "utf8"), "keep\n");
  assert.ok(!fs.lstatSync(path.join(s.root, "run/diluxone/deploy-status.json")).isSymbolicLink());
  assert.equal(s.status().result, "deployed");
  assert.deepEqual(fs.readdirSync(path.join(s.root, "run")).filter((f) => f.startsWith(".fm-deploy-status")), [], "no temporary file left");
});
