// infra/: create-vm.sh, provision.sh, verify.sh and the systemd units, run against the stubs of
// tests/helpers/infra-stubs.mjs (fake az, apt-get, systemctl... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as stubs from "./helpers/infra-stubs.mjs";

const { makeStubs, PUBLIC_IP } = stubs;
// The stubs' private repository (seedToken, REPO_TOKEN) comes with this change: looked up, never imported by name, so a
// helper without it fails the tests on an assertion rather than on the import.
const REPO_TOKEN: string = (stubs as unknown as Record<string, unknown>).REPO_TOKEN as string;
function seedToken(s: ReturnType<typeof makeStubs>) {
  const seed = (stubs as unknown as Record<string, unknown>).seedToken;
  assert.equal(typeof seed, "function", "the infra stubs act like the private repository (seedToken)");
  return (seed as (s: ReturnType<typeof makeStubs>) => string)(s);
}

const IP = "203.0.113.7";

// A machine whose secrets.env already has FM_REPO_TOKEN, as after the first run and the owner filling it in.
function box(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  return s;
}

function sshKey(s: ReturnType<typeof makeStubs>) {
  const key = path.join(s.dir, "id_ed25519.pub");
  fs.writeFileSync(key, "ssh-ed25519 AAAA test\n");
  return { FM_SSH_KEY: key };
}

const azCreates = (calls: string[]) => calls.filter((c) => /^az .* (create|update|delete) /.test(c));

test("create-vm.sh creates the group, the IP, nsg-fm with one SSH rule from the IP and the VM (C1)", (t) => {
  const s = box(t);
  const r = s.run("create-vm.sh", [IP], { env: sshKey(s) });
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  assert.equal(calls[0], "az account set --subscription MVP 2026");
  const az = s.state().az;
  assert.deepEqual(Object.keys(az).sort(), [
    "group rg-diluxone-fm",
    "network nsg nsg-fm",
    "network nsg rule allow-ssh-dilo",
    "network public-ip pip-fm",
    "vm vm-fm",
  ]);
  assert.equal(az["group rg-diluxone-fm"]["-l"], "eastus");
  assert.deepEqual(
    { sku: az["network public-ip pip-fm"]["--sku"], version: az["network public-ip pip-fm"]["--version"], tags: az["network public-ip pip-fm"]["--ip-tags"] },
    { sku: "Standard", version: "IPv4", tags: "RoutingPreference=Internet" },
  );
  // One inbound allow rule: TCP 22 from the given IP, nothing else.
  const rule = az["network nsg rule allow-ssh-dilo"];
  assert.deepEqual(
    [rule["--nsg-name"], rule["--direction"], rule["--access"], rule["--protocol"], rule["--source-address-prefixes"], rule["--destination-port-ranges"], rule["--priority"]],
    ["nsg-fm", "Inbound", "Allow", "Tcp", IP, "22", "100"],
  );
  assert.equal(Object.keys(az).filter((k) => k.startsWith("network nsg rule ")).length, 1);
  const vm = az["vm vm-fm"];
  assert.equal(vm["--nsg"], "nsg-fm");
  assert.equal(vm["--size"], "Standard_D2pls_v5");
  assert.equal(vm["--image"], "Canonical:ubuntu-24_04-lts:server-arm64:latest");
  assert.equal(vm["--public-ip-address"], "pip-fm");
  assert.equal(vm["--admin-username"], "dilux");
  assert.equal(vm["--os-disk-size-gb"], "32");
  assert.equal(vm["--storage-sku"], "StandardSSD_LRS");
  assert.match(r.stdout, new RegExp(`public IP: ${PUBLIC_IP.replace(/\./g, "\\.")}`));
  assert.match(r.stdout, /ssh dilux@20\.30\.40\.50 'sudo bash -s' < infra\/provision\.sh/);
  assert.match(r.stdout, /\nchanged: 5\n$/);
});

test("create-vm.sh refuses a missing or invalid IP before any az call (C1)", (t) => {
  const s = box(t);
  for (const args of [[], ["not-an-ip"], ["300.1.1.1"], ["1.2.3"], ["1.2.3.4/24"], ["0.0.0.0/0"], ["01.2.3.4"], ["1.2.3.4", "5.6.7.8"], ["*"]]) {
    const r = s.run("create-vm.sh", args, { env: sshKey(s) });
    assert.notEqual(r.status, 0, `accepted ${JSON.stringify(args)}`);
  }
  assert.deepEqual(s.calls(), []);
  // A /32 is the same address.
  assert.equal(s.run("create-vm.sh", [`${IP}/32`], { env: sshKey(s) }).status, 0);
  assert.equal(s.state().az["network nsg rule allow-ssh-dilo"]["--source-address-prefixes"], IP);
});

