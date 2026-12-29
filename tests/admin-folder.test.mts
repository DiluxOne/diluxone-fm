// The control center's page lives in admin/ (#592), the name of what it is: Administración and Laboratorio. The
// old folder is gone, and no file of the repository names its path. The needle is built by concatenation so this file never
// matches itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { startControlServer } from "../controller/control-server.ts";
import { UsageLog } from "../controller/usage.ts";

const ROOT = path.join(import.meta.dirname, "..");
const OLD = "simul" + "ator/";
// The old folder as a bare quoted segment, as path.join and folder lists write it ("..", "<old>", "index.html").
const OLD_SEGMENT = new RegExp(`["'\`]${"simul" + "ator"}["'\`]`);

// The repository's own files: every file at the top and under each folder of code, config, tests, E2E, docs and
// infra, walked on disk (the test-first sandbox has no .git), leaving out what is installed or generated.
const SKIP = new Set(["node_modules", ".git", "build", "coverage", "data", "test-results", "playwright-report", "vendor"]);
function repoFiles(): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name) && !entry.name.startsWith(".dx")) walk(child);
      } else if (entry.isFile()) out.push(child);
    }
  };
  walk("");
  return out;
}

test("C1: the page is in admin/, the old folder is gone and no file of the repository names its path", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "admin", "index.html")), "admin/index.html exists");
  assert.ok(!fs.existsSync(path.join(ROOT, OLD)), `${OLD} does not exist`);
  const source = fs.readFileSync(path.join(ROOT, "controller/control-server.ts"), "utf8");
  assert.match(source, /const PAGE_DIR = "admin";/, "the control server serves the page from admin/");

  const files = repoFiles();
  const offenders: string[] = [];
  for (const file of files) {
    if (file.startsWith(OLD)) offenders.push(file);
    const full = path.join(ROOT, file);
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // binary
    const text = buf.toString("utf8");
    text.split("\n").forEach((line, i) => {
      if (line.includes(OLD) || OLD_SEGMENT.test(line)) offenders.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, [], `the path ${OLD} is still named`);
});

const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

for (const mode of ["production", "development"] as const) {
  test(`C2: in ${mode}, / and every page script and style answer from admin/ with their own bytes and type`, async (t) => {
    const chat = new SimulatedChat();
    const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode });
    // Production through the emergency door, as an SSH tunnel; development answers to its own Host.
    const guard = mode === "production" ? createAdminGuard({ mode, localUntil: Date.now() + 3_600_000 }) : createAdminGuard({ mode });
    const server = startControlServer({ mode, port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), chatInfo: { source: "youtube", connected: false }, guard });
    t.after(() => (server.close(), controller.close()));
    await new Promise((r) => server.server.once("listening", r));
    const port = (server.server.address() as { port: number }).port;
    const get = (route: string) =>
      new Promise<{ status: number; type: string; body: Buffer }>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port, path: route }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (d) => chunks.push(d));
            res.on("end", () => resolve({ status: res.statusCode || 0, type: String(res.headers["content-type"]), body: Buffer.concat(chunks) }));
          })
          .on("error", reject);
      });

    const index = await get("/");
    assert.equal(index.status, 200);
    assert.equal(index.type, TYPES[".html"]);
    assert.deepEqual(index.body, fs.readFileSync(path.join(ROOT, "admin", "index.html")));

    const assets = fs.readdirSync(path.join(ROOT, "admin")).filter((f) => /^[a-z][a-z0-9-]*\.(js|css)$/.test(f));
    assert.ok(assets.includes("app.js") && assets.includes("styles.css"));
    for (const file of assets) {
      const res = await get(`/${file}`);
      assert.equal(res.status, 200, file);
      assert.equal(res.type, TYPES[path.extname(file)], file);
      assert.deepEqual(res.body, fs.readFileSync(path.join(ROOT, "admin", file)), file);
    }
    // The folder itself is never a route.
    assert.equal((await get("/admin/app.js")).status, 404);
  });
}

test("C3: the coverage run counts admin/ as it counted the old folder, against the same target", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "coverage.config.json"), "utf8"));
  assert.ok(config.include.includes("admin/**/*.js"), "the unit and E2E coverage include admin/**/*.js");
  assert.ok(!config.include.some((g: string) => g.includes(OLD)), "the old folder is no longer included");
  assert.ok(!config.exclude.some((g: string) => g.startsWith("admin/")), "no admin/ file is left out");
  assert.deepEqual(config.target, { lines: 90, branches: 87 }, "the target is unchanged");
  assert.equal(config.enforce, true);
  // The E2E coverage turns a control-page script's URL into its file under admin/ (http://…/app.js → admin/app.js).
  const fixtures = fs.readFileSync(path.join(ROOT, "e2e", "fixtures.ts"), "utf8");
  assert.match(fixtures, /for \(const dir of \["admin", "scene"\]\)/);
  // Every script of the page is one the include reaches, and the two mapped folders share no file name.
  const scripts = fs.readdirSync(path.join(ROOT, "admin")).filter((f) => f.endsWith(".js"));
  assert.ok(scripts.length > 0);
  for (const f of scripts) assert.ok(!fs.existsSync(path.join(ROOT, "scene", f)), `${f} is in both admin/ and scene/`);
});
