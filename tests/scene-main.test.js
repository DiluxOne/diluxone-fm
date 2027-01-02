// scene/main.js, the scene's wiring, run in a sandbox (tests/helpers/main-sandbox.js): the controller's messages,
// the dev center's commands, the reports back, the timers and the frame loop.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mainSandbox } = require("./helpers/main-sandbox.js");
const { validateSceneReport } = require("../controller/scene-report.ts");

const plain = (v) => JSON.parse(JSON.stringify(v));
const ROUND = { type: "round", round: 7, scene: { waves: 0.8, estelita: "chasing_foam", time_of_day: "auto" }, music: { genre: "cumbia", vibe: "upbeat", bpm: 96 }, screen: "Ganó la cumbia" };
const SHEET = { title: "Cumbia de la orilla", genre: "cumbia", vibe: "upbeat", bpm: 96 };
const fakeTone = () => {
  const destination = { mute: false };
  return { destination, Tone: { getDestination: () => destination } };
};
// A scene the controller has spoken to: connected, with a hello in that mode and a first round.
function connected(mode = "development", options = {}) {
  const s = mainSandbox(options);
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode });
  s.link.onMessage(ROUND);
  s.clear();
  s.link.sent.length = 0;
  return s;
}
const dev = (s, command, fields = {}) => s.link.onMessage({ type: "dev", command, ...fields });
const activity = (s) => s.named("activity.emit").map(([e]) => e);
const sceneStates = (s) => s.link.sent.filter((m) => m.type === "scene_state");

test("at start it fits the stage, plays its own track, follows the autopilot and connects to the controller", () => {
  const s = mainSandbox();
  assert.equal(s.doc.nodes.stage.style.transform, "translate(-50%, -50%) scale(1)");
  s.ctx.innerWidth = 640;
  s.windowListeners.resize();
  assert.equal(s.doc.nodes.stage.style.transform, "translate(-50%, -50%) scale(0.5)");
  // The autopilot's lofi replaces the default bossa at once, with a track of its own.
  assert.equal(s.stage.genre, "lofi");
  assert.equal(s.stage.track, "2");
  assert.equal(s.stage.connected, "false");
  assert.equal(s.stage.dev, "false");
  assert.equal(s.link.url, "ws://127.0.0.1:8081");
  assert.equal(s.link.dev(), false);
  assert.equal(s.FM.debug, undefined);
  assert.equal(mainSandbox({ search: "?ws=ws://example.test:9" }).link.url, "ws://example.test:9");
});

test("the strip's \"Suena\" line names only music that plays: never before the first sheet, always the sheet played", () => {
  const s = mainSandbox();
  const order = s.calls.filter((c) => c[0] === "overlay.playing" || c[0] === "music.playSheet");
  assert.equal(order[0][0], "music.playSheet", "nothing told before a sheet plays");
  let sheet = null;
  for (const [name, arg] of order) {
    if (name === "music.playSheet") sheet = plain(arg);
    else assert.deepEqual({ genre: arg.genre, vibe: arg.vibe }, { genre: sheet.genre, vibe: sheet.vibe });
  }
  assert.ok(order.some(([name]) => name === "overlay.playing"));
});

test("a round applies its scene and music and shows its line", () => {
  const s = mainSandbox();
  s.link.onConnection(true);
  s.clear();
  s.link.onMessage(ROUND);
  assert.equal(s.stage.round, "7");
  assert.equal(s.stage.estelita, "chasing_foam");
  assert.equal(s.stage.waves, "0.8");
  assert.equal(s.stage.genre, "cumbia");
  assert.equal(s.stage.bpm, "96");
  assert.deepEqual(plain(s.named("music.set")), [[ROUND.music]]);
  assert.deepEqual(s.named("overlay.round"), [["Ganó la cumbia"]]);
  // A new genre plays at once: without the controller's composer, a track of our own.
  assert.equal(s.stage.track, "3");
  assert.equal(s.named("music.playSheet").length, 1);
  // The same music again needs no bridge.
  s.clear();
  s.link.onMessage({ ...ROUND, round: 8 });
  assert.equal(s.named("music.playSheet").length, 0);
  assert.equal(s.stage.track, "3");
});

test("with the controller composing, a new genre plays our bridge until its sheet arrives", () => {
  const s = connected();
  s.link.onMessage({ type: "track_sheet", number: 4, sheet: SHEET });
  s.clear();
  s.link.onMessage({ ...ROUND, round: 8, music: { genre: "jazz", vibe: "night", bpm: 90 } });
  const [[sheet, started]] = s.named("music.playSheet");
  assert.equal(sheet.genre, "jazz");
  assert.equal(s.stage.track, String(s.panelApi.state.track.number)); // no track of our own
  started();
  assert.deepEqual(activity(s).map((e) => e.kind), ["track_bridge"]);
  assert.equal(s.link.sent.find((m) => m.type === "activity").kind, "track_bridge");
});

test("the controller's tracks and sheets: played when they fit, skipped when they do not", () => {
  const s = connected();
  s.link.onMessage({ type: "track", number: 5, title: "Cumbia de la orilla" });
  assert.equal(s.stage.track, "5");
  assert.deepEqual(s.named("overlay.track"), [[5, "Cumbia de la orilla"]]);

  s.link.onMessage({ type: "track_sheet", number: 5, sheet: SHEET });
  const [[played, started]] = s.named("music.playSheet");
  assert.equal(played.title, SHEET.title);
  // The watchdog waits three bars for it to come in.
  assert.deepEqual(s.named("watchdog.hold"), [[s.time.now, 3 * (240 / 96) * 1000]]);
  started();
  assert.deepEqual(plain(s.link.sent.filter((m) => m.type === "activity")), [{ type: "activity", kind: "track_started", text: "Empezó el tema 5 «Cumbia de la orilla» (cumbia arriba)", track: 5 }]);

  s.clear();
  s.director.sheet = "skip";
  s.link.onMessage({ type: "track_sheet", number: 6, sheet: { ...SHEET, genre: "rock" } });
  assert.equal(s.named("music.playSheet").length, 0);
  assert.deepEqual(plain(activity(s)), [{ kind: "track_skipped", track: 6, title: SHEET.title, genre: "rock", vibe: "upbeat", playing: { genre: "cumbia", vibe: "upbeat" } }]);
  // With the controller composing, the scene never rolls its own track over.
  const track = s.stage.track;
  s.advance(6 * 60 * 1000);
  assert.equal(s.stage.track, track);
});

