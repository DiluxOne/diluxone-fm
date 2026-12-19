// Laboratorio (simulator/lab.js) in the real control-center page: each tool sends the command it names to the
// API (a stubbed fetch records it) and each state the server pushes is drawn on the badges, chips and notes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const CONFIG = {
  catalog: {
    estelita: ["sitting", "watching_sea", "sleeping"], timesOfDay: ["auto", "day", "dusk", "night"],
    genres: ["cumbia", "rock"], vibes: ["chill", "upbeat"],
    genreLabels: { cumbia: "Cumbia", rock: "Rock" }, vibeLabels: { chill: "Tranqui", upbeat: "Arriba" }, genreMoods: { cumbia: "bailable", rock: "fuerte" },
    tempo: { cumbia: { range: [80, 110], real: "♩ = 1" }, rock: { range: [100, 160], real: "♩ = 2" } },
  },
  dev: { actions: ["bark", "sniff", "mystery"], routines: ["wrestle", "chase"], kinds: ["seagulls", "friend"], plans: { sitting: { wrestle: { mode: "adapt", toast: "Se para para luchar" } } } },
  ranges: { bpm: [60, 180] },
  weatherDescriptions: ["despejado", "niebla", "lluvia", "tormenta", "nublado"],
  weatherPresets: { stormy: { label: "Tormenta fuerte", temperature: 14 }, moon: { label: "Noche de luna llena", temperature: 12, hour: 23 } },
  mode: "development", scenePort: 8081, wsPort: 8082,
};
const sceneState = (over = {}) => ({
  estelita: { manual: false, state: "watching_sea", pose: "stand" },
  music: { manual: false, genre: "cumbia", vibe: "chill", bpm: 90 },
  clock: { forced: false, hour: null, speed: 1 }, mode: "normal", ...over,
});

async function open({ routes = {}, state = {} } = {}) {
  const p = openSimulator({ scripts: ["ui.js", "api.js", "traffic.js", "lab.js"], routes: {
    "POST /api/dev": { ok: true }, "POST /api/messages": { ok: true }, "POST /api/round-now": { ok: true }, "POST /api/block-now": { ok: true }, "POST /api/brain-down": { ok: true }, "POST /api/reset": { ok: true },
    "POST /api/weather": { ok: true }, "POST /api/visit": (u, i, body) => ({ visit: { kind: body.kind, name: body.name }, line: { waiting: [] } }), ...routes } });
  const handlers = {};
  let labOn = true;
  const app = {
    state: { config: CONFIG, brain: { on: true }, block: { number: 2, passMinutes: 5 }, running: false, nextAt: Date.now() + 30_000, lastReport: null, sceneState: sceneState(), weather: null, ...state },
    on: (name, fn) => (handlers[name] = fn),
    isLab: () => labOn,
    sceneUrl: (embed) => `http://localhost:8081/?embed=${embed}`,
    blockLine: (x) => (x ? `Bloque ${x.number} · una pasada cada ${x.passMinutes} min` : ""),
    brainLine: (b) => (b && b.on ? "Claude prendido" : "Claude apagado"),
  };
  p.window.FMLab.init(app);
  return { ...p, app, handlers, text: (id) => p.$(id).textContent, setLab: (v) => (labOn = v),
    cmds: () => p.sent("POST", "/api/dev").map((c) => c.body), last: () => p.sent("POST", "/api/dev").at(-1).body,
    toasts: () => p.$("toasts").textContent, byText: (root, t) => [...root.querySelectorAll("button")].find((b) => b.textContent.includes(t)) };
}

