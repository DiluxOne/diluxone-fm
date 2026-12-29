// The container image (#505, C1): what the build context would send (every file on disk, filtered by
// .dockerignore as Docker filters it) holds no data/, no .env*, no secrets.env and no key-shaped value, and the
// Dockerfile runs as a non-root user and gives no value to a key, token or secret. With FM_CONTAINER_SMOKE=1 (the CI
// `container` job, after `docker build -t diluxone-fm:test .`), the built image is inspected too.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const IMAGE = process.env.FM_CONTAINER_IMAGE || "diluxone-fm:test";
const SECRET_SHAPES: [string, RegExp][] = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{30,}/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["OAuth refresh token", /\b1\/\/0[A-Za-z0-9_-]{30,}/],
  ["Cloudflare tunnel token", /\beyJhIjoi[A-Za-z0-9_-]{40,}/],
];

type Rule = { pattern: string; negate: boolean; re?: RegExp };

// .dockerignore as Docker reads it: one pattern a line, `#` comments, `!` re-includes, the last match wins, and a
// pattern that matches a folder matches everything in it.
function dockerignoreRules(text: string): Rule[] {
  return text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((line) => {
    const negate = line.startsWith("!");
    const pattern = path.posix.normalize((negate ? line.slice(1) : line).trim()).replace(/^\/+|\/+$/g, "");
    return { pattern, negate };
  });
}

function toRegExp(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") (i++, (re += "(?:.*/)?"));
      else re += ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

function ignored(rules: Rule[], file: string): boolean {
  const prefixes = file.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  let out = false;
  for (const rule of rules) {
    rule.re ??= toRegExp(rule.pattern);
    if (prefixes.some((p) => rule.re!.test(p))) out = !rule.negate;
  }
  return out;
}

// Every file on disk Docker would send. .git and node_modules are not walked: the test above checks they are ignored.
function contextFiles(root: string, rules: Rule[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (rel !== ".git" && rel !== "node_modules") walk(rel);
      } else if (entry.isFile() && !ignored(rules, rel)) out.push(rel);
    }
  };
  walk("");
  return out;
}

// The file's text, after asserting it exists: at the base, before the image, the tests fail on that assertion.
function read(file: string) {
  assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} exists`);
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

test("the Dockerfile and its allow-list .dockerignore exist", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "Dockerfile")), "Dockerfile at the root");
  assert.ok(fs.existsSync(path.join(ROOT, ".dockerignore")), ".dockerignore at the root");
  const rules = dockerignoreRules(read(".dockerignore"));
  assert.deepEqual(rules[0], { pattern: "*", negate: false }, "the .dockerignore ignores everything first, then re-includes what the image needs");
});

test("the .dockerignore keeps data, env files, secrets and the repository's history out, wherever they are", () => {
  const rules = dockerignoreRules(read(".dockerignore"));
  for (const file of ["data/settings.json", "data/dev/library/library.json", ".env", ".env.local", "controller/.env.local", "scripts/.env", "infra/secrets.env", "scene/secrets.env", "controller/data/x.json", ".git/config", "node_modules/ws/index.js", "tests/infra.test.mts", "site/public/index.html", "docs/SPEC.md", "radio.env", "db.env", "tunnel.env"]) {
    assert.equal(ignored(rules, file), true, `${file} stays out of the build context`);
  }
  for (const file of ["package.json", "package-lock.json", "controller/control.ts", "scene/index.html", "schema/round.schema.json", "presets/genres/index.json", "prompts/round.md", "scripts/serve-scene.js", "simulator/index.html", "infra/stream.sh", "infra/lib/screen-size.sh", "infra/container/supervisor.ts"]) {
    assert.equal(ignored(rules, file), false, `${file} goes into the image`);
  }
});

test("the build context holds no data, env file, secrets file or key-shaped value", () => {
  const files = contextFiles(ROOT, dockerignoreRules(read(".dockerignore")));
  assert.ok(files.includes("controller/control.ts") && files.includes("infra/stream.sh"), "the context holds the radio's code");
  for (const file of files) {
    const parts = file.split("/");
    assert.ok(!parts.includes("data"), `${file}: nothing from a data/ folder`);
    assert.ok(!parts.some((p) => p.startsWith(".env")), `${file}: no .env file`);
    assert.ok(!parts.includes("secrets.env"), `${file}: no secrets.env`);
    assert.ok(!parts.includes(".git") && !parts.includes("node_modules"), `${file}: no history or host modules`);
    const full = path.join(ROOT, file);
    if (fs.statSync(full).size > 2_000_000) continue;
    const text = fs.readFileSync(full, "latin1");
    for (const [name, shape] of SECRET_SHAPES) assert.ok(!shape.test(text), `${file}: no ${name}`);
  }
});

test("the Dockerfile runs as a non-root user and sets no key, token or secret", () => {
  const lines = read("Dockerfile").replace(/\\\n/g, " ").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const users = lines.filter((l) => /^USER\s/i.test(l)).map((l) => l.split(/\s+/)[1]);
  assert.ok(users.length, "the Dockerfile sets a USER");
  const last = users.at(-1)!.split(":")[0];
  assert.ok(!["root", "0"].includes(last), `the last USER is not root (${last})`);
  for (const line of lines.filter((l) => /^(ENV|ARG)\s/i.test(l))) {
    const assignments = line.replace(/^(ENV|ARG)\s+/i, "").match(/[A-Za-z_][A-Za-z0-9_]*(=("[^"]*"|\S*))?/g) || [];
    for (const assignment of assignments) {
      const [name, value] = assignment.split("=");
      if (/KEY|TOKEN|SECRET|PASSWORD/i.test(name)) assert.ok(value === undefined || value === "" || value === '""', `${name} gets no value in the image`);
    }
  }
  assert.ok(!/^(COPY|ADD)\s.*(\.env|secrets\.env|\bdata\/)/im.test(read("Dockerfile")), "nothing copies an env file, secrets or data");
});

// Registered only with FM_CONTAINER_SMOKE=1 (the CI `container` job): without the image there is nothing to inspect.
if (process.env.FM_CONTAINER_SMOKE === "1") test("the built image runs as a non-root user and holds no data, env file or secrets", () => {
  const inspect = spawnSync("docker", ["image", "inspect", IMAGE, "--format", "{{.Config.User}}"], { encoding: "utf8" });
  assert.equal(inspect.status, 0, inspect.stderr);
  const user = inspect.stdout.trim().split(":")[0];
  assert.ok(user && !["root", "0"].includes(user), `the image's user is not root (${user || "unset"})`);
  const find = spawnSync("docker", ["run", "--rm", "--entrypoint", "sh", IMAGE, "-c", "find /opt/diluxone /home /data /run/diluxone \\( -name data -o -name '.env*' -o -name secrets.env \\) -not -path '*/node_modules/*' -print 2>/dev/null; id -u"], { encoding: "utf8" });
  assert.equal(find.status, 0, find.stderr);
  const out = find.stdout.trim().split("\n");
  assert.notEqual(out.at(-1), "0", "the processes run with a uid other than 0");
  assert.deepEqual(out.slice(0, -1).filter((p) => p !== "/data"), [], "no data folder, env file or secrets.env in the image");
});
