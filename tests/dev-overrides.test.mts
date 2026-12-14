// controller/dev-overrides.ts (#465): the development overrides held for a scene that reconnects.
import test from "node:test";
import assert from "node:assert/strict";

// Loaded at run time so a missing module fails on an assertion, not on the import.
const mod = await import("../controller/dev-overrides.ts").catch(() => null);
const create = () => {
  assert.ok(mod, "controller/dev-overrides.ts holds the development overrides");
  return mod.createDevOverrides();
};
const WEATHER = { type: "weather", temperature: 28, description: "despejado", forced: true };

test("C2 (#465): the replay goes clock, weather, music, then the other held commands, one per kind, the latest", () => {
  const o = create();
  o.remember({ type: "dev", command: "mute", muted: true });
  o.remember({ type: "dev", command: "life_density", value: 1.5 });
  o.remember({ type: "dev", command: "estelita_state", state: "sleeping" });
  o.remember({ type: "dev", command: "music", genre: "jazz", vibe: "night", bpm: 90 });
  o.remember(WEATHER);
  o.remember({ type: "dev", command: "clock", hour: 3, speed: 1 });
  o.remember({ type: "dev", command: "clock", hour: 12, speed: 1 });
  assert.deepEqual(o.replay(), [
    { type: "dev", command: "clock", hour: 12, speed: 1 },
    WEATHER,
    { type: "dev", command: "music", genre: "jazz", vibe: "night", bpm: 90 },
    { type: "dev", command: "estelita_state", state: "sleeping" },
    { type: "dev", command: "life_density", value: 1.5 },
    { type: "dev", command: "mute", muted: true },
  ]);
});

test("C2 (#465): a command back to real forgets its kind", () => {
  const o = create();
  o.remember({ type: "dev", command: "clock", hour: 12, speed: 1 });
  o.remember(WEATHER);
  o.remember({ type: "dev", command: "music", genre: "jazz" });
  o.remember({ type: "dev", command: "estelita_state", state: "sleeping" });
  o.remember({ type: "dev", command: "mute", muted: true });
  o.remember({ type: "dev", command: "life_density", value: 0.5 });
  o.remember({ type: "dev", command: "clock", hour: null, speed: 1 });
  o.remember({ type: "weather", temperature: 20, description: "real" }); // a reading, not forced
  o.remember({ type: "dev", command: "music", auto: true });
  o.remember({ type: "dev", command: "estelita_state", state: "auto" });
  o.remember({ type: "dev", command: "mute", muted: false });
  assert.deepEqual(o.replay(), [{ type: "dev", command: "life_density", value: 0.5 }]);
  o.forget("life_density");
  assert.deepEqual(o.replay(), []);
  // A clock with only a speed still holds.
  o.remember({ type: "dev", command: "clock", hour: null, speed: 10 });
  assert.deepEqual(o.replay(), [{ type: "dev", command: "clock", hour: null, speed: 10 }]);
});

test("C2 (#465): clear() and the reset command forget everything; one-shot commands are never kept", () => {
  const o = create();
  for (const m of [
    { type: "dev", command: "estelita_act", action: "bark" },
    { type: "dev", command: "life", kind: "dog" },
    { type: "dev", command: "friend_routine", routine: "chase" },
    { type: "dev", command: "life_clear" },
    { type: "dev", command: "next_track" },
    { type: "dev", command: "scene", waves: 0.9 },
    { type: "round", round: 3 },
  ]) o.remember(m);
  assert.deepEqual(o.replay(), []);
  o.remember({ type: "dev", command: "clock", hour: 12, speed: 1 });
  o.clear();
  assert.deepEqual(o.replay(), []);
  o.remember(WEATHER);
  o.remember({ type: "dev", command: "reset" });
  assert.deepEqual(o.replay(), []);
});

test("the replay hands out copies: changing one never changes what is held", () => {
  const o = create();
  const clock = { type: "dev", command: "clock", hour: 12, speed: 1 };
  o.remember(clock);
  clock.hour = 3;
  o.replay()[0].hour = 5;
  assert.deepEqual(o.replay(), [{ type: "dev", command: "clock", hour: 12, speed: 1 }]);
});