test("Estelita: each action sends estelita_act, says what it does from her pose, and a routine adapts to a pinned state", async () => {
  const p = await open();
  const act = (a) => p.click(p.$("actions").querySelector(`[data-action="${a}"]`));
  act("bark");
  assert.deepEqual(p.last(), { command: "estelita_act", action: "bark" });
  assert.match(p.toasts(), /Estelita: ladrar/);
  act("mystery"); // an action the page has no label for still works
  assert.deepEqual(p.last(), { command: "estelita_act", action: "mystery" });
  for (const [pose, action, note] of [["asleep", "bark", /Está durmiendo: la despierto y ladra/], ["down", "bark", /Está acostada: se levanta/], ["sit", "sniff", /Está sentada: se para y olfatea/], ["sit", "bark", /^$/]]) {
    p.app.state.sceneState = sceneState({ estelita: { manual: false, state: "sitting", pose } });
    p.handlers.scene();
    assert.match(p.$("actions").querySelector(`[data-action="${action}"] .note`).textContent, note);
  }
  p.app.state.sceneState = sceneState({ estelita: { manual: false, state: "sitting", pose: "asleep" } });
  p.handlers.scene();
  act("bark");
  assert.match(p.toasts(), /Está durmiendo/);
  p.app.state.sceneState = sceneState({ estelita: { manual: true, state: "sitting", pose: "stand" } });
  p.click(p.byText(p.$("actions"), "Luchita"));
  assert.deepEqual(p.last(), { command: "friend_routine", routine: "wrestle" });
  assert.match(p.toasts(), /Se para para luchar/);
  p.click(p.byText(p.$("actions"), "Persecución"));
  assert.deepEqual(p.last(), { command: "friend_routine", routine: "chase" });
  assert.match(p.toasts(), /Estelita y su amigo: persecución/);
});

test("Estelita: the state chips pin a state, Automático gives it back, and the badges say who decides", async () => {
  const p = await open();
  p.click(p.$("states").querySelector('[data-value="sleeping"]'));
  assert.deepEqual(p.last(), { command: "estelita_state", state: "sleeping" });
  assert.match(p.toasts(), /Pasaste a mano: durmiendo/);
  p.app.state.sceneState = sceneState({ estelita: { manual: true, state: "sleeping", pose: "asleep" } });
  p.handlers.scene();
  p.click(p.$("states").querySelector('[data-value="sitting"]'));
  assert.match(p.toasts(), /A mano: sentada/);
  assert.equal(p.$("states").querySelector('[data-value="sleeping"]').classList.contains("held"), true);
  assert.match(p.text("estelita-explain"), /A mano: queda durmiendo/);
  assert.match(p.text("lab-badges"), /Estelita: a mano · durmiendo/);
  p.click(p.document.querySelector('[data-who="estelita"] [data-mode="auto"]'));
  assert.deepEqual(p.last(), { command: "estelita_state", state: "auto" });
  p.click(p.document.querySelector('[data-who="estelita"] [data-mode="manual"]'));
  assert.deepEqual(p.last(), { command: "estelita_state", state: "sleeping" });
  p.app.state.sceneState = null;
  p.click(p.document.querySelector('[data-who="estelita"] [data-mode="manual"]'));
  assert.deepEqual(p.last(), { command: "estelita_state", state: "watching_sea" });
});

test("Visitas: each kind posts /api/visit with the typed name, queues in the line, and the line is drawn", async () => {
  const p = await open({ routes: { "POST /api/visit": (u, i, body) => ({ visit: { kind: body.kind, name: body.name }, line: { waiting: body.kind === "play" ? [{ name: "X", kind: "greet" }] : [] } }) } });
  p.$("visit-name").value = " Rogelio ";
  p.click(p.byText(p.$("visit-kinds"), "Saludar"));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/visit")[0].body, { kind: "greet", name: "Rogelio" });
  assert.match(p.toasts(), /Rogelio entra a la playa y saluda/);
  p.$("visit-name").value = "";
  p.click(p.byText(p.$("visit-kinds"), "Jugar"));
  await settle();
  const sent = p.sent("POST", "/api/visit")[1].body;
  assert.equal(sent.kind, "play");
  assert.ok(sent.name.length > 0, "a random name when none is typed");
  assert.match(p.toasts(), /va a la fila \(1 esperando\)/);
  p.app.state.visits = { now: { kind: "pet", name: "Ana" }, waiting: [{ kind: "greet_group", name: "Tribuna" }, { kind: "play", name: "Beto" }] };
  p.handlers.visits();
  const line = p.document.querySelector("[data-visit-line]").textContent;
  assert.match(line, /Ahora en la playa: Ana la acaricia/);
  assert.match(line, /1\. Visita en grupo \(Tribuna\) · 2\. Beto \(jugar\)/);
  p.app.state.visits = { now: { kind: "crowd_greet", name: "Gente" }, waiting: [] };
  p.handlers.visits();
  assert.match(p.document.querySelector("[data-visit-line]").textContent, /Saludo a la tribuna: Gente.*Esperando: nadie/);
  p.app.state.visits = null;
  p.handlers.visits();
});

