// The home target (issue #319): infra/provision.sh --home and infra/verify.sh home on WSL2 Ubuntu, run against the
// stubs of tests/helpers/infra-stubs.mjs (fake systemctl, ffmpeg, powercfg.exe... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import * as stubs from "./helpers/infra-stubs.mjs";
import { engineDefaults, validateEngineSettings } from "../controller/engine-settings.ts";
import { requireMode } from "../controller/mode.ts";

const { makeStubs } = stubs;
// The stubs' private repository (seedToken) comes with this change: looked up, never imported by name, so a
// helper without it fails the tests on an assertion rather than on the import.
function seedToken(s: ReturnType<typeof makeStubs>) {
  const seed = (stubs as unknown as Record<string, unknown>).seedToken;
  assert.equal(typeof seed, "function", "the infra stubs act like the private repository (seedToken)");
  return (seed as (s: ReturnType<typeof makeStubs>) => string)(s);
}

// A machine whose secrets.env already has FM_REPO_TOKEN, as after the first run and the owner filling it in.
function box(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  return s;
}

const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
const MUTATING = /^(apt-get (update|install)|useradd|gpasswd|loginctl enable-linger|chown|curl|git (-c \S+ )?(-C \S+ )?(clone|checkout)|npm (ci|rebuild)|npx|apparmor_parser|systemctl (daemon-reload|enable|restart|start))/;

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

test("provision.sh --home on a fresh machine with FM_REPO_TOKEN in secrets.env clones the private repo through GIT_ASKPASS and finishes; a second run prints changed: 0 (C1)", (t) => {
  const s = makeStubs();
  t.after(s.cleanup);
  // The private repository: without the token git cannot clone, so a run that finishes got it.
  seedToken(s);
  const r = s.run("provision.sh", ["--home"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\/opt\/diluxone\/fm: cloned/);
  assert.match(r.stdout, /\nchanged: [1-9]\d*\n$/);
  const git = s.state().git as { call: string; askpass: string; tokenInArgs: boolean; tokenInEnv: boolean }[];
  assert.ok(git.some((g) => / clone /.test(g.call)), "cloned");
  assert.ok(git.some((g) => / fetch /.test(g.call)), "fetched");
  for (const g of git) {
    assert.ok(g.askpass, `${g.call}: through GIT_ASKPASS`);
    assert.equal(g.tokenInArgs, false, `${g.call}: the token is no argument`);
    assert.equal(g.tokenInEnv, false, `${g.call}: the token is in no environment value`);
  }
  // No store or cache keeps it: every call to the remote empties credential.helper.
  for (const c of s.calls().filter((c) => /^git .*\b(clone|fetch)\b/.test(c))) assert.match(c, /^git -c credential\.helper= /, c);
  s.reset();
  const again = s.run("provision.sh", ["--home"]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /\nchanged: 0\n$/);
});

const LIVE_KEY = "live-aaaa-bbbb-cccc-dddd";
const TEST_KEY = "test-1111-2222-3333-4444";

// A provisioned home machine: secrets.env with both keys, a good .wslconfig, powercfg at never, a fast line.
// The secrets are one line each, so no fake value reads as a key to a secret scanner.
const SECRETS = ["ANTHROPIC_API_KEY=x", `YT_STREAM_KEY=${LIVE_KEY}`, `YT_TEST_STREAM_KEY=${TEST_KEY}`, ""].join("\n");

function home(t: test.TestContext, secrets = SECRETS) {
  const s = box(t);
  const file = path.join(s.root, "etc/diluxone/secrets.env");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, secrets, { mode: 0o600 });
  const wslconfig = path.join(s.dir, "wslconfig");
  fs.writeFileSync(wslconfig, "[wsl2]\r\nmemory=4GB\r\nvmIdleTimeout=-1\r\n");
  s.setState((st: any) => {
    st.owners[file] = "root:root";
    st.users.diluxone = ["diluxone"];
    st.ss = ["tcp LISTEN 0 511 127.0.0.1:8083 0.0.0.0:*", "tcp LISTEN 0 511 [::1]:8080 [::]:*"];
  });
  const verify = (checks: string[], env: Record<string, string> = {}) => s.run("verify.sh", checks, { env: { FM_WSLCONFIG: wslconfig, ...env } });
  return { s, wslconfig, verify };
}

