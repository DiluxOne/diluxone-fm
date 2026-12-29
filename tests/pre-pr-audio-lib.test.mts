// `make pre-pr` prepares PipeWire's client library itself (#549): the render tests load it through node-web-audio-api,
// ci.yml's unit job installs it, and scripts/audio-lib.sh installs the same package before the tests start where it
// can without a password, else stops at once naming the package and the command. The script finds uname, ldconfig,
// id, sudo and apt-get on PATH and reads FM_OS_RELEASE, so these tests run it with stubs in front of them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = path.join(root, "scripts/audio-lib.sh");
const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");

// The package ci.yml's unit job installs with apt-get.
function ciPackage(): string {
  const unit = ci.split(/\n  e2e:\s*\n/)[0].split(/\n  unit:\s*\n/)[1] ?? "";
  const name = unit.match(/apt-get install -yq --no-install-recommends (\S+)/)?.[1];
  assert.ok(name, "ci.yml's unit job installs a package with apt-get");
  return name;
}

const UBUNTU = 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\n';
const FEDORA = 'NAME="Fedora Linux"\nID=fedora\nVERSION_ID=40\n';

interface Machine {
  system?: string; // what `uname -s` says
  osRelease?: string;
  hasLibrary?: boolean; // ldconfig already lists it
  root?: boolean;
  passwordless?: boolean; // `sudo -n true` succeeds
  installWorks?: boolean; // apt-get install makes the library appear
}

// Runs the script on a fake machine: every tool it calls is a stub that logs its arguments to calls.log.
function run(machine: Machine) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-lib-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const log = path.join(dir, "calls.log");
  const marker = path.join(dir, "installed");
  if (machine.hasLibrary) fs.writeFileSync(marker, "");
  const stub = (name: string, body: string) =>
    fs.writeFileSync(path.join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`, { mode: 0o755 });
  stub("uname", `echo ${machine.system ?? "Linux"}`);
  stub(
    "ldconfig",
    `echo "123 libs found in cache"\n[ -e "${marker}" ] && echo "	libpipewire-0.3.so.0 (libc6,x86-64) => /usr/lib/x86_64-linux-gnu/libpipewire-0.3.so.0"\nexit 0`,
  );
  stub("id", `echo ${machine.root ? 0 : 1000}`);
  stub(
    "sudo",
    `[ "$1" = "-n" ] || { echo "sudo: a password is required" >&2; exit 1; }\nshift\nif [ "$1" = "true" ]; then exit ${machine.passwordless ? 0 : 1}; fi\n${machine.passwordless ? '"$@"' : "exit 1"}`,
  );
  stub("apt-get", machine.installWorks === false ? "exit 0" : `[ "$1" = "install" ] && touch "${marker}"\nexit 0`);
  const release = path.join(dir, "os-release");
  fs.writeFileSync(release, machine.osRelease ?? UBUNTU);
  const result = spawnSync("bash", [script], {
    env: { PATH: `${bin}:/usr/bin:/bin`, FM_OS_RELEASE: release, HOME: dir },
    encoding: "utf8",
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls };
}

test("#549 C2: on Ubuntu with passwordless sudo and no library, it installs ci.yml's package through sudo -n and exits 0", () => {
  const pkg = ciPackage();
  const result = run({ passwordless: true });
  assert.equal(result.status, 0, result.stderr);
  const installs = result.calls.filter((c) => /^apt-get install\b/.test(c));
  assert.deepEqual(installs, [`apt-get install -yq --no-install-recommends ${pkg}`]);
  assert.ok(result.calls.includes(`sudo -n apt-get install -yq --no-install-recommends ${pkg}`), "through sudo -n");
  assert.ok(result.calls.includes("sudo -n apt-get update -q"), "it updates the package lists first");
  assert.ok(result.calls.every((c) => !/^sudo /.test(c) || /^sudo -n /.test(c)), "sudo never prompts");
});

test("#549 C2: as root it installs without sudo", () => {
  const pkg = ciPackage();
  const result = run({ root: true });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.calls.includes(`apt-get install -yq --no-install-recommends ${pkg}`));
  assert.ok(!result.calls.some((c) => /^sudo /.test(c)), "no sudo as root");
});

test("#549 C2: with the library already there, or off Linux, it does nothing and says nothing", () => {
  for (const machine of [{ hasLibrary: true, passwordless: true }, { system: "Darwin", passwordless: true }]) {
    const result = run(machine);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout + result.stderr, "");
    assert.ok(!result.calls.some((c) => /^(apt-get|sudo) /.test(c)), "nothing installed");
  }
});

// The stop message: the missing package and the command that installs it, and apt-get never run.
function assertStopped(result: ReturnType<typeof run>, pkg: string) {
  assert.notEqual(result.status, 0, "it stops make pre-pr");
  assert.match(result.stderr, new RegExp(pkg.replace(/[.]/g, "\\.")), "it names the package");
  assert.ok(result.stderr.includes(`sudo apt-get install -y --no-install-recommends ${pkg}`), "it gives the command");
  assert.match(result.stderr, /libpipewire-0\.3-0\b[^\n]*before Ubuntu 24\.04|before Ubuntu 24\.04[^\n]*libpipewire-0\.3-0\b/);
}

test("#549 C3: without passwordless sudo it stops, naming the package and the command, and never runs apt-get", () => {
  const pkg = ciPackage();
  assert.equal(pkg, "libpipewire-0.3-0t64");
  const result = run({ passwordless: false });
  assertStopped(result, pkg);
  assert.ok(!result.calls.some((c) => /^apt-get /.test(c)), "apt-get never called");
  assert.ok(result.calls.every((c) => !/^sudo /.test(c) || c === "sudo -n true"), "only sudo -n true was tried");
});

test("#549 C3: off Debian and Ubuntu it stops the same way, without trying sudo or apt-get", () => {
  const pkg = ciPackage();
  const result = run({ osRelease: FEDORA, passwordless: true });
  assertStopped(result, pkg);
  assert.ok(!result.calls.some((c) => /^(apt-get|sudo) /.test(c)), "nothing tried");
});

test("#549 C3: when apt-get leaves the library missing it stops the same way", () => {
  const result = run({ passwordless: true, installWorks: false });
  assertStopped(result, ciPackage());
});

test("#549 C4: the script installs the very package ci.yml's unit job installs, and make pre-pr's deps runs it first", () => {
  const source = fs.readFileSync(script, "utf8");
  const written = source.match(/^PACKAGE="([^"]+)"/m)?.[1];
  assert.equal(written, ciPackage(), "scripts/audio-lib.sh's PACKAGE is ci.yml's package");
  const makefile = fs.readFileSync(path.join(root, "Makefile"), "utf8");
  assert.match(makefile, /\npre-pr-own: deps\b/, "pre-pr's own checks need deps");
  const recipe = makefile.match(/\ndeps:\s*\n((?:\t[^\n]*\n)+)/)?.[1] ?? "";
  const lines = recipe.split("\n").filter(Boolean);
  assert.match(lines[0] ?? "", /^\t(bash )?(\.\/)?scripts\/audio-lib\.sh\s*$/, "deps runs scripts/audio-lib.sh first");
  assert.doesNotMatch(lines[0], /^\t-|\|\|/, "its failure stops make");
});