test("Visitas: a rejected visit says nothing", async () => {
  const p = await open({ routes: { "POST /api/visit": { status: 429, body: { error: "full" } } } });
  p.click(p.byText(p.$("visit-kinds"), "Acariciar"));
  await settle();
  assert.doesNotMatch(p.toasts(), /entra a la playa/);
  assert.match(p.toasts(), /No se pudo: full/);
});

test("Playa y vida: kinds, density, waves and clear send their commands", async () => {
  const p = await open();
  p.click(p.byText(p.$("kinds"), "Gaviotas"));
  assert.deepEqual(p.last(), { command: "life", kind: "seagulls" });
  p.click(p.byText(p.$("kinds"), "Un amigo"));
  assert.deepEqual(p.last(), { command: "life", kind: "friend" });
  for (const [v, word] of [[0, "nadie"], [0.5, "poca"], [1, "normal"], [1.5, "bastante"], [2, "mucha"]]) {
    p.type(p.$("density"), String(v), "input");
    p.fire(p.$("density"), "change");
    assert.deepEqual(p.last(), { command: "life_density", value: v });
    assert.match(p.toasts(), new RegExp(`Gente que pasa sola: ${word}`));
  }
  for (const [v, word] of [[0.1, "mar calmo"], [0.5, "normal"], [0.7, "movido"], [0.95, "muy movido"]]) {
    p.type(p.$("waves"), String(v), "input");
    p.fire(p.$("waves"), "change");
    assert.deepEqual(p.last(), { command: "scene", waves: v });
    assert.match(p.toasts(), new RegExp(`Olas: ${word}`));
  }
  p.click(p.$("clear"));
  assert.deepEqual(p.last(), { command: "life_clear" });
});

test("Hora y clima: moments of the day move the clock, Aplicar sets hour and speed, Automático returns to real time", async () => {
  const p = await open();
  p.click(p.byText(p.$("times"), "Noche"));
  assert.deepEqual(p.last(), { command: "clock", hour: 23, speed: 1 });
  assert.equal(p.$("hour").value, "23");
  p.click(p.byText(p.$("times"), "Atardecer"));
  assert.deepEqual(p.last(), { command: "clock", hour: 19.5, speed: 1 });
  assert.equal(p.text("hour-out"), "19:30");
  p.click(p.byText(p.$("times"), "Según la hora"));
  assert.deepEqual(p.last(), { command: "clock", hour: null, speed: 1 });
  p.type(p.$("hour"), "6");
  p.$("speed").append(Object.assign(p.document.createElement("option"), { value: "60", textContent: "60" }));
  p.$("speed").value = "60";
  p.click(p.$("clock-apply"));
  assert.deepEqual(p.last(), { command: "clock", hour: 6, speed: 60 });
  assert.match(p.toasts(), /Reloj a mano: las 6:00/);
  p.click(p.document.querySelector('[data-who="clock"] [data-mode="manual"]'));
  assert.deepEqual(p.last(), { command: "clock", hour: 6, speed: 60 });
  p.click(p.document.querySelector('[data-who="clock"] [data-mode="auto"]'));
  assert.deepEqual(p.last(), { command: "clock", hour: null, speed: 1 });
  assert.equal(p.$("speed").value, "1");
  p.app.state.sceneState = sceneState({ clock: { forced: true, hour: 6.5, speed: 60 } });
  p.handlers.scene();
  assert.match(p.text("clock-explain"), /las 6:30, y el tiempo corre 60 veces más rápido/);
  assert.match(p.text("lab-badges"), /Reloj: a mano · 6:30/);
});