test("greetings, strip messages, weather, interactions and the countdown go where they belong", () => {
  const s = connected("production");
  const items = [{ author: "@ana", text: "hola" }];
  s.link.onMessage({ type: "greetings", items });
  s.link.onMessage({ type: "messages", items: [{ id: "ai", text: "x" }] });
  s.link.onMessage({ type: "next_pass", seconds: 30 });
  s.link.onMessage({ type: "block", endsAt: s.time.now + 600_000, closesAt: s.time.now + 300_000 });
  assert.equal(s.stage.nextPass, "30");
  const weather = { type: "weather", description: "nublado" };
  s.link.onMessage(weather);
  assert.equal(s.stage.weather, "nublado");
  assert.equal(s.stage.weatherForced, "false");
  s.link.onMessage({ ...weather, forced: true });
  assert.equal(s.stage.weatherForced, "true");
  s.link.onMessage({ type: "interaction", kind: "greet", name: "Ana" });
  assert.equal(s.stage.visit, "greet:Ana");
  assert.deepEqual(s.named("overlay.greetings"), [[items]]);
  // The items, the time and (#515) the vote panel's moments and the band's order, none from this older message.
  const [[sent, at, extra]] = s.named("overlay.messages");
  assert.deepEqual(sent, [{ id: "ai", text: "x" }]);
  assert.equal(typeof at, "number");
  assert.equal(extra.panel, undefined);
  assert.equal(extra.order, undefined);
  assert.deepEqual(s.named("overlay.block"), [[s.time.now + 600_000]]);
  assert.equal(s.named("overlay.weather").length, 2);
  assert.equal(s.named("skyWeather.set").length, 2);
  assert.deepEqual(s.named("life.interaction"), [[{ type: "interaction", kind: "greet", name: "Ana" }]]);
});

// #369: the page's cursor is none on air, from load and through a production hello even with ?panel=1.
test("C2 (#369): in production the document keeps on-air, so its cursor is none", () => {
  const onAir = (s) => s.doc.documentElement.classList.contains("on-air");
  assert.equal(onAir(mainSandbox()), true); // at load, no controller yet
  const s = mainSandbox({ search: "?panel=1" });
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  assert.equal(onAir(s), true);
  s.link.onMessage({ type: "hello", mode: "development" });
  assert.equal(onAir(s), false); // the dev tools keep the pointer
  s.link.onMessage({ type: "hello", mode: "production" });
  assert.equal(onAir(s), true);
});

test("the controller's hello decides dev mode: production closes the panel and reports nothing", () => {
  const s = mainSandbox({ search: "?panel=1" });
  assert.equal(s.link.dev(), true); // ?panel=1 with no controller yet
  s.link.onMessage({ type: "hello", mode: "development" });
  assert.equal(s.stage.dev, "true");
  const debug = plain(s.FM.debug.state());
  assert.equal(debug.target.genre, "lofi");
  assert.deepEqual(debug.estelita, { asleep: false, still: "standing", speed: 0, x: 600, y: 500 });
  assert.deepEqual(debug.clock, { hour: null, speed: 1 });
  // Whose turn it is on the beach, as the beach tells it (#656).
  s.FM.life.turn = { on: "passer", paused: true, calmUntil: null };
  assert.deepEqual(plain(s.FM.debug.state()).turn, { on: "passer", paused: true, calmUntil: null });
  assert.equal(sceneStates(s).length, 1);
  assert.equal(s.mute.hidden, false); // dev mode shows the mute button

  s.link.sent.length = 0;
  s.link.onMessage({ type: "hello", mode: "production" });
  assert.equal(s.stage.dev, "false");
  assert.equal(s.FM.debug, undefined);
  assert.equal(s.named("panel.close").length, 1);
  s.advance(4000);
  s.FM.activity.emit({ kind: "clear" });
  assert.deepEqual(s.link.sent, []);
});

test("in dev mode the scene reports who controls what every 2 s, and its activity", () => {
  const s = connected();
  s.advance(2000);
  assert.deepEqual(plain(sceneStates(s)), [{
    type: "scene_state",
    estelita: { manual: false, state: "chasing_foam", pose: "standing" },
    // A bare cumbia plays its first style, clásica (#461).
    music: { manual: false, genre: "cumbia", style: "clasica", vibe: "upbeat", bpm: 96 },
    clock: { forced: false, hour: null, speed: 1 },
    mode: "normal",
  }]);
  s.estelita.info = { ...s.estelita.info, asleep: true };
  s.link.sent.length = 0;
  s.advance(2000);
  assert.equal(sceneStates(s)[0].estelita.pose, "asleep");
  // Activity lines are cut to 120 characters, and carry no track unless they are about one.
  s.link.sent.length = 0;
  s.FM.activity.emit({ kind: "estelita_action", action: "x".repeat(200) });
  s.FM.activity.emit({ kind: "unknown" }); // nothing to say: not sent
  const [line] = s.link.sent;
  assert.equal(line.text.length, 120);
  assert.equal("track" in line, false);
});