test("create-vm.sh run twice creates nothing the second time (C1)", (t) => {
  const s = box(t);
  const env = sshKey(s);
  assert.equal(s.run("create-vm.sh", [IP], { env }).status, 0);
  s.reset();
  const r = s.run("create-vm.sh", [IP], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(azCreates(s.calls()), []);
  assert.match(r.stdout, /\nchanged: 0\n$/);
});

test("create-vm.sh with a new IP moves the rule's source, and removes any other inbound rule (C1)", (t) => {
  const s = box(t);
  const env = sshKey(s);
  assert.equal(s.run("create-vm.sh", [IP], { env }).status, 0);
  s.setState((st: any) => {
    st.az["network nsg rule open-http"] = { "--nsg-name": "nsg-fm", "--direction": "Inbound", "--destination-port-ranges": "80" };
  });
  s.reset();
  const r = s.run("create-vm.sh", ["198.51.100.9"], { env });
  assert.equal(r.status, 0, r.stderr);
  const az = s.state().az;
  assert.equal(az["network nsg rule allow-ssh-dilo"]["--source-address-prefixes"], "198.51.100.9");
  assert.equal(az["network nsg rule open-http"], undefined);
  assert.deepEqual(azCreates(s.calls()).map((c) => c.split(" ").slice(0, 5).join(" ")), ["az network nsg rule update", "az network nsg rule delete"]);
  assert.match(r.stdout, /\nchanged: 2\n$/);
});

test("create-vm.sh stops when az fails for any reason but not found, and never creates on that error (C1)", (t) => {
  const s = box(t);
  const env = sshKey(s);
  assert.equal(s.run("create-vm.sh", [IP], { env }).status, 0);
  for (const broken of ["az group show", "az network nsg show", "az network nsg rule show", "az network nsg rule list", "az vm show"]) {
    s.setState((st: any) => (st.fail = [broken]));
    s.reset();
    const r = s.run("create-vm.sh", [IP], { env });
    assert.notEqual(r.status, 0, broken);
    assert.deepEqual(azCreates(s.calls()), [], broken);
  }
});

test("infra/README.md lists the manual check of the NSG rules (C1)", () => {
  const text = fs.readFileSync(new URL("../infra/README.md", import.meta.url), "utf8");
  assert.match(text, /az network nsg rule list/);
});

test("#504: the README's export runs npm by its absolute path, never through the transient unit's PATH", () => {
  const text = fs.readFileSync(new URL("../infra/README.md", import.meta.url), "utf8");
  const runs = text.match(/systemd-run [^`]*/g) || [];
  assert.ok(runs.some((r) => /data:export/.test(r)), "the export command is there");
  for (const r of runs) assert.doesNotMatch(r, /(?:^|\s)(?:npm|node)\s/, `a bare npm or node in: ${r}`);
  assert.match(runs.find((r) => /data:export/.test(r))!, /\s\/usr\/bin\/npm --prefix /);
});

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

const MUTATING = /^(apt-get (update|install)|useradd|gpasswd|loginctl enable-linger|chown|curl|git (-c \S+ )?(-C \S+ )?(clone|checkout)|npm (ci|rebuild)|npx|apparmor_parser|systemctl (daemon-reload|enable|restart|start))/;
const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];
// The first station (#599): every service runs as <unit>@mar-de-ajo.
const ST = "mar-de-ajo";

test("provision.sh installs and writes everything on a fresh VM (C2)", (t) => {
  const s = box(t);
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  const st = s.state();
  for (const pkg of ["xvfb", "pulseaudio", "ffmpeg", "jq", "git", "unattended-upgrades", "nodejs"]) assert.ok(st.packages.includes(pkg), pkg);
  assert.ok(calls.includes("curl -fsSL https://deb.nodesource.com/setup_26.x -o " + calls.find((c) => c.startsWith("curl "))!.split(" -o ")[1]));
  assert.ok(st.users.diluxone);
  assert.ok(fs.existsSync(path.join(s.root, "var/lib/systemd/linger/diluxone")));
  assert.ok(calls.some((c) => c.startsWith("git -c credential.helper= clone --quiet https://github.com/DiluxOne/diluxone-fm ")));
  assert.ok(calls.some((c) => / fetch --quiet origin main$/.test(c)));
  assert.ok(calls.includes("npm ci --omit=dev --ignore-scripts --no-audit --no-fund"));
  assert.ok(!calls.some((c) => c.includes("npm rebuild")), "no native module to rebuild");
  const pinned = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).devDependencies["@playwright/test"];
  assert.ok(calls.includes(`npx --yes playwright@${pinned} install --with-deps chromium`));
  assert.equal(fs.readlinkSync(path.join(s.root, "opt/diluxone/bin/chromium")), "/opt/diluxone/browsers/chromium-1200/chrome-linux/chrome");
  assert.ok(calls.some((c) => c.startsWith("apparmor_parser -r ")));
  assert.equal(fs.statSync(path.join(s.root, "var/lib/diluxone")).mode & 0o777, 0o750);
  assert.equal(st.owners[path.join(s.root, "var/lib/diluxone")], "diluxone:diluxone");
  for (const unit of UNITS) {
    const installed = fs.readFileSync(path.join(s.root, "etc/systemd/system", `${unit}@.service`), "utf8");
    assert.equal(installed, fs.readFileSync(new URL(`../infra/systemd/${unit}@.service`, import.meta.url), "utf8"), unit);
    assert.deepEqual(st.units[`${unit}@${ST}`], { enabled: true, active: true }, unit);
  }
  assert.equal(calls.filter((c) => c === "systemctl daemon-reload").length, 1);
  // No Claude Code on the VM: production runs the api engine (F-16).
  assert.ok(!calls.some((c) => /claude/.test(c)), "no Claude Code install");
  assert.match(r.stdout, /\nchanged: [1-9]\d*\n$/);
});

test("provision.sh run twice: the second run changes nothing and exits 0 (C2)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  const before = snapshot(s.root);
  s.reset();
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\nchanged: 0\n$/);
  assert.deepEqual(s.calls().filter((c) => MUTATING.test(c)), []);
  assert.deepEqual(snapshot(s.root), before);
});

test("provision.sh moves no Node, Node 22 or an older 26 to Node 26 from NodeSource, and keeps 26.13.1 (C3)", (t) => {
  for (const before of ["", "v22.18.0", "v22.23.5", "v26.12.0", "v26.9.4"]) {
    const s = box(t);
    s.setState((st: any) => (st.node = before));
    const r = s.run("provision.sh");
    assert.equal(r.status, 0, r.stderr);
    const calls = s.calls();
    const curl = calls.find((c) => c.startsWith("curl -fsSL https://deb.nodesource.com/"));
    assert.ok(curl?.startsWith("curl -fsSL https://deb.nodesource.com/setup_26.x -o "), `${before || "none"}: ${curl}`);
    assert.ok(calls.some((c) => /^apt-get install -yq nodejs$/.test(c)), before || "none");
    assert.equal(s.state().node, "v26.13.1");
    assert.match(r.stdout, /node: installed v26\.13\.1 from NodeSource/);
  }
  for (const current of ["v26.13.1", "v26.14.0"]) {
    const s = box(t);
    s.setState((st: any) => {
      st.node = current;
      st.packages.push("nodejs");
    });
    const r = s.run("provision.sh");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`node: ${current.replace(/\./g, "\\.")}\n`));
    assert.ok(!s.calls().some((c) => c.startsWith("curl -fsSL https://deb.nodesource.com/") || /^apt-get install .*nodejs/.test(c)), current);
  }
});

test("provision.sh redeploys a new commit: checkout, npm ci and a restart of the services (C2)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  s.setState((st: any) => {
    st.remote.main = "2222222222222222222222222222222222222222";
  });
  s.reset();
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  assert.ok(calls.some((c) => / checkout --quiet --force --detach 2{40}$/.test(c)));
  assert.ok(calls.includes("npm ci --omit=dev --ignore-scripts --no-audit --no-fund"));
  for (const unit of UNITS) assert.ok(calls.includes(`systemctl restart ${unit}@${ST}`), unit);
  assert.ok(!calls.includes("systemctl daemon-reload"));
  assert.match(r.stdout, /\nchanged: 8\n$/);
});

test("provision.sh after a redeploy that failed midway still restarts every service on the next run (C2)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  s.setState((st: any) => {
    st.remote.main = "2222222222222222222222222222222222222222";
    st.fail = ["systemctl restart fm-browser"];
  });
  assert.notEqual(s.run("provision.sh").status, 0);
  // npm ci went through, so its stamp is at the new commit: the restart must not depend on it.
  s.setState((st: any) => (st.fail = []));
  s.reset();
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!s.calls().some((c) => c.startsWith("npm ci")));
  for (const unit of UNITS) assert.ok(s.calls().includes(`systemctl restart ${unit}@${ST}`), unit);
  s.reset();
  assert.match(s.run("provision.sh").stdout, /\nchanged: 0\n$/);
});

test("provision.sh reloads systemd on the next run when the reload after a unit change failed (C2)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  // The VM runs an older fm-round unit, deployed as such; the repo's differs.
  const old = "[Service]\nExecStart=/bin/old\n";
  fs.writeFileSync(path.join(s.root, "etc/systemd/system/fm-round@.service"), old);
  const deployed = path.join(s.root, "opt/diluxone/.fm-deployed");
  const sha = createHash("sha256").update(old).digest("hex");
  fs.writeFileSync(deployed, fs.readFileSync(deployed, "utf8").replace(/^fm-round@\.service .*$/m, `fm-round@.service ${sha}`));
  s.setState((st: any) => (st.fail = ["systemctl daemon-reload"]));
  assert.notEqual(s.run("provision.sh").status, 0);
  s.setState((st: any) => (st.fail = []));
  s.reset();
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  assert.ok(calls.includes("systemctl daemon-reload"));
  assert.deepEqual(calls.filter((c) => c.startsWith("systemctl restart ")), [`systemctl restart fm-round@${ST}`]);
});

test("provision.sh takes back a file it could not apply, so the next run applies it (C2)", (t) => {
  const s = box(t);
  s.setState((st: any) => (st.fail = ["apparmor_parser", "systemctl restart systemd-journald"]));
  const failed = s.run("provision.sh");
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /taken back/);
  assert.ok(!fs.existsSync(path.join(s.root, "etc/systemd/journald.conf.d/diluxone.conf")));
  s.setState((st: any) => (st.fail = ["apparmor_parser"]));
  assert.notEqual(s.run("provision.sh").status, 0);
  assert.ok(!fs.existsSync(path.join(s.root, "etc/apparmor.d/diluxone-chromium")));
  s.setState((st: any) => (st.fail = []));
  s.reset();
  assert.equal(s.run("provision.sh").status, 0);
  assert.ok(s.calls().some((c) => c.startsWith("apparmor_parser -r ")));
  assert.ok(fs.existsSync(path.join(s.root, "etc/apparmor.d/diluxone-chromium")));
});

test("provision.sh refuses a ref that is not a git ref, and to run without root on the VM (C2)", (t) => {
  const s = box(t);
  assert.notEqual(s.run("provision.sh", ["--upload-pack=x"]).status, 0);
  assert.notEqual(s.run("provision.sh", ["main;rm"]).status, 0);
  if (process.getuid?.() !== 0) assert.match(s.run("provision.sh", [], { env: { FM_PROVISION_ROOT: "" } }).stderr, /run it as root/);
  assert.deepEqual(s.calls(), []);
});

test("provision.sh run as bash -s from stdin, as on the VM, goes to the end (C2)", (t) => {
  const s = box(t);
  const r = spawnSync("bash", ["-s"], {
    input: fs.readFileSync(new URL("../infra/provision.sh", import.meta.url)),
    env: { ...process.env, PATH: `${s.bin}:${process.env.PATH}`, FM_STUB_DIR: s.dir, FM_STUB_REPO: path.resolve(fileURLToPath(new URL("..", import.meta.url))), FM_PROVISION_ROOT: s.root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\nchanged: [1-9]\d*\n$/);
});

// A unit's [Section] key=value lines; a key that repeats keeps every value.
function unitFile(name: string) {
  const text = fs.readFileSync(new URL(`../infra/systemd/${name}@.service`, import.meta.url), "utf8");
  const keys: Record<string, string[]> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Za-z]+)=(.*)$/);
    if (m) (keys[m[1]] ||= []).push(m[2]);
  }
  return { text, keys, deps: (key: string) => (keys[key] || []).join(" ").split(/\s+/).filter((u) => u.startsWith("fm-")).sort() };
}

// docs/SPEC.md 4.3's table: who depends on whom.
const DEPENDS: Record<string, string[]> = {
  "fm-xvfb": [],
  "fm-audio": [],
  "fm-scene": [],
  "fm-browser": ["fm-audio@%i.service", "fm-scene@%i.service", "fm-xvfb@%i.service"],
  "fm-stream": [], // Wants= the browser (below), so a browser restart never stops the stream (#347)
  "fm-round": ["fm-scene@%i.service"],
};
// One pair per step (#414), templates per station (#599).
const WATCH_UNITS = ["browser", "audio", "stack"].flatMap((step) => [`fm-${step}-restart@.path`, `fm-${step}-restart@.service`]);
const DEPLOY_UNITS = ["fm-deploy.service", "fm-deploy.timer"]; // the deploy (#584, tests/deploy-units.test.mts)

test("fm-audio@ clears what PulseAudio left in its station's folder on every stop, keeping the folder tmpfiles.d made (#599)", () => {
  const { keys } = unitFile("fm-audio");
  assert.equal(keys.RuntimeDirectory, undefined, "the folder is tmpfiles.d's, never removed with the service");
  assert.deepEqual(keys.ExecStopPost, ["-/usr/bin/find ${FM_PULSE_DIR} -mindepth 1 -delete"]);
  assert.match(keys.ExecStart.join(" "), /PULSE_RUNTIME_PATH=\$\{FM_PULSE_DIR\}/, "the folder it clears is the one PulseAudio runs in");
});

test("the six fm-* templates restart always after 5 s, run as diluxone and follow SPEC 4.3's dependencies within their station (C3)", () => {
  const files = fs.readdirSync(new URL("../infra/systemd/", import.meta.url)).sort();
  assert.deepEqual(files, [...UNITS.map((u) => `${u}@.service`), ...WATCH_UNITS, ...DEPLOY_UNITS].sort());
  for (const unit of UNITS) {
    const { keys, deps } = unitFile(unit);
    assert.deepEqual(keys.Restart, ["always"], unit);
    assert.deepEqual(keys.RestartSec, ["5"], unit);
    assert.deepEqual(keys.User, ["diluxone"], unit);
    assert.deepEqual(keys.WantedBy, ["multi-user.target"], unit);
    assert.deepEqual(deps("After"), unit === "fm-stream" ? ["fm-browser@%i.service"] : DEPENDS[unit], `${unit} After`);
    assert.deepEqual(deps("Requires"), DEPENDS[unit], `${unit} Requires`);
  }
  assert.deepEqual(unitFile("fm-stream").deps("Wants"), ["fm-browser@%i.service"]);
  // provision.sh installs exactly these.
  const provision = fs.readFileSync(new URL("../infra/provision.sh", import.meta.url), "utf8");
  assert.match(provision, new RegExp(`UNITS=\\(${UNITS.join(" ")}\\)`));
});

// The music watchdog's last resort (#347): the controller writes a file, a path unit sees it and a root oneshot
// restarts the browser, one fixed command, at most 2 times in 15 minutes; the stream is never part of it.
test("the browser restart for the music watchdog: a path unit, a rate-limited root oneshot that restarts the stream after the browser (C2)", (t) => {
  const keys = (file: string) => {
    const out: Record<string, string[]> = {};
    for (const line of fs.readFileSync(new URL(`../infra/systemd/${file}`, import.meta.url), "utf8").split("\n")) {
      const m = line.match(/^([A-Za-z]+)=(.*)$/);
      if (m) (out[m[1]] ||= []).push(m[2]);
    }
    return out;
  };
  const watch = keys("fm-browser-restart@.path");
  assert.deepEqual(watch.PathModified, ["/run/diluxone/%i/browser-restart"]);
  assert.deepEqual(watch.Unit, ["fm-browser-restart@%i.service"]);
  assert.deepEqual(watch.WantedBy, ["multi-user.target"]);
  const restart = keys("fm-browser-restart@.service");
  assert.deepEqual(restart.Type, ["oneshot"]);
  // A browser restart alone sends ffmpeg's PulseAudio timestamps backward and the live stutters (#347, the
  // maintainer's finding): the stream is restarted with it, after it (fm-stream is After= fm-browser).
  assert.deepEqual(restart.ExecStart, ["/usr/bin/systemctl restart fm-browser@%i.service fm-stream@%i.service"], "one fixed command, its own station's units");
  assert.deepEqual(restart.StartLimitIntervalSec, ["900"]);
  assert.deepEqual(restart.StartLimitBurst, ["2"]);
  assert.equal(restart.User, undefined, "root, so diluxone needs no sudo");
  assert.equal(restart.EnvironmentFile, undefined, "no secrets");
  // provision.sh installs both, enables the path unit and leaves the oneshot to it; a second run changes nothing.
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  for (const unit of WATCH_UNITS) {
    const installed = fs.readFileSync(path.join(s.root, "etc/systemd/system", unit), "utf8");
    assert.equal(installed, fs.readFileSync(new URL(`../infra/systemd/${unit}`, import.meta.url), "utf8"), unit);
  }
  assert.deepEqual(s.state().units[`fm-browser-restart@${ST}.path`], { enabled: true, active: true });
  assert.equal(s.state().units[`fm-browser-restart@${ST}.service`], undefined, "started only by the path unit");
  s.reset();
  const again = s.run("provision.sh");
  assert.match(again.stdout, /\nfm-browser-restart@mar-de-ajo\.path: watching\n/);
  assert.match(again.stdout, /\nchanged: 0\n$/);
  // verify.sh music: ok once provisioned, FAIL for a stream that Requires= the browser.
  const ok = s.run("verify.sh", ["music"]);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /^ok: music: fm-browser-restart@mar-de-ajo\.path is enabled and watching$/m);
  assert.match(ok.stdout, /^ok: music: fm-browser-restart@\.service restarts its station's fm-browser and then fm-stream, at most 2 times in 15 minutes$/m);
  assert.match(ok.stdout, /^ok: music: fm-stream@\.service only Wants= the browser$/m);
  const stream = path.join(s.root, "etc/systemd/system/fm-stream@.service");
  fs.writeFileSync(stream, fs.readFileSync(stream, "utf8").replace("Wants=fm-browser@%i.service", "Requires=fm-browser@%i.service"));
  fs.rmSync(path.join(s.root, "etc/systemd/system/fm-browser-restart@.service"));
  s.setState((st: any) => (st.units[`fm-browser-restart@${ST}.path`].active = false));
  const bad = s.run("verify.sh", ["music"]);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout.split("\n").filter((l) => l.startsWith("FAIL: music: ")).length, 3, bad.stdout);
  // The default run includes it, on the VM and on the home target.
  const verify = read("infra/verify.sh");
  assert.match(verify, /checks=\(stations restart display pointer ports secrets music deploy\)/);
  assert.match(verify, /expanded\+=\(keepalive bindings upload ingest display pointer ports secrets music deploy\)/);
});

// The on-air ladder's next steps (#414): one path unit and root oneshot per step, each running one fixed restart
// within the same start limit, never reading its file; provision.sh installs and enables them, verify.sh checks them.
test("the audio and stack restarts: a path unit and a rate-limited root oneshot each, installed, enabled and verified (#414, C2)", (t) => {
  const keys = (file: string) => {
    const out: Record<string, string[]> = {};
    for (const line of fs.readFileSync(new URL(`../infra/systemd/${file}`, import.meta.url), "utf8").split("\n")) {
      const m = line.match(/^([A-Za-z]+)=(.*)$/);
      if (m) (out[m[1]] ||= []).push(m[2]);
    }
    return out;
  };
  const steps: Record<string, string> = {
    audio: "fm-audio@%i.service fm-browser@%i.service fm-stream@%i.service",
    stack: "fm-xvfb@%i.service fm-audio@%i.service fm-browser@%i.service fm-stream@%i.service",
  };
  for (const [step, units] of Object.entries(steps)) {
    const watch = keys(`fm-${step}-restart@.path`);
    assert.deepEqual(watch.PathModified, [`/run/diluxone/%i/${step}-restart`]);
    assert.deepEqual(watch.Unit, [`fm-${step}-restart@%i.service`]);
    assert.deepEqual(watch.WantedBy, ["multi-user.target"]);
    const restart = keys(`fm-${step}-restart@.service`);
    assert.deepEqual(restart.Type, ["oneshot"]);
    assert.deepEqual(restart.ExecStart, [`/usr/bin/systemctl restart ${units}`], "one fixed command");
    assert.deepEqual(restart.StartLimitIntervalSec, ["900"]);
    assert.deepEqual(restart.StartLimitBurst, ["2"]);
    assert.deepEqual(restart.NoNewPrivileges, ["yes"]);
    assert.equal(restart.User, undefined, "root, so diluxone needs no sudo");
    assert.equal(restart.EnvironmentFile, undefined, "no secrets");
  }
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  for (const step of Object.keys(steps)) {
    assert.deepEqual(s.state().units[`fm-${step}-restart@${ST}.path`], { enabled: true, active: true });
    assert.equal(s.state().units[`fm-${step}-restart@${ST}.service`], undefined, "started only by the path unit");
  }
  const ok = s.run("verify.sh", ["music"]);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /^ok: music: fm-audio-restart@\.service restarts its station's fm-audio, fm-browser and then fm-stream, at most 2 times in 15 minutes$/m);
  assert.match(ok.stdout, /^ok: music: fm-stack-restart@\.service restarts its station's fm-xvfb, fm-audio, fm-browser and then fm-stream, at most 2 times in 15 minutes$/m);
  assert.match(ok.stdout, /^ok: music: fm-stack-restart@mar-de-ajo\.path is enabled and watching$/m);
  const file = path.join(s.root, "etc/systemd/system/fm-audio-restart@.service");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("fm-audio@%i.service fm-browser", "fm-browser"));
  s.setState((st: any) => (st.units[`fm-stack-restart@${ST}.path`].active = false));
  const bad = s.run("verify.sh", ["music"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAIL: music: fm-audio-restart@\.service is missing or not the repo's: run provision\.sh again$/m);
  assert.match(bad.stdout, /^FAIL: music: fm-stack-restart@mar-de-ajo\.path is not enabled and active: run provision\.sh again$/m);
});

// The ladder lives in the controller's memory (#414 review): no restart step may restart fm-round, which systemd
// does when a step restarts a unit fm-round Requires= or BindsTo=, so the top step repeats every 15 minutes.
test("no restart step restarts the controller or a unit it requires (#414)", () => {
  const unit = (file: string) => fs.readFileSync(new URL(`../infra/systemd/${file}`, import.meta.url), "utf8");
  const needs = unit("fm-round@.service")
    .split("\n")
    .filter((l) => /^(Requires|BindsTo)=/.test(l))
    .flatMap((l) => l.replace(/^[A-Za-z]+=/, "").trim().split(/\s+/));
  assert.ok(needs.includes("fm-scene@%i.service"), "fm-round still requires the scene's server");
  const forbidden = new Set(["fm-round@%i.service", ...needs]);
  for (const step of ["browser", "audio", "stack"]) {
    const exec = unit(`fm-${step}-restart@.service`).match(/^ExecStart=\/usr\/bin\/systemctl restart (.*)$/m);
    assert.ok(exec, step);
    for (const name of exec[1].trim().split(/\s+/)) assert.ok(!forbidden.has(name), `${step} restarts ${name}, which restarts fm-round`);
  }
});

// What goes on air (#359): the controller reads the `fm` sink's monitor itself, through the same PulseAudio socket
// fm-stream records from, and verify.sh music says so.
test("fm-round reads the on-air level from its station's sink monitor, and verify.sh music reports it (#359, C1)", (t) => {
  const round = fs.readFileSync(new URL("../infra/systemd/fm-round@.service", import.meta.url), "utf8");
  assert.match(round, /^EnvironmentFile=\/etc\/diluxone\/stations\/%i\.env$/m, "the station's slots: its sink and socket");
  assert.match(round, /^User=diluxone$/m, "the sink's own user, no new privilege");
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  // mar-de-ajo's env file: the same socket as fm-stream, the input fm-stream records.
  const env = path.join(s.root, "etc/diluxone/stations/mar-de-ajo.env");
  assert.match(fs.readFileSync(env, "utf8"), /^PULSE_SERVER=unix:\/run\/diluxone-pulse\/native$/m);
  assert.match(fs.readFileSync(env, "utf8"), /^FM_ONAIR_DEVICE=fm\.monitor$/m);
  const ok = s.run("verify.sh", ["music"]);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /^ok: music: fm-round@mar-de-ajo reads the on-air level from fm\.monitor$/m);
  fs.writeFileSync(env, fs.readFileSync(env, "utf8").replace("FM_ONAIR_DEVICE=fm.monitor\n", ""));
  const bad = s.run("verify.sh", ["music"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAIL: music: fm-round@mar-de-ajo does not read the on-air level \(PULSE_SERVER, FM_ONAIR_DEVICE\): run provision\.sh again$/m);
});

// The kiosk's PulseAudio latency (#414) did nothing (#428): Chromium sets its own output buffer. The unit no longer
// sets it, and verify.sh music no longer asks for it.
test("fm-browser starts without PULSE_LATENCY_MSEC and verify.sh music does not ask for it (#428)", (t) => {
  const browser = fs.readFileSync(new URL("../infra/systemd/fm-browser@.service", import.meta.url), "utf8");
  assert.doesNotMatch(browser, /^Environment=PULSE_LATENCY_MSEC/m);
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  const ok = s.run("verify.sh", ["music"]);
  assert.equal(ok.status, 0, ok.stdout);
  assert.doesNotMatch(ok.stdout, /PULSE_LATENCY_MSEC/);
  // The home target's run includes the music check.
  assert.match(read("infra/verify.sh"), /expanded\+=\(keepalive bindings upload ingest display pointer ports secrets music deploy\)/);
});

test("verify.sh kills each fm-* main PID and wants it back within 10 s (C3)", () => {
  const text = fs.readFileSync(new URL("../infra/verify.sh", import.meta.url), "utf8");
  assert.match(text, new RegExp(`UNITS=\\(${UNITS.join(" ")}\\)`));
  assert.match(text, /systemctl show -p MainPID --value/);
  assert.match(text, /kill -KILL "\$pid"/);
  assert.match(text, /elapsed <= 10000/);
  assert.equal(spawnSync("bash", ["-n", fileURLToPath(new URL("../infra/verify.sh", import.meta.url))]).status, 0);
});

const read = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("the services listen on 127.0.0.1 only: Xvfb without TCP, PulseAudio without network modules (C4)", () => {
  assert.match(unitFile("fm-xvfb").keys.ExecStart[0], /^\/opt\/diluxone\/fm\/infra\/lib\/screen-size\.sh \/usr\/bin\/Xvfb \$\{DISPLAY\} -screen 0 1280x720x24 -nolisten tcp$/);
  assert.deepEqual(unitFile("fm-xvfb").keys.EnvironmentFile, ["/etc/diluxone/stations/%i.env"], "DISPLAY from the station");
  const pulse = unitFile("fm-audio").keys.ExecStart[0];
  assert.match(pulse, / -n /, "no default.pa: only the modules named here");
  assert.match(pulse, /--disallow-module-loading/, "no module loaded after start");
  const modules = [...pulse.matchAll(/--load=(module-[a-z-]+)/g)].map((m) => m[1]);
  assert.deepEqual(modules, ["module-native-protocol-unix", "module-null-sink"]);
  assert.doesNotMatch(pulse, /tcp|rtp|http|esound|zeroconf|tunnel|native-protocol-tcp/);
  // The scene server and the controller bind to 127.0.0.1 themselves; the units give them no host.
  assert.match(unitFile("fm-scene").keys.ExecStart[0], /scripts\/serve-scene\.js$/);
  assert.match(read("scripts/serve-scene.js"), /const HOST = "127\.0\.0\.1";/);
  assert.match(unitFile("fm-round").keys.ExecStart[0], /controller\/control\.ts$/);
  assert.match(read("controller/control.ts"), /const HOST = "127\.0\.0\.1";/);
  assert.match(read("controller/ws.ts"), /host: "127\.0\.0\.1"/);
  // Chromium opens no debugging port and loads the scene from loopback.
  const chromium = unitFile("fm-browser").keys.ExecStart[0];
  assert.doesNotMatch(chromium, /remote-debugging/);
  assert.match(chromium, / \$\{FM_SCENE_URL\}$/);
  // provision.sh writes each station's scene URL on loopback: mar-de-ajo's as before, another's with its socket.
  assert.match(read("infra/provision.sh"), /url=http:\/\/127\.0\.0\.1:8080\n/);
  assert.match(read("infra/provision.sh"), /url="http:\/\/127\.0\.0\.1:\$base\/\?ws=ws:\/\/127\.0\.0\.1:\$\(\(base \+ 1\)\)"/);
  for (const unit of UNITS) assert.doesNotMatch(unitFile(unit).text, /0\.0\.0\.0|::\]|HOST=/, unit);
});

// Issue #336: the frame on air is the scene alone. Each flag below was checked against a grab of Xvfb with
// Playwright's Chrome for Testing 159.
test("fm-browser shows the page alone over the whole display, with no info bar or Translate bubble, and stream.sh grabs no pointer (#336, C1)", () => {
  const { keys } = unitFile("fm-browser");
  const flags = keys.ExecStart[0].split(/\s+/);
  for (const flag of [
    "--kiosk",
    "--start-fullscreen",
    // Without a window manager a window of exactly the screen's size comes out 1279x719; 1280x722 one row up draws
    // the centred 16:9 scene at scale 1 on rows 0 to 719.
    "--window-size=1280,722",
    "--window-position=0,-1",
    "--force-device-scale-factor=1",
    // The "Chrome for Testing ... is only for automated testing" bar.
    "--disable-infobars",
    "--disable-features=Translate,TranslateUI",
    "--lang=es-AR",
    "--accept-lang=es-AR,es",
    "--no-default-browser-check",
    "--password-store=basic",
  ]) {
    assert.ok(flags.includes(flag), `fm-browser has ${flag}`);
  }
  assert.ok(!flags.some((f) => /^--disable-features=Translate$/.test(f)), "one --disable-features");
  // On Linux Chromium takes its UI language from the environment, not --lang: without it Translate offers English.
  assert.ok((keys.Environment || []).includes("LANGUAGE=es_AR:es"), "LANGUAGE=es_AR:es");
  // Its profile lives under its own RuntimeDirectory.
  assert.ok(flags.includes("--user-data-dir=/run/diluxone-browser-%i"), "the profile under /run/diluxone-browser-<station>");
  assert.deepEqual(keys.RuntimeDirectory, ["diluxone-browser-%i"]);
  // ffmpeg draws the pointer into x11grab's frames unless told not to.
  const stream = read("infra/stream.sh");
  assert.match(stream, /-f x11grab -draw_mouse 0 /);
});

test("fm-browser starts every time on a fresh profile, with no first-run or restore bubble, and the default verify run grabs the frame after the restarts (#336, C2)", (t) => {
  const { keys } = unitFile("fm-browser");
  const flags = keys.ExecStart[0].split(/\s+/);
  for (const flag of ["--no-first-run", "--hide-crash-restore-bubble", "--user-data-dir=/run/diluxone-browser-%i"]) assert.ok(flags.includes(flag), `fm-browser has ${flag}`);
  // systemd creates the directory on start and removes it on every stop: no old session, crash flag or first-run state.
  assert.deepEqual(keys.RuntimeDirectory, ["diluxone-browser-%i"]);
  assert.deepEqual(keys.RuntimeDirectoryMode, ["0700"]);
  assert.equal(keys.RuntimeDirectoryPreserve, undefined, "removed on restart too");

  // verify.sh with no check: restart, then display, then ports and secrets.
  const s = box(t);
  s.setState((st: any) => {
    for (const unit of UNITS) st.units[`${unit}@${ST}`] = { enabled: true, active: true };
    st.ffmpeg.crop = "1280:720:0:0";
  });
  const r = s.run("verify.sh", [], { env: { FM_DISPLAY_WAIT: "0" } });
  assert.match(r.stdout, /^ok: display: the page fills 1280x720$/m);
  const calls = s.calls();
  const grab = calls.findIndex((c) => c.startsWith("ffmpeg ") && c.includes(" x11grab "));
  const lastRestart = calls.slice(0, grab).findLastIndex((c) => c.startsWith("systemctl show -p MainPID --value "));
  // pointer (#369) reads fm-stream's MainPID after the grab, before ports.
  const pointer = calls.findIndex((c, i) => i > grab && c === `systemctl show -p MainPID --value fm-stream@${ST}`);
  const ports = calls.findIndex((c) => c.startsWith("ss "));
  assert.ok(lastRestart >= 0 && grab > lastRestart && pointer > grab && ports > pointer, calls.join("\n"));
  assert.match(calls[grab], / -draw_mouse 0 -video_size 1280x720 -i :99 /);
});

test("verify.sh display passes when the page fills 1280x720, and fails naming the black bars or the grab (#336, C3)", (t) => {
  const s = box(t);
  const verify = () => s.run("verify.sh", ["display"], { env: { FM_DISPLAY_WAIT: "0" } });
  const good = verify();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /^ok: display: the page fills 1280x720$/m);
  // One frame (one per band), without the pointer, through cropdetect on a band across the middle rows and one down
  // the middle columns, with a low limit (the letterbox is pure black, the night sky is not) and no frame skipped.
  const call = s.calls().find((c) => c.includes(" x11grab "))!;
  assert.match(call, / -f x11grab -draw_mouse 0 -video_size 1280x720 -i :99 /);
  assert.match(call, /crop=1280:240:0:240,cropdetect@across=limit=8:round=2:reset=0:skip=0\[across\]/);
  assert.match(call, /crop=320:720:480:0,cropdetect@down=limit=8:round=2:reset=0:skip=0\[down\]/);
  assert.equal(call.match(/ -frames:v 1 /g)?.length, 2);

  // Letterboxed in the middle: bars on every side, named.
  s.setState((st: any) => (st.ffmpeg.crop = "1088:612:96:54"));
  const boxed = verify();
  assert.equal(boxed.status, 1);
  assert.match(boxed.stdout, /^FAIL: display: the page fills only 1088x612 at 96,54 of 1280x720 \(black bars: left\/right\/top\/bottom\)$/m);
  assert.doesNotMatch(boxed.stdout, /^ok: display/m);
  // An info bar's worth of height: the page is narrower, bars on the left and right only, and on top.
  s.setState((st: any) => (st.ffmpeg.crop = "1160:654:60:66"));
  assert.match(verify().stdout, /^FAIL: display: the page fills only 1160x654 at 60,66 of 1280x720 \(black bars: left\/right\/top\)$/m);
  s.setState((st: any) => (st.ffmpeg.crop = "1278:718:0:0"));
  assert.match(verify().stdout, /\(black bars: right\/bottom\)$/m);
  // A browser bar across the top is not black, so a box around the whole frame would take it for the page: the
  // bands still see the bars at the sides of the page it squeezed.
  s.setState((st: any) => (st.ffmpeg.crop = "1160:654:60:66"));
  s.reset();
  verify();
  assert.ok(s.calls().some((c) => c.includes("split[a][b]")), "two bands of the same frame");
  // Nothing but black: no page at all, never a full crop.
  s.setState((st: any) => (st.ffmpeg.crop = "black"));
  const black = verify();
  assert.equal(black.status, 1);
  assert.match(black.stdout, /^FAIL: display: the frame of :99 is black: no page on it/m);

  // ffmpeg cannot grab: a FAIL naming the display and ffmpeg's error, never "ok".
  s.setState((st: any) => (st.ffmpeg.crop = null));
  const broken = verify();
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /^FAIL: display: could not grab :99 with ffmpeg: .*Input\/output error$/m);
  assert.doesNotMatch(broken.stdout, /^ok: display/m);

  // The station's env file moved its display (#599): the grab follows it.
  fs.mkdirSync(path.join(s.root, "etc/diluxone/stations"), { recursive: true });
  fs.writeFileSync(path.join(s.root, "etc/diluxone/stations/mar-de-ajo.env"), "FM_STATION_ID=mar-de-ajo\nDISPLAY=:100\n");
  s.setState((st: any) => (st.ffmpeg.crop = "1280:720:0:0"));
  s.reset();
  assert.equal(verify().status, 0);
  assert.match(s.calls().find((c) => c.includes(" x11grab "))!, / -i :100 /);

  // The usage line lists it.
  const unknown = s.run("verify.sh", ["nope"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /\(stations, restart, display, pointer, ports, /);
});

// #369: the pointer never goes on air. verify.sh pointer reads fm-stream's live command line (NUL-separated, from
// /proc under the root) and wants -draw_mouse 0 among x11grab's own input options; while fm-stream is stopped it reads
// the stream.sh its unit runs. The line holds the stream key, which never reaches the output.
test("verify.sh pointer fails unless fm-stream's x11grab has -draw_mouse 0, and never prints the stream key (#369, C3)", (t) => {
  const s = box(t);
  const KEY = "live-key-never-printed-9f8e";
  const PID = 4242;
  const ffmpeg = (grab: string[]) => ["/usr/bin/ffmpeg", "-hide_banner", "-nostats", "-loglevel", "warning", "-thread_queue_size", "64", ...grab,
    "-thread_queue_size", "512", "-f", "pulse", "-i", "fm.monitor", "-c:v", "libx264", "-b:v", "3000k", "-f", "flv", `rtmp://a.rtmp.youtube.com/live2/${KEY}`];
  const seed = (args: string[]) => {
    fs.mkdirSync(path.join(s.root, "proc", String(PID)), { recursive: true });
    fs.writeFileSync(path.join(s.root, "proc", String(PID), "cmdline"), args.join("\0") + "\0");
  };
  const verify = () => {
    const r = s.run("verify.sh", ["pointer"]);
    assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY), "the stream key never reaches the output");
    return r;
  };
  const NO_POINTER = /^FAIL: pointer: fm-stream@mar-de-ajo's ffmpeg grabs the display with the pointer \(no -draw_mouse 0\): run provision\.sh again$/m;

  // Running, as stream.sh starts it: ok.
  s.setState((st: any) => (st.mainPids[`fm-stream@${ST}`] = PID));
  seed(ffmpeg(["-f", "x11grab", "-draw_mouse", "0", "-framerate", "30", "-video_size", "1280x720", "-i", ":99"]));
  const good = verify();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /^ok: pointer: fm-stream@mar-de-ajo's ffmpeg grabs the display without the pointer \(-draw_mouse 0\)$/m);
  // The option before -f works the same: it is one of x11grab's input options.
  seed(ffmpeg(["-draw_mouse", "0", "-f", "x11grab", "-i", ":99"]));
  assert.equal(verify().status, 0);

  // No -draw_mouse 0, or -draw_mouse 1: FAIL.
  seed(ffmpeg(["-f", "x11grab", "-framerate", "30", "-video_size", "1280x720", "-i", ":99"]));
  const missing = verify();
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, NO_POINTER);
  seed(ffmpeg(["-f", "x11grab", "-draw_mouse", "1", "-i", ":99"]));
  assert.match(verify().stdout, NO_POINTER);
  // After x11grab's -i it belongs to the next input, not to the grab: FAIL.
  seed(ffmpeg(["-f", "x11grab", "-framerate", "30", "-i", ":99", "-draw_mouse", "0"]));
  const after = verify();
  assert.equal(after.status, 1);
  assert.match(after.stdout, NO_POINTER);
  // Another process, or no command line to read: FAIL, never a crash.
  seed(["/bin/sleep", "100", KEY]);
  const other = verify();
  assert.equal(other.status, 1);
  assert.match(other.stdout, /^FAIL: pointer: /m);
  assert.doesNotMatch(other.stdout, /^ok: pointer/m);
  fs.rmSync(path.join(s.root, "proc"), { recursive: true });
  const gone = verify();
  assert.equal(gone.status, 1);
  assert.match(gone.stdout, /^FAIL: pointer: could not read fm-stream@mar-de-ajo's command line \(pid 4242\)/m);

  // Stopped (the maintainer's option A): the stream.sh its unit runs decides, and says so.
  s.setState((st: any) => (st.mainPids[`fm-stream@${ST}`] = 0));
  const script = path.join(s.root, "opt/diluxone/fm/infra/stream.sh");
  const noScript = verify();
  assert.equal(noScript.status, 1);
  assert.match(noScript.stdout, /^FAIL: pointer: fm-stream@mar-de-ajo is stopped, and .*stream\.sh/m);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, read("infra/stream.sh"));
  const stopped = verify();
  assert.equal(stopped.status, 0, stopped.stdout);
  assert.match(stopped.stdout, /^ok: pointer: fm-stream@mar-de-ajo is stopped; stream\.sh grabs without the pointer$/m);
  fs.writeFileSync(script, read("infra/stream.sh").replace("-draw_mouse 0 ", ""));
  const old = verify();
  assert.equal(old.status, 1);
  assert.match(old.stdout, /^FAIL: pointer: fm-stream@mar-de-ajo is stopped, and stream\.sh grabs the display with the pointer \(no -draw_mouse 0\): run provision\.sh again$/m);

  // The default run and the home run include it, right after display; the usage line lists it.
  const text = read("infra/verify.sh");
  assert.match(text, /checks=\(stations restart display pointer ports secrets music deploy\)/);
  assert.match(text, /expanded\+=\(keepalive bindings upload ingest display pointer ports secrets music deploy\)/);
  const unknown = s.run("verify.sh", ["nope"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /\(stations, restart, display, pointer, ports, /);
});

test("create-vm.sh opens only port 22: no other port or rule in the script (C4)", () => {
  const text = read("infra/create-vm.sh");
  assert.deepEqual([...text.matchAll(/--destination-port-ranges (\S+)/g)].map((m) => m[1]), ["22"]);
  assert.equal([...text.matchAll(/nsg rule create/g)].length, 1);
  assert.doesNotMatch(text, /vm open-port/);
});

test("verify.sh ports passes loopback and SSH, and fails anything else listening outside (C4)", (t) => {
  const s = box(t);
  const fine = [
    "tcp LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*",
    "tcp LISTEN 0 4096 [::]:22 [::]:*",
    "tcp LISTEN 0 511 127.0.0.1:8080 0.0.0.0:*",
    "tcp LISTEN 0 511 127.0.0.1:8081 0.0.0.0:*",
    "tcp LISTEN 0 511 127.0.0.1:8083 0.0.0.0:*",
    "tcp LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*",
    "udp UNCONN 0 0 127.0.0.54:53 0.0.0.0:*",
    "udp UNCONN 0 0 10.0.0.4%eth0:68 0.0.0.0:*",
    "udp UNCONN 0 0 [::1]:323 [::]:*",
  ];
  s.setState((st: any) => (st.ss = fine));
  const r = s.run("verify.sh", ["ports"]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok: ports: only 22 listens outside 127\.0\.0\.1$/m);
  for (const open of ["tcp LISTEN 0 511 0.0.0.0:8083 0.0.0.0:*", "tcp LISTEN 0 511 [::]:6000 [::]:*", "udp UNCONN 0 0 0.0.0.0:4713 0.0.0.0:*", "tcp LISTEN 0 511 10.0.0.4:8080 0.0.0.0:*"]) {
    s.setState((st: any) => (st.ss = [...fine, open]));
    const bad = s.run("verify.sh", ["ports"]);
    assert.equal(bad.status, 1, open);
    assert.match(bad.stdout, /^FAIL: .* listens outside 127\.0\.0\.1$/m, open);
  }
  // ss itself failing is a failed check, never "ok".
  s.setState((st: any) => ((st.ss = fine), (st.fail = ["ss"])));
  const broken = s.run("verify.sh", ["ports"]);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /^FAIL: ports: ss -tulnH failed, could not check$/m);
  assert.doesNotMatch(broken.stdout, /^ok: ports/m);
});

const SECRETS = "etc/diluxone/secrets.env";

test("provision.sh writes secrets.env mode 600, root:root, with every key empty (C5)", (t) => {
  const s = makeStubs();
  t.after(s.cleanup);
  // A fresh machine: it writes the file, then stops for FM_REPO_TOKEN.
  assert.notEqual(s.run("provision.sh").status, 0);
  const file = path.join(s.root, SECRETS);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(s.state().owners[file], "root:root");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  assert.deepEqual(lines, ["FM_REPO_TOKEN=", "ANTHROPIC_API_KEY=", "FM_CF_ACCESS_TEAM_DOMAIN=", "FM_CF_ACCESS_AUD=", "FM_SITE_INGEST_URL=", "FM_PUBLIC_FEED_TOKEN=", "FM_DATABASE_URL=", "FM_DATABASE_AUTH=", "FM_DATABASE_HOST=", "FM_DATABASE_NAME=", "FM_DATABASE_USER="]);
  assert.equal(fs.statSync(path.join(s.root, "etc/diluxone")).mode & 0o777, 0o755);
  // Written at 600 from the start: never readable by others before its mode is set.
  assert.equal(s.stats().find((l) => l.startsWith(`${file} `)), `${file} 600`);
});

test("provision.sh with no FM_REPO_TOKEN creates secrets.env with the key empty and stops naming it, before any git call (C2)", (t) => {
  const file = (s: ReturnType<typeof makeStubs>) => path.join(s.root, SECRETS);
  const check = (s: ReturnType<typeof makeStubs>) => {
    const r = s.run("provision.sh");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /FM_REPO_TOKEN is empty in \/etc\/diluxone\/secrets\.env/);
    assert.match(r.stderr, /Contents: read/);
    assert.match(r.stderr, /run this again/);
    assert.doesNotMatch(r.stdout + r.stderr, /fatal|Authentication failed|could not read/);
    assert.deepEqual(s.calls().filter((c) => c.startsWith("git")), []);
    assert.deepEqual(s.state().git, []);
    assert.equal(fs.statSync(file(s)).mode & 0o777, 0o600);
    assert.match(fs.readFileSync(file(s), "utf8"), /^FM_REPO_TOKEN=$/m);
  };
  // No secrets file: it is created with every key empty, then the run stops.
  const fresh = makeStubs();
  t.after(fresh.cleanup);
  check(fresh);
  const lines = fs.readFileSync(file(fresh), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  assert.ok(lines.length > 1 && lines.every((l) => /^[A-Z_]+=$/.test(l)), lines.join(" "));
  // A file with the key empty, as the first run left it: it stops the same way and leaves the file alone.
  const empty = makeStubs();
  t.after(empty.cleanup);
  fs.mkdirSync(path.dirname(file(empty)), { recursive: true });
  fs.writeFileSync(file(empty), "FM_REPO_TOKEN=\nANTHROPIC_API_KEY=x\n", { mode: 0o600 });
  check(empty);
  assert.equal(fs.readFileSync(file(empty), "utf8"), "FM_REPO_TOKEN=\nANTHROPIC_API_KEY=x\n");
  // An older machine whose file has no such line at all stops the same way.
  const older = makeStubs();
  t.after(older.cleanup);
  fs.mkdirSync(path.dirname(file(older)), { recursive: true });
  fs.writeFileSync(file(older), "ANTHROPIC_API_KEY=x\n", { mode: 0o600 });
  const r = older.run("provision.sh");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /FM_REPO_TOKEN is empty/);
  assert.deepEqual(older.calls().filter((c) => c.startsWith("git")), []);
});