test("Clima: presets and hand-made readings simulate at once, Real gives it back", async () => {
  const p = await open();
  p.click(p.document.querySelector('[data-preset="stormy"]'));
  await settle();
  assert.deepEqual(p.sent("POST", "/api/weather").at(-1).body, { preset: "stormy" });
  assert.match(p.text("lab-badges"), /Clima: simulado · tormenta fuerte/);
  assert.match(p.text("weather-explain"), /Simulado: tormenta fuerte, 14 °C/);
  p.click(p.document.querySelector('[data-preset="moon"]'));
  assert.deepEqual(p.last(), { command: "clock", hour: 23, speed: 1 });
  const edit = (id, value) => { if (p.$(id).type === "checkbox") p.$(id).checked = value; else p.$(id).value = String(value); p.fire(p.$(id), "change"); return p.sent("POST", "/api/weather").at(-1).body; };
  let w = edit("sky", "niebla");
  assert.equal(p.$("w-cloud").value, "100");
  assert.equal(w.description, "niebla");
  assert.equal(w.visibility, 400);
  w = edit("w-rain", 0.3);
  assert.equal(w.description, "llovizna");
  assert.equal(w.code, 53);
  w = edit("w-rain", 3);
  assert.deepEqual([w.code, w.description], [63, "lluvia"]);
  w = edit("w-storm", true);
  assert.deepEqual([w.code, w.description], [95, "tormenta"]);
  assert.equal(w.sunrise, undefined, "today's real sunrise is kept until touched");
  edit("w-storm", false);
  w = edit("sky", "nublado");
  assert.equal(p.$("w-storm").checked, false);
  w = edit("w-rain", 0);
  assert.equal(w.code, 3);
  w = edit("w-sunrise", "06:10");
  assert.equal(w.sunrise, "06:10");
  assert.equal(w.wind.gusts, Math.round(w.wind.speed * 1.5));
  p.type(p.$("w-moon"), "0.5");
  p.type(p.$("w-moon"), "0.2");
  assert.equal(p.text("w-moon-out"), "creciente");
  p.click(p.document.querySelector('[data-who="weather"] [data-mode="auto"]'));
  assert.deepEqual(p.sent("POST", "/api/weather").at(-1).body, { real: true });
  assert.match(p.text("weather-explain"), /Real: el clima de Mar de Ajó/);
  assert.doesNotMatch(p.text("lab-badges"), /Clima: simulado/);
  const before = p.sent("POST", "/api/weather").length;
  p.click(p.document.querySelector('[data-who="weather"] [data-mode="manual"]'));
  assert.equal(p.sent("POST", "/api/weather").length, before + 1);
});

test("Música: genre, vibe and tempo pin the tune, Automático gives it back, Silenciar mutes", async () => {
  const p = await open();
  p.click(p.$("genres").querySelector('[data-value="rock"]'));
  assert.deepEqual(p.last(), { command: "music", genre: "rock" });
  assert.match(p.toasts(), /Pasaste a mano: Rock/);
  p.click(p.$("vibes").querySelector('[data-value="upbeat"]'));
  assert.deepEqual(p.last(), { command: "music", vibe: "upbeat" });
  p.type(p.$("bpm"), "120");
  p.fire(p.$("bpm"), "change");
  assert.deepEqual(p.last(), { command: "music", bpm: 120 });
  assert.match(p.toasts(), /120 BPM/);
  p.click(p.document.querySelector('[data-who="music"] [data-mode="manual"]'));
  assert.deepEqual(p.last(), { command: "music", genre: "cumbia", vibe: "chill", bpm: 90 });
  p.app.state.sceneState = null;
  p.click(p.document.querySelector('[data-who="music"] [data-mode="manual"]'));
  assert.deepEqual(p.last(), { command: "music", genre: "cumbia", vibe: "chill", bpm: 84 });
  p.click(p.document.querySelector('[data-who="music"] [data-mode="auto"]'));
  assert.deepEqual(p.last(), { command: "music", auto: true });
  p.click(p.$("mute"));
  assert.deepEqual(p.last(), { command: "mute", muted: true });
  assert.equal(p.text("mute"), "Activar sonido");
  p.click(p.$("mute"));
  assert.deepEqual(p.last(), { command: "mute", muted: false });
  assert.equal(p.text("mute"), "Silenciar");
});