test("disconnecting hands the music back to the autopilot; a status of autopilot or off does too", () => {
  const s = connected();
  // Connected after a round, in normal mode: the autopilot keeps quiet.
  s.advance(1000);
  assert.equal(s.named("autopilot.proposal").length, 0);

  s.link.onMessage({ type: "status", mode: "autopilot" });
  assert.deepEqual(s.named("overlay.nap"), [[true]]);
  assert.equal(s.stage.mode, "autopilot");
  s.advance(1000);
  assert.equal(s.stage.genre, "lofi");
  // The same proposal is not applied twice.
  s.clear();
  s.advance(1000);
  assert.equal(s.named("music.set").length, 0);

  s.link.onMessage({ type: "status", mode: "normal" });
  s.link.onMessage(ROUND);
  s.link.onMessage({ type: "status", mode: "off" });
  assert.deepEqual(s.named("overlay.nap").at(-1), [false]);
  s.clear();
  s.advance(1000);
  assert.equal(s.stage.genre, "lofi");

  s.link.onMessage({ type: "status", mode: "normal" });
  s.link.onMessage(ROUND);
  s.link.onMessage({ type: "track_sheet", number: 9, sheet: SHEET });
  s.clear();
  s.link.onConnection(false);
  assert.equal(s.stage.connected, "false");
  assert.deepEqual(s.named("overlay.nap"), [[false]]);
  s.advance(1000);
  assert.equal(s.stage.genre, "lofi");
  // Without the controller the scene rolls its own tracks over again.
  const track = Number(s.stage.track);
  s.advance(5 * 60 * 1000 + 1000);
  assert.ok(Number(s.stage.track) > track);
});

test("dev commands: Estelita's actions, the beach's life and the scene", () => {
  const s = connected();
  dev(s, "estelita_act", { action: "bark" });
  dev(s, "life", { kind: "seagulls" });
  dev(s, "life_density", { value: 1.5 });
  dev(s, "life_clear");
  assert.deepEqual(s.named("estelita.act"), [["bark"]]);
  assert.deepEqual(s.named("life.trigger"), [["seagulls"]]);
  assert.deepEqual(s.named("life.setDensity"), [[1.5]]);
  assert.equal(s.named("life.clear").length, 1);
  dev(s, "scene", { waves: 0.2 });
  assert.equal(s.stage.waves, "0.2");
  assert.equal(s.stage.estelita, "chasing_foam");
  dev(s, "scene", { time_of_day: "night" });
  assert.equal(s.stage.timeOfDay, "night");
  assert.equal(s.stage.waves, "0.2");
  // Every command answers with who controls what.
  assert.equal(sceneStates(s).length, 6);
});

test("a state pinned a mano holds through rounds until auto brings the round's back", () => {
  const s = connected();
  dev(s, "estelita_state", { state: "sleeping" });
  assert.equal(s.stage.estelita, "sleeping");
  assert.deepEqual(plain(activity(s).at(-1)), { kind: "estelita_state", state: "sleeping", manual: true });
  s.link.onMessage({ ...ROUND, round: 8, scene: { ...ROUND.scene, estelita: "trotting" } });
  assert.equal(s.stage.estelita, "sleeping");
  assert.equal(sceneStates(s).at(-1).estelita.manual, true);
  dev(s, "estelita_state", { state: "auto" });
  assert.equal(s.stage.estelita, "trotting");
  assert.equal(activity(s).at(-1).manual, false);
});

test("with no scene from a round or the autopilot yet, auto keeps the state she has", () => {
  const s = mainSandbox({ search: "?panel=1", proposal: { music: { genre: "lofi", vibe: "chill", bpm: 80 } } });
  dev(s, "estelita_state", { state: "sitting" });
  dev(s, "estelita_state", { state: "auto" });
  assert.equal(s.stage.estelita, "sitting");
});

test("a friend game moves a pinned state to playing, and leaves an unpinned one alone", () => {
  const s = connected();
  dev(s, "friend_routine", { routine: "chase" });
  assert.equal(s.stage.estelita, "chasing_foam");
  assert.deepEqual(plain(s.named("life.trigger").at(-1)), ["friend_routine", { routine: "chase" }]);
  dev(s, "estelita_state", { state: "sleeping" });
  dev(s, "friend_routine", { routine: "tug" });
  assert.equal(s.stage.estelita, "playing_with_friend");
  assert.equal(sceneStates(s).at(-1).estelita.manual, true);
});

test("the dev center's clock forces the hour and speed, and the real clock comes back", () => {
  const s = connected();
  dev(s, "clock", { hour: 21.5, speed: 60 });
  assert.deepEqual(plain(s.named("clock.setFake")), [[{ hour: 21.5, speed: 60 }]]);
  assert.deepEqual(plain(sceneStates(s).at(-1).clock), { forced: true, hour: 21.5, speed: 60 });
  assert.equal(activity(s).at(-1).kind, "clock");
  dev(s, "clock", { hour: null, speed: 1 });
  assert.deepEqual(s.named("clock.setFake").at(-1), [null]);
  assert.equal(sceneStates(s).at(-1).clock.forced, false);
  dev(s, "clock", { hour: null, speed: 10 });
  assert.equal(sceneStates(s).at(-1).clock.forced, true);
});

test("a clock or time-of-day command starts the palette fade when it arrives, even with no frames painted", () => {
  const s = connected();
  let period = "night";
  s.FM.weatherModel.periodAt = () => period;
  const drawn = () => s.named("beach.draw").at(-1)[1];
  s.frames(1);
  assert.equal(drawn().to.name, "night");
  // The dev center moves the clock to 13:00; an offscreen page paints no frame for 13 s.
  period = "day";
  dev(s, "clock", { hour: 13, speed: 1 });
  s.time.now += 13_000;
  s.time.perf += 13_000;
  s.frames(1);
  assert.equal(drawn().to.name, "day");
  assert.equal(drawn().k, 1);
  // A forced time of day does the same.
  dev(s, "scene", { time_of_day: "night" });
  s.time.now += 13_000;
  s.time.perf += 13_000;
  s.frames(1);
  assert.equal(drawn().to.name, "night");
  assert.equal(drawn().k, 1);
});

