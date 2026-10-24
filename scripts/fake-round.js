// Stand-in for the round controller: a WebSocket server on 127.0.0.1 that sends sample messages to the scene.
// Usage: node scripts/fake-round.js [--every 20] [--autopilot]
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.FM_WS_PORT || 8081);
const args = process.argv.slice(2);
const every = Number(args[args.indexOf("--every") + 1]) || 20;
const startOnAutopilot = args.includes("--autopilot");

const ROUNDS = [
  {
    scene: { waves: 0.75, estelita: "chasing_foam", time_of_day: "auto" },
    music: { genre: "cumbia", vibe: "upbeat", bpm: 88 },
    screen: "ganaron las olas",
    greetings: [],
  },
  {
    scene: { waves: 0.45, estelita: "sleeping", time_of_day: "night" },
    music: { genre: "jazz", vibe: "night", bpm: 80 },
    screen: "buenas noches",
    greetings: [
      { author: "@lean", text: "saludos desde Córdoba!" },
      { author: "@caro", text: "saludos desde Rosario" },
    ],
  },
  {
    scene: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" },
    music: { genre: "reggae", vibe: "upbeat", bpm: 84 },
    screen: "¿más rápido o más lento? !rapido o !lento",
    greetings: [{ author: "@ana", text: "greetings from Montevideo" }],
  },
  {
    scene: { waves: 0.3, estelita: "trotting", time_of_day: "dusk" },
    music: { genre: "bossa", vibe: "chill", bpm: 76 },
    screen: "atardecer tranqui",
    greetings: [],
  },
];
const TITLES = ["Estelita persigue la espuma", "Siesta en el médano", "Viento sur en la bajada", "Orejas al viento"];

let round = 31;
let track = 11;
const wss = new WebSocketServer({ host: "127.0.0.1", port: PORT });

function send(message) {
  const text = JSON.stringify(message);
  for (const client of wss.clients) client.send(text);
  console.log(text);
}

function nextRound() {
  round++;
  const r = ROUNDS[round % ROUNDS.length];
  send({ type: "round", round, scene: r.scene, music: r.music, screen: `Ronda ${round} · ${r.screen}`.slice(0, 60) });
  if (r.greetings.length) send({ type: "greetings", items: r.greetings });
  if (round % 2 === 0) send({ type: "track", title: TITLES[(track - 11) % TITLES.length], number: ++track });
}

wss.on("connection", (socket) => {
  console.log("scene connected");
  socket.send(JSON.stringify({ type: "status", mode: startOnAutopilot ? "autopilot" : "normal" }));
});

setInterval(nextRound, every * 1000);
console.log(`fake rounds on ws://127.0.0.1:${PORT} every ${every} s`);
