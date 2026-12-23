// Seeds and reads the radio's records (the stack's throwaway PostgreSQL, its URL in the data folder, e2e/stack.ts) for the retention and table-focus specs, through the store's own API
// (controller/storage.ts), never raw SQL. Run with Node (type stripping), not inside Playwright:
//   node e2e/helpers/records.mts seed <dataDir> <daysAgo...>
//   node e2e/helpers/records.mts tables <dataDir> <count>  → requests we don't cover and saved review cases
//   node e2e/helpers/records.mts inspect <dataDir>    → JSON on stdout
//   node e2e/helpers/records.mts track <dataDir>      → one track that played, with a generated sheet (#457)
//   node e2e/helpers/records.mts uncovered <dataDir> <daysAgo...> → one request we don't cover on each of those days (#460)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Storage } from "../../controller/storage.ts";
import { argentinaDate, emptyDay } from "../../controller/usage.ts";

const DAY = 86_400_000;
const [command, dataDir, ...rest] = process.argv.slice(2);
const url = fs.readFileSync(path.join(dataDir, ".e2e-database-url"), "utf8").trim();
const storage = await Storage.connect({ FM_DATABASE_URL: url, FM_DATABASE_POOL_MAX: "1" });

if (command === "seed") {
  for (const ago of rest.map(Number)) {
    const at = Date.now() - ago * DAY;
    // A security event with a handle and an excerpt of what they wrote.
    await storage.security.record({ at, type: "harm", author: `@troll_${ago}`, excerpt: `pegale a estelita (${ago} días)` });
    // A round with the chat's requests, as normalized labels.
    await storage.recordRound({
      at,
      round: 1,
      mode: "normal",
      accepted: [{ author: `@viewer_${ago}`, text: "más olas" }],
      dropped: [],
      greetings: [],
      decision: { groups: [{ request: `mas olas ${ago}`, votes: 3, applied: true }], scene: { waves: 0.8 }, music: { genre: "bossa" }, screen: "Ronda 1 · ganaron las olas" },
    } as any);
    // That day's summary, with its top requests.
    const day = { ...emptyDay(argentinaDate(at)), rounds: 1, messages: 3, valid: 3, requests: { [`mas olas ${ago}`]: 3 } };
    await storage.dailyStore().save(day);
  }
} else if (command === "tables") {
  // Long tables for the layout specs: Pedidos sin cubrir and Configuración's saved cases.
  for (let i = 0; i < Number(rest[0]); i++) {
    const at = Date.now() - i * 60_000;
    await storage.recordUncovered({ at, uncovered: [{ kind: i % 2 ? "artist" : "genre", name: `pedido largo número ${i} con varias palabras`, mapped_to: "bossa", votes: i + 1, example: `poné algo ${i}` }] });
    await storage.addReview({ at, text: `un mensaje que la radio entendió mal, el número ${i}, con bastantes palabras`, understood: { intents: ["chatter"] }, expected: { intents: ["music"], music: { genre: "bossa" } } });
  }
} else if (command === "uncovered") {
  // Requests we don't cover on other days, for Pedidos sin cubrir's date filter.
  for (const ago of rest.map(Number)) {
    await storage.recordUncovered({ at: Date.now() - ago * DAY, uncovered: [{ kind: "song", name: `pedido de hace ${ago} días`, mapped_to: "cumbia", votes: 2, example: `poné el tema ${ago}` }] });
  }
} else if (command === "track") {
  // A procedural cumbia sheet, the scene's own generator, so the Listening room has a track to play.
  const sheets = createRequire(import.meta.url)("../../scene/sheet.js");
  const sheet = { ...sheets.generate({ genre: "cumbia", vibe: "upbeat", bpm: 96, minutes: 0.5, seed: 1 }), title: "Cumbia de prueba" };
  await storage.recordTrack({ at: Date.now(), number: 1, sheet, bpm: 96, source: "procedural" });
} else if (command === "inspect") {
  const window = { from: argentinaDate(Date.now() - 400 * DAY), to: argentinaDate(Date.now()) };
  const security = (await storage.security.page({ ...window, pageSize: 500 })).items.map((e: any) => ({ at: e.at, author: e.actor, excerpt: e.excerpt }));
  const rounds = (await storage.rounds({ ...window, pageSize: 500 })).items.map((r: any) => ({ at: r.at, labels: (r.groups || []).map((g: any) => g.label) }));
  const daily = (await storage.stats(window)).days.map((d: any) => ({ date: d.date, requests: Object.keys(d.requests || {}) }));
  process.stdout.write(JSON.stringify({ security, rounds, daily }));
}
await storage.close();