test("provision.sh keeps FM_REPO_TOKEN out of git's arguments and environment, the clone, its own output and the logs (C3)", (t) => {
  const s = box(t);
  const first = s.run("provision.sh");
  assert.equal(first.status, 0, first.stderr);
  const second = s.run("provision.sh");
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /\nchanged: 0\n$/);
  // Each clone and fetch goes through a helper that holds no token, never with it on the command line or in the
  // environment (what the process list would show), and the helper is gone once provisioning ends.
  const git = s.state().git as { call: string; askpass: string; helperHoldsToken: boolean; tokenInArgs: boolean; tokenInEnv: boolean }[];
  assert.equal(git.filter((g) => / fetch /.test(g.call)).length, 2);
  for (const g of git) {
    assert.ok(g.askpass, g.call);
    assert.equal(g.helperHoldsToken, false, `${g.call}: the helper reads the token, never holds it`);
    assert.equal(g.tokenInArgs, false, `${g.call}: no argument`);
    assert.equal(g.tokenInEnv, false, `${g.call}: no environment value`);
    assert.ok(!fs.existsSync(g.askpass), `${g.askpass} removed`);
  }
  assert.ok(!s.calls().some((c) => c.includes(REPO_TOKEN)), "in no recorded call");
  // Nowhere under the root but secrets.env: not in the clone's .git/config or any other file of it.
  const holders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && fs.readFileSync(file, "utf8").includes(REPO_TOKEN)) holders.push(path.relative(s.root, file));
    }
  };
  walk(s.root);
  assert.deepEqual(holders, [SECRETS]);
  assert.ok(fs.existsSync(path.join(s.root, "opt/diluxone/fm/.git")));
  // Never in what provisioning prints.
  assert.ok(!(first.stdout + first.stderr + second.stdout + second.stderr).includes(REPO_TOKEN));
  // The README's check that no key reaches the services' logs looks for it too.
  const check = read("infra/README.md").match(/journalctl -u "fm-\*" --no-pager \| grep -cF [^\n]*/)![0];
  for (const key of ["YT_STREAM_KEY", "ANTHROPIC_API_KEY", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN", "FM_REPO_TOKEN"]) assert.ok(check.includes(`-e "$${key}"`), key);
});