test("Música: the chips, the tempo (with its real beat) and the explanation follow what the scene plays", async () => {
  const p = await open();
  p.app.state.sceneState = sceneState({ music: { manual: true, genre: "rock", vibe: "upbeat", bpm: 130 } });
  p.handlers.scene();
  assert.match(p.text("music-explain"), /A mano: suena Rock Arriba · 130 BPM \(♩ = 260\)/);
  assert.equal(p.$("genres").querySelector('[data-value="rock"]').classList.contains("held"), true);
  assert.equal(p.text("genre-mood"), "fuerte");
  assert.equal(p.$("bpm").min, "100");
  assert.match(p.text("lab-badges"), /Música: a mano · Rock Arriba/);
  p.app.state.sceneState = sceneState();
  p.handlers.scene();
  assert.equal(p.$("genres").querySelector('[data-value="cumbia"]').classList.contains("now"), true);
  assert.match(p.text("music-explain"), /Automático: suena Cumbia Tranqui · 90 BPM, como/);
  assert.match(p.text("lab-badges"), /Música: automática/);
});

test("Chat: the composer posts the message, the chat shows what arrives once, history and reset replace it", async () => {
  const p = await open();
  assert.ok(p.$("author").value.startsWith("@"));
  p.$("author").value = " @vale ";
  p.$("text").value = "  poné cumbia ";
  p.fire(p.$("composer"), "submit");
  await settle();
  assert.deepEqual(p.sent("POST", "/api/messages")[0].body, { author: "@vale", text: "poné cumbia" });
  assert.equal(p.$("text").value, "");
  p.fire(p.$("composer"), "submit"); // nothing typed: nothing sent
  await settle();
  assert.equal(p.sent("POST", "/api/messages").length, 1);
  p.$("author").value = "";
  p.$("text").value = "hola";
  p.fire(p.$("composer"), "submit");
  await settle();
  assert.equal(p.sent("POST", "/api/messages")[1].body.author, "@pablo");
  p.click(p.$("random-author"));
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  p.handlers.chat({ id: 1, author: "@luis", text: "hola" });
  p.handlers.chat({ id: 2, author: "DiloFM (IA)", text: "buenas", bot: true });
  assert.equal(p.$("lab-chat").children.length, 2);
  assert.ok(p.$("lab-chat").lastChild.classList.contains("bot"));
  p.handlers.history([{ id: 8, author: "@ana", text: "a" }]);
  assert.equal(p.$("lab-chat").children.length, 1);
  for (let i = 20; i < 430; i++) p.handlers.chat({ id: i, author: "@x", text: "m" });
  assert.equal(p.$("lab-chat").children.length, 400);
  p.handlers.reset();
  assert.equal(p.$("lab-chat").children.length, 0);
  assert.match(p.text("lab-activity"), /Todavía nada/);
  assert.match(p.toasts(), /Transmisión nueva/);
});

test("Barra de estado: round now, Claude down, and the two-step reset", async () => {
  const p = await open();
  p.click(p.$("round-now"));
  assert.equal(p.sent("POST", "/api/round-now").length, 1);
  p.click(p.$("block-now"));
  assert.equal(p.sent("POST", "/api/block-now").length, 1);
  p.click(p.$("brain-down"));
  assert.deepEqual(p.sent("POST", "/api/brain-down")[0].body, { down: true });
  p.app.state.brainDown = true;
  p.handlers.tick();
  assert.match(p.text("lab-badges"), /Claude caído \(simulado\)/);
  assert.match(p.text("brain-down"), /tocá para que vuelva/);
  assert.equal(p.$("brain-down").getAttribute("aria-pressed"), "true");
  p.click(p.$("brain-down"));
  assert.deepEqual(p.sent("POST", "/api/brain-down")[1].body, { down: false });
  p.click(p.$("reset"));
  assert.equal(p.sent("POST", "/api/reset").length, 0, "the first tap only asks");
  assert.match(p.text("reset"), /¿Seguro\?/);
  p.timers.tick(5001);
  assert.equal(p.text("reset"), "Empezar transmisión nueva");
  p.click(p.$("reset"));
  p.click(p.$("reset"));
  assert.equal(p.sent("POST", "/api/reset").length, 1);
  assert.equal(p.text("reset"), "Empezar transmisión nueva");
});