// #454: development mirrors when the palette fade and the weather easing are done, so the E2E suite waits on them
// instead of a fixed time; production carries neither attribute.
test("C3 (#454): the settled attributes are development only, and turn false the moment a new hour or weather arrives", () => {
  const prod = connected("production");
  prod.frames(20);
  assert.equal("paletteSettled" in prod.stage, false, "no palette-settled attribute in production");
  assert.equal("weatherSettled" in prod.stage, false, "no weather-settled attribute in production");
  prod.link.onMessage({ type: "weather", description: "nublado", forced: true });
  prod.frames(20);
  assert.equal("paletteSettled" in prod.stage, false);
  assert.equal("weatherSettled" in prod.stage, false);

  const s = connected();
  let period = "night";
  s.FM.weatherModel.periodAt = () => period;
  s.frames(20);
  assert.equal(s.stage.paletteSettled, "true");
  assert.equal(s.stage.weatherSettled, "true");
  // A new hour: false at once, before any frame, and true again only once the fade is done.
  period = "day";
  dev(s, "clock", { hour: 13, speed: 1 });
  assert.equal(s.stage.paletteSettled, "false", "the clock change marks the palette unsettled in the same step");
  s.frames(30);
  assert.equal(s.stage.paletteSettled, "false", "one second into a 12 s fade");
  s.time.now += 13_000;
  s.time.perf += 13_000;
  s.frames(10);
  assert.equal(s.stage.paletteSettled, "true", "the fade is done");
  dev(s, "scene", { time_of_day: "night" });
  assert.equal(s.stage.paletteSettled, "false", "a forced time of day does the same");
  // A new weather: false at once, true once the scene says its easing arrived.
  let eased = false;
  s.FM.skyWeather.settled = () => eased;
  s.link.onMessage({ type: "weather", description: "tormenta", forced: true });
  assert.equal(s.stage.weatherSettled, "false", "the weather message marks the weather unsettled in the same step");
  eased = true;
  s.frames(10);
  assert.equal(s.stage.weatherSettled, "true");
  // A production hello takes both off at once.
  s.link.onMessage({ type: "hello", mode: "production" });
  assert.equal("paletteSettled" in s.stage, false);
  assert.equal("weatherSettled" in s.stage, false);
});

// #465: a scene that reloads while the dev center holds the clock gets it back from the controller's replay,
// right after hello, and shows the forced noon at once even when the real hour is night.
test("C1 (#465): a scene reloaded at real night gets the replayed clock at 12 and shows noon within 2 s", () => {
  const real = require("../scene/clock.js");
  const s = mainSandbox();
  s.time.now = Date.UTC(2026, 9, 21, 3, 0); // 00:00 in Argentina: real night
  // The scene's clock and period, run for real on the sandbox's time.
  Object.assign(s.FM.clock, {
    now: () => real.now(s.time.now),
    setFake: (o) => real.setFake(o, s.time.now),
    argentinaHour: () => real.argentinaHour(real.now(s.time.now)),
  });
  s.FM.weatherModel.periodAt = (h) => real.periodAt(h);
  try {
    s.link.onConnection(true);
    s.link.onMessage({ type: "hello", mode: "development" });
    s.frames(1);
    assert.equal(s.named("beach.draw").at(-1)[1].to.name, "night");
    // The controller's replay: the held clock comes first after hello.
    s.clear();
    s.link.onMessage({ type: "dev", command: "clock", hour: 12, speed: 1 });
    assert.equal(real.hhmm(s.FM.clock.now()), "12:00"); // what the overlay's clock reads
    assert.ok(s.named("overlay.tick").length >= 1, "the overlay's clock is ticked at once");
    s.time.now += 2000;
    s.time.perf += 2000;
    s.frames(1);
    assert.equal(s.named("beach.draw").at(-1)[1].to.name, "day");
    assert.equal(real.periodAt(s.FM.clock.argentinaHour()), "day");
  } finally {
    real.setFake(null);
  }
});

test("music chosen a mano holds through rounds until auto brings the latest back", () => {
  const s = connected();
  dev(s, "music", { genre: "jazz" });
  assert.equal(s.stage.genre, "jazz");
  assert.equal(s.stage.vibe, "upbeat");
  assert.equal(s.stage.bpm, "96");
  dev(s, "music", { vibe: "night", bpm: 70 });
  assert.equal(s.stage.genre, "jazz");
  assert.equal(s.stage.bpm, "70");
  assert.deepEqual(plain(activity(s).at(-1)), { kind: "music", genre: "jazz", vibe: "night", bpm: 70, manual: true });
  s.link.onMessage({ ...ROUND, round: 8, music: { genre: "rock", vibe: "chill", bpm: 100 } });
  assert.equal(s.stage.genre, "jazz");
  dev(s, "music", { auto: true });
  assert.equal(s.stage.genre, "rock");
  assert.equal(activity(s).at(-1).manual, false);
  assert.equal(sceneStates(s).at(-1).music.manual, false);
});

test("C3 (#461): a style chosen a mano plays and is reported, stays with its genre and goes with another", () => {
  const s = connected();
  dev(s, "music", { genre: "cumbia", style: "villera", vibe: "upbeat" });
  assert.equal(sceneStates(s).at(-1).music.style, "villera");
  dev(s, "music", { bpm: 100 });
  assert.equal(sceneStates(s).at(-1).music.style, "villera", "a bpm keeps the style");
  s.link.reported.length = 0;
  s.advance(5000);
  const report = s.link.reported.filter((m) => m.type === "music_state").at(-1);
  assert.deepEqual({ genre: report.genre, style: report.style, vibe: report.vibe }, { genre: "cumbia", style: "villera", vibe: "upbeat" });
  dev(s, "music", { genre: "reggae" });
  assert.equal("style" in sceneStates(s).at(-1).music, false, "reggae has no styles");
  s.advance(5000);
  assert.equal("style" in s.link.reported.filter((m) => m.type === "music_state").at(-1), false);
  // A style that is not the genre's (scene/dev.js refuses it first) never sticks to it.
  dev(s, "music", { genre: "jazz", style: "villera" });
  assert.equal(s.stage.genre, "jazz");
  assert.equal("style" in sceneStates(s).at(-1).music, false);
});

test("music auto with nothing to go back to keeps what plays", () => {
  const s = mainSandbox({ search: "?panel=1", proposal: { scene: { waves: 0.4, estelita: "sitting", time_of_day: "auto" } } });
  dev(s, "music", { genre: "jazz" });
  dev(s, "music", { auto: true });
  assert.equal(s.stage.genre, "jazz");
});