const lines = (out: string, kind: "ok" | "FAIL") => out.split("\n").filter((l) => l.startsWith(`${kind}: `));

test("verify.sh home reports ok/FAIL for keepalive (.wslconfig and powercfg), upload (speed ≥ 0.97x at 4700 kbps, fail below), ingest (ffmpeg connects to rtmp://a.rtmp.youtube.com/live2), and ports with no SSH exception; it fails on an empty or live test key and while fm-stream is active, and never prints the key (C2)", (t) => {
  const { s, wslconfig, verify } = home(t);

  // Everything set: every check passes, one line each.
  const r = verify(["home"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok: keepalive: \.wslconfig vmIdleTimeout=-1$/m);
  assert.match(r.stdout, /^ok: keepalive: no sleep on AC$/m);
  assert.match(r.stdout, /^ok: keepalive: no hibernate on AC$/m);
  assert.match(r.stdout, /^ok: upload: .*4700 kbps/m);
  assert.match(r.stdout, /^ok: ingest: .*rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/\*\*\*/m);
  assert.match(r.stdout, /^ok: ports: nothing listens outside 127\.0\.0\.1$/m);
  assert.match(r.stdout, /^ok: secrets\.env: 600 root:root$/m);
  assert.match(r.stdout, /\nfailed: 0\n$/);
  const pushes = s.calls().filter((c) => c.startsWith("ffmpeg "));
  assert.equal(pushes.length, 2);
  for (const push of pushes) {
    assert.ok(push.endsWith(` -f flv rtmp://a.rtmp.youtube.com/live2/${TEST_KEY}`), push);
    assert.match(push, / -s 1280x720 | testsrc=size=1280x720:rate=30 /);
    assert.match(push, / -c:a aac -b:a 128k /);
    assert.match(push, / -g 60 /);
  }
  const [upload, ingest] = [pushes.find((c) => / -t 20 /.test(c))!, pushes.find((c) => / -t 10 /.test(c))!];
  assert.match(ingest, / -b:v 3000k /);
  assert.match(upload, / -b:v 4572k /, "4700 kbps with the audio");
  for (const out of [r.stdout, r.stderr]) {
    assert.ok(!out.includes(TEST_KEY), "the test key never printed");
    assert.ok(!out.includes(LIVE_KEY), "the live key never printed");
  }

  // The line falls behind: upload fails with the measured kbps against what is needed.
  s.setState((st: any) => (st.ffmpeg = { speed: "0.62" }));
  const slow = verify(["upload"]);
  assert.equal(slow.status, 1);
  assert.match(slow.stdout, /^FAIL: upload: .*2914 kbps.*3128 kbps.*4700 kbps/m);
  s.setState((st: any) => (st.ffmpeg = { speed: "1.00" }));
  assert.equal(verify(["upload"]).status, 0);
  // With -re ffmpeg tops out at 1.00x, so a good line reading just under it still passes; 0.96x does not.
  s.setState((st: any) => (st.ffmpeg = { speed: "0.99" }));
  const nearly = verify(["upload"]);
  assert.equal(nearly.status, 0, nearly.stdout);
  assert.match(nearly.stdout, /^ok: upload: sustained 4653 of 4700 kbps \(speed 0\.99x\)/m);
  s.setState((st: any) => (st.ffmpeg = { speed: "0.96" }));
  assert.match(verify(["upload"]).stdout, /^FAIL: upload: 4512 kbps measured/m);
  s.setState((st: any) => (st.ffmpeg = { speed: "1.00" }));

  // ffmpeg cannot reach the ingest: both fail, and its error comes out with the key masked.
  s.setState((st: any) => (st.ffmpeg = { speed: "1.00", connect: false }));
  const down = verify(["ingest", "upload"]);
  assert.equal(down.status, 1);
  assert.match(down.stdout, /^FAIL: ingest: .*rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/\*\*\*/m);
  assert.match(down.stdout, /^FAIL: upload: /m);
  assert.ok(!(down.stdout + down.stderr).includes(TEST_KEY), "the key masked in ffmpeg's error");
  s.setState((st: any) => (st.ffmpeg = { speed: "1.00" }));

  // While fm-stream is on air, nothing is measured.
  s.setState((st: any) => (st.units["fm-stream"] = { enabled: true, active: true }));
  s.reset();
  const live = verify(["ingest", "upload"]);
  assert.equal(live.status, 1);
  assert.equal(lines(live.stdout, "FAIL").length, 2);
  assert.match(live.stdout, /^FAIL: ingest: fm-stream is active/m);
  assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg")), []);
  s.setState((st: any) => (st.units["fm-stream"] = { enabled: true, active: false }));

  // .wslconfig without vmIdleTimeout=-1, or with it outside [wsl2]; powercfg with sleep or hibernate on AC.
  for (const text of ["[wsl2]\nmemory=4GB\n", "[experimental]\nvmIdleTimeout=-1\n", "[wsl2]\nvmIdleTimeout=60000\n"]) {
    fs.writeFileSync(wslconfig, text);
    const bad = verify(["keepalive"]);
    assert.equal(bad.status, 1, text);
    assert.match(bad.stdout, /^FAIL: keepalive: .*vmIdleTimeout=-1/m, text);
  }
  fs.rmSync(wslconfig);
  assert.match(verify(["keepalive"]).stdout, /^FAIL: keepalive: .*wslconfig.*vmIdleTimeout=-1/m);
  fs.writeFileSync(wslconfig, "[wsl2]\nvmIdleTimeout = -1\n");
  s.setState((st: any) => (st.powercfg = { sleep: 1800, hibernate: 0 }));
  const sleepy = verify(["keepalive"]);
  assert.equal(sleepy.status, 1);
  assert.match(sleepy.stdout, /^ok: keepalive: \.wslconfig vmIdleTimeout=-1$/m);
  assert.match(sleepy.stdout, /^FAIL: keepalive: sleep on AC after 1800 s.*powercfg/m);
  assert.match(sleepy.stdout, /^ok: keepalive: no hibernate on AC$/m);
  s.setState((st: any) => (st.powercfg = { sleep: 0, hibernate: 3600 }));
  assert.match(verify(["keepalive"]).stdout, /^FAIL: keepalive: hibernate on AC after 3600 s.*powercfg/m);
  // A Spanish Windows translates every label ("GUID de configuración de energía: ..."): the GUIDs alone find the blocks.
  s.setState((st: any) => (st.powercfg = { sleep: 1800, hibernate: 0, locale: "es" }));
  const spanish = verify(["keepalive"]);
  assert.match(spanish.stdout, /^FAIL: keepalive: sleep on AC after 1800 s.*powercfg/m);
  assert.match(spanish.stdout, /^ok: keepalive: no hibernate on AC$/m);
  s.setState((st: any) => (st.powercfg = { sleep: 0, hibernate: 3600, locale: "es" }));
  assert.match(verify(["keepalive"]).stdout, /^FAIL: keepalive: hibernate on AC after 3600 s.*powercfg/m);
  s.setState((st: any) => (st.powercfg = { sleep: 0, hibernate: 0, locale: "es" }));
  assert.equal(verify(["keepalive"]).status, 0);
  // Windows hides "Hibernate after" while hibernate is off: that is no hibernate, not an unreadable setting.
  s.setState((st: any) => (st.powercfg = { sleep: 0, hibernate: null, locale: "es" }));
  const hidden = verify(["keepalive"]);
  assert.equal(hidden.status, 0, hidden.stdout);
  assert.match(hidden.stdout, /^ok: keepalive: no hibernate on AC \(hibernate is off\)$/m);
  // A hidden sleep setting is still unreadable, and says what to run.
  s.setState((st: any) => (st.powercfg = { sleep: null, hibernate: 0, locale: "en" }));
  assert.match(verify(["keepalive"]).stdout, /^FAIL: keepalive: could not read sleep on AC from powercfg\.exe.*standby-timeout-ac 0/m);
  s.setState((st: any) => (st.powercfg = { sleep: 0, hibernate: 0 }));
  assert.ok(s.calls().includes("powercfg.exe /query SCHEME_CURRENT SUB_SLEEP"));
  // Without FM_WSLCONFIG it finds .wslconfig in the Windows profile, through cmd.exe and wslpath.
  const profile = path.join(s.dir, "winhome");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, ".wslconfig"), "[wsl2]\nvmIdleTimeout=-1\n");
  const found = s.run("verify.sh", ["keepalive"]);
  assert.equal(found.status, 0, found.stdout);

  // ports under home: SSH is no exception.
  s.setState((st: any) => (st.ss = [...st.ss, "tcp LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*"]));
  const ssh = verify(["home"]);
  assert.equal(ssh.status, 1);
  assert.match(ssh.stdout, /^FAIL: tcp 0\.0\.0\.0:22 listens outside 127\.0\.0\.1$/m);
});

