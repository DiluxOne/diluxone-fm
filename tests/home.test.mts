// The home target (issue #319): infra/provision.sh --home and infra/verify.sh home on WSL2 Ubuntu, run against the
// stubs of tests/helpers/infra-stubs.mjs (fake systemctl, ffmpeg, powercfg.exe... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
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

// The YouTube credentials verify.sh's bindings check reads, and the access token the fake Google answers with.
const CLIENT_SECRET = "client-secret-for-the-tests";
const REFRESH_TOKEN = "refresh-token-for-the-tests";
const ACCESS_TOKEN = "access-token-for-the-tests";
const YOUTUBE_ENV = { FM_YOUTUBE_TOKEN_URL: "https://oauth.test/token", FM_YOUTUBE_API_BASE: "https://youtube.test/youtube/v3" };

// A provisioned home machine: secrets.env with both keys and the YouTube credentials, a good .wslconfig, powercfg at
// never, a fast line, and a channel whose one broadcast is bound to the live key's stream.
// The secrets are one line each, so no fake value reads as a key to a secret scanner.
const SECRETS = ["ANTHROPIC_API_KEY=x", `YT_STREAM_KEY=${LIVE_KEY}`, `YT_TEST_STREAM_KEY=${TEST_KEY}`, "YT_CLIENT_ID=client-id-for-the-tests", `YT_CLIENT_SECRET=${CLIENT_SECRET}`, `YT_REFRESH_TOKEN=${REFRESH_TOKEN}`, ""].join("\n");

// The channel's streams (each with its key) and its broadcasts, as the fake YouTube API answers them.
function channel(broadcasts: { id: string; title: string; status: "upcoming" | "active"; boundStreamId?: string }[]) {
  return {
    refreshToken: REFRESH_TOKEN,
    accessToken: ACCESS_TOKEN,
    streams: [
      { id: "stream-live", title: "Radio 24/7", key: LIVE_KEY },
      { id: "stream-test", title: "Pruebas", key: TEST_KEY },
      { id: "stream-other", title: "Otra clave", key: "other-5555-6666-7777-8888" },
    ],
    broadcasts,
  };
}
const RADIO = { id: "bc-radio-1", title: "DiluxOne FM en vivo", status: "upcoming" as const, boundStreamId: "stream-live" };

