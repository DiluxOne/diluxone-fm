import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { makeStubs } from "./helpers/infra-stubs.mjs";

const INFRA = path.join(import.meta.dirname, "..", "infra");

function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync("bash", [path.join(INFRA, script), ...args], { env, encoding: "utf8" });
}

// create-vm.sh against the stub az, with a throwaway SSH public key.
function createVm(args: string[], stubs = makeStubs()) {
  const key = path.join(stubs.dir, "id_ed25519.pub");
  fs.writeFileSync(key, "ssh-ed25519 AAAA test\n");
  const result = run("create-vm.sh", args, { ...stubs.env, FM_SSH_KEY: key });
  return { result, stubs };
}

const azCalls = (stubs: ReturnType<typeof makeStubs>) => stubs.calls().filter(([cmd]) => cmd === "az");
const verb = (call: string[], words: string) => call.slice(1, 1 + words.split(" ").length).join(" ") === words;
const flag = (call: string[], name: string) => call[call.indexOf(name) + 1];

test("create-vm.sh: creates the group, the IP, the NSG with one SSH rule and the VM on MVP 2026 (C1)", () => {
  const { result, stubs } = createVm(["198.51.100.7"]);
  assert.equal(result.status, 0, result.stderr);
  const calls = azCalls(stubs);
  assert.deepEqual(calls[0], ["az", "account", "set", "--subscription", "MVP 2026"]);

  const creates = calls.filter((c) => c.at(-1) !== "show" && c.includes("create"));
  const group = creates.find((c) => verb(c, "group create"))!;
  assert.equal(flag(group, "-n"), "rg-diluxone-fm");
  assert.equal(flag(group, "-l"), "eastus");

  const pip = creates.find((c) => verb(c, "network public-ip create"))!;
  assert.equal(flag(pip, "-n"), "pip-fm");
  assert.equal(flag(pip, "--sku"), "Standard");
  assert.equal(flag(pip, "--version"), "IPv4");
  assert.equal(flag(pip, "--ip-tags"), "RoutingPreference=Internet");

  assert.equal(flag(creates.find((c) => verb(c, "network nsg create"))!, "-n"), "nsg-fm");

  // One inbound allow rule: TCP 22 from the given IP, nothing else.
  const rules = creates.filter((c) => verb(c, "network nsg rule create"));
  assert.equal(rules.length, 1);
  const rule = rules[0];
  assert.equal(flag(rule, "--nsg-name"), "nsg-fm");
  assert.equal(flag(rule, "-n"), "allow-ssh-dilo");
  assert.equal(flag(rule, "--priority"), "100");
  assert.equal(flag(rule, "--direction"), "Inbound");
  assert.equal(flag(rule, "--access"), "Allow");
  assert.equal(flag(rule, "--protocol"), "Tcp");
  assert.equal(flag(rule, "--source-address-prefixes"), "198.51.100.7");
  assert.equal(flag(rule, "--destination-port-ranges"), "22");

  const vm = creates.find((c) => verb(c, "vm create"))!;
  assert.equal(flag(vm, "-g"), "rg-diluxone-fm");
  assert.equal(flag(vm, "-n"), "vm-fm");
  assert.equal(flag(vm, "--size"), "Standard_D2pls_v5");
  assert.equal(flag(vm, "--image"), "Canonical:ubuntu-24_04-lts:server-arm64:latest");
  assert.equal(flag(vm, "--public-ip-address"), "pip-fm");
  assert.equal(flag(vm, "--nsg"), "nsg-fm");
  assert.equal(flag(vm, "--admin-username"), "dilux");
  assert.equal(flag(vm, "--os-disk-size-gb"), "32");
  assert.equal(flag(vm, "--storage-sku"), "StandardSSD_LRS");

  // The rule and the VM come after the NSG they use.
  const order = ["network nsg create", "network nsg rule create", "vm create"].map((w) =>
    calls.findIndex((c) => verb(c, w)),
  );
  assert.deepEqual([...order].sort((a, b) => a - b), order);

  assert.match(result.stdout, /public IP: 203\.0\.113\.10/);
  assert.match(result.stdout, /ssh dilux@203\.0\.113\.10 'sudo bash -s' < infra\/provision\.sh/);
  assert.match(result.stdout, /changed: 5\n$/);
});

test("create-vm.sh: a missing or invalid IP exits non-zero before any az call (C1)", () => {
  for (const args of [[], ["not-an-ip"], ["256.1.1.1"], ["10.0.0.0/8"], ["0.0.0.0/0"], ["*"], ["1.2.3.4", "5.6.7.8"], ["1.2.3"]]) {
    const { result, stubs } = createVm(args);
    assert.notEqual(result.status, 0, `accepted ${JSON.stringify(args)}`);
    assert.deepEqual(azCalls(stubs), [], `called az for ${JSON.stringify(args)}`);
  }
  const { result } = createVm(["198.51.100.7/32"]);
  assert.equal(result.status, 0, result.stderr);
});

test("create-vm.sh: a second run creates nothing; a new IP only moves the rule (C1)", () => {
  const { stubs } = createVm(["198.51.100.7"]);
  stubs.clearCalls();
  const again = createVm(["198.51.100.7"], stubs);
  assert.equal(again.result.status, 0, again.result.stderr);
  assert.match(again.result.stdout, /changed: 0\n$/);
  assert.deepEqual(
    azCalls(stubs).filter((c) => c.includes("create") || c.includes("update")),
    [],
  );

  stubs.clearCalls();
  const moved = createVm(["192.0.2.44"], stubs);
  assert.equal(moved.result.status, 0, moved.result.stderr);
  assert.match(moved.result.stdout, /changed: 1\n$/);
  const mutating = azCalls(stubs).filter((c) => c.includes("create") || c.includes("update"));
  assert.equal(mutating.length, 1);
  assert.ok(verb(mutating[0], "network nsg rule update"));
  assert.equal(flag(mutating[0], "--source-address-prefixes"), "192.0.2.44");
});

test("infra/README.md lists the manual NSG check (C1)", () => {
  const readme = fs.readFileSync(path.join(INFRA, "README.md"), "utf8");
  assert.match(readme, /az network nsg rule list -g rg-diluxone-fm --nsg-name nsg-fm/);
});