test("provision.sh leaves an existing secrets.env as it is, and puts back its mode and owner (C5)", (t) => {
  const s = box(t);
  const file = path.join(s.root, SECRETS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const filled = `FM_REPO_TOKEN=${REPO_TOKEN}\nANTHROPIC_API_KEY=sk-filled-in\n`;
  fs.writeFileSync(file, filled, { mode: 0o644 });
  s.setState((st: any) => (st.owners[file] = "dilux:dilux"));
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), filled);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(s.state().owners[file], "root:root");
  assert.doesNotMatch(r.stdout + r.stderr, /sk-filled-in/);
});

test("provision.sh never gives diluxone sudo, and takes it out of sudo or admin (C5)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  const add = s.calls().find((c) => c.startsWith("useradd "))!;
  assert.match(add, /--system/);
  assert.doesNotMatch(add, /-G|--groups|sudo|admin/);
  assert.ok(!s.calls().some((c) => /^(usermod|adduser|gpasswd -a)|sudoers/.test(c)));
  assert.deepEqual(s.state().users.diluxone, ["diluxone"]);
  assert.doesNotMatch(read("infra/provision.sh"), /sudoers|usermod|adduser/);
  // Someone put it in sudo and admin by hand: the next run takes it out.
  s.setState((st: any) => (st.users.diluxone = ["diluxone", "sudo", "admin"]));
  s.reset();
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(s.state().users.diluxone, ["diluxone"]);
  assert.deepEqual(s.calls().filter((c) => c.startsWith("gpasswd")), ["gpasswd -d diluxone sudo", "gpasswd -d diluxone admin"]);
  assert.match(r.stdout, /\nchanged: 2\n$/);
});