test("Barra de estado: round, countdown, pace, brain and autopilot badges follow the live state", async () => {
  const p = await open({ state: { lastReport: { round: 12, mode: "autopilot" }, brain: { on: false }, sceneState: sceneState({ mode: undefined }) } });
  p.handlers.report();
  const status = p.text("lab-status");
  assert.match(status, /Pasada 12 · próxima pasada en/);
  assert.equal(p.text("lab-pace"), "Bloque 2 · una pasada cada 5 min");
  assert.match(p.text("lab-badges"), /Claude apagado/);
  assert.match(p.text("lab-badges"), /Autopiloto: Estelita de siesta/);
  p.app.state.running = true;
  p.handlers.block();
  assert.match(p.text("lab-status"), /Claude está decidiendo…/);
  p.setLab(false);
  p.app.state.running = false;
  p.handlers.tick();
  assert.match(p.text("lab-status"), /decidiendo/, "off the lab page the bar is left alone");
});

test("Actividad: lines come newest first, capped at six; the quiet ones do not toast", async () => {
  const p = await open();
  p.handlers.activityHistory([{ at: 1, text: "vieja" }]);
  assert.doesNotMatch(p.toasts(), /vieja/);
  for (let i = 0; i < 8; i++) p.handlers.activity({ text: `evento ${i}` });
  assert.equal(p.$("lab-activity").children.length, 6);
  assert.match(p.$("lab-activity").firstChild.textContent, /evento 7/);
  assert.match(p.toasts(), /evento 7/);
  p.setLab(false);
  p.handlers.activity({ text: "callada" });
  assert.doesNotMatch(p.toasts(), /callada/);
});

test("C3: Actividad redraws the newest group when a line joins it, as the public beach log groups it (#332)", async () => {
  const p = await open();
  p.handlers.activity({ kind: "fisherman", text: "Llega un pescador al muelle" });
  p.handlers.activity({ kind: "person", text: "Pasa alguien caminando →", line: "Pasa alguien caminando →" });
  p.handlers.activity({ kind: "person", text: "Pasaron varias personas ×2", line: "← Pasa alguien corriendo", extends: true });
  const items = [...p.$("lab-activity").children];
  assert.equal(items.length, 2);
  assert.match(items[0].textContent, /Pasaron varias personas ×2/);
  assert.equal(items[0].title, "Pasaron varias personas ×2\n← Pasa alguien corriendo");
  assert.match(items[1].textContent, /pescador/);
});

test("Actividad: a watchdog line's tooltip adds the level its scene measured and whether its audio ran", async () => {
  const p = await open();
  const text = "Sin música por 2 s en el Monitor (escena a3f9): arranca el generador con rock tranqui";
  p.handlers.activity({ kind: "watchdog", text, scene: { id: "a3f9", embed: "monitor" }, db: -84.2, running: true });
  assert.equal(p.$("lab-activity").firstChild.title, `${text}\n−84.2 dB · audio andando`);
  p.handlers.activity({ kind: "watchdog", text, db: null, running: false });
  assert.equal(p.$("lab-activity").firstChild.title, `${text}\n−∞ dB · audio parado`);
  p.handlers.activity({ kind: "watchdog", text }); // an older scene: the line alone
  assert.equal(p.$("lab-activity").firstChild.title, text);
  p.handlers.activity({ kind: "dog", text: "Pasa un perro" });
  assert.equal(p.$("lab-activity").firstChild.title, "Pasa un perro");
});

