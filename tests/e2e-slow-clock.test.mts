// When the music's end-to-end spec skips itself (#462): its limits are wall-clock, so on a machine whose audio clock
// lags real time they would measure the machine, not the radio. Checked here on the reports alone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import config from "../playwright.config.ts";

const load = async () => (await import("../e2e/helpers/slow-clock.mts").catch(() => null)) as typeof import("../e2e/helpers/slow-clock.mts") | null;

test("#462: the music spec measures once a report says the page's clock keeps up", async () => {
  const slow = await load();
  assert.ok(slow, "e2e/helpers/slow-clock.mts exists");
  assert.equal(slow.keepsUp([{ clockRatio: 0.7 }, { clockRatio: 0.9 }]), true, "0.9 is keeping up");
  assert.equal(slow.keepsUp([{ clockRatio: 1 }, { clockRatio: 0.89 }]), false, "only the latest reading counts");
  assert.equal(slow.keepsUp([{ clockRatio: 1 }, {}]), true, "a report with no ratio says nothing");
  assert.equal(slow.keepsUp([]), false);
});

test("#462: it skips itself, with its reason, only when every reading stayed under 0.9", async () => {
  const slow = await load();
  assert.ok(slow, "e2e/helpers/slow-clock.mts exists");
  assert.match(slow.slowClockReason([{ clockRatio: 0.52 }, {}, { clockRatio: 0.71 }]) ?? "", /0\.71.*under 0\.9/);
  assert.equal(slow.slowClockReason([{ clockRatio: 0.52 }, { clockRatio: 0.95 }, { clockRatio: 0.8 }]), null, "it kept up once");
  // No ratio at all is a context that never ran: a failure of the radio the spec must show, never a slow machine.
  assert.equal(slow.slowClockReason([{ running: false }, {}]), null);
  assert.equal(slow.slowClockReason([]), null);
});

// CI runs the suite in parts (--shard, #644). A project that depends on another makes Playwright run the other one
// whole in the part that holds it and nothing in the rest, so the music project comes last and depends on nothing.
test("#462: the music spec is the last project, and no project depends on another", () => {
  const projects = config.projects ?? [];
  assert.deepEqual(projects.map((p) => p.name), ["suite", "music"]);
  for (const p of projects) assert.equal(p.dependencies, undefined, `${p.name} depends on nothing`);
  const [suite, music] = projects.map((p) => (p.testIgnore ?? p.testMatch) as RegExp);
  for (const file of fs.readdirSync(new URL("../e2e", import.meta.url)).filter((f) => f.endsWith(".spec.ts"))) {
    assert.equal(music.test(`e2e/${file}`), file === "music.spec.ts", `music: ${file}`);
    assert.equal(suite.test(`e2e/${file}`), file === "music.spec.ts", `left out of suite: ${file}`);
  }
});

// The "Test first" check reads a spec's report and takes a skipped case as a test that did not run, so the spec never
// passes there while it carries one: the ten-minute run is not declared at all unless it is asked for.
test("#462: the ten-minute run is part of the music spec only with FM_E2E_LONG=1", () => {
  const listed = (long: string | undefined) => {
    const env: NodeJS.ProcessEnv = { ...process.env, FM_E2E_LONG: long };
    if (long === undefined) delete env.FM_E2E_LONG;
    // Playwright's own process: none of the coverage or the test runner's variables.
    for (const name of ["NODE_V8_COVERAGE", "NODE_TEST_CONTEXT"]) delete env[name];
    const root = fileURLToPath(new URL("..", import.meta.url));
    const run = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "e2e/music.spec.ts", "--list", "--reporter=list"], { cwd: root, env, encoding: "utf8", timeout: 50_000 });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    return [...run.stdout.matchAll(/ › (C\d): /g)].map((m) => m[1]);
  };
  assert.deepEqual(listed(undefined), ["C1", "C2", "C3", "C4"]);
  assert.deepEqual(listed("1"), ["C1", "C2", "C3", "C4", "C5"]);
});
