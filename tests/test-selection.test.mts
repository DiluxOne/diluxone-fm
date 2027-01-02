// #568: a change runs the tests of what it touches and the smoke set (scripts/test-select.mjs over test-map.json),
// every suite when a path is not in the map, and the same choice in make pre-pr, the pull request and the merge queue.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { selectTests, describeSelection } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));
const chosen = (sel: { unit: string[]; e2e: string[] }) => [...sel.unit, ...sel.e2e];

test("C1: a change to the bottom band's text size runs the band's, the type scale's and the smoke tests, not the control center's, the composer's or the site's", () => {
  const sel = selectTests(["scene/styles.css", "scene/type-scale.js"], map);
  assert.equal(sel.all, false, "every path is mapped");
  const tests = chosen(sel);
  for (const t of ["tests/type-scale.test.js", "tests/strip-layout.test.js", "e2e/strip.spec.ts", "e2e/band-fit.spec.ts"]) {
    assert.ok(tests.includes(t), `the band's and the type scale's ${t}`);
  }
  for (const t of [...map.smoke.unit, ...map.smoke.e2e]) assert.ok(tests.includes(t), `the smoke set's ${t}`);
  assert.ok(map.smoke.unit.length > 0 && map.smoke.e2e.length > 0, "the smoke set has unit tests and E2E specs");
  const foreign = tests.filter(
    (t) =>
      !map.smoke.e2e.includes(t) &&
      (/^tests\/(simulator-|admin-|lab-|library-)/.test(t) ||
        /^e2e\/(admin-|lab-|tables|table-|phone-|ux|listening|library|development)/.test(t) ||
        /composer/.test(t) ||
        /^(tests|e2e)\/site-/.test(t) ||
        t === "tests/site.test.mts"),
  );
  assert.deepEqual(foreign, [], "no test of the control center, the composer or the site");
  assert.deepEqual(sel.why["tests/type-scale.test.js"], ["scene/styles.css", "scene/type-scale.js"], "the log says which paths chose it");
  const log = describeSelection(sel).join("\n");
  assert.match(log, /tests\/strip-layout\.test\.js ← scene\/styles\.css/);
  assert.match(log, /e2e\/production\.spec\.ts ← smoke/);
});

test("C2: a path the map does not have runs every suite, and the log names that path", () => {
  const sel = selectTests(["scene/styles.css", "infra/not-in-the-map.conf"], map);
  assert.equal(sel.all, true, "every suite runs");
  assert.deepEqual(sel.unmapped, [{ path: "infra/not-in-the-map.conf", reason: "not in the map" }]);
  const log = describeSelection(sel);
  assert.deepEqual(log, ["unmapped: infra/not-in-the-map.conf → every suite (not in the map)"]);
  // A path that decides what runs runs everything too, whatever the map says about it.
  for (const p of ["test-map.json", "scripts/test-select.mjs", "scripts/unit-tests.mjs", "package.json", ".github/workflows/ci.yml", "Makefile", "playwright.config.ts"]) {
    const decided = selectTests([p], map);
    assert.equal(decided.all, true, `${p} runs every suite`);
    assert.match(describeSelection(decided)[0], new RegExp(`^unmapped: ${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} → every suite`));
  }
  // A path that cannot be read, or a broken map, is never a selection.
  assert.throws(() => selectTests(["scene/a\nb.js"], map), /cannot be read/);
  assert.throws(() => selectTests(["scene/styles.css"], { entries: "x" }), /invalid test map/);
});

test("C2: a deleted test the map still names runs every suite, and one it does not name runs the smoke set", () => {
  const gone = { exists: () => false };
  const named = selectTests(["tests/type-scale.test.js"], map, gone);
  assert.equal(named.all, true, "the map's own test then says the map is behind");
  assert.deepEqual(named.unmapped, [{ path: "tests/type-scale.test.js", reason: "a deleted test the map still names" }]);
  const unnamed = selectTests(["tests/never-mapped.test.js"], map, gone);
  assert.deepEqual([unnamed.all, unnamed.unit, unnamed.e2e], [false, [...map.smoke.unit].sort(), [...map.smoke.e2e].sort()]);
});

// C4: a throwaway repository where main moved after the branch: make pre-pr (the branch, merge base with origin/main,
// with its working tree), the pull request (GitHub's merge commit, merge base with the event's base sha) and the merge
// queue (the group's commit, its base sha) see the same change and choose the same tests.
import { execFileSync } from "node:child_process";
import os from "node:os";
import { main as selectMain } from "../scripts/test-select.mjs";

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-select-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  const write = (f: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  };
  return { dir, git, write };
}