test("Audiencia: picking an example presses it alone and a toast names the audience loaded (C4)", async () => {
  const p = await open();
  const group = p.$("presets");
  assert.equal(group.getAttribute("role"), "group");
  const buttons = [...group.querySelectorAll("button")];
  assert.ok(buttons.length > 1);
  p.click(buttons.find((b) => b.textContent !== "Hora pico"));
  const peak = p.byText(group, "Hora pico");
  p.click(peak);
  assert.equal(peak.getAttribute("aria-pressed"), "true");
  for (const b of buttons.filter((x) => x !== peak)) assert.equal(b.getAttribute("aria-pressed"), "false", b.textContent);
  assert.match(p.toasts(), /Audiencia cargada: Hora pico \(300 personas escriben a la vez/);
  assert.equal(Number(p.$("viewers").value), 300);
});

test("Audiencia: presets fill the form, Empezar sends the sanitized config and Parar stops; the stats show", async () => {
  const stats = (running) => ({ running, sent: 12, perMinute: 30, authors: 5 });
  const p = await open({ routes: { "POST /api/crowd/start": stats(true), "POST /api/crowd/stop": stats(false) } });
  assert.match(p.text("viewers-out"), /personas/);
  const preset = p.$("presets").querySelector("button");
  p.click(preset);
  assert.equal(preset.getAttribute("aria-pressed"), "true");
  assert.match(p.text("audience-explain"), /Ajustá lo que quieras/);
  p.click(p.$("crowd-toggle"));
  await settle();
  const config = p.sent("POST", "/api/crowd/start")[0].body.config;
  assert.ok(config.viewers > 0 && config.mix && config.langs);
  assert.equal(p.text("crowd-toggle"), "Parar");
  assert.equal(p.text("c-sent"), "12");
  assert.match(p.text("lab-badges"), /Audiencia emulada en curso/);
  p.click(p.$("crowd-toggle"));
  await settle();
  assert.equal(p.sent("POST", "/api/crowd/stop").length, 1);
  assert.equal(p.text("crowd-toggle"), "Empezar");
  p.handlers.crowd({ error: "x" }); // an error leaves what is shown
  assert.equal(p.text("crowd-toggle"), "Empezar");
  p.app.state.crowd = stats(true);
  p.handlers.state();
  assert.equal(p.text("crowd-toggle"), "Parar");
  const stream = p.document.querySelector('input[name="mode"][value="stream"]');
  stream.checked = true;
  p.fire(stream, "change");
  const mix = p.$("mix").querySelector("input");
  mix.value = "50";
  p.fire(mix, "input");
  assert.match(p.$("mix").textContent, /%/);
});

test("C3: Audiencia keeps the newest stats: a start's response drawn after the finished run's push leaves 3 and Empezar (#543)", async () => {
  // The start's response is held until the run has finished and its last push was drawn.
  let answer;
  const held = new Promise((resolve) => (answer = resolve));
  const p = await open({ routes: { "POST /api/crowd/start": () => held } });
  p.click(p.$("crowd-toggle"));
  await settle();
  // The once-a-second push of the finished run: 3 sent, stopped.
  p.handlers.crowd({ running: false, sent: 3, perMinute: 3, authors: 3, seq: 9 });
  assert.equal(p.text("c-sent"), "3");
  // Then the older start response (seq 2): it changes nothing.
  answer({ running: true, sent: 0, perMinute: 0, authors: 0, seq: 2 });
  await settle();
  assert.equal(p.text("c-sent"), "3");
  assert.equal(p.text("crowd-toggle"), "Empezar");
  assert.doesNotMatch(p.text("lab-badges"), /Audiencia emulada en curso/);
  // A newer one is drawn: a reset's clear (seq 10) zeroes it.
  p.app.state.crowd = { running: false, sent: 0, perMinute: 0, authors: 0, seq: 10 };
  p.handlers.state();
  assert.equal(p.text("c-sent"), "0");
});

test("Escena: shown only while the Laboratorio is on screen", async () => {
  const p = await open();
  const lab = p.window.FMLab;
  lab.show(true);
  assert.equal(p.$("lab-scene").getAttribute("src"), "http://localhost:8081/?embed=lab");
  lab.show(false);
  assert.equal(p.$("lab-scene").getAttribute("src"), null);
  lab.show(false);
  p.app.state.sceneState = null;
  p.handlers.scene(); // without a scene snapshot only the bar is drawn
  assert.match(p.text("lab-status"), /próxima pasada/);
});
