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

test("in a storm the chat cannot take her out from under the umbrella; the reply says why, warmly", () => {
  for (const weather of [storm]) {
    const o = decide(tally(asks("que persiga la espuma", "que corra!", "que juegue con un perrito")), { ...state(weather), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } });
    assert.equal(o.decision.scene.estelita, "sitting", `${weather.description}: she stays sheltered`);
    assert.ok(o.sheltered.length >= 1, `${weather.description}: the request is reported as sheltered`);
    assert.match(templateReply(o, { names: [], tier: "none" }, 3) || "", /sombrilla/);
  }
  // Sleeping is fine in the rain (she sleeps under the umbrella); and dry weather lets her go.
  const sleep = decide(tally(asks("que duerma", "a dormir", "siesta")), { ...state(storm), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } });
  assert.equal(sleep.decision.scene.estelita, "sleeping");
  const dry = decide(tally(asks("que persiga la espuma", "que corra!", "que persiga la espuma!")), { ...state(sunny), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } });
  assert.equal(dry.decision.scene.estelita, "chasing_foam");
  assert.deepEqual(dry.sheltered, []);
});

// #618: rain, drizzle or snow is no wall: a vote that takes her out is applied as on a dry day, and the pass names
// the outing it asked for, so the scene takes her out from under the umbrella.
const rain: WeatherMessage = { ...sunny, description: "lluvia", code: 61, cloud: 90, precipitation: { rain: 1.2, showers: 0, snow: 0 } };
const drizzle: WeatherMessage = { ...sunny, description: "llovizna", code: 53, precipitation: { rain: 0.03, showers: 0, snow: 0 } };
const snow: WeatherMessage = { ...sunny, description: "nieve", code: 73, temperature: 0, precipitation: { rain: 0, showers: 0, snow: 1 } };
const outdoorVote = (value: string) => ({ "scene.estelita": [{ value, votes: 3, text: value, authors: ["@a", "@b", "@c"] }] });

test("C1: in rain, drizzle or snow the 4 states that take her out are applied, with no `sheltered`, and name the outing", () => {
  for (const weather of [rain, drizzle, snow]) {
    for (const value of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
      const o = decide(outdoorVote(value), { ...state(weather), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } }, "scene");
      assert.equal(o.decision.scene.estelita, value, `${weather.description}: ${value} applied`);
      assert.deepEqual(o.sheltered, [], `${weather.description}: ${value} is not sheltered`);
      assert.equal(o.outing, value, `${weather.description}: ${value} names the outing`);
    }
  }
  // Dry: no outing to signal; a state that stays in (sleeping) neither.
  assert.equal(decide(outdoorVote("trotting"), { ...state(sunny), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } }, "scene").outing, undefined);
  assert.equal(decide(outdoorVote("sleeping"), { ...state(rain), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } }, "scene").outing, undefined);
});

test("C1: the scene accepts an outing only for a state that takes her out, and keeps nothing else", async () => {
  const { default: messages } = await import("../scene/messages.js");
  for (const state of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
    assert.deepEqual(messages.validate({ type: "estelita_outing", state, author: "@x", text: "hi" }), { type: "estelita_outing", state });
  }
  for (const state of ["sleeping", "sitting", "<b>", 3, undefined]) assert.equal(messages.validate({ type: "estelita_outing", state }), null);
});

test("C3: in the rain a pass that asks again for the state already on starts a new outing, never dropped as already so", () => {
  for (const value of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
    const o = decide(outdoorVote(value), { ...state(rain), scene: { waves: 0.5, estelita: value, time_of_day: "auto" } }, "scene");
    assert.equal(o.decision.scene.estelita, value);
    assert.deepEqual(o.changes, [], `${value}: nothing changes`);
    assert.equal(o.outing, value, `${value}: a new outing all the same`);
    // Dry, it is just already so.
    assert.equal(decide(outdoorVote(value), { ...state(sunny), scene: { waves: 0.5, estelita: value, time_of_day: "auto" } }, "scene").outing, undefined);
  }
});

// #618: a storm is the exception: a vote that takes her out and a visit both get the storm's answer.
test("C6: in a storm a vote that takes her out and a visit both stay under the umbrella, and the reply says the storm keeps her in", () => {
  for (const value of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
    const o = decide(outdoorVote(value), { ...state(storm), scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" } }, "scene");
    assert.equal(o.decision.scene.estelita, "sitting", `${value}: unchanged`);
    assert.deepEqual(o.sheltered, [{ asked: value, votes: 3 }]);
    assert.equal(o.outing, undefined, `${value}: no outing in a storm`);
    assert.match(templateReply(o, { names: [], tier: "none" }, 3) || "", /tormenta/);
  }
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

test("C6: a pass in a storm answers a visit with the storm, and with no storm it greets the visitor", async () => {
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
  const stormy = await reply(storm);
  assert.match(stormy, /tormenta/);
  assert.doesNotMatch(stormy, /pasa a saludar/);
  const rainy = await reply(rain);
  assert.doesNotMatch(rainy, /tormenta/);
  assert.match(rainy, /Ana/);
});
