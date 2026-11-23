// The home target (issue #319): infra/provision.sh --home and infra/verify.sh home on WSL2 Ubuntu, run against the
// stubs of tests/helpers/infra-stubs.mjs (fake systemctl, ffmpeg, powercfg.exe... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { makeStubs } from "./helpers/infra-stubs.mjs";

function box(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
  return s;
}

const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
const MUTATING = /^(apt-get (update|install)|useradd|gpasswd|loginctl enable-linger|chown|curl|git (-C \S+ )?(clone|checkout)|npm (ci|rebuild)|npx|apparmor_parser|systemctl (daemon-reload|enable|restart|start))/;

// Every file under the root, with its checksum and mode.
function snapshot(root: string) {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const rel = path.relative(root, file);
      if (entry.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(file)}`;
      else if (entry.isDirectory()) {
        out[rel] = `dir ${(fs.statSync(file).mode & 0o777).toString(8)}`;
        walk(file);
      } else out[rel] = `${createHash("sha256").update(fs.readFileSync(file)).digest("hex")} ${(fs.statSync(file).mode & 0o777).toString(8)}`;
    }
  };
  walk(root);
  return out;
}

test("provision.sh --home installs and starts the six fm-* units, the user, secrets.env and journald without apparmor_parser; a second run prints changed: 0 and makes no mutating call; it fails with the wsl.conf hint when systemd is not PID 1 (C1)", (t) => {
  const s = box(t);
  const r = s.run("provision.sh", ["--home"]);
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  const st = s.state();
  for (const pkg of ["xvfb", "pulseaudio", "ffmpeg", "jq", "git", "unattended-upgrades", "nodejs"]) assert.ok(st.packages.includes(pkg), pkg);
  assert.ok(st.users.diluxone);
  assert.ok(!st.users.diluxone.includes("sudo"));
  assert.ok(fs.existsSync(path.join(s.root, "var/lib/systemd/linger/diluxone")));
  assert.ok(calls.some((c) => / fetch --quiet origin main$/.test(c)));
  const secrets = path.join(s.root, "etc/diluxone/secrets.env");
  assert.equal(fs.statSync(secrets).mode & 0o777, 0o600);
  assert.equal(st.owners[secrets], "root:root");
  assert.match(fs.readFileSync(path.join(s.root, "etc/systemd/journald.conf.d/diluxone.conf"), "utf8"), /^MaxRetentionSec=30day\nSystemMaxUse=1G$/m);
  assert.ok(calls.includes("systemctl restart systemd-journald"));
  for (const unit of UNITS) {
    const installed = fs.readFileSync(path.join(s.root, "etc/systemd/system", `${unit}.service`), "utf8");
    assert.equal(installed, fs.readFileSync(new URL(`../infra/systemd/${unit}.service`, import.meta.url), "utf8"), unit);
    assert.deepEqual(st.units[unit], { enabled: true, active: true }, unit);
  }
  // WSL2's kernel has no AppArmor: no profile written, no apparmor_parser.
  assert.ok(!calls.some((c) => c.startsWith("apparmor_parser")), "no apparmor_parser");
  assert.ok(!fs.existsSync(path.join(s.root, "etc/apparmor.d/diluxone-chromium")));
  assert.equal(fs.readlinkSync(path.join(s.root, "opt/diluxone/bin/chromium")), "/opt/diluxone/browsers/chromium-1200/chrome-linux/chrome");
  assert.match(r.stdout, /\nchanged: [1-9]\d*\n$/);

  // The second run changes nothing.
  const before = snapshot(s.root);
  s.reset();
  const again = s.run("provision.sh", ["--home"]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /\nchanged: 0\n$/);
  assert.deepEqual(s.calls().filter((c) => MUTATING.test(c)), []);
  assert.deepEqual(snapshot(s.root), before);

  // A ref still goes after --home, and is still checked.
  assert.notEqual(s.run("provision.sh", ["--home", "--upload-pack=x"]).status, 0);

  // Without systemd as PID 1 it stops before touching anything, and says how to turn it on.
  const off = box(t);
  fs.rmSync(path.join(off.root, "run/systemd/system"), { recursive: true, force: true });
  const failed = off.run("provision.sh", ["--home"]);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /\/etc\/wsl\.conf/);
  assert.match(failed.stderr, /\[boot\]/);
  assert.match(failed.stderr, /systemd=true/);
  assert.deepEqual(off.calls().filter((c) => MUTATING.test(c)), []);
});
