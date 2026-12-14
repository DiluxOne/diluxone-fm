// Development pushes the public feed to a local site (#444): `npm run dev:site` (scripts/dev-site.mjs) runs the site
// on 127.0.0.1 with its own token in data/dev/site, and `npm run dev` (controller/simulate.ts) pushes to it through
// devFeedConfig (controller/dev-feed.ts) when FM_SITE_INGEST_URL is set, the same feed as production's.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { freePorts } from "./helpers/free-ports.mjs";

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

function tempDir(t: test.TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "dev-site-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// C1's run, shared with C4: the dev site, the simulator's controller pushing to it, a pass, and every log line.
async function pushOnePass(t: test.TestContext) {
  const { startDevSite } = await import("../scripts/dev-site.mjs");
  const { devFeedConfig } = await import("../controller/dev-feed.ts");
  const dir = tempDir(t);
  const [sitePort, wsPort] = await freePorts(2);
  const siteLog: string[] = [];
  const site = await startDevSite({ dir, port: sitePort, log: (line: string) => siteLog.push(line) });
  t.after(() => site.close());
  const publicFeed = devFeedConfig({ FM_SITE_INGEST_URL: `http://127.0.0.1:${sitePort}/ingest` }, path.join(dir, "feed-token"));
  assert.ok(publicFeed, "the URL and the token file make a feed");
  assert.equal(publicFeed.token, site.token, "the token comes from the dev site's file");
  const clock = fakeClock(Date.now());
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort, blocks: { blockMinutes: 30, passMinutes: 1, closeMinutes: 5 }, weather: false, log: () => {}, clock, publicFeed });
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
  assert.match(source, /publicFeed = devFeedConfig\(env, /, "the simulator builds the feed with devFeedConfig");
  assert.match(source, /startController\(\{ publicFeed,/, "and passes it to the controller");
});
