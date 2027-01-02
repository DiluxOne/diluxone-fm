// Development pushes the public feed to a local site (#444): `npm run dev:site` (scripts/dev-site.mjs) runs the site
// on 127.0.0.1 with its own token in data/dev/site, and `npm run dev` (controller/simulate.ts) pushes to it through
// devFeedConfig (controller/dev-feed.ts) when FM_SITE_INGEST_URL is set, the same feed as production's.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { retryOnTakenPort } from "./helpers/free-ports.mjs";
import { startTestDatabaseServer } from "./helpers/pg-server.mts";

const ROOT = path.join(import.meta.dirname, "..");
const MIN = 60_000;
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeClock(start: number) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setImmediate(r));
    },
  };
}

// The change's own modules, looked up first so that their absence fails an assertion, not the import.
async function load(rel: string) {
  const file = path.join(ROOT, rel);
  assert.ok(existsSync(file), `${rel} exists`);
  return import(file);
}

function tempDir(t: test.TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "dev-site-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// C1's run, shared with C4: the dev site, the control center's controller pushing to it, a pass, and every log line.
async function pushOnePass(t: test.TestContext) {
  const { startDevSite } = await load("scripts/dev-site.mjs");
  const { devFeedConfig } = await load("controller/dev-feed.ts");
  const dir = tempDir(t);
  const siteLog: string[] = [];
  // Port 0: the site binds a port of its own and says which (#503).
  const site = await startDevSite({ dir, port: 0, log: (line: string) => siteLog.push(line) });
  t.after(() => site.close());
  const sitePort: number = site.port;
  const publicFeed = devFeedConfig({ FM_SITE_INGEST_URL: `http://127.0.0.1:${sitePort}/ingest` }, path.join(dir, "feed-token"));
  assert.ok(publicFeed, "the URL and the token file make a feed");
  assert.equal(publicFeed.token, site.token, "the token comes from the dev site's file");
  const clock = fakeClock(Date.now());
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, blocks: { blockMinutes: 30, passMinutes: 1, closeMinutes: 5 }, weather: false, log: () => {}, clock, publicFeed });
  t.after(() => controller.close());
  const reports: any[] = [];
  controller.on("report", (r) => r.kind === "pass" && reports.push(r));
  chat.post("@viewer", "pongan cumbia", "UCviewer");
  await clock.advance(MIN);
  assert.equal(reports.length, 1, "a pass ran");
  let state: any = null;
  for (let i = 0; i < 100; i++) {
    await clock.advance(2_000);
    await sleep(20);
    state = await (await fetch(`http://127.0.0.1:${sitePort}/api/state`)).json();
    if (state.passes.length) break;
  }
  return { state, reports, siteLog, token: site.token, sitePort };
}