test("verify.sh secrets passes 600 root:root and no sudo, and fails otherwise (C5)", (t) => {
  const s = box(t);
  assert.equal(s.run("provision.sh").status, 0);
  const good = s.run("verify.sh", ["secrets"]);
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.stdout, /^ok: secrets\.env: 600 root:root$/m);
  assert.match(good.stdout, /^ok: diluxone: no sudo$/m);
  const file = path.join(s.root, SECRETS);
  fs.chmodSync(file, 0o644);
  s.setState((st: any) => (st.sudo = "User diluxone may run the following commands on vm-fm:\n    (ALL : ALL) ALL"));
  const bad = s.run("verify.sh", ["secrets"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAIL: secrets\.env: 644 root:root, not 600 root:root$/m);
  assert.match(bad.stdout, /^FAIL: diluxone: sudo -l -U diluxone grants something$/m);
  s.setState((st: any) => (st.users.diluxone = ["diluxone", "sudo"]));
  assert.match(s.run("verify.sh", ["secrets"]).stdout, /^FAIL: diluxone: groups diluxone sudo$/m);
  assert.equal(s.run("verify.sh", ["nope"]).status, 2);
});

test("verify.sh tailscale wants the serve mappings to the control center, the scene and its socket, no Funnel, and a 403 without the login (#325, C3)", (t) => {
  const s = box(t);
  const map = (port: number, proxy: string) => ({ [`home.tail1234.ts.net:${port}`]: { Handlers: { "/": { Proxy: proxy } } } });
  // The three mappings infra/README.md sets up: the control center, the scene and the scene's socket.
  const all = (control = 443, extra: Record<string, unknown> = {}) => ({ ...map(control, "http://127.0.0.1:8083"), ...map(8444, "http://127.0.0.1:8080"), ...map(8445, "http://127.0.0.1:8081"), ...extra });
  s.setState((st: any) => (st.tailscaleServe = { TCP: { 443: { HTTPS: true }, 8444: { HTTPS: true }, 8445: { HTTPS: true } }, Web: all() }));
  const good = s.run("verify.sh", ["tailscale"]);
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.stdout, /^ok: tailscale: serve maps https port 443 to http:\/\/127\.0\.0\.1:8083 \(the control center\)$/m);
  assert.match(good.stdout, /^ok: tailscale: serve maps https port 8444 to http:\/\/127\.0\.0\.1:8080 \(the scene\)$/m);
  assert.match(good.stdout, /^ok: tailscale: serve maps https port 8445 to http:\/\/127\.0\.0\.1:8081 \(the scene's socket\)$/m);
  assert.match(good.stdout, /^ok: tailscale: a request without the login header gets 403$/m);
  assert.ok(s.calls().includes("tailscale.exe serve status --json"));
  assert.ok(s.calls().includes("curl -s -o /dev/null -w %{http_code} http://127.0.0.1:8083/api/config"));
  // Other ports, set by FM_TS_SERVE_PORT, FM_TS_SCENE_PORT and FM_TS_WS_PORT, and other local ports.
  s.setState((st: any) => (st.tailscaleServe = { Web: { ...map(8443, "http://127.0.0.1:8083"), ...map(9444, "http://127.0.0.1:9080"), ...map(9445, "http://127.0.0.1:9081") } }));
  const moved = s.run("verify.sh", ["tailscale"], { env: { FM_TS_SERVE_PORT: "8443", FM_TS_SCENE_PORT: "9444", FM_TS_WS_PORT: "9445", FM_SCENE_PORT: "9080", FM_WS_PORT: "9081" } });
  assert.equal(moved.status, 0, moved.stdout);

  // No mapping, a mapping elsewhere, Funnel on, or the request let in: FAIL.
  s.setState((st: any) => (st.tailscaleServe = {}));
  const none = s.run("verify.sh", ["tailscale"]);
  assert.equal(none.status, 1);
  assert.match(none.stdout, /^FAIL: tailscale: no serve mapping of https port 443 to http:\/\/127\.0\.0\.1:8083 \(the control center\)$/m);
  assert.match(none.stdout, /^FAIL: tailscale: no serve mapping of https port 8444 to http:\/\/127\.0\.0\.1:8080 \(the scene\)$/m);
  assert.match(none.stdout, /^FAIL: tailscale: no serve mapping of https port 8445 to http:\/\/127\.0\.0\.1:8081 \(the scene's socket\)$/m);
  s.setState((st: any) => (st.tailscaleServe = { Web: { ...map(443, "http://127.0.0.1:9999"), ...map(8444, "http://127.0.0.1:8080"), ...map(8445, "http://127.0.0.1:8081") } }));
  assert.equal(s.run("verify.sh", ["tailscale"]).status, 1);
  // Only the control center served (a home target set up before the scene's ports): FAIL, naming each missing port.
  s.setState((st: any) => (st.tailscaleServe = { Web: map(443, "http://127.0.0.1:8083") }));
  const old = s.run("verify.sh", ["tailscale"]);
  assert.equal(old.status, 1);
  assert.match(old.stdout, /^FAIL: tailscale: no serve mapping of https port 8444 /m);
  assert.match(old.stdout, /^FAIL: tailscale: no serve mapping of https port 8445 /m);
  // The scene's ports pointing elsewhere (swapped): FAIL, naming them.
  s.setState((st: any) => (st.tailscaleServe = { Web: { ...map(443, "http://127.0.0.1:8083"), ...map(8444, "http://127.0.0.1:8081"), ...map(8445, "http://127.0.0.1:8080") } }));
  const swapped = s.run("verify.sh", ["tailscale"]);
  assert.equal(swapped.status, 1);
  assert.match(swapped.stdout, /^FAIL: tailscale: no serve mapping of https port 8444 to http:\/\/127\.0\.0\.1:8080 \(the scene\)$/m);
  assert.match(swapped.stdout, /^FAIL: tailscale: no serve mapping of https port 8445 to http:\/\/127\.0\.0\.1:8081 \(the scene's socket\)$/m);
  assert.match(swapped.stdout, /^ok: tailscale: serve maps https port 443 /m);
  // Funnel on any of the three: FAIL, naming each port, and only those.
  for (const port of [443, 8444, 8445]) {
    s.setState((st: any) => (st.tailscaleServe = { Web: all(), AllowFunnel: { [`home.tail1234.ts.net:${port}`]: true } }));
    const funnel = s.run("verify.sh", ["tailscale"]);
    assert.equal(funnel.status, 1, String(port));
    assert.match(funnel.stdout, new RegExp(`^FAIL: tailscale: Funnel is on for port ${port}, it would be public$`, "m"));
    assert.equal((funnel.stdout.match(/Funnel is on/g) || []).length, 1, String(port));
  }
  s.setState((st: any) => (st.tailscaleServe = { Web: all(), AllowFunnel: { "home.tail1234.ts.net:8444": true, "home.tail1234.ts.net:8445": true, "home.tail1234.ts.net:443": false } }));
  const two = s.run("verify.sh", ["tailscale"]);
  assert.match(two.stdout, /^FAIL: tailscale: Funnel is on for port 8444, it would be public$/m);
  assert.match(two.stdout, /^FAIL: tailscale: Funnel is on for port 8445, it would be public$/m);
  assert.doesNotMatch(two.stdout, /Funnel is on for port 443,/);
  s.setState((st: any) => {
    st.tailscaleServe = { Web: all() };
    st.httpStatus = "200";
  });
  const open = s.run("verify.sh", ["tailscale"]);
  assert.equal(open.status, 1);
  assert.match(open.stdout, /^FAIL: tailscale: a request without the login header got 200, not 403$/m);
  // The CLI broken: FAIL, never ok.
  s.setState((st: any) => (st.fail = ["tailscale.exe"]));
  assert.match(s.run("verify.sh", ["tailscale"]).stdout, /^FAIL: tailscale: tailscale\.exe serve status --json failed/m);
  // The VM's checks never call Tailscale.
  s.reset();
  s.run("verify.sh", ["ports", "secrets"]);
  assert.ok(!s.calls().some((c) => c.startsWith("tailscale")));
});

// #392: Monitor shows the frame fm-stream's ffmpeg writes; verify.sh onair-frame wants it present and younger than 10 s.
test("verify.sh onair-frame: ok for a fresh frame, FAIL when it is missing or older than 10 s, and never in the default run (#392)", (t) => {
  const s = box(t);
  const file = path.join(s.root, "run/diluxone/onair/frame.jpg");
  const missing = s.run("verify.sh", ["onair-frame"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^FAIL: onair-frame: there is no on-air frame/m);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "jpeg");
  const fresh = s.run("verify.sh", ["onair-frame"]);
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /^ok: onair-frame: mar-de-ajo's on-air frame is [0-9]+ s old$/m);
  const old = Date.now() / 1000 - 40;
  fs.utimesSync(file, old, old);
  const stale = s.run("verify.sh", ["onair-frame"]);
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /^FAIL: onair-frame: the on-air frame is 4[0-9] s old \(more than 10 s\)/m);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "infra", "verify.sh"), "utf8"), /checks=\(stations restart display pointer ports secrets music deploy\)/);
});

test("AGENTS.md keeps #414's permanent rules in its Video rules: no kiosk latency (#428) and the on-air restart ladder", () => {
  const agents = fs.readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
  const video = agents.slice(agents.indexOf("## Video rules"), agents.indexOf("## Scene rules"));
  assert.match(video, /^- The kiosk runs without `PULSE_LATENCY_MSEC` .*#428.*#414.*$/m);
  assert.match(video, /^- The on-air watchdog climbs a ladder .*#414.*`browser`.*`audio`.*`stack`.*never `fm-scene`.*15 minutes without a break.*`infra\/systemd\/fm-<step>-restart@\.\*`.*$/m);
});
