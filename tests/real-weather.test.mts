import test from "node:test";
import assert from "node:assert/strict";
import { RoundRunner, type WeatherMessage } from "../controller/round.ts";
import { decide, readAsk, stormKeepsVisits, tally, templateReply, type State } from "../controller/decide.ts";
import type { ChatMessage } from "../controller/chat.ts";
import clock from "../scene/clock.js";

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

const sunny: WeatherMessage = {
  type: "weather", temperature: 26, description: "despejado", code: 0, cloud: 5,
  precipitation: { rain: 0, showers: 0, snow: 0 }, wind: { speed: 6, direction: 90, gusts: 10 },
  visibility: 40000, isDay: true, sunrise: "05:49", sunset: "19:12",
};
const storm: WeatherMessage = { ...sunny, description: "tormenta", code: 95, cloud: 100, precipitation: { rain: 6, showers: 2, snow: 0 }, wind: { speed: 60, direction: 120, gusts: 90 } };

const state = (weather: WeatherMessage | null, waves = 0.5): State => ({
  round: 1, scene: { waves, estelita: "watching_sea", time_of_day: "auto" }, music: { genre: "lofi", vibe: "chill", bpm: 80 }, screen: "", now: 0, weather,
});
const asks = (...texts: string[]) => texts.map((text, i) => readAsk({ author: `@v${i}`, text }).ask);

test("the chat cannot change the time of day: it is always real time, and the reply says so", () => {
  const o = decide(tally(asks("que se haga de noche", "noche porfa", "de noche!")), state(sunny));
  assert.equal(o.decision.scene.time_of_day, "auto");
  assert.ok(!o.changes.some((c) => c.field === "scene.time_of_day"));
  assert.deepEqual(o.realTime.map((r) => r.asked), ["night"]);
  assert.match(templateReply(o, { names: [], tier: "none" }, 3) || "", /Mar de Ajó en vivo/);
});

test("waves follow the chat within what the weather allows", () => {
  const calm = decide(tally(asks("más olas", "mas olas!!", "olas grandes")), state(sunny, 0.5));
  assert.ok(calm.decision.scene.waves <= 0.6, "a calm day caps the swell");
  const rough = decide(tally(asks("menos olas", "mar calmo")), state(storm, 0.8));
  assert.ok(rough.decision.scene.waves >= 0.75, "a storm brings big waves anyway");
  const quiet = decide(tally([]), state(storm, 0.3));
  assert.ok(quiet.decision.scene.waves >= 0.75, "a storm raises the waves even if nobody asks");
  const none = decide(tally(asks("más olas", "mas olas!!", "olas grandes")), state(null, 0.5));
  assert.equal(none.decision.scene.waves, 0.8, "no reading: the chat decides");
});

test("the brain is told it is real time and what the weather is", async () => {
  const inputs: any[] = [];
  const sent: any[] = [];
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return { ok: true, durationMs: 5, decision: { resolved: [], screen: "En vivo", chat_reply: "En Mar de Ajó es de día y está soleado, esto es en vivo." } };
    },
    broadcast: (m) => sent.push(m),
    reply: () => {},
    now: () => Date.parse("2026-10-24T17:00:00Z"),
    maxPerHour: 20,
    weather: () => sunny,
  });
  runner.receive(msg("@a", "que se haga de noche"));
  runner.receive(msg("@b", "noche porfa"));
  runner.receive(msg("@c", "de noche!"));
  await runner.runRound();
  assert.equal(inputs[0].current_state.real_time, true);
  assert.equal(inputs[0].current_state.weather.description, "despejado");
  assert.equal(runner.scene.time_of_day, "auto");
});

test("a simulated clock and weather reach the brain: its reply matches the screen", async () => {
  const fog: WeatherMessage = { ...sunny, description: "niebla", code: 45, cloud: 100, visibility: 400, forced: true };
  const inputs: any[] = [];
  const runner = new RoundRunner({
    brain: async (input) => {
      inputs.push(input);
      return { ok: true, durationMs: 5, decision: { resolved: [], screen: "En vivo", chat_reply: "Mediodía con niebla en Mar de Ajó." } };
    },
    broadcast: () => {},
    reply: () => {},
    now: () => Date.now(),
    maxPerHour: 20,
    weather: () => fog,
  });
  clock.setFake({ hour: 12, speed: 1 });
  try {
    runner.receive(msg("@a", "que se haga de noche"));
    await runner.runRound();
  } finally {
    clock.setFake(null);
  }
  assert.equal(inputs[0].argentina_time, "12:00");
  assert.equal(inputs[0].current_state.period, "day");
  assert.equal(inputs[0].current_state.weather.description, "niebla");
});

// #619: what the chat asks of her goes through her line (controller/estelita-line.ts) as soon as it is read.
function lineRunner(weather: WeatherMessage | null, estelita = "sitting") {
  const sent: any[] = [];
  const replies: string[] = [];
  let now = Date.parse("2026-10-24T17:00:00Z");
  const runner = new RoundRunner({
    brain: async () => ({ ok: false, error: "down", usageLimit: false, durationMs: 1 }),
    broadcast: (m) => sent.push(m),
    reply: (text) => {
      replies.push(text);
    },
    now: () => now,
    maxPerHour: 20,
    weather: () => weather,
  });
  runner.scene = { ...runner.scene, estelita };
  const ask = (text: string) => {
    runner.receive(msg(`@v${++next}`, text));
    now += 2_000;
    runner.playInteraction();
  };
  return { runner, sent, replies, ask, outings: () => sent.filter((m) => m.type === "estelita_outing").map((m) => m.state) };
}