function home(t: test.TestContext, secrets = SECRETS) {
  const s = box(t);
  const file = path.join(s.root, "etc/diluxone/secrets.env");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, secrets, { mode: 0o600 });
  const wslconfig = path.join(s.dir, "wslconfig");
  fs.writeFileSync(wslconfig, "[wsl2]\r\nmemory=4GB\r\nvmIdleTimeout=-1\r\n");
  // The units provision.sh --home installed, for the music check.
  const units = path.join(s.root, "etc/systemd/system");
  fs.mkdirSync(units, { recursive: true });
  // The deploy's units too (#584), for the deploy check.
  for (const unit of ["fm-browser.service", "fm-browser-restart.service", "fm-audio-restart.service", "fm-stack-restart.service", "fm-stream.service", "fm-round.service", "fm-deploy.service", "fm-deploy.timer"]) fs.copyFileSync(new URL(`../infra/systemd/${unit}`, import.meta.url), path.join(units, unit));
  // The stream.sh fm-stream runs, for the pointer check while fm-stream is stopped (#369).
  const deployed = path.join(s.root, "opt/diluxone/fm/infra/stream.sh");
  fs.mkdirSync(path.dirname(deployed), { recursive: true });
  fs.copyFileSync(new URL("../infra/stream.sh", import.meta.url), deployed);
  s.setState((st: any) => {
    for (const step of ["browser", "audio", "stack"]) st.units[`fm-${step}-restart.path`] = { enabled: true, active: true };
    st.units["fm-deploy.timer"] = { enabled: true, active: true };
    st.owners[file] = "root:root";
    st.users.diluxone = ["diluxone"];
    st.ss = ["tcp LISTEN 0 511 127.0.0.1:8083 0.0.0.0:*", "tcp LISTEN 0 511 [::1]:8080 [::]:*"];
    st.youtube = channel([RADIO]);
  });
  const verify = (checks: string[], env: Record<string, string> = {}) => s.run("verify.sh", checks, { env: { FM_WSLCONFIG: wslconfig, ...YOUTUBE_ENV, ...env } });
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
  // home grabs one frame of the display too (#336), after the pushes, then checks the grab hides the pointer (#369), before ports.
  assert.match(r.stdout, /^ok: display: the page fills 1280x720$/m);
  assert.match(r.stdout, /^ok: pointer: fm-stream is stopped; stream\.sh grabs without the pointer$/m);
  assert.match(r.stdout, /^ok: ingest: [^\n]*\nok: display: [^\n]*\nok: pointer: [^\n]*\nok: ports: /m);
  const pushes = s.calls().filter((c) => c.startsWith("ffmpeg ") && !c.includes(" x11grab "));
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
  assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), []);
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
    assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), [], "no push to the live");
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
  // Its calls are the home target's, call for call, plus the AppArmor profile, minus the home's display.env and its
  // FM_TARGET drop-in for fm-round.
  const home = box(t);
  assert.equal(home.run("provision.sh", ["--home"]).status, 0);
  const strip = (list: string[], root: string) => list.map((c) => c.split(root).join("<root>").replace(/\/tmp\/tmp\.\w+/g, "<tmp>"));
  assert.deepEqual(
    strip(calls, vm.root).filter((c) => !/apparmor/.test(c)),
    strip(home.calls(), home.root).filter((c) => !/display\.env|fm-round\.service\.d\/target\.conf/.test(c)),
  );
  // The VM writes no display.env: its units keep :99.
  assert.ok(!fs.existsSync(path.join(vm.root, "etc/diluxone/display.env")));
  assert.doesNotMatch(fs.readFileSync(path.join(vm.root, "opt/diluxone/.fm-deployed"), "utf8"), /^display /m);
  // A ref is still checked, and --home is only a flag in the first place.
  for (const ref of ["--upload-pack=x", "-x", "main;rm"]) {
    const bad = vm.run("provision.sh", [ref]);
    assert.notEqual(bad.status, 0, ref);
    assert.match(bad.stderr, /not a git ref/, ref);
  }
  assert.match(vm.run("provision.sh", ["main", "--home"]).stdout, /\nchanged: 0\n$/, "--home after the ref is not read");
});

// The environment systemd gives a unit's process: its Environment= lines, then each EnvironmentFile= on top (a
// leading "-" makes the file optional), as systemd applies them.
function unitEnv(root: string, unit: string) {
  const text = fs.readFileSync(path.join(root, "etc/systemd/system", `${unit}.service`), "utf8");
  const env: Record<string, string> = {};
  for (const m of text.matchAll(/^Environment=([A-Za-z_]+)=(.*)$/gm)) env[m[1]] = m[2];
  for (const m of text.matchAll(/^EnvironmentFile=(-?)(.*)$/gm)) {
    const file = path.join(root, m[2]);
    if (!fs.existsSync(file)) {
      assert.equal(m[1], "-", `${unit}: ${m[2]} is required and missing`);
      continue;
    }
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const kv = line.match(/^([A-Za-z_]+)=(.*)$/);
      if (kv) env[kv[1]] = kv[2];
    }
  }
  return { text, env };
}

// Another X server: its lock file under the root's /tmp, with a live pid (/proc/<pid>/comm under the root).
function holdDisplay(root: string, n: number, pid: number, comm: string) {
  fs.mkdirSync(path.join(root, "tmp"), { recursive: true });
  fs.writeFileSync(path.join(root, "tmp", `.X${n}-lock`), `${String(pid).padStart(10)}\n`);
  fs.mkdirSync(path.join(root, "proc", String(pid)), { recursive: true });
  fs.writeFileSync(path.join(root, "proc", String(pid), "comm"), `${comm}\n`);
}