test("next track and reset start our own track; reset brings a fresh stream", () => {
  const s = connected();
  const track = Number(s.stage.track);
  dev(s, "next_track");
  assert.equal(s.stage.track, String(track + 1));
  dev(s, "estelita_state", { state: "sleeping" });
  dev(s, "music", { genre: "jazz" });
  dev(s, "clock", { hour: 3, speed: 2 });
  s.panelApi.setAutopilot(false);
  s.clear();
  dev(s, "reset");
  assert.deepEqual(s.named("clock.setFake"), [[null]]);
  assert.equal(s.named("life.clear").length, 1);
  assert.deepEqual(s.named("life.setDensity"), [[null]], "back to the saved density (#530)");
  assert.deepEqual(plain(s.named("overlay.greetings")), [[[]]]);
  assert.deepEqual(s.named("overlay.screen"), [[""]]);
  assert.deepEqual(s.named("overlay.nap"), [[false]]);
  // The autopilot's choice for this hour, nothing held a mano, and track 1 again.
  assert.equal(s.stage.estelita, "watching_sea");
  assert.equal(s.stage.genre, "lofi");
  assert.equal(s.stage.track, "1");
  assert.equal(s.stage.round, "");
  assert.equal(s.stage.visit, "");
  assert.equal(s.stage.mode, "normal");
  assert.deepEqual(plain(sceneStates(s).at(-1)), {
    type: "scene_state",
    estelita: { manual: false, state: "watching_sea", pose: "standing" },
    music: { manual: false, genre: "lofi", vibe: "chill", bpm: 80 },
    clock: { forced: false, hour: null, speed: 1 },
    mode: "normal",
  });
});

test("mute from the dev center starts the audio when it has to, and sets Tone's mute", async () => {
  const { Tone, destination } = fakeTone();
  const s = connected("development", { Tone });
  s.music.running = false;
  dev(s, "mute", { muted: false });
  await s.flush();
  assert.equal(s.named("music.start").length, 1);
  assert.equal(destination.mute, false);
  dev(s, "mute", { muted: true });
  await s.flush();
  assert.equal(destination.mute, true);
  assert.equal(s.mute.attributes["aria-pressed"], "true");
  assert.equal(s.mute.attributes["aria-label"], "Activar sonido");
  assert.equal(s.named("music.start").length, 1);
  // Without Tone loaded it only syncs the button.
  const bare = connected();
  bare.music.running = true;
  dev(bare, "mute", { muted: true });
  await bare.flush();
  assert.equal(bare.named("music.start").length, 0);
  assert.equal(bare.mute.attributes["aria-pressed"], "false");
});

test("the mute button starts blocked audio, then toggles; on air it hides once the audio runs", async () => {
  const { Tone, destination } = fakeTone();
  const s = mainSandbox({ Tone });
  await s.flush();
  // music.start resolved at boot: on air the button hides.
  assert.equal(s.mute.hidden, true);
  assert.equal(s.mute.attributes["aria-label"], "Silenciar");
  s.music.running = false; // the browser blocked it
  s.advance(800); // the late sync
  assert.equal(s.mute.hidden, false);
  assert.equal(s.mute.attributes["aria-pressed"], "true");
  destination.mute = true;
  await s.muteListeners.click();
  assert.equal(s.music.running, true);
  assert.equal(destination.mute, false);
  await s.muteListeners.click();
  assert.equal(destination.mute, true);
  assert.equal(s.mute.attributes["aria-pressed"], "true");
  await s.muteListeners.click();
  assert.equal(destination.mute, false);
});

test("the watchdog starts a track for what should play when the music goes silent", () => {
  const { Tone, destination } = fakeTone();
  const s = connected("development", { Tone });
  destination.mute = true;
  s.advance(250);
  const [[check]] = s.named("watchdog.check");
  assert.deepEqual(plain(check), { at: s.time.now, db: -20, running: true, muted: true, behind: false });
  assert.equal(s.named("music.playSheet").length, 0);
  s.watchdog.silent = true;
  s.advance(250);
  assert.equal(s.named("music.playSheet").length, 1);
  assert.deepEqual(plain(activity(s).map(({ kind, genre, vibe }) => ({ kind, genre, vibe }))), [{ kind: "watchdog", genre: "cumbia", vibe: "upbeat" }]);
  assert.equal(mainSandbox().named("watchdog.check").length, 0);
});

test("the debug panel drives the scene by hand and can hand it back to the autopilot", () => {
  const s = mainSandbox({ search: "?panel=1" });
  const api = s.panelApi;
  api.apply({ scene: { waves: 0.1, estelita: "sitting", time_of_day: "dawn" } });
  assert.equal(s.stage.estelita, "sitting");
  assert.equal(api.state.autopilotEnabled, false);
  s.advance(1000);
  assert.equal(s.stage.estelita, "sitting"); // the autopilot stays off
  api.setAutopilot(true);
  assert.equal(s.stage.estelita, "watching_sea");
  api.message({ type: "greetings", items: [] });
  assert.equal(s.named("overlay.greetings").length, 1);
  const track = Number(s.stage.track);
  api.nextTrack();
  assert.equal(s.stage.track, String(track + 1));
});

test("?demo=1 shows a round and greetings and keeps the autopilot off", () => {
  const s = mainSandbox({ search: "?demo=1" });
  assert.equal(s.stage.round, "32");
  assert.equal(s.stage.genre, "cumbia");
  assert.equal(s.named("overlay.greetings")[0][0].length, 2);
  s.advance(1000);
  assert.equal(s.stage.genre, "cumbia");
});