test("verify.sh home under sudo's secure_path (no Windows directories on PATH) finds cmd.exe and powercfg.exe in FM_WINDIR's System32, and says where it looked when they are missing (C2)", (t) => {
  const { s } = home(t);
  const profile = path.join(s.dir, "winhome");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, ".wslconfig"), "[wsl2]\nvmIdleTimeout=-1\n");
  // A PATH like sudo's: every stub but the Windows ones, then the system's own directories.
  const sudoBin = path.join(s.dir, "sudo-bin");
  fs.mkdirSync(sudoBin);
  for (const name of fs.readdirSync(s.bin)) if (!name.endsWith(".exe")) fs.copyFileSync(path.join(s.bin, name), path.join(sudoBin, name));
  for (const name of fs.readdirSync(sudoBin)) fs.chmodSync(path.join(sudoBin, name), 0o755);
  const windir = path.join(s.dir, "mnt/c/Windows");
  const env = { PATH: `${sudoBin}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`, FM_WINDIR: windir };

  // No Windows executables anywhere: keepalive fails, naming where it looked.
  const missing = s.run("verify.sh", ["keepalive"], { env });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, new RegExp(`^FAIL: keepalive: could not find the Windows profile .*${windir}/System32`, "m"));
  assert.match(missing.stdout, new RegExp(`^FAIL: keepalive: powercfg\\.exe is neither on PATH nor in ${windir}/System32`, "m"));

  // In System32 (as /mnt/c/Windows/System32 on a real WSL2): both found off PATH, and keepalive passes.
  fs.mkdirSync(path.join(windir, "System32"), { recursive: true });
  for (const name of ["cmd.exe", "powercfg.exe"]) fs.copyFileSync(path.join(s.bin, name), path.join(windir, "System32", name));
  for (const name of ["cmd.exe", "powercfg.exe"]) fs.chmodSync(path.join(windir, "System32", name), 0o755);
  s.reset();
  const found = s.run("verify.sh", ["keepalive"], { env });
  assert.equal(found.status, 0, found.stdout + found.stderr);
  assert.equal(lines(found.stdout, "ok").length, 3);
  assert.ok(s.calls().includes("cmd.exe /c echo %USERPROFILE%"));
  assert.ok(s.calls().includes("powercfg.exe /query SCHEME_CURRENT SUB_SLEEP"));
});