test("C4: make pre-pr, the pull request and the merge queue choose the same tests for the same change", async () => {
  const { dir, git, write } = repo();
  try {
    write("scene/styles.css", "a {}\n");
    write("scene/type-scale.js", "x\n");
    write("controller/round.ts", "1\n");
    git("add", "-A");
    git("commit", "-q", "-m", "a");
    git("checkout", "-q", "-b", "change");
    write("scene/styles.css", "a { font-size: 18px; }\n");
    write("scene/type-scale.js", "y\n");
    git("commit", "-qam", "the band's text size");
    const branch = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    write("controller/round.ts", "2\n");
    git("commit", "-qam", "main moves on");
    const mainTip = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/main", mainTip);
    // GitHub's merge commit (the pull request's checkout) and the merge group's commit: main's tip plus the change.
    git("checkout", "-q", "--detach", mainTip);
    git("merge", "-q", "--no-ff", "-m", "merge", branch);
    const merged = git("rev-parse", "HEAD");
    const mapFile = path.join(ROOT, "test-map.json");
    const quiet = () => {};
    const pick = (s: { all: boolean; unit: string[]; e2e: string[]; paths: string[] }) => ({ all: s.all, unit: s.unit, e2e: s.e2e, paths: s.paths });

    git("checkout", "-q", "change");
    const prePr = await selectMain(["--merge-base", "origin/main", "--worktree", "--map", mapFile], { cwd: dir, log: quiet });
    git("checkout", "-q", "--detach", merged);
    const pullRequest = await selectMain(["--merge-base", mainTip, "--map", mapFile], { cwd: dir, log: quiet });
    const queue = await selectMain(["--base", mainTip, "--map", mapFile], { cwd: dir, log: quiet });

    assert.deepEqual(pick(prePr).paths, ["scene/styles.css", "scene/type-scale.js"], "main's own change is not the branch's");
    assert.deepEqual(pick(pullRequest), pick(prePr));
    assert.deepEqual(pick(queue), pick(prePr));
    const alone = selectTests(["scene/styles.css", "scene/type-scale.js"], map);
    assert.deepEqual([prePr.all, prePr.unit, prePr.e2e], [alone.all, alone.unit, alone.e2e], "the same as the selector alone");

    // make pre-pr also sees what is not committed yet.
    git("checkout", "-q", "change");
    write("docs/new.md", "x\n");
    write("controller/round.ts", "3\n");
    const dirty = await selectMain(["--merge-base", "origin/main", "--worktree", "--map", mapFile], { cwd: dir, log: quiet });
    assert.deepEqual(dirty.paths, ["controller/round.ts", "docs/new.md", "scene/styles.css", "scene/type-scale.js"]);
    // A base that cannot be read is an error, never a selection.
    await assert.rejects(selectMain(["--base", "0123456789abcdef0123456789abcdef01234567", "--map", mapFile], { cwd: dir, log: quiet }), /cannot be read/);
    await assert.rejects(selectMain(["--map", mapFile], { cwd: dir, log: quiet }), /no base/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("C4: make pre-pr, the pull request and the merge queue call the selector with those bases", () => {
  const makefile = fs.readFileSync(path.join(ROOT, "Makefile"), "utf8");
  assert.match(makefile, /\n\tnode scripts\/test-select\.mjs --merge-base origin\/main --worktree --out \$\(SELECTION\)\n/);
  assert.match(makefile, /node scripts\/run-selected\.mjs --suite unit \$\(SELECTION\)/);
  assert.match(makefile, /node scripts\/run-selected\.mjs --suite e2e \$\(SELECTION\)/);
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /pull_request\) node scripts\/test-select\.mjs --merge-base "\$PR_BASE" --out \.test-selection\/selection\.json ;;/);
  assert.match(ci, /merge_group\) node scripts\/test-select\.mjs --base "\$QUEUE_BASE" --out \.test-selection\/selection\.json ;;/);
  assert.match(ci, /PR_BASE: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(ci, /QUEUE_BASE: \$\{\{ github\.event\.merge_group\.base_sha \}\}/);
  assert.match(ci, /run: node scripts\/run-selected\.mjs --suite unit \.test-selection\/selection\.json/);
  assert.match(ci, /run: node scripts\/run-selected\.mjs --suite e2e \.test-selection\/selection\.json/);
});
