import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

// The rule for `target` in a Makefile: its prerequisites and its recipe lines.
function rule(text: string, target: string): { prereqs: string[]; recipe: string[] } {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => new RegExp(`^${target}\\s*:(?!=)`).test(line));
  assert.ok(at >= 0, `no rule for ${target}`);
  const prereqs = lines[at].replace(/^[^:]*:/, "").trim().split(/\s+/).filter(Boolean);
  const recipe: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("\t")) break;
    recipe.push(line.slice(1));
  }
  return { prereqs, recipe };
}

test("dx.mk is the organisation's file, its pre-pr running the security gate", () => {
  assert.ok(existsSync(join(root, "dx.mk")), "dx.mk is missing");
  const dx = read("dx.mk");
  assert.match(dx, /^# Managed by DiluxOne\/\.github \(scripts\/sync-repos\.py pre-pr/);
  assert.match(dx, /security-gate\.py" run/);
  assert.deepEqual(rule(dx, "pre-pr").recipe, ['@bash -euo pipefail -c "$$DX_PRE_PR"']);
});

test("the Makefile includes dx.mk last, and its pre-pr only names pre-pr-own", () => {
  const make = read("Makefile");
  const lines = make.split("\n").filter((line) => line.trim() !== "");
  assert.equal(lines.at(-1), "include dx.mk");
  const prePr = rule(make, "pre-pr");
  assert.deepEqual(prePr.recipe, [], "pre-pr has a recipe of its own");
  assert.ok(prePr.prereqs.includes("pre-pr-own"));
  const own = rule(make, "pre-pr-own");
  assert.ok(own.prereqs.includes("deps"));
  assert.ok(own.recipe.includes("npm run coverage"));
});

test("make -n pre-pr runs pre-pr-own's commands, then the gate's, with one recipe", () => {
  const hasMake = spawnSync("make", ["--version"]).status === 0;
  if (!hasMake) return;
  const env = { ...process.env };
  delete env.DX_CENTRAL;
  const run = spawnSync("make", ["-n", "pre-pr"], { cwd: root, env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /overriding recipe|ignoring old recipe/);
  const out = run.stdout;
  const coverage = out.indexOf("npm run coverage");
  const gate = out.indexOf("DX_PRE_PR");
  assert.ok(coverage >= 0, "pre-pr-own's commands are missing");
  assert.ok(gate > coverage, "the gate does not come after pre-pr-own");
});