test("the frame loop skips early frames, eases toward the targets and throttles the overlay and the sea", () => {
  const s = connected();
  const state = s.panelApi.state;
  s.frames(1, 10); // too soon after the last frame: nothing drawn
  assert.equal(s.named("beach.draw").length, 0);
  assert.equal(s.rafCount, 1); // but the loop goes on
  const waves = state.waves;
  s.frames(1, 40);
  assert.equal(s.named("beach.draw").length, 1);
  assert.ok(state.waves > waves && state.waves < 0.8);
  // The steps are clamped at 0.1 s: one long pause never jumps to the target.
  const gap = state.target.waves - state.waves;
  s.frames(1, 5000);
  assert.ok(Math.abs(state.target.waves - state.waves - gap * Math.exp(-0.1 / 1.6)) < 1e-9);
  s.clear();
  s.frames(12, 50); // 600 ms: the overlay only past 200 ms since the last, the sea past 100 ms
  assert.equal(s.named("beach.draw").length, 12);
  assert.equal(s.named("overlay.update").length, 2);
  assert.equal(s.named("music.sea").length, 4);
  const [[, boxes]] = s.named("overlay.update");
  assert.equal(boxes.length, 1);
  s.life.obstacles = [{ x: 610, y: 500 }, { x: 1200, y: 100 }];
  s.clear();
  s.frames(8);
  assert.equal(s.named("overlay.update")[0][1].length, 2);
  // Ten seconds on, the waves and the bpm are there.
  s.frames(300);
  assert.ok(Math.abs(state.waves - 0.8) < 0.01);
  assert.ok(Math.abs(state.bpm - 96) < 0.1);
});

test("the frame budget: after a long frame the next ones skip the shadows, half the rain and every other sea update, then come back", () => {
  const s = connected();
  s.frames(1, 40);
  const shadows = () => s.named("life.draw").filter((c) => c[3] === "shadows").length;
  const leanFronts = () => s.named("skyWeather.drawFront").filter((c) => c[3] && c[3].lean).length;
  assert.equal(shadows(), 1, "a cheap frame draws everything");
  assert.equal(leanFronts(), 0);
  s.time.drawMs = 30; // over the 20 ms budget
  s.frames(1, 40);
  s.time.drawMs = 0;
  s.clear();
  s.frames(10, 110); // every frame past the sea's 100 ms
  assert.equal(s.named("beach.draw").length, 10, "the beach, Estelita and the people always draw");
  assert.equal(s.named("estelita.draw").length, 10);
  assert.equal(shadows(), 0, "no shadows while lean");
  assert.equal(leanFronts(), 10, "the rain's particles lean");
  assert.equal(s.named("music.sea").length, 5, "every other sea update");
  s.frames(30, 40); // back under the budget long enough
  s.clear();
  s.frames(1, 40);
  assert.equal(shadows(), 1, "full again");
  assert.equal(leanFronts(), 0);
});

test("the sky fades between periods: auto follows the real daylight, a forced time of day skips it", () => {
  const s = connected();
  s.frames(1, 40);
  const [[first]] = s.named("beach.draw").map((c) => c.slice(1));
  assert.equal(first.from.name, "day");
  assert.equal(first.k, 1);
  assert.equal(s.named("weatherModel.periodAt").length, 1);
  dev(s, "scene", { time_of_day: "night" });
  s.clear();
  s.frames(1, 40); // the fade started with the command: the next frame is already on its way to the night
  s.frames(1, 200); // a little further into the fade
  const draws = s.named("beach.draw").map((c) => c[1]);
  assert.equal(draws[0].to.name, "night");
  assert.equal(draws[1].to.name, "night");
  assert.ok(draws[0].k > 0 && draws[0].k < draws[1].k && draws[1].k < 1);
  assert.equal(s.named("weatherModel.periodAt").length, 0);
  s.frames(400);
  assert.equal(s.named("beach.draw").at(-1)[1].k, 1);
});

test("C2: a malformed message from the controller is ignored and the scene keeps running", () => {
  const s = mainSandbox({ realSocket: true });
  const [socket] = s.sockets;
  socket.readyState = 1;
  socket.onopen();
  const send = (data) => socket.onmessage({ data: typeof data === "string" ? data : JSON.stringify(data) });
  send({ type: "hello", mode: "production" });
  const watched = () => s.calls.filter(([name]) => name.startsWith("overlay.") || name.startsWith("music.")).length;
  let round = 10;
  const bad = [
    "not json {",
    { type: "earthquake", magnitude: 9 },
    { ...ROUND, round: 0, scene: { waves: 7, estelita: "flying", time_of_day: "noon" }, music: { genre: "polka", vibe: "chill", bpm: 9999 } },
    { type: "dev", command: "estelita_state", state: "sleeping" }, // a dev command while not in dev mode
    { type: "dev", command: "music", genre: "jazz" },
    null,
    [ROUND],
  ];
  for (const message of bad) {
    const stage = { ...s.stage };
    const calls = watched();
    assert.doesNotThrow(() => send(message));
    assert.deepEqual({ ...s.stage }, stage, JSON.stringify(message));
    assert.equal(watched(), calls, JSON.stringify(message));
    // A valid round right after still applies.
    round += 1;
    const genre = round % 2 ? "jazz" : "cumbia";
    send({ ...ROUND, round, music: { ...ROUND.music, genre } });
    assert.equal(s.stage.round, String(round));
    assert.equal(s.stage.genre, genre);
    // And the clock and the frames keep firing.
    const ticks = s.named("overlay.tick").length;
    const draws = s.named("beach.draw").length;
    s.advance(1000);
    s.frames(2, 40);
    assert.ok(s.named("overlay.tick").length > ticks);
    assert.ok(s.named("beach.draw").length > draws);
    assert.equal(s.rafCount, 1);
  }
  assert.equal(s.estelita.info.asleep, false);
  assert.equal(s.named("estelita.act").length, 0);
  // Production: nothing reported back but the music's state (for the music watchdog).
  assert.deepEqual(socket.sent.filter((m) => m.type !== "music_state"), []);
});

test("each thunder of the storm reaches the sound effects with its flash's strength", () => {
  const s = mainSandbox();
  const [[listener]] = s.named("weather.onThunder");
  listener({ strength: 0.7 });
  assert.deepEqual(s.named("sfx.thunder"), [[0.7]]);
});