test("verify.sh home fails ingest and upload on an empty or live test key, and never prints the key (C2)", (t) => {
  for (const [secrets, why] of [
    [`YT_STREAM_KEY=${LIVE_KEY}\nYT_TEST_STREAM_KEY=\n`, /YT_TEST_STREAM_KEY is empty/],
    [`YT_STREAM_KEY=${LIVE_KEY}\n`, /YT_TEST_STREAM_KEY is empty/],
    [`YT_STREAM_KEY=${LIVE_KEY}\nYT_TEST_STREAM_KEY=${LIVE_KEY}\n`, /YT_TEST_STREAM_KEY is the live's YT_STREAM_KEY/],
  ] as const) {
    const { s, verify } = home(t, secrets);
    const r = verify(["ingest", "upload"]);
    assert.equal(r.status, 1, secrets);
    assert.match(r.stdout, new RegExp(`^FAIL: ingest: ${why.source}`, "m"));
    assert.match(r.stdout, new RegExp(`^FAIL: upload: ${why.source}`, "m"));
    assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg")), [], "no push to the live");
    assert.ok(!(r.stdout + r.stderr).includes(LIVE_KEY));
  }
});

test("verify.sh without home keeps the VM's checks, SSH allowed (C2)", (t) => {
  const { s } = home(t);
  s.setState((st: any) => (st.ss = ["tcp LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*"]));
  const r = s.run("verify.sh", ["ports"]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok: ports: only 22 listens outside 127\.0\.0\.1$/m);
});

test("provision.sh --home installs the same fm-round unit, FM_MODE=production and FM_BRAIN_ENGINE=api, and in production engine settings refuse billing subscription (C3)", (t) => {
  const s = box(t);
  const r = s.run("provision.sh", ["--home"]);
  assert.equal(r.status, 0, r.stderr);
  const unit = fs.readFileSync(path.join(s.root, "etc/systemd/system/fm-round.service"), "utf8");
  assert.equal(unit, fs.readFileSync(new URL("../infra/systemd/fm-round.service", import.meta.url), "utf8"));
  const env = Object.fromEntries([...unit.matchAll(/^Environment=([A-Z_]+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
  assert.equal(env.FM_MODE, "production");
  assert.equal(env.FM_BRAIN_ENGINE, "api");
  assert.match(unit, /^EnvironmentFile=\/etc\/diluxone\/secrets\.env$/m);
  // The controller started with that environment: production, the api engine billed by the API key.
  const mode = requireMode("production", env);
  assert.equal(mode, "production");
  const defaults = engineDefaults({ ...env, FM_BRAIN_BILLING: "subscription" }, mode);
  assert.equal(defaults.engine, "api");
  assert.equal(defaults.billing, "api");
  const refused = validateEngineSettings({ engine: "claude-code", billing: "subscription" }, defaults, mode);
  assert.equal(refused.ok, false);
  assert.match((refused as { errors: string[] }).errors.join("\n"), /billing: production uses an API key/);
  // The home secrets.env asks for the API key and never for the subscription token.
  const secrets = fs.readFileSync(path.join(s.root, "etc/diluxone/secrets.env"), "utf8");
  assert.match(secrets, /^ANTHROPIC_API_KEY=$/m);
  assert.doesNotMatch(secrets, /CLAUDE_CODE_OAUTH_TOKEN/);
});

test("provision.sh without --home makes the VM's calls (apparmor_parser included) and refuses a ref starting with '-' as before (C4)", (t) => {
  const vm = box(t);
  const r = vm.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  const calls = vm.calls();
  assert.ok(calls.some((c) => c.startsWith("apparmor_parser -r ")), "the AppArmor profile is loaded on the VM");
  assert.match(fs.readFileSync(path.join(vm.root, "etc/apparmor.d/diluxone-chromium"), "utf8"), /^profile diluxone-chromium /m);
  // The VM does not depend on the WSL check: with no /run/systemd/system under the root it still goes through.
  const bare = box(t);
  fs.rmSync(path.join(bare.root, "run"), { recursive: true, force: true });
  assert.equal(bare.run("provision.sh").status, 0);
  // Its calls are the home target's, call for call, plus the AppArmor profile only.
  const home = box(t);
  assert.equal(home.run("provision.sh", ["--home"]).status, 0);
  const strip = (list: string[], root: string) => list.map((c) => c.split(root).join("<root>").replace(/\/tmp\/tmp\.\w+/g, "<tmp>"));
  assert.deepEqual(
    strip(calls, vm.root).filter((c) => !/apparmor/.test(c)),
    strip(home.calls(), home.root),
  );
  // A ref is still checked, and --home is only a flag in the first place.
  for (const ref of ["--upload-pack=x", "-x", "main;rm"]) {
    const bad = vm.run("provision.sh", [ref]);
    assert.notEqual(bad.status, 0, ref);
    assert.match(bad.stderr, /not a git ref/, ref);
  }
  assert.match(vm.run("provision.sh", ["main", "--home"]).stdout, /\nchanged: 0\n$/, "--home after the ref is not read");
});
