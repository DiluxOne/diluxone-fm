// "Compuesta en tiempo real" (#569, C3): with the same library (approved cumbia, rock and pop in arriba and tranqui),
// every track is composed and no library track goes to the scene, the schedule's and a voted cumbia block's alike.
import test from "node:test";
import assert from "node:assert/strict";
import { SettingsStore } from "../controller/settings.ts";
import { sourceRadio } from "./helpers/music-source-radio.mts";

const MIN = 60_000;

test("C3: with Compuesta en tiempo real a cumbia block is composed and no library track goes to the scene", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, library: { source: "live" } } });
  const radio = await sourceRadio(t, { settings });
  // Before any vote the schedule's own table is composed (13:10: cumbia or reggae arriba).
  assert.ok(radio.calls.length >= 1, "the schedule's first track is composed");
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, "pongan cumbia");
  await radio.clock.advance(30 * MIN); // the close and the boundary
  assert.equal(radio.controller.music().genre, "cumbia");
  await radio.clock.advance(10 * MIN);
  assert.ok(radio.calls.some((c) => c.genre === "cumbia"), "the composer wrote the cumbia block");
  assert.equal(radio.of("track_sheet").at(-1).sheet.genre, "cumbia");
  assert.equal(radio.of("library_track").length, 0, "no library track went to the scene");
});
