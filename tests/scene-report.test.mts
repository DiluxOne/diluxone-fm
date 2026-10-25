import test from "node:test";
import assert from "node:assert/strict";
import { validateSceneReport } from "../controller/scene-report.ts";

test("accepts the scene's activity lines and its control state, nothing else", () => {
  assert.deepEqual(validateSceneReport({ type: "activity", kind: "dog", text: "Pasa un perro suelto (labrador) →", extra: 1 }), {
    type: "activity",
    kind: "dog",
    text: "Pasa un perro suelto (labrador) →",
  });
  const state = {
    type: "scene_state",
    estelita: { manual: true, state: "sleeping" },
    music: { manual: false, genre: "cumbia", vibe: "upbeat", bpm: 90 },
    clock: { forced: true, hour: 21.5, speed: 60 },
    mode: "off",
  };
  assert.deepEqual(validateSceneReport(state), state);
  assert.equal(validateSceneReport({ type: "activity", kind: "dog", text: "x".repeat(200) }), null);
  assert.equal(validateSceneReport({ type: "activity", kind: "dog" }), null);
  assert.equal(validateSceneReport({ type: "scene_state", estelita: { manual: "yes" } }), null);
  // Her pose comes along when the scene knows it.
  const withPose = { ...state, estelita: { ...state.estelita, pose: "asleep" } };
  assert.deepEqual(validateSceneReport(withPose), withPose);
  assert.equal(validateSceneReport({ ...state, estelita: { ...state.estelita, pose: 3 } }), null);
  // A track line says which track it is about.
  assert.deepEqual(validateSceneReport({ type: "activity", kind: "track_started", text: "Empezó el tema 5", track: 5 }), { type: "activity", kind: "track_started", text: "Empezó el tema 5", track: 5 });
  assert.equal(validateSceneReport({ type: "activity", kind: "track_started", text: "x", track: "5" }), null);
  assert.equal(validateSceneReport({ type: "round" }), null);
  assert.equal(validateSceneReport("hola"), null);
});
