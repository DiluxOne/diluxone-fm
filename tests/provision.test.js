const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DROP_IN = "etc/systemd/journald.conf.d/diluxone.conf";

// A temporary root and the infra stubs (tests/helpers/infra-stubs.mjs): systemctl and the rest record every call.
async function sandbox(t) {
  const stubs = await import("./helpers/infra-stubs.mjs");
  const box = stubs.makeStubs();
  t.after(box.cleanup);
  // secrets.env already has FM_REPO_TOKEN: the private repository needs it. Looked up, so a stub without it fails on an
  // assertion rather than a TypeError.
  assert.equal(typeof stubs.seedToken, "function", "the infra stubs act like the private repository (seedToken)");
  stubs.seedToken(box);
  const run = () => {
    const r = box.run("provision.sh");
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const journald = () => box.calls().filter((c) => c.endsWith("systemd-journald"));
  return { root: box.root, run, journald, state: box.state };
}

test("provision.sh writes the journald drop-in: 30 days of retention and 1G at most (C1)", async (t) => {
  const box = await sandbox(t);
  box.run();
  const file = path.join(box.root, DROP_IN);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^\[Journal\]$/m);
  assert.match(text, /^MaxRetentionSec=30day$/m);
  assert.match(text, /^SystemMaxUse=1G$/m);
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald"]);
});

test("provision.sh run twice does not restart journald the second time (C2)", async (t) => {
  const box = await sandbox(t);
  box.run();
  box.run();
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald"]);
  // A changed file is put back and journald restarts once more.
  fs.writeFileSync(path.join(box.root, DROP_IN), "[Journal]\nMaxRetentionSec=1year\n");
  box.run();
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald", "systemctl restart systemd-journald"]);
  assert.match(fs.readFileSync(path.join(box.root, DROP_IN), "utf8"), /^MaxRetentionSec=30day$/m);
});

test("#504: provision.sh installs the tmpfiles entry, creates the run folder and removes the old triggers from the data volume, once", async (t) => {
  const box = await sandbox(t);
  const data = path.join(box.root, "var/lib/diluxone");
  const steps = ["browser", "audio", "stack"];
  fs.mkdirSync(data, { recursive: true });
  for (const step of steps) fs.writeFileSync(path.join(data, `${step}-restart`), "1\n");
  // Something else on the volume stays.
  fs.writeFileSync(path.join(data, "settings.json"), "{}\n");
  const first = box.run();
  const tmpfiles = path.join(box.root, "etc/tmpfiles.d/diluxone.conf");
  // The repo's entry, then mar-de-ajo's run folder and PulseAudio folder (#599).
  assert.equal(
    fs.readFileSync(tmpfiles, "utf8"),
    fs.readFileSync(path.join(__dirname, "..", "infra", "tmpfiles", "diluxone.conf"), "utf8") + "d /run/diluxone/mar-de-ajo 0750 diluxone diluxone -\nd /run/diluxone-pulse 0700 diluxone diluxone -\n",
  );
  assert.equal(fs.statSync(tmpfiles).mode & 0o777, 0o644);
  assert.equal(box.state().owners[tmpfiles], "root:root");
  const run = path.join(box.root, "run/diluxone");
  assert.ok(fs.statSync(run).isDirectory());
  assert.equal(fs.statSync(run).mode & 0o777, 0o750);
  assert.equal(box.state().owners[run], "diluxone:diluxone");
  for (const step of steps) {
    assert.ok(!fs.existsSync(path.join(data, `${step}-restart`)), `${step}-restart is gone from the data volume`);
    assert.match(first, new RegExp(`^/var/lib/diluxone/${step}-restart: removed, the trigger is in /run/diluxone now$`, "m"));
  }
  assert.equal(fs.readFileSync(path.join(data, "settings.json"), "utf8"), "{}\n");
  // A second run changes nothing and removes nothing more.
  const before = fs.readdirSync(data).sort();
  const second = box.run();
  assert.match(second, /\nchanged: 0\n$/);
  assert.doesNotMatch(second, /removed/);
  assert.deepEqual(fs.readdirSync(data).sort(), before);
  assert.ok(fs.statSync(run).isDirectory());
});

