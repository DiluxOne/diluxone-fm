// The beach log (#332) past the scene: the controller forwards a valid line to the public feed in production, the
// feed's schema takes only the template lines, its enums are up to date with scene/activity.js, and the site keeps
// the last lines.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createPublicFeed, checkFeedMessage } from "../controller/public-feed.ts";
import { createState, BEACH_KEPT } from "../site/state.mjs";

const require = createRequire(import.meta.url);
const activity = require("../scene/activity.js");
const build = require("../scripts/build-beach-log.js");

const message = (data: unknown) => ({ v: 1, type: "beach", at: 1_790_000_000_000, seq: 1, data });

test("the feed takes a beach line of its kind's templates, and refuses free text, a name or an extra field", () => {
  assert.deepEqual(checkFeedMessage(message({ kind: "person", text: "Pasa alguien con el mate →" })), { ok: true });
  assert.deepEqual(checkFeedMessage(message({ kind: "fisherman", text: "Llega un pescador al muelle" })), { ok: true });
  for (const data of [
    { kind: "person", text: "Juan entra a la playa para saludarla" },
    { kind: "visit", text: "Ana está con Estelita" },
    { kind: "watchdog", text: "Llega un pescador al muelle" },
    { kind: "person", text: "Pasa alguien con el mate →", author: "Ana" },
    { kind: "person" },
  ]) {
    assert.equal(checkFeedMessage(message(data)).ok, false, JSON.stringify(data));
  }
});

