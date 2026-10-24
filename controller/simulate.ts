// npm run simulate: the scene, the real round controller with the real brain, and a page that looks like
// a YouTube live page where you type in the chat as anyone. Everything listens on 127.0.0.1 only.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createBrain, type Brain } from "./brain.ts";
import { SimulatedChat, type ChatMessage } from "./chat.ts";
import { startController } from "./controller.ts";
import type { RoundReport } from "./round.ts";

const HOST = "127.0.0.1";
const ROOT = path.join(import.meta.dirname, "..");
const env = process.env;
const scenePort = Number(env.FM_SCENE_PORT || 8180);
const wsPort = Number(env.FM_WS_PORT || 8181);
const simPort = Number(env.FM_SIM_PORT || 8182);
const roundSeconds = Number(env.ROUND_SECONDS || 30);
const maxPerHour = Number(env.ROUNDS_MAX_PER_HOUR || 20);
const HISTORY = 150;

// The scene, served exactly as on the VM.
const scene = spawn(process.execPath, [path.join(ROOT, "scripts/serve-scene.js")], {
  env: { ...env, FM_SCENE_PORT: String(scenePort) },
  stdio: "inherit",
});

// The real brain, with a switch to make it fail on purpose and watch the autopilot take over.
const realBrain = createBrain({ promptFile: path.join(ROOT, "prompts/round.md"), schemaFile: path.join(ROOT, "schema/round.schema.json") });
let brainBroken = false;
const brain: Brain = async (input) => (brainBroken ? { ok: false, error: "simulated failure", usageLimit: false, durationMs: 0 } : realBrain(input));

const chat = new SimulatedChat();
const controller = await startController({ chat, sink: chat, brain, wsPort, roundSeconds, maxPerHour });

// What the page shows: chat lines, round reports and the countdown, kept for pages that open later.
type ChatLine = ChatMessage & { bot?: boolean };
const history: ChatLine[] = [];
let lastReport: RoundReport | null = null;
const clients = new Set<http.ServerResponse>();

function push(event: string, data: unknown) {
  const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(text);
}
function remember(line: ChatLine) {
  history.push(line);
  if (history.length > HISTORY) history.shift();
  push("chat", line);
}
chat.on("message", (m: ChatMessage) => remember(m));
chat.on("reply", (m: ChatMessage) => remember({ ...m, bot: true }));
controller.on("report", (report: RoundReport) => {
  lastReport = report;
  push("report", report);
});
controller.on("next", (at: number) => push("next", { at }));
controller.on("running", () => push("running", {}));

const STATIC: Record<string, string> = {
  "/": "simulator/index.html",
  "/simulator.js": "simulator/simulator.js",
  "/simulator.css": "simulator/simulator.css",
};
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > 10_000) req.destroy();
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}");
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}`);
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));

  if (req.method === "GET" && STATIC[url.pathname]) {
    const file = path.join(ROOT, STATIC[url.pathname]);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": "no-cache" });
    res.end(fs.readFileSync(file));
  } else if (req.method === "GET" && url.pathname === "/api/config") {
    json(200, { scenePort, wsPort, roundSeconds, maxPerHour });
  } else if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    clients.add(res);
    req.on("close", () => clients.delete(res));
    res.write(`event: hello\ndata: ${JSON.stringify({ history, report: lastReport, next: controller.nextAt(), brainBroken })}\n\n`);
  } else if (req.method === "POST" && url.pathname === "/api/messages") {
    const body = await readBody(req);
    const author = typeof body.author === "string" ? body.author.trim().slice(0, 60) : "";
    const text = typeof body.text === "string" ? body.text.slice(0, 500) : "";
    if (!author || !text.trim()) return json(400, { error: "author and text are required" });
    json(200, chat.post(author.startsWith("@") ? author : `@${author}`, text));
  } else if (req.method === "POST" && url.pathname === "/api/round-now") {
    controller.runNow();
    json(200, { ok: true });
  } else if (req.method === "POST" && url.pathname === "/api/brain") {
    const body = await readBody(req);
    brainBroken = body.broken === true;
    push("brain", { brainBroken });
    json(200, { brainBroken });
  } else {
    res.writeHead(404).end();
  }
});

server.listen(simPort, HOST, () => {
  console.log(`simulator on http://${HOST}:${simPort} · scene :${scenePort} · ws :${wsPort} · rounds every ${roundSeconds} s`);
});

function shutdown() {
  controller.close();
  server.close();
  scene.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