// A unit's key=value lines from infra/systemd/; a key that repeats keeps every value.
function unit(name) {
  const keys = {};
  for (const line of fs.readFileSync(path.join(__dirname, "..", "infra", "systemd", `${name}.service`), "utf8").split("\n")) {
    const m = line.match(/^([A-Za-z]+)=(.*)$/);
    if (m) (keys[m[1]] ||= []).push(m[2]);
  }
  return keys;
}
const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
const SECRETS = "/etc/diluxone/secrets.env";
// The display, when provision.sh --home moved it off :99: optional ("-"), so the VM runs without it.
const DISPLAY_ENV = "-/etc/diluxone/display.env";

test("fm-stream streams the display and the sink with the key from secrets.env, after the browser (C1)", () => {
  const u = unit("fm-stream");
  assert.deepEqual(u.EnvironmentFile, [SECRETS, DISPLAY_ENV]);
  assert.deepEqual(u.ExecStart, ["/opt/diluxone/fm/infra/stream.sh"]);
  assert.ok(u.Environment.includes("DISPLAY=:99"));
  assert.ok(u.Environment.includes("PULSE_SERVER=unix:/run/diluxone-pulse/native"));
  // Wants=, never Requires=: stopping the browser never stops the stream (the music watchdog restarts both, #347).
  assert.deepEqual(u.Wants, ["fm-browser.service"]);
  assert.equal(u.Requires, undefined);
  assert.ok(fs.statSync(path.join(__dirname, "..", "infra", "stream.sh")).mode & 0o111, "stream.sh is executable");
});