// The watchdog's ladder as main.js wires it (#347): the engine restart plays the controller's sheet if it still
// fits, the reload is stamped and happens once, and the controller hears the music's state in every mode.
test("the watchdog's ladder: a rebuild on a new audio context with the controller's sheet, then one stamped reload", () => {
  const { Tone } = fakeTone();
  const s = connected("production", { Tone });
  s.link.onMessage({ type: "track_sheet", number: 12, sheet: SHEET });
  s.clear();
  s.watchdog.silent = "rebuild";
  s.advance(250);
  const [[sheet, started]] = s.named("music.rebuild");
  assert.deepEqual(plain(sheet), SHEET, "the controller's sheet still fits");
  started();
  assert.equal(activity(s).at(-1).kind, "track_started");
  assert.equal(activity(s).find((e) => e.kind === "watchdog").stage, "rebuild");
  const report = s.link.reported.at(-1);
  assert.equal(report.type, "music_state");
  assert.deepEqual(plain(report.recovery), { stage: "rebuild", at: s.time.now });
  // A sheet that no longer fits: ours.
  s.director.sheet = "skip";
  s.clear();
  s.advance(250);
  assert.equal(s.named("music.rebuild").at(-1)[0].title, "Tema local");
  assert.equal(s.named("music.rebuild").at(-1)[1], undefined);
  s.watchdog.silent = "reload";
  s.advance(250);
  assert.equal(s.storage.get("fm.musicReload"), String(s.time.now - 0), "stamped before it goes");
  assert.equal(s.named("location.reload").length, 0);
  s.watchdog.silent = false;
  s.advance(400);
  assert.equal(s.named("location.reload").length, 1);
  assert.equal(s.watchdog.options.canReload(s.time.now), false, "not again within 10 minutes");
  assert.equal(s.watchdog.options.canReload(s.time.now + 600_000), true);
});

test("a reloaded page tells the controller it came from a reload; without storage the music is rebuilt instead", () => {
  const at = 1_700_000_000_000 - 30_000;
  const s = mainSandbox({ sessionStorage: { "fm.musicReload": String(at) } });
  s.link.onConnection(true);
  s.advance(5000);
  assert.deepEqual(plain(s.link.reported.at(-1).recovery), { stage: "reload", at });
  const old = mainSandbox({ sessionStorage: { "fm.musicReload": String(at - 3_600_000) } });
  old.advance(5000);
  assert.equal(old.link.reported.at(-1).recovery, undefined, "an old reload is not news");
  const full = mainSandbox({ storageFull: true });
  full.watchdog.silent = "reload";
  full.advance(250);
  assert.equal(full.named("location.reload").length, 0);
  assert.equal(full.named("music.rebuild").length, 1);
  assert.equal(full.link.reported.at(-1).recovery.stage, "rebuild");
  const none = mainSandbox({ noStorage: true });
  assert.equal(none.watchdog.options.canReload(none.time.now), true, "no stamp to read");
  none.watchdog.silent = "reload";
  none.advance(250);
  assert.equal(none.named("music.rebuild").length, 1, "no storage: no reload");
});

test("every 5 s, in every mode, the music's state goes to the controller: levels, states and times only", () => {
  const { Tone } = fakeTone();
  const s = connected("production", { Tone });
  s.music.running = true;
  s.music.level = -Infinity;
  s.music.transport = "paused";
  s.advance(60_000); // past the fade-in of the first track
  s.link.reported.length = 0;
  s.advance(5000);
  const [report] = plain(s.link.reported);
  // Levels, states and times, and the music that plays by its catalog values (#461).
  const named = { genre: report.genre, style: report.style, vibe: report.vibe, bpm: report.bpm };
  assert.deepEqual(Object.keys(report).sort(), ["behind", "bpm", "clockRatio", "db", "genre", "instruments", "late", "playing", "running", "scene", "style", "transport", "type", "vibe"]);
  assert.deepEqual({ ...report, scene: undefined, ...named }, { type: "music_state", running: true, transport: "paused", db: null, playing: false, late: 0, behind: false, clockRatio: 1, instruments: [], scene: undefined, ...named });
  assert.ok(s.FM.catalog.GENRES.includes(report.genre) && s.FM.catalog.STYLES[report.genre].includes(report.style) && s.FM.catalog.VIBES.includes(report.vibe));
  assert.equal(validateSceneReport(report).genre, report.genre, "the controller accepts it");
  assert.equal(report.scene.embed, "standalone");
  s.music.level = -20;
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).playing, true);
  assert.equal(s.link.reported.at(-1).db, -20);
  // `playing` is the meter alone: a track fading in over a silent bus is reported silent (the hold is the page's).
  s.music.level = -Infinity;
  s.link.onMessage({ type: "track_sheet", number: 13, sheet: SHEET });
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).playing, false);
});

test("C1 (#462): the music's state names the instruments that played lately, in every mode, and none for a library track", () => {
  const { Tone } = fakeTone();
  const s = connected("production", { Tone });
  s.music.running = true;
  s.music.voices = [
    { part: "comp", instrument: "nylon", source: "sample", gainDb: -12 },
    { part: "lead", instrument: "flute", source: "synth", gainDb: null },
  ];
  s.link.reported.length = 0;
  s.advance(5000);
  assert.deepEqual(plain(s.link.reported.at(-1).instruments), [
    { part: "comp", instrument: "nylon", source: "samples" },
    { part: "lead", instrument: "flute", source: "synth" },
  ]);
  s.music.current = { kind: "library", id: "jazz-tranqui-03", title: "x" };
  s.advance(5000);
  assert.deepEqual(plain(s.link.reported.at(-1).instruments), []);
});

