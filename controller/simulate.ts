// npm run simulate (or npm run dev): the dev center. The scene, the real round controller with the real brain,
// and a page that looks like a YouTube live page: the chat is only what YouTube would show, and below the video
// there are controls to emulate an audience and drive the scene. Everything listens on 127.0.0.1 only.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import catalog from "../scene/catalog.js";
import dev from "../scene/dev.js";
import { createBrain, type Brain } from "./brain.ts";
import { SimulatedChat, type ChatMessage } from "./chat.ts";
import { createComposer, type Composition } from "./composer.ts";
import { MUSIC_DEFAULTS, MUSIC_RANGES, validateMusicSettings, type MusicSettings } from "./music-settings.ts";
import { MAX_PER_HOUR_RANGE, ROUND_SECONDS_RANGE, startController } from "./controller.ts";
import { CrowdEmulator } from "./crowd.ts";
import type { RoundReport } from "./round.ts";
import { WEATHER_DESCRIPTIONS } from "./weather.ts";

const HOST = "127.0.0.1";
const ROOT = path.join(import.meta.dirname, "..");
const env = process.env;
const scenePort = Number(env.FM_SCENE_PORT || 8180);
const wsPort = Number(env.FM_WS_PORT || 8181);
const simPort = Number(env.FM_SIM_PORT || 8182);
const roundSeconds = Number(env.ROUND_SECONDS || 30);
const maxPerHour = Number(env.ROUNDS_MAX_PER_HOUR || 20);
const HISTORY = 300;
const REPORTS = 30;

// The scene, served exactly as on the VM.
const scene = spawn(process.execPath, [path.join(ROOT, "scripts/serve-scene.js")], {
  env: { ...env, FM_SCENE_PORT: String(scenePort) },
  stdio: "inherit",
});

// The real brain, with a switch to make it fail on purpose and watch the autopilot take over.
const realBrain = createBrain({ promptFile: path.join(ROOT, "prompts/round.md"), schemaFile: path.join(ROOT, "schema/round.schema.json") });
let brainDown = false;
const brain: Brain = async (input) => (brainDown ? { ok: false, error: "simulated failure", usageLimit: false, durationMs: 0 } : realBrain(input));

// The composer: Claude writes a track sheet per track (prompts/track.md), with the creative controls below.
let musicSettings: MusicSettings = { ...MUSIC_DEFAULTS };
const composerBrains = new Map<string, Brain>();
const composer = createComposer({
  settings: () => musicSettings,
  brain: (input, s) => {
    const key = `${s.model}:${s.composerTimeoutSeconds}`;
    if (!composerBrains.has(key)) {
      composerBrains.set(key, createBrain({ promptFile: path.join(ROOT, "prompts/track.md"), schemaFile: path.join(ROOT, "schema/track.schema.json"), model: s.model, timeoutMs: s.composerTimeoutSeconds * 1000 }));
    }
    return composerBrains.get(key)!(input);
  },
});
const COMPOSITIONS = 10;
const compositions: (Omit<Composition, "sheet"> & { number: number; at: number; title: string; genre: string; vibe: string })[] = [];

const chat = new SimulatedChat();
const controller = await startController({ chat, sink: chat, brain, wsPort, roundSeconds, maxPerHour, composer, musicSettings: () => musicSettings });
const crowd = new CrowdEmulator((author, text) => chat.post(author, text));
let weatherOverride: { temperature: number; description: string } | null = null;

// What the page shows, kept for pages that open later.
type ChatLine = ChatMessage & { bot?: boolean };
const history: ChatLine[] = [];
const reports: RoundReport[] = [];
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
  reports.push(report);
  if (reports.length > REPORTS) reports.shift();
  push("report", report);
});
controller.on("next", (at: number) => push("next", { at }));
controller.on("composition", (c: Composition & { number: number; at: number }) => {
  const { sheet, ...rest } = c;
  compositions.push({ ...rest, title: sheet.title, genre: sheet.genre, vibe: sheet.vibe });
  if (compositions.length > COMPOSITIONS) compositions.shift();
  push("composition", compositions.at(-1));
});
controller.on("running", () => push("running", {}));

// Audience counters, once a second while it runs and once more when it stops.
let crowdWasRunning = false;
setInterval(() => {
  const stats = crowd.stats();
  if (stats.running || crowdWasRunning) push("crowd", stats);
  crowdWasRunning = stats.running;
}, 1000);

const state = () => ({ settings: controller.settings(), brainDown, weatherOverride, crowd: crowd.stats(), music: musicSettings, compositions });

const STATIC: Record<string, string> = {
  "/": "simulator/index.html",
  "/simulator.js": "simulator/simulator.js",
  "/simulator.css": "simulator/simulator.css",
  "/traffic.js": "simulator/traffic.js",
  "/music-controls.js": "simulator/music-controls.js",
};
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