test("the schema's beach enums are every line scene/activity.js can tell, in both copies", () => {
  for (const file of ["../schema/public-feed.schema.json", "../site/public-feed.schema.json"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(build.render(text), text, `${file} is out of date: run node scripts/build-beach-log.js`);
    const schema = JSON.parse(text);
    assert.deepEqual(schema.$defs.beachKind.enum, Object.keys(activity.BEACH_LINES));
    assert.deepEqual(new Set(schema.$defs.beachText.enum), new Set(Object.values(activity.BEACH_LINES).flat()));
  }
  assert.throws(() => build.render("{}"), /beachKind is missing/);
});

test("the feed sends a beach line as {kind, text} only", async () => {
  const sent: string[] = [];
  let timer: (() => void) | null = null;
  const clock = { now: () => 1_790_000_000_000, setTimeout: (fn: () => void) => ((timer = fn), 1), clearTimeout: () => {} };
  const feed = createPublicFeed({ url: "https://radio.example/ingest", token: "t".repeat(40), clock, log: () => {}, fetch: async (_url, init) => (sent.push(init.body), { status: 202 }) });
  feed.beach({ kind: "dog", text: "Pasa un perro suelto (labrador) →", name: "Firulais" } as any);
  feed.beach({ kind: "dog", text: "Firulais pasa" });
  timer!();
  await new Promise((r) => setImmediate(r));
  feed.close();
  const messages = sent.flatMap((b) => JSON.parse(b).messages);
  assert.deepEqual(messages.map((m: any) => m.data), [{ kind: "dog", text: "Pasa un perro suelto (labrador) →" }]);
  assert.equal(feed.counters().dropped.invalid, 1);
});

test("the site keeps the last beach lines, oldest first, across a restart", () => {
  const state = createState({ now: () => 0 });
  for (let i = 1; i <= BEACH_KEPT + 5; i++) state.apply({ v: 1, type: "beach", at: i, seq: i, data: { kind: "bark", text: "Estelita ladró" } });
  const beach = state.shown().beach;
  assert.equal(beach.length, BEACH_KEPT);
  assert.deepEqual(beach[0], { at: 6, kind: "bark", text: "Estelita ladró" });
  assert.equal(beach.at(-1).at, BEACH_KEPT + 5);
});

test("the site's saved beach lines come back after a restart, within the bound; a saved state without them starts empty", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "beach-"));
  try {
    const file = path.join(dir, "state.json");
    const a = createState({ now: () => 0, file });
    a.apply({ v: 1, type: "beach", at: 5, seq: 1, data: { kind: "fisherman", text: "Llega un pescador al muelle" } });
    a.save();
    const b = createState({ now: () => 0, file });
    b.load();
    assert.deepEqual(b.shown().beach, [{ at: 5, kind: "fisherman", text: "Llega un pescador al muelle" }]);
    const older = path.join(dir, "older.json");
    require("node:fs").writeFileSync(older, JSON.stringify({ lastSeq: 3 }));
    const c = createState({ now: () => 0, file: older });
    c.load();
    assert.deepEqual(c.shown().beach, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C3: the site's grouping is the scene's, byte for byte, and the site serves it", async () => {
  const scene = readFileSync(new URL("../scene/group-log.js", import.meta.url), "utf8");
  assert.equal(readFileSync(new URL("../site/public/group-log.js", import.meta.url), "utf8"), scene);
  const { createSite } = await import("../site/server.mjs");
  const server = createSite({ log: () => {} });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}/group-log.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") || "", /javascript/);
    assert.equal(await res.text(), scene);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("C3: the control center's Actividad feed groups the lines as the beach log does, and keeps the raw lines", async () => {
  const { WebSocket } = await import("ws");
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startController } = await import("../controller/controller.ts");
  const { startControlServer } = await import("../controller/control-server.ts");
  const { UsageLog } = await import("../controller/usage.ts");
  const { freePorts } = await import("./helpers/free-ports.mjs");
  const [wsPort] = await freePorts(1);
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort, weather: false, log: () => {}, mode: "development" });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort, controller, usage: new UsageLog({}), env: {} } as any);
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const events: string[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${wsPort}`);
  try {
    await new Promise((r) => ws.on("open", r));
    // Listen to the page's live events first, then the scene's three lines.
    const res = await fetch(`http://127.0.0.1:${port}/api/events`);
    const reader = res.body!.getReader();
    const read = async () => events.push(new TextDecoder().decode((await reader.read()).value));
    await read();
    for (const text of ["Llega un pescador al muelle", "Pasa alguien caminando →", "← Pasa alguien corriendo"]) {
      ws.send(JSON.stringify({ type: "activity", kind: text.includes("pescador") ? "fisherman" : "person", text }));
    }
    // A dev visit's steps are distinct lines with the visitor's name: both survive, never "Varios del chat…".
    for (const text of ["Rogelio entra a la playa para jugar con ella", "Rogelio espera a Estelita"]) ws.send(JSON.stringify({ type: "activity", kind: "visit", text }));
    while (events.join("").split("event: activity").length < 6) await read();
    const live = events.join("").split("event: activity\ndata: ").slice(1).map((chunk) => JSON.parse(chunk.split("\n")[0]));
    assert.deepEqual(live.map((a) => [a.text, a.extends, a.line]), [
      ["Llega un pescador al muelle", false, "Llega un pescador al muelle"],
      ["Pasa alguien caminando →", false, "Pasa alguien caminando →"],
      ["Pasaron varias personas ×2", true, "← Pasa alguien corriendo"],
      ["Rogelio entra a la playa para jugar con ella", false, "Rogelio entra a la playa para jugar con ella"],
      ["Rogelio espera a Estelita", false, "Rogelio espera a Estelita"],
    ]);
    await reader.cancel();
    const hello = await fetch(`http://127.0.0.1:${port}/api/events`);
    const helloReader = hello.body!.getReader();
    const first = new TextDecoder().decode((await helloReader.read()).value);
    await helloReader.cancel();
    const data = JSON.parse(first.split("data: ")[1].split("\n")[0]);
    assert.deepEqual(data.activity.map((a: any) => a.text), ["Llega un pescador al muelle", "Pasa alguien caminando →", "← Pasa alguien corriendo", "Rogelio entra a la playa para jugar con ella", "Rogelio espera a Estelita"]);
    assert.deepEqual(data.activityGroups.map((a: any) => [a.text, a.count]), [["Llega un pescador al muelle", 1], ["Pasaron varias personas ×2", 2], ["Rogelio entra a la playa para jugar con ella", 1], ["Rogelio espera a Estelita", 1]]);
  } finally {
    ws.terminate();
    control.close();
    controller.close();
  }
});

test("AGENTS.md keeps the beach log's permanent rules: the scene rule and the feed's beach lines in Security", () => {
  const agents = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
  const scene = agents.slice(agents.indexOf("## Scene rules"), agents.indexOf("## Chat rules"));
  const security = agents.slice(agents.indexOf("## Security"));
  assert.match(scene, /^- The beach log \(#332\) .*`beachLine` in `scene\/activity\.js`.*"Alguien del chat saludó a Estelita".*`validateSceneReport`.*`scene\/group-log\.js`.*`visit` as exact.*$/m);
  assert.match(security, /^- The public feed .*the beach log's lines \(#332\).*`scripts\/build-beach-log\.js`.*$/m);
});
