// infra/: create-vm.sh, provision.sh, verify.sh and the systemd units, run against the stubs of
// tests/helpers/infra-stubs.mjs (fake az, apt-get, systemctl... and a temporary root).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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