function readBody(req: http.IncomingMessage, max = 20_000): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > max) req.destroy();
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}");
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}`);
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
  const route = `${req.method} ${url.pathname}`;

  if (req.method === "GET" && STATIC[url.pathname]) {
    const file = path.join(ROOT, STATIC[url.pathname]);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": "no-cache" });
    res.end(fs.readFileSync(file));
    return;
  }

  switch (route) {
    case "GET /api/config":
      return json(200, {
        scenePort,
        wsPort,
        ranges: { roundSeconds: ROUND_SECONDS_RANGE, maxPerHour: MAX_PER_HOUR_RANGE, bpm: [catalog.BPM_MIN, catalog.BPM_MAX] },
        catalog: { estelita: catalog.ESTELITA, timesOfDay: catalog.TIMES_OF_DAY, genres: catalog.GENRES, vibes: catalog.VIBES, genreLabels: catalog.GENRE_LABELS, vibeLabels: catalog.VIBE_LABELS },
        dev: { actions: dev.ESTELITA_ACTIONS, kinds: dev.LIFE_KINDS, speedMax: dev.SPEED_MAX },
        weatherDescriptions: WEATHER_DESCRIPTIONS,
        musicRanges: MUSIC_RANGES,
        ...state(),
      });

    case "GET /api/events":
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      clients.add(res);
      req.on("close", () => clients.delete(res));
      res.write(`event: hello\ndata: ${JSON.stringify({ history, reports, next: controller.nextAt(), ...state() })}\n\n`);
      return;

    case "POST /api/messages": {
      const body = await readBody(req);
      const author = typeof body.author === "string" ? body.author.trim().slice(0, 60) : "";
      const text = typeof body.text === "string" ? body.text.slice(0, 500) : "";
      if (!author || !text.trim()) return json(400, { error: "author and text are required" });
      return json(200, chat.post(author.startsWith("@") ? author : `@${author}`, text));
    }

    case "POST /api/round-now":
      controller.runNow();
      return json(200, { ok: true });

    case "POST /api/brain": {
      const body = await readBody(req);
      brainDown = body.down === true;
      push("state", state());
      return json(200, state());
    }

    case "POST /api/rounds": {
      const body = await readBody(req);
      try {
        controller.configure({
          ...(body.roundSeconds !== undefined && { roundSeconds: Number(body.roundSeconds) }),
          ...(body.maxPerHour !== undefined && { maxPerHour: Number(body.maxPerHour) }),
        });
      } catch (err) {
        return json(400, { error: String(err) });
      }
      push("state", state());
      return json(200, state());
    }

    case "POST /api/weather": {
      const body = await readBody(req);
      if (body.real === true) weatherOverride = null;
      else if (typeof body.temperature === "number" && body.temperature >= -30 && body.temperature <= 50 && WEATHER_DESCRIPTIONS.includes(body.description)) {
        weatherOverride = { temperature: Math.round(body.temperature), description: body.description };
      } else return json(400, { error: "temperature (-30..50) and a known description, or real: true" });
      controller.setWeather(weatherOverride);
      push("state", state());
      return json(200, state());
    }

    case "POST /api/music": {
      // The creative controls; "compose": true writes a new track now.
      const body = await readBody(req);
      const { compose, ...change } = body;
      const checked = validateMusicSettings(change, musicSettings);
      if (!checked.ok) return json(400, { error: checked.errors.join("; ") });
      musicSettings = checked.settings;
      if (compose === true) controller.composeNow();
      push("state", state());
      return json(200, state());
    }

    case "POST /api/dev": {
      const command = dev.validate({ ...(await readBody(req)), type: "dev" });
      if (!command) return json(400, { error: "invalid dev command" });
      controller.sendToScene(command);
      return json(200, { ok: true });
    }

    case "POST /api/crowd/start": {
      const body = await readBody(req);
      const stats = crowd.start(body.config);
      push("crowd", stats);
      return json(200, stats);
    }

    case "POST /api/reset":
      // "Empezar transmisión nueva": everything back to a fresh stream.
      crowd.clear();
      history.length = 0;
      reports.length = 0;
      brainDown = false;
      weatherOverride = null;
      controller.reset();
      push("reset", { history, reports, next: controller.nextAt(), ...state() });
      return json(200, { ok: true });

    case "POST /api/crowd/stop":
      crowd.stop();
      push("crowd", crowd.stats());
      return json(200, crowd.stats());

    default:
      res.writeHead(404).end();
  }
});

server.listen(simPort, HOST, () => {
  console.log(`dev center on http://${HOST}:${simPort} · scene :${scenePort} · ws :${wsPort} · rounds every ${roundSeconds} s`);
});

function shutdown() {
  crowd.stop();
  controller.close();
  server.close();
  scene.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