test("sleeping is fine in a storm (she sleeps under the umbrella), and dry weather lets her go with no outing", () => {
  const sleep = lineRunner(storm);
  sleep.ask("que duerma Estelita");
  assert.equal(sleep.runner.scene.estelita, "sleeping");
  const dry = lineRunner(sunny);
  dry.ask("que persiga la espuma");
  assert.equal(dry.runner.scene.estelita, "chasing_foam");
  assert.deepEqual(dry.outings(), []);
});

// #618: rain, drizzle or snow is no wall: a request that takes her out starts as on a dry day, and the scene is told
// to take her out from under the umbrella.
const rain: WeatherMessage = { ...sunny, description: "lluvia", code: 61, cloud: 90, precipitation: { rain: 1.2, showers: 0, snow: 0 } };
const drizzle: WeatherMessage = { ...sunny, description: "llovizna", code: 53, precipitation: { rain: 0.03, showers: 0, snow: 0 } };
const snow: WeatherMessage = { ...sunny, description: "nieve", code: 73, temperature: 0, precipitation: { rain: 0, showers: 0, snow: 1 } };
const OUT: [string, string][] = [["que pasee Estelita", "trotting"], ["que corra Estelita", "chasing_foam"], ["que mire el mar Estelita", "watching_sea"]];

test("C1: in rain, drizzle or snow the states that take her out start from the line and name the outing", () => {
  for (const weather of [rain, drizzle, snow]) {
    for (const [text, value] of OUT) {
      const r = lineRunner(weather);
      r.ask(text);
      assert.equal(r.runner.scene.estelita, value, `${weather.description}: ${value} applied`);
      assert.deepEqual(r.outings(), [value], `${weather.description}: ${value} names the outing`);
    }
  }
  // Dry: no outing to signal; a state that stays in (sleeping) neither.
  const dry = lineRunner(sunny);
  dry.ask("que pasee Estelita");
  assert.deepEqual(dry.outings(), []);
  const asleep = lineRunner(rain);
  asleep.ask("que duerma Estelita");
  assert.deepEqual(asleep.outings(), []);
});

test("C1: the scene accepts an outing only for a state that takes her out, and keeps nothing else", async () => {
  const { default: messages } = await import("../scene/messages.js");
  for (const state of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
    assert.deepEqual(messages.validate({ type: "estelita_outing", state, author: "@x", text: "hi" }), { type: "estelita_outing", state });
  }
  for (const state of ["sleeping", "sitting", "<b>", 3, undefined]) assert.equal(messages.validate({ type: "estelita_outing", state }), null);
});

test("C3: in the rain asking again for the state already on starts a new outing, never dropped as already so", () => {
  for (const [text, value] of OUT) {
    const r = lineRunner(rain, value);
    r.ask(text);
    assert.deepEqual(r.outings(), [value], `${value}: a new outing all the same`);
  }
});

// #631: a storm is no wall either: a request that takes her out starts at once and names the outing, as in the rain.
// The chat can ask for 3 of the 4 states of OUTDOOR ("playing_with_friend" is the scene's, never asked); the scene's
// test in tests/life.test.js covers all 4.
test("#631 C1: in a storm each state that takes her out starts from the line at once and names the outing", () => {
  for (const [text, value] of OUT) {
    const r = lineRunner(storm);
    r.ask(text);
    assert.equal(r.runner.scene.estelita, value, `${text}: applied`);
    assert.deepEqual(r.outings(), [value], `${text}: names the outing`);
  }
  // Asking again for the state already on starts a new outing in a storm too.
  const again = lineRunner(storm, "trotting");
  again.ask("que pasee Estelita");
  assert.deepEqual(again.outings(), ["trotting"]);
});

test("C6: in a storm a visit is answered with the storm (until #631 C4)", () => {
  // A visit: the storm's answer instead of the visit's line.
  const quiet = decide({}, { ...state(storm), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } }, "scene");
  const visit = stormKeepsVisits(quiet, 1, storm);
  assert.deepEqual(visit.sheltered, [{ asked: "visit", votes: 1 }]);
  const reply = templateReply(visit, { names: ["Ana"], tier: "few" }, 1) || "";
  assert.match(reply, /tormenta/);
  assert.doesNotMatch(reply, /pasa a saludar/);
  // In the rain with no storm, or with no visit, nothing is added.
  assert.deepEqual(stormKeepsVisits(quiet, 1, rain).sheltered, []);
  assert.deepEqual(stormKeepsVisits(quiet, 0, storm).sheltered, []);
});

test("#631: a pass in a storm greets the visitor as in the rain, never answering with the storm", async () => {
  const reply = async (weather: WeatherMessage) => {
    const replies: string[] = [];
    const runner = new RoundRunner({
      brain: async () => ({ ok: false, error: "down", durationMs: 1 }),
      broadcast: () => {},
      reply: (text) => {
        replies.push(text);
      },
      now: () => Date.parse("2026-10-24T17:00:00Z"),
      maxPerHour: 20,
      weather: () => weather,
    });
    runner.receive(msg("@a", "soy Ana y le tiro la pelota a estelita"));
    await runner.runPass();
    return replies[0] || "";
  };
  for (const weather of [storm, rain]) {
    const said = await reply(weather);
    assert.doesNotMatch(said, /tormenta/, `${weather.description}: ${said}`);
    assert.match(said, /Ana/, `${weather.description}: ${said}`);
  }
});