// stream.sh run with the environment given, against an ffmpeg that records its arguments.
function streamArgs(dir: string, env: Record<string, string>) {
  const argsFile = path.join(dir, "ffmpeg-args");
  const ffmpeg = path.join(dir, "ffmpeg-args.sh");
  fs.writeFileSync(ffmpeg, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${JSON.stringify(argsFile)}\n`, { mode: 0o755 });
  const r = spawnSync("bash", [fileURLToPath(new URL("../infra/stream.sh", import.meta.url))], { env: { PATH: process.env.PATH!, FFMPEG: ffmpeg, ...env }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return fs.readFileSync(argsFile, "utf8").trimEnd().split("\n");
}

test("provision.sh --home moves the radio off a display another process holds: display.env names :100 and the holder, the units take DISPLAY from it, a second run prints changed: 0; the radio's own Xvfb keeps :99; fm-stream and stream.sh grab that display (C1)", { timeout: 180_000 }, (t) => {
  const s = box(t);
  holdDisplay(s.root, 99, 4242, "Xvfb");
  const r = s.run("provision.sh", ["--home"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^display: :99 is held by Xvfb \(pid 4242\), the radio uses :100$/m);
  const file = path.join(s.root, "etc/diluxone/display.env");
  assert.equal(fs.readFileSync(file, "utf8"), "DISPLAY=:100\n");
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.equal(s.state().owners[file], "root:root");
  for (const unit of ["fm-xvfb", "fm-browser", "fm-stream"]) {
    const { text, env } = unitEnv(s.root, unit);
    assert.match(text, /^EnvironmentFile=-\/etc\/diluxone\/display\.env$/m, unit);
    assert.equal(env.DISPLAY, ":100", unit);
  }
  assert.match(unitEnv(s.root, "fm-xvfb").text, /^ExecStart=\/opt\/diluxone\/fm\/infra\/lib\/screen-size\.sh \/usr\/bin\/Xvfb \$\{DISPLAY\} -screen 0 1280x720x24 -nolisten tcp$/m);
  // The stream grabs the radio's display, not the other app's.
  const grab = streamArgs(s.dir, { DISPLAY: unitEnv(s.root, "fm-stream").env.DISPLAY });
  assert.equal(grab[grab.indexOf("-i", grab.indexOf("x11grab")) + 1], ":100");

  // The second run keeps :100 and changes nothing.
  const before = snapshot(s.root);
  s.reset();
  const again = s.run("provision.sh", ["--home"]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /\nchanged: 0\n$/);
  assert.deepEqual(s.calls().filter((c) => MUTATING.test(c)), []);
  assert.deepEqual(snapshot(s.root), before);

  // Another process takes :100 too: the radio moves to :101, and the three that use the display restart.
  holdDisplay(s.root, 100, 5050, "Xvfb");
  s.reset();
  const moved = s.run("provision.sh", ["--home"]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), "DISPLAY=:101\n");
  for (const unit of ["fm-xvfb", "fm-browser", "fm-stream"]) assert.ok(s.calls().includes(`systemctl restart ${unit}`), unit);
  assert.ok(!s.calls().includes("systemctl restart fm-round"), "fm-round does not use the display");

  // When the holder of :99 is fm-xvfb itself, the radio keeps :99.
  const own = box(t);
  holdDisplay(own.root, 99, 777, "Xvfb");
  own.setState((st: any) => (st.mainPids = { "fm-xvfb": "777" }));
  const kept = own.run("provision.sh", ["--home"]);
  assert.equal(kept.status, 0, kept.stderr);
  assert.doesNotMatch(kept.stdout, /is held by/);
  assert.equal(fs.readFileSync(path.join(own.root, "etc/diluxone/display.env"), "utf8"), "DISPLAY=:99\n");
  assert.equal(unitEnv(own.root, "fm-stream").env.DISPLAY, ":99");
  const ours = streamArgs(own.dir, { DISPLAY: unitEnv(own.root, "fm-stream").env.DISPLAY });
  assert.equal(ours[ours.indexOf("-i", ours.indexOf("x11grab")) + 1], ":99");

  // A stale lock (its pid is gone) holds nothing; a socket alone does.
  const stale = box(t);
  fs.mkdirSync(path.join(stale.root, "tmp/.X11-unix"), { recursive: true });
  fs.writeFileSync(path.join(stale.root, "tmp/.X99-lock"), "      5555\n");
  fs.writeFileSync(path.join(stale.root, "tmp/.X11-unix/X100"), "");
  assert.equal(stale.run("provision.sh", ["--home"]).status, 0);
  assert.equal(fs.readFileSync(path.join(stale.root, "etc/diluxone/display.env"), "utf8"), "DISPLAY=:99\n");

  // No display free from :99 to :199: it stops and names the holder of :99.
  const full = box(t);
  holdDisplay(full.root, 99, 4242, "code");
  for (let n = 100; n <= 199; n++) fs.writeFileSync(path.join(full.root, "tmp", `.X${n}-lock`), "      4242\n");
  const none = full.run("provision.sh", ["--home"]);
  assert.notEqual(none.status, 0);
  assert.match(none.stderr, /no free display from :99 to :199.*:99 is held by code \(pid 4242\)/);
});

// No secret ever printed, and none on a command line (the calls log is every stub's argv).
function noSecretOut(s: ReturnType<typeof makeStubs>, r: { stdout: string; stderr: string }) {
  for (const secret of [LIVE_KEY, TEST_KEY, CLIENT_SECRET, REFRESH_TOKEN, ACCESS_TOKEN]) {
    assert.ok(!(r.stdout + r.stderr).includes(secret), `${secret} printed`);
    assert.ok(!s.calls().some((c) => c.startsWith("curl") && c.includes(secret)), `${secret} on curl's command line`);
  }
}