test("C1 (#462): a track that starts reports at once, and again as soon as its first instruments play, not only on the 5 s timer", () => {
  const { Tone } = fakeTone();
  const s = connected("production", { Tone });
  s.music.running = true;
  s.advance(60_000);
  s.link.onMessage({ type: "track_sheet", number: 21, sheet: SHEET });
  const onStart = s.calls.filter((c) => c[0] === "music.playSheet").at(-1)[2];
  const states = () => s.link.reported.filter((r) => r.type === "music_state");
  s.link.reported.length = 0;
  s.music.voices = [];
  onStart();
  assert.equal(states().length, 1, "at once");
  // Nothing new played: no report until the instruments change.
  s.advance(1500);
  assert.equal(states().length, 1);
  s.music.voices = [{ part: "perc", instrument: "kick", source: "sample", gainDb: -10 }];
  s.advance(750);
  assert.equal(states().length, 2);
  assert.deepEqual(plain(states().at(-1).instruments), [{ part: "perc", instrument: "kick", source: "samples" }]);
  s.music.voices = [...s.music.voices, { part: "comp", instrument: "nylon", source: "synth", gainDb: null }];
  s.advance(750);
  assert.equal(states().length, 3);
  // Past the track's first 6 s only the 5 s timer reports: once in any 5 s, whatever changed.
  s.advance(3000);
  const count = states().length;
  s.music.voices = [...s.music.voices, { part: "lead", instrument: "flute", source: "synth", gainDb: null }];
  s.advance(5000);
  assert.equal(states().length, count + 1, "the timer's report alone");
  assert.equal(states().at(-1).instruments.length, 3);
});

test("the feet on the sand can be read only after a development hello (#703)", () => {
  const dev = connected("development", { Tone: fakeTone().Tone });
  dev.estelita.feet = [{ id: "estelita:fl", X: 1, Z: 9, down: true }];
  dev.life.feet = [{ id: "person:4:left", X: 2, Z: 9, down: false }];
  assert.deepEqual(plain(dev.FM.devProbe.feet()), [{ id: "estelita:fl", X: 1, Z: 9, down: true }, { id: "person:4:left", X: 2, Z: 9, down: false }], "Estelita's and everyone's");
  const prod = connected("production", { Tone: fakeTone().Tone });
  assert.equal(prod.FM.devProbe, undefined);
});

test("C1 (#462): the music probe exists only after a development hello", () => {
  const { Tone } = fakeTone();
  const dev = connected("development", { Tone });
  dev.music.level = -30;
  dev.music.voices = [{ part: "bass", instrument: "upright", source: "sample", gainDb: -8 }];
  const probe = dev.FM.devProbe;
  assert.equal(probe.level(), -30);
  assert.equal(probe.silentDb, dev.FM.director.SILENT_DB);
  assert.deepEqual(plain(probe.instruments()), [{ part: "bass", instrument: "upright", source: "samples" }]);
  assert.equal(probe.genre().genre, dev.FM.debug.state().target.genre);
  const prod = connected("production", { Tone: fakeTone().Tone });
  assert.equal(prod.FM.devProbe, undefined);
});

test("C4: the music's state carries the late notes of the last minute, the engine's counter", () => {
  const { Tone } = fakeTone();
  const s = connected("production", { Tone });
  s.music.running = true;
  s.music.late = 4;
  s.link.reported.length = 0;
  s.advance(5000);
  const report = s.link.reported.at(-1);
  assert.equal(report.type, "music_state");
  assert.equal(report.late, 4);
  s.music.late = 0;
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).late, 0);
});

// The beach log (#332) goes out in production too, through the socket's report (every mode), from a timer.
test("production: a person entering the beach is reported as a beach-log line, off the frame loop", () => {
  const s = connected("production");
  s.link.reported.length = 0;
  s.FM.activity.emit({ kind: "person", style: "jog", dir: -1, greets: false, name: "Ana" });
  s.FM.activity.emit({ kind: "clock", hour: 21, speed: 1 }); // dev-only: never in the log
  assert.deepEqual(s.link.reported.filter((m) => m.type === "beach_log"), [], "queued, not sent from the emitting frame");
  s.advance(3000);
  assert.deepEqual(plain(s.link.reported.filter((m) => m.type === "beach_log")), [{ type: "beach_log", kind: "person", text: "← Pasa alguien corriendo" }]);
  assert.deepEqual(s.link.sent, [], "nothing else goes back in production");
});

test("the socket's report carries the music's state and the beach log in every mode, nothing else", () => {
  const s = mainSandbox({ realSocket: true });
  const [socket] = s.sockets;
  socket.readyState = 1;
  socket.onopen();
  socket.onmessage({ data: JSON.stringify({ type: "hello", mode: "production" }) });
  socket.sent.length = 0;
  s.FM.activity.emit({ kind: "fisherman" });
  s.advance(2000);
  assert.deepEqual(plain(socket.sent.filter((m) => m.type !== "music_state")), [{ type: "beach_log", kind: "fisherman", text: "Llega un pescador al muelle" }]);
});

// #530: "Estelita y la playa" reaches the beach's life and the autopilot's step for Estelita's activities.
test("the beach settings from the controller set the beach's life and Estelita's step on autopilot", () => {
  const s = connected("production");
  s.clear();
  s.link.onMessage({ type: "beach", estelitaEverySec: 300, lifeDensity: 0.5, peopleMax: 3, friends: false, friendPauseMin: 12 });
  assert.deepEqual(plain(s.named("life.setBeach")), [[{ density: 0.5, peopleMax: 3, friends: false, friendPauseMin: 12 }]]);
  s.link.onMessage({ type: "status", mode: "autopilot" });
  s.advance(60_000);
  const steps = s.named("autopilot.currentBlock");
  assert.ok(steps.length > 0, "the autopilot ran");
  for (const args of steps) assert.equal(args[1], 300, "with the saved step");
});

test("the holiday banner's message reaches the overlay whole (#690)", () => {
  const s = connected("production");
  const banner = { type: "banner", enabled: true, texts: ["¡Feliz 2027!"], color: "dorado", from: "2027-01-01", to: "2027-01-03" };
  s.link.onMessage(banner);
  assert.deepEqual(plain(s.named("overlay.banner")), [[banner]]);
});

test("every painted frame moves the holiday banner by its own time, not only the overlay's passes (#690)", () => {
  const s = connected("production");
  s.frames(10);
  const moved = s.named("overlay.moveBanner").map(([dt]) => dt);
  assert.equal(moved.length, 10);
  assert.ok(s.named("overlay.update").length < 10, "the overlay's pass is not every frame");
  for (const dt of moved.slice(1)) assert.ok(Math.abs(dt - 1 / 30) < 0.001, `a frame of ${dt} s`);
});