test("fm-round reads the YouTube chat in production with the api engine and the secrets (C1)", () => {
  const u = unit("fm-round");
  assert.deepEqual(u.EnvironmentFile, [SECRETS]);
  assert.deepEqual(u.ExecStart, ["/usr/bin/node controller/control.ts"]);
  for (const env of ["FM_MODE=production", "FM_BRAIN_ENGINE=api", "FM_SPAWN_SCENE=0", "FM_DATA_DIR=/var/lib/diluxone"]) {
    assert.ok(u.Environment.includes(env), env);
  }
  // Only the two that need them read the secrets: the display, the audio, the scene and the browser never do.
  for (const name of ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser"]) assert.ok(!(unit(name).EnvironmentFile || []).includes(SECRETS), name);
  // The display's three read display.env, and only it.
  for (const name of ["fm-xvfb", "fm-browser"]) assert.deepEqual(unit(name).EnvironmentFile, [DISPLAY_ENV], name);
});

test("the services never get FM_REPO_TOKEN: every unit that reads secrets.env unsets it (C4)", () => {
  // Only provisioning reads the repo token; systemd applies UnsetEnvironment= after EnvironmentFile=.
  assert.deepEqual(unit("fm-round").UnsetEnvironment, ["FM_REPO_TOKEN"]);
  assert.deepEqual(unit("fm-stream").UnsetEnvironment, ["FM_REPO_TOKEN"]);
  for (const name of UNITS) {
    const u = unit(name);
    if ((u.EnvironmentFile || []).includes(SECRETS)) assert.ok((u.UnsetEnvironment || []).join(" ").split(/\s+/).includes("FM_REPO_TOKEN"), name);
    assert.ok(!(u.Environment || []).some((e) => e.startsWith("FM_REPO_TOKEN=")), name);
  }
});

test("#392 C1: fm-stream writes Monitor's on-air frame on its own runtime tmpfs, and fm-round serves the same path", () => {
  const FRAME = "FM_ONAIR_FRAME=/run/diluxone/onair/frame.jpg";
  const stream = unit("fm-stream");
  assert.ok(stream.Environment.includes(FRAME));
  assert.deepEqual(stream.RuntimeDirectory, ["diluxone/onair"]);
  assert.deepEqual(stream.RuntimeDirectoryMode, ["0750"]);
  assert.deepEqual(stream.User, ["diluxone"]);
  const round = unit("fm-round");
  assert.ok(round.Environment.includes(FRAME));
  assert.deepEqual(round.User, ["diluxone"], "the same user reads it");
  for (const name of UNITS.filter((n) => n !== "fm-stream" && n !== "fm-round")) {
    assert.ok(!(unit(name).Environment || []).some((e) => e.startsWith("FM_ONAIR_FRAME=")), name);
  }
});

test("every fm-* unit comes back on its own 5 s after it dies, fm-stream included (C4)", () => {
  for (const name of UNITS) {
    const u = unit(name);
    assert.deepEqual(u.Restart, ["always"], name);
    assert.deepEqual(u.RestartSec, ["5"], name);
  }
});

const TARGET_DROP_IN = "etc/systemd/system/fm-round.service.d/target.conf";

test("provision.sh --home installs the FM_TARGET=home drop-in for fm-round; a run without --home removes it; a second run changes nothing (C1)", async (t) => {
  const stubs = await import("./helpers/infra-stubs.mjs");
  const box = stubs.makeStubs();
  t.after(box.cleanup);
  stubs.seedToken(box);
  const run = (args) => {
    const r = box.run("provision.sh", args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const file = path.join(box.root, TARGET_DROP_IN);
  run(["--home"]);
  assert.equal(fs.readFileSync(file, "utf8"), "[Service]\nEnvironment=FM_TARGET=home\n");
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.equal(box.state().owners[file], "root:root");
  assert.match(fs.readFileSync(path.join(box.root, "opt/diluxone/.fm-deployed"), "utf8"), /^target [0-9a-f]{64}$/m);
  // A second run changes nothing.
  box.reset();
  assert.match(run(["--home"]), /\nchanged: 0\n$/);
  assert.ok(!box.calls().some((c) => /^systemctl (daemon-reload|restart)/.test(c)), box.calls().join("\n"));
  // Without --home it goes away, systemd reloads and fm-round restarts with the VM's defaults.
  box.reset();
  run([]);
  assert.ok(!fs.existsSync(file));
  assert.ok(box.calls().includes("systemctl daemon-reload"));
  assert.ok(box.calls().includes("systemctl restart fm-round"));
  assert.doesNotMatch(fs.readFileSync(path.join(box.root, "opt/diluxone/.fm-deployed"), "utf8"), /^target /m);
  box.reset();
  assert.match(run([]), /\nchanged: 0\n$/);
});

test("#495 C3: provision.sh, with and without --home, installs no PipeWire package: node-web-audio-api is for the tests only", async (t) => {
  const stubs = await import("./helpers/infra-stubs.mjs");
  for (const args of [[], ["--home"]]) {
    const box = stubs.makeStubs();
    t.after(box.cleanup);
    stubs.seedToken(box);
    const r = box.run("provision.sh", args);
    assert.equal(r.status, 0, r.stderr);
    const installs = box.calls().filter((c) => /^apt-get\b.*\binstall\b/.test(c));
    assert.ok(installs.length > 0, `provision.sh ${args.join(" ")} installs its packages`);
    for (const call of installs) assert.doesNotMatch(call, /pipewire/i, `provision.sh ${args.join(" ")}: ${call}`);
    assert.ok(!box.state().packages.some((p) => /pipewire/i.test(p)), box.state().packages.join(" "));
  }
  const script = fs.readFileSync(path.join(__dirname, "..", "infra", "provision.sh"), "utf8");
  assert.doesNotMatch(script, /pipewire/i, "provision.sh names no PipeWire package");
});