test("verify.sh home fails bindings before any push when a broadcast is bound to the test key's stream, naming it, and never prints a key or the token (C3)", (t) => {
  const { s, verify } = home(t);
  s.setState((st: any) => (st.youtube = channel([{ id: "bc-oops-42", title: "Prueba de señal", status: "upcoming", boundStreamId: "stream-test" }])));
  s.reset();
  const r = verify(["home"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /^FAIL: bindings: broadcast "Prueba de señal" \(bc-oops-42\) is bound to YT_TEST_STREAM_KEY's stream: unbind it in YouTube Studio before pushing$/m);
  assert.match(r.stdout, /^FAIL: upload: skipped: bindings failed$/m);
  assert.match(r.stdout, /^FAIL: ingest: skipped: bindings failed$/m);
  assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), [], "no push");
  // bindings comes before the pushes, and it asked YouTube with the token, the refresh token never on a command line.
  const out = r.stdout.split("\n");
  assert.ok(out.findIndex((l) => l.startsWith("FAIL: bindings:")) < out.findIndex((l) => l.startsWith("FAIL: upload:")));
  const urls = (s.state().youtube.requests as { url: string; auth: boolean }[]);
  assert.ok(urls.some((u) => /\/liveStreams\?part=id,snippet,cdn&mine=true&maxResults=50$/.test(u.url) && u.auth), "liveStreams with the token");
  for (const status of ["upcoming", "active"]) assert.ok(urls.some((u) => u.url.includes(`/liveBroadcasts?part=id,snippet,contentDetails&broadcastStatus=${status}&maxResults=50`) && u.auth), status);
  noSecretOut(s, r);

  // Run alone, a push still checks the bindings first.
  s.reset();
  const alone = verify(["ingest"]);
  assert.equal(alone.status, 1);
  assert.match(alone.stdout, /^FAIL: bindings: broadcast "Prueba de señal" \(bc-oops-42\)/m);
  assert.match(alone.stdout, /^FAIL: ingest: skipped: bindings failed$/m);
  assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), []);
  noSecretOut(s, alone);
});

