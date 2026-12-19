// #535: the organisation's Test first check runs this repository's tests on a fresh runner after the declaration's
// `test-first.setup` in .github/review-policy.yml. Since #496, node-web-audio-api loads PipeWire's client library
// (`libpipewire-0.3.so.0`), which ci.yml installs; without it in `setup` every render test fails there with
// ERR_DLOPEN_FAILED. Both files are read as text, as tests/ci-workflow.test.mts and tests/test-timeout.test.mts do.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

// The commands of `test-first.setup`: an inline list (`setup: [...]`) or the `- ` items under it.
function testFirstSetup(): string[] {
  const lines = read(".github/review-policy.yml").split("\n");
  const start = lines.findIndex((l, i) => /^ {2}setup:/.test(l) && lines.slice(0, i).reverse().find((p) => /^\S/.test(p))?.startsWith("test-first:"));
  assert.ok(start >= 0, "review-policy.yml has no test-first.setup");
  const inline = /^ {2}setup:\s*\[(.*)\]\s*$/.exec(lines[start]);
  if (inline) return inline[1].trim() ? inline[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")) : [];
  const commands: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {4}- (.+)$/.exec(line);
    if (!item) break;
    commands.push(item[1].trim().replace(/^["']|["']$/g, ""));
  }
  return commands;
}

type Install = { packages: string[]; yes: boolean };

// Every `apt-get install` in a shell command: its packages (the words that are not options) and whether it says yes.
function aptInstalls(command: string): Install[] {
  const installs: Install[] = [];
  for (const part of command.split(/&&|;|\|\|/)) {
    const m = /\bapt-get\s+((?:-\S+\s+)*)install\b(.*)$/.exec(part.trim());
    if (!m) continue;
    const words = `${m[1]} ${m[2]}`.trim().split(/\s+/).filter(Boolean);
    const options = words.filter((w) => w.startsWith("-"));
    installs.push({
      packages: words.filter((w) => !w.startsWith("-")),
      yes: options.some((o) => o === "--yes" || o === "--assume-yes" || /^-[a-z]*y[a-z]*$/.test(o)),
    });
  }
  return installs;
}

// The `run:` commands of ci.yml that install apt packages.
function ciInstalls(): Install[] {
  return read(".github/workflows/ci.yml")
    .split("\n")
    .map((l) => /^\s*(?:- )?run:\s*(.+)$/.exec(l)?.[1] ?? "")
    .flatMap(aptInstalls);
}

const setupInstalls = () => testFirstSetup().flatMap(aptInstalls);

test("C1: test-first.setup installs libpipewire-0.3-0t64 non-interactively, for node-web-audio-api", () => {
  const installs = setupInstalls().filter((i) => i.packages.includes("libpipewire-0.3-0t64"));
  assert.ok(installs.length > 0, `test-first.setup does not install libpipewire-0.3-0t64: ${JSON.stringify(testFirstSetup())}`);
  assert.ok(installs.every((i) => i.yes), "test-first.setup installs libpipewire-0.3-0t64 without -y");
});

test("C2: every apt package ci.yml installs, test-first.setup installs too, with -y", () => {
  const ci = ciInstalls().flatMap((i) => i.packages);
  assert.ok(ci.includes("libpipewire-0.3-0t64"), `ci.yml no longer installs libpipewire-0.3-0t64: ${JSON.stringify(ci)}`);
  const setup = setupInstalls();
  for (const pkg of ci) {
    const installs = setup.filter((i) => i.packages.includes(pkg));
    assert.ok(installs.length > 0, `ci.yml installs ${pkg} and test-first.setup does not: ${JSON.stringify(testFirstSetup())}`);
    assert.ok(installs.every((i) => i.yes), `test-first.setup installs ${pkg} without -y`);
  }
});
