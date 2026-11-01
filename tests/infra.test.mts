// infra/: create-vm.sh, provision.sh, verify.sh and the systemd units, run against the stubs of
// tests/helpers/infra-stubs.mjs (fake az, apt-get, systemctl... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeStubs, PUBLIC_IP } from "./helpers/infra-stubs.mjs";

const IP = "203.0.113.7";

function box(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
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

test("infra/README.md lists the manual check of the NSG rules (C1)", () => {
  const text = fs.readFileSync(new URL("../infra/README.md", import.meta.url), "utf8");
  assert.match(text, /az network nsg rule list/);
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

const MUTATING = /^(apt-get (update|install)|useradd|gpasswd|loginctl enable-linger|chown|curl|git (-C \S+ )?(clone|checkout)|npm (ci|rebuild)|npx|apparmor_parser|systemctl (daemon-reload|enable|restart|start))/;
const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];

test("provision.sh installs and writes everything on a fresh VM (C2)", (t) => {
  const s = box(t);
  const r = s.run("provision.sh");
  assert.equal(r.status, 0, r.stderr);
  const calls = s.calls();
  const st = s.state();
  for (const pkg of ["xvfb", "pulseaudio", "ffmpeg", "jq", "git", "unattended-upgrades", "nodejs"]) assert.ok(st.packages.includes(pkg), pkg);
  assert.ok(calls.includes("curl -fsSL https://deb.nodesource.com/setup_22.x -o " + calls.find((c) => c.startsWith("curl "))!.split(" -o ")[1]));
  assert.ok(st.users.diluxone);
  assert.ok(fs.existsSync(path.join(s.root, "var/lib/systemd/linger/diluxone")));
  assert.ok(calls.some((c) => c.startsWith("git clone --quiet https://github.com/DiluxOne/diluxone-fm ")));
  assert.ok(calls.some((c) => / fetch --quiet origin main$/.test(c)));
  assert.ok(calls.includes("npm ci --omit=dev --ignore-scripts --no-audit --no-fund"));
  assert.ok(calls.includes("npm rebuild better-sqlite3"));
  const pinned = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).devDependencies["@playwright/test"];
  assert.ok(calls.includes(`npx --yes playwright@${pinned} install --with-deps chromium`));
  assert.equal(fs.readlinkSync(path.join(s.root, "opt/diluxone/bin/chromium")), "/opt/diluxone/browsers/chromium-1200/chrome-linux/chrome");
  assert.ok(calls.some((c) => c.startsWith("apparmor_parser -r ")));
  assert.equal(fs.statSync(path.join(s.root, "var/lib/diluxone")).mode & 0o777, 0o750);
  assert.equal(st.owners[path.join(s.root, "var/lib/diluxone")], "diluxone:diluxone");
  for (const unit of UNITS) {
    const installed = fs.readFileSync(path.join(s.root, "etc/systemd/system", `${unit}.service`), "utf8");
    assert.equal(installed, fs.readFileSync(new URL(`../infra/systemd/${unit}.service`, import.meta.url), "utf8"), unit);
    assert.deepEqual(st.units[unit], { enabled: true, active: true }, unit);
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
  for (const unit of UNITS) assert.ok(calls.includes(`systemctl restart ${unit}`), unit);
  assert.ok(!calls.includes("systemctl daemon-reload"));
  assert.match(r.stdout, /\nchanged: 8\n$/);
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