test("verify.sh bindings fails closed, with no push, when it cannot tell: a credential missing, Google refusing the token, YouTube down, or a key that is not the channel's (C3)", (t) => {
  // A missing credential is named, and nothing is asked.
  const missing = home(t, SECRETS.replace(/^YT_CLIENT_SECRET=.*$/m, "YT_CLIENT_SECRET="));
  const r = missing.verify(["bindings", "ingest"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^FAIL: bindings: YT_CLIENT_SECRET empty in secrets\.env/m);
  const two = home(t, SECRETS.replace(/^YT_CLIENT_ID=.*$/m, "").replace(/^YT_REFRESH_TOKEN=.*$/m, "YT_REFRESH_TOKEN="));
  assert.match(two.verify(["bindings"]).stdout, /^FAIL: bindings: YT_CLIENT_ID, YT_REFRESH_TOKEN empty in secrets\.env/m);
  assert.deepEqual(missing.s.calls().filter((c) => /^(curl|ffmpeg)/.test(c)), []);

  const { s, verify } = home(t);
  const fails = (why: RegExp) => {
    s.reset();
    const out = verify(["bindings", "upload"]);
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, why);
    assert.match(out.stdout, /^FAIL: upload: skipped: bindings failed$/m);
    assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), []);
    noSecretOut(s, out);
  };
  s.setState((st: any) => (st.youtube.refreshToken = "another"));
  fails(/^FAIL: bindings: could not get an access token from https:\/\/oauth\.test\/token/m);
  s.setState((st: any) => (st.youtube = channel([RADIO])));
  s.setState((st: any) => st.fail.push("curl -fsS --header @- https://youtube.test/youtube/v3/liveBroadcasts"));
  fails(/^FAIL: bindings: could not list the channel's upcoming broadcasts/m);
  s.setState((st: any) => (st.fail = []));
  s.setState((st: any) => (st.youtube.streams = st.youtube.streams.filter((x: any) => x.id !== "stream-test")));
  fails(/^FAIL: bindings: YT_TEST_STREAM_KEY is not one of the channel's streams/m);
  s.setState((st: any) => (st.youtube = channel([RADIO])));
  s.setState((st: any) => (st.youtube.streams = st.youtube.streams.filter((x: any) => x.id !== "stream-live")));
  fails(/^FAIL: bindings: YT_STREAM_KEY is not one of the channel's streams/m);
});

test("verify.sh home fails bindings, with no push, when the radio's broadcast is bound to another stream than YT_STREAM_KEY's, naming it; with every broadcast on YT_STREAM_KEY's stream it passes and the pushes run (C4)", (t) => {
  const { s, verify } = home(t);
  s.setState((st: any) => (st.youtube = channel([{ id: "bc-live-7", title: "Radio en vivo", status: "active", boundStreamId: "stream-other" }])));
  s.reset();
  const r = verify(["home"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /^FAIL: bindings: the radio's broadcast "Radio en vivo" \(bc-live-7\) is bound to stream "Otra clave", not YT_STREAM_KEY's$/m);
  assert.match(r.stdout, /^FAIL: upload: skipped: bindings failed$/m);
  assert.match(r.stdout, /^FAIL: ingest: skipped: bindings failed$/m);
  assert.deepEqual(s.calls().filter((c) => c.startsWith("ffmpeg") && !c.includes(" x11grab ")), [], "no push");
  noSecretOut(s, r);

  // A stream the channel's list does not have is named by its id; each wrong broadcast gets its own line.
  s.setState((st: any) => (st.youtube = channel([RADIO, { id: "bc-x", title: "Otra", status: "upcoming", boundStreamId: "stream-gone" }, { id: "bc-t", title: "Prueba", status: "active", boundStreamId: "stream-test" }])));
  const two = verify(["bindings"]);
  assert.equal(two.status, 1);
  assert.match(two.stdout, /^FAIL: bindings: the radio's broadcast "Otra" \(bc-x\) is bound to stream "stream-gone", not YT_STREAM_KEY's$/m);
  assert.match(two.stdout, /^FAIL: bindings: broadcast "Prueba" \(bc-t\) is bound to YT_TEST_STREAM_KEY's stream/m);
  assert.match(two.stdout, /\nfailed: 2\n$/);

  // Every broadcast on YT_STREAM_KEY's stream (an unbound one does not count): ok, and both pushes go to the test key.
  s.setState((st: any) => (st.youtube = channel([RADIO, { id: "bc-radio-2", title: "Radio en vivo", status: "active", boundStreamId: "stream-live" }, { id: "bc-draft", title: "Borrador", status: "upcoming" }])));
  s.reset();
  const good = verify(["home"]);
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.stdout, /^ok: bindings: 2 broadcast\(s\) bound to YT_STREAM_KEY's stream, none to the test key's$/m);
  const pushes = s.calls().filter((c) => c.startsWith("ffmpeg ") && !c.includes(" x11grab "));
  assert.equal(pushes.length, 2);
  for (const push of pushes) assert.ok(push.endsWith(`/live2/${TEST_KEY}`), push);
  noSecretOut(s, good);

  // No broadcast bound yet (the live event not created): nothing a push could reach, so it passes and says so.
  s.setState((st: any) => (st.youtube = channel([])));
  const none = verify(["bindings"]);
  assert.equal(none.status, 0, none.stdout);
  assert.match(none.stdout, /^ok: bindings: no broadcast bound yet; none to the test key's$/m);
});
