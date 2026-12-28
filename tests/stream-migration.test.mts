// #599 C2: a machine provisioned as before the stations (the six fm-* services and the three restart pairs, one each)
// runs provision.sh again: the old units are stopped, disabled and removed, the templates are installed and
// mar-de-ajo's instances enabled, and fm-stream@mar-de-ajo runs stream.sh with exactly the ffmpeg arguments of before
// (tests/fixtures/stream-args-mar-de-ajo.json, taken from the old fm-stream.service and stream.sh). systemctl is the
// infra stubs' fake.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeStubs, seedToken } from "./helpers/infra-stubs.mjs";

const REPO = path.join(import.meta.dirname, "..");
const SYSTEMD = "etc/systemd/system";
const STATION = "mar-de-ajo";
const SERVICES = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
const STEPS = ["browser", "audio", "stack"];
const OLD = [...SERVICES.map((u) => `${u}.service`), ...STEPS.flatMap((s) => [`fm-${s}-restart.path`, `fm-${s}-restart.service`])];
const GOLDEN = JSON.parse(fs.readFileSync(path.join(REPO, "tests/fixtures/stream-args-mar-de-ajo.json"), "utf8")) as { key: string; args: string[] };

// The environment systemd gives an instance: the unit's Environment= lines, then each EnvironmentFile= in order (%i is
// the instance), the later winning.
function instanceEnv(root: string, template: string, instance: string): Record<string, string> {
  const text = fs.readFileSync(path.join(root, SYSTEMD, template), "utf8").replaceAll("%i", instance);
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    let m = /^Environment=([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) env[m[1]] = m[2];
    m = /^EnvironmentFile=(-?)(.*)$/.exec(line);
    if (!m) continue;
    const file = path.join(root, m[2]);
    if (!fs.existsSync(file)) {
      assert.equal(m[1], "-", `${template}: ${m[2]} is required and missing`);
      continue;
    }
    for (const kv of fs.readFileSync(file, "utf8").split("\n")) {
      const e = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(kv);
      if (e) env[e[1]] = e[2];
    }
  }
  return env;
}

test("C2: provision.sh on a machine provisioned as today moves it to the @mar-de-ajo templates, removes the old units, and the stream's command line is the same", (t) => {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  // The live key, in secrets.env as today.
  const secrets = path.join(s.root, "etc/diluxone/secrets.env");
  fs.writeFileSync(secrets, fs.readFileSync(secrets, "utf8").replace(/^YT_STREAM_KEY=.*$/m, `YT_STREAM_KEY=${GOLDEN.key}`), { mode: 0o600 });
  // Today's machine: the old units installed, enabled and running.
  fs.mkdirSync(path.join(s.root, SYSTEMD), { recursive: true });
  for (const unit of OLD) fs.writeFileSync(path.join(s.root, SYSTEMD, unit), `# ${unit} from before the stations\n`);
  s.setState((st: any) => {
    for (const unit of OLD) st.units[unit] = { enabled: true, active: true };
  });

  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(GOLDEN.key) && !r.stderr.includes(GOLDEN.key), "the key is never printed");

  // The old units are gone: stopped, disabled and their files removed.
  const calls = s.calls();
  for (const unit of OLD) {
    assert.ok(!fs.existsSync(path.join(s.root, SYSTEMD, unit)), `${unit} is removed`);
    assert.ok(calls.some((c) => /^systemctl stop /.test(c) && c.split(" ").includes(unit)), `${unit} stopped`);
    assert.ok(calls.some((c) => /^systemctl disable /.test(c) && c.split(" ").includes(unit)), `${unit} disabled`);
    assert.deepEqual(s.state().units[unit], { enabled: false, active: false }, unit);
  }
  // The templates are installed from the repo, and mar-de-ajo's instances enabled and running.
  for (const unit of SERVICES) {
    const file = `${unit}@.service`;
    assert.equal(fs.readFileSync(path.join(s.root, SYSTEMD, file), "utf8"), fs.readFileSync(path.join(REPO, "infra/systemd", file), "utf8"), file);
    assert.deepEqual(s.state().units[`${unit}@${STATION}`], { enabled: true, active: true }, `${unit}@${STATION}`);
  }
  for (const step of STEPS) {
    for (const kind of ["path", "service"]) assert.ok(fs.existsSync(path.join(s.root, SYSTEMD, `fm-${step}-restart@.${kind}`)), `fm-${step}-restart@.${kind}`);
    assert.deepEqual(s.state().units[`fm-${step}-restart@${STATION}.path`], { enabled: true, active: true }, step);
  }
  // No unit file without an @ is left in the repo but the deploy's, which stays one per machine.
  const repoUnits = fs.readdirSync(path.join(REPO, "infra/systemd")).filter((f) => !f.includes("@"));
  assert.deepEqual(repoUnits.sort(), ["fm-deploy.service", "fm-deploy.timer"]);
  // The YouTube keys moved to mar-de-ajo's own secrets file (600), out of secrets.env.
  const own = path.join(s.root, "etc/diluxone/stations", `${STATION}.secrets.env`);
  assert.equal(fs.statSync(own).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(own, "utf8"), new RegExp(`^YT_STREAM_KEY=${GOLDEN.key}$`, "m"));
  assert.doesNotMatch(fs.readFileSync(secrets, "utf8"), /^YT_/m);

  // fm-stream@mar-de-ajo's environment runs stream.sh into the same ffmpeg arguments as before, byte for byte.
  const env = instanceEnv(s.root, "fm-stream@.service", STATION);
  const exec = /^ExecStart=(.*)$/m.exec(fs.readFileSync(path.join(s.root, SYSTEMD, "fm-stream@.service"), "utf8"))![1];
  assert.equal(exec, "/opt/diluxone/fm/infra/stream.sh");
  const argsFile = path.join(s.dir, "golden-args");
  const ffmpeg = path.join(s.dir, "golden-ffmpeg");
  fs.writeFileSync(ffmpeg, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${JSON.stringify(argsFile)}\n`, { mode: 0o755 });
  // stream.json is read from the station's run folder, here under the test's root (none: today's defaults).
  const run = spawnSync("bash", [path.join(REPO, "infra/stream.sh")], { env: { ...env, FM_RUN_DIR: path.join(s.root, "run/diluxone"), PATH: process.env.PATH!, FFMPEG: ffmpeg }, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(fs.readFileSync(argsFile, "utf8").trimEnd().split("\n"), GOLDEN.args);

  // A second run changes nothing.
  s.reset();
  const again = s.run("provision.sh");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /\nchanged: 0\n$/);

  // A rollback to a commit from before the stations copied the keys back into secrets.env (deploy.sh), and Dilo typed
  // a new test key there meanwhile: the next run takes out only the keys whose value is the station's own.
  fs.appendFileSync(secrets, `YT_STREAM_KEY=${GOLDEN.key}\nYT_TEST_STREAM_KEY=typed-after-the-rollback\n`);
  s.reset();
  const after = s.run("provision.sh");
  assert.equal(after.status, 0, after.stderr);
  const left = fs.readFileSync(secrets, "utf8");
  assert.doesNotMatch(left, /^YT_STREAM_KEY=/m, "the station's own key leaves secrets.env again");
  assert.match(left, /^YT_TEST_STREAM_KEY=typed-after-the-rollback$/m, "a key typed since stays");
  assert.match(left, /^FM_REPO_TOKEN=/m, "the shared secrets stay");
  assert.equal(fs.statSync(secrets).mode & 0o777, 0o600);
  assert.ok(!after.stdout.includes(GOLDEN.key) && !after.stderr.includes(GOLDEN.key), "the key is never printed");
});