test("npm run dev with the site's URL and token: a pass shows on the dev site's /api/state (C1)", async (t) => {
  const { state, reports } = await pushOnePass(t);
  assert.equal(state.passes.length, 1, "the site shows the pass");
  assert.equal(state.passes[0].pass.pass, reports[0].round, "the same pass");
  assert.ok(state.vote, "and the live vote");

  const source = readFileSync(path.join(ROOT, "controller/simulate.ts"), "utf8");
  assert.match(source, /import \{ devFeedConfig \} from "\.\/dev-feed\.ts"/);
  assert.match(source, /publicFeed = devFeedConfig\(env, /, "the control center builds the feed with devFeedConfig");
  assert.match(source, /startController\(\{ publicFeed,/, "and passes it to the controller");
});

test("npm run dev without the site's URL and token: no feed, nothing pushed, it starts as before (C2)", async (t) => {
  const { devFeedConfig } = await load("controller/dev-feed.ts");
  const dir = tempDir(t);
  const tokenFile = path.join(dir, "feed-token");
  assert.equal(devFeedConfig({}, tokenFile), null, "no URL and no token file");
  writeFileSync(tokenFile, "a".repeat(64) + "\n", { mode: 0o600 });
  assert.equal(devFeedConfig({}, tokenFile), null, "no URL, even with the dev site's token file");
  assert.equal(devFeedConfig({ FM_PUBLIC_FEED_TOKEN: "b".repeat(64) }, tokenFile), null, "a token alone is no feed");
  assert.throws(() => devFeedConfig({ FM_SITE_INGEST_URL: "ftp://127.0.0.1/ingest" }, tokenFile), /must be https/);
  assert.throws(() => devFeedConfig({ FM_SITE_INGEST_URL: "http://127.0.0.1/ingest", FM_PUBLIC_FEED_TOKEN: "short" }, tokenFile), /shorter than 32/);

  // A site listening, and the control center started with neither variable: it says the feed is off and sends nothing.
  const requests: string[] = [];
  const site = http.createServer((req, res) => (requests.push(req.url || ""), res.end()));
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => site.close(() => resolve())));
  const { FM_SITE_INGEST_URL: _u, FM_PUBLIC_FEED_TOKEN: _t, FM_MODE: _m, ...base } = process.env;
  const dbServer = await startTestDatabaseServer(); // the control center's records (#594)
  t.after(() => dbServer.close());
  mkdirSync(path.join(dir, "data")); // an FM_DATA_DIR that is named is never created, only checked (#504)
  // The control center needs its ports in its environment before it starts, so they are picked first: a port another
  // file took in between (EADDRINUSE, and it never started) starts it again on fresh ones, at most 3 times (#503).
  const started = await retryOnTakenPort(async ([scenePort, wsPort, simPort]: number[]) => {
    const sim = spawn(process.execPath, [path.join(ROOT, "controller/simulate.ts")], {
      env: { ...base, ...dbServer.env, FM_DATA_DIR: path.join(dir, "data"), FM_SCENE_PORT: String(scenePort), FM_WS_PORT: String(wsPort), FM_SIM_PORT: String(simPort) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const run = { sim, out: "", exited: new Promise((resolve) => sim.on("exit", resolve)) };
    sim.stdout.on("data", (d) => (run.out += d));
    sim.stderr.on("data", (d) => (run.out += d));
    t.after(() => sim.kill("SIGKILL"));
    for (let i = 0; i < 300 && !/control center \(development\) on/.test(run.out) && sim.exitCode === null; i++) await sleep(50);
    if (!/control center \(development\) on/.test(run.out) && /EADDRINUSE/.test(run.out)) {
      sim.kill("SIGKILL");
      await run.exited;
      throw Object.assign(new Error("a port was taken before the control center bound it"), { code: "EADDRINUSE" });
    }
    return run;
  }, 3, 3);
  const { sim, exited } = started;
  assert.match(started.out, /control center \(development\) on/, "it starts");
  await sleep(500);
  sim.kill("SIGTERM");
  await exited;
  assert.match(started.out, /public feed: off/);
  assert.doesNotMatch(started.out, /public feed: on/);
  assert.deepEqual(requests, [], "nothing reached the site");
});

test("npm run dev:site twice: the same token, mode 600, never tracked by git (C3)", async (t) => {
  const { ensureDevToken } = await load("scripts/dev-site.mjs");
  const dir = path.join(tempDir(t), "site");
  const first = ensureDevToken(dir);
  const second = ensureDevToken(dir);
  assert.equal(second, first, "the same token both times");
  assert.ok(first.length >= 32, "at least 32 characters");
  const file = path.join(dir, "feed-token");
  assert.equal(statSync(file).mode & 0o777, 0o600, "mode 600");
  assert.equal(statSync(dir).mode & 0o777, 0o700, "in a mode-700 dir");
  chmodSync(file, 0o644);
  assert.equal(ensureDevToken(dir), first, "a loosened file keeps its token");
  assert.equal(statSync(file).mode & 0o777, 0o600, "and gets mode 600 back");
  writeFileSync(file, "short\n");
  assert.throws(() => ensureDevToken(dir), /no valid token/, "an invalid file is refused");
  assert.equal(readFileSync(file, "utf8"), "short\n", "and never overwritten");

  // The repo's own .gitignore, checked in a fresh repository so it holds in a copy of the tree that is not a git checkout.
  const repo = tempDir(t);
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: repo }).status, 0, "git init");
  copyFileSync(path.join(ROOT, ".gitignore"), path.join(repo, ".gitignore"));
  assert.equal(spawnSync("git", ["check-ignore", "-q", "data/dev/site/feed-token"], { cwd: repo }).status, 0, "git ignores the token file");
  if (spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT }).status === 0)
    assert.equal(spawnSync("git", ["ls-files", "data/dev/site"], { cwd: ROOT, encoding: "utf8" }).stdout, "", "and tracks nothing there");
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["dev:site"], "node scripts/dev-site.mjs");
});

test("the control center pushing to the dev site: its log carries counts and reasons only, never the token or the payload (C4)", async (t) => {
  const { siteLog, token, sitePort, state } = await pushOnePass(t);
  assert.ok(state.passes.length, "the pass arrived");
  assert.ok(siteLog.some((l) => /^ingest: 202 /.test(l)), "the accepted pushes are logged");
  for (const line of siteLog) {
    assert.ok(!line.includes(token), "never the token");
    assert.ok(!/[{}]|seq|cumbia|viewer|UCviewer/.test(line), `never the payload: ${line}`);
    assert.match(line, new RegExp(`^(ingest: \\d{3} [a-z_-]+ \\(\\d+ of \\d+ pushes\\)|site \\(development\\) on http://127\\.0\\.0\\.1:${sitePort} · data .+)$`), line);
  }
  assert.equal(siteLog.filter((l) => l.startsWith("site (development)")).length, 1, "one start line");
});

// #557: site-landing's C4 hung in its `finally` on a loaded runner, because close() waited on node's server.close(),
// which waits for every connection a browser left open (a request half sent, a socket opened ahead and never used).
// The site's own server cuts them too since #683, so this guards the dev site's close() and passes without its call.
test("the dev site's close() ends at once while a browser still holds connections open", async (t) => {
  const { startDevSite } = await load("scripts/dev-site.mjs");
  const site = await startDevSite({ dir: tempDir(t), port: 0, log: () => {} });
  const net = await import("node:net");
  const open = (send: string) =>
    new Promise<import("node:net").Socket>((resolve) => {
      const s = net.connect(site.port, "127.0.0.1", () => {
        if (send) s.write(send);
        resolve(s);
      });
      s.on("error", () => {});
    });
  const sockets = [await open(""), await open("GET /api/state HTTP/1.1\r\nHost: 127.0.0.1\r\n")];
  t.after(() => sockets.forEach((s) => s.destroy()));
  await sleep(100);
  const closed = await Promise.race([site.close().then(() => "closed"), sleep(3_000).then(() => "still open")]);
  assert.equal(closed, "closed");
});
