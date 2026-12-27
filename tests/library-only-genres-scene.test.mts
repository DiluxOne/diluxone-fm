// The library-only genres on screen (#575, C6): with approved salsa tracks, the messages the controller really sends
// to the scene (the vote with its options, the library track with its title and name) are painted by the scene's own
// overlay: the vote panel shows "Salsa" as a numbered option while it is offered, and once it wins and its block is
// on air, the strip shows its title, the band's "Suena:" and the panel's "ahora" name it. The same flow runs in a real
// Chromium in e2e/library-only-genres.spec.ts; this one is the required `test` check's unit run.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { libraryTitle, libraryVibe } from "../controller/library.ts";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";

const require = createRequire(import.meta.url);
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const messages = require("../scene/messages.js");

const MIN = 60_000;
const IDS = ["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"];

// The scene's overlay on a small fake DOM, its timers run by hand.
function scene() {
  const timers: { fn: () => void; ms: number }[] = [];
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
  });
  const doc = fakeDocument(IDS);
  return { overlay: ctx.FM.overlay.create(doc), doc, timers, FM: ctx.FM };
}

type Node = { classList?: { contains: (c: string) => boolean }; children?: Node[]; textContent?: string };
const all = (node: Node, cls: string): Node[] => (node.children || []).flatMap((c) => [...(c.classList && c.classList.contains(cls) ? [c] : []), ...all(c, cls)]);
const one = (node: Node, cls: string) => all(node, cls)[0];
const optionTexts = (node: Node) => all(node, "vote-option").map((o) => [one(o, "vote-badge").textContent, one(o, "vote-label").textContent]);

test("C6: the scene shows salsa as a numbered option, and once its block is on air its title, \"Suena:\" and \"ahora\"", async (t) => {
  const radio = await sourceRadio(t, { tracks: libraryTracks(["cumbia", "rock", "pop", "salsa"], ["arriba", "tranqui"], 15) });
  for (let block = 0; block < 6 && !(radio.lastVote().options ?? []).some((o: { value: string }) => o.value === "salsa"); block++) await radio.clock.advance(30 * MIN);
  const offered = radio.lastVote();
  const option = (offered.options ?? []).find((o: { value: string }) => o.value === "salsa");
  assert.ok(option, "salsa comes up among the options");

  // The vote panel paints the controller's own vote message: salsa with its number.
  const { overlay, doc, timers } = scene();
  const now = radio.clock.now();
  overlay.vote(messages.validate(offered), now);
  assert.ok(doc.nodes.vote.classList.contains("on"), "the panel shows while the vote is open");
  assert.ok(
    optionTexts(doc.nodes.vote).some(([n, label]) => n === String(option.n) && label === "Salsa"),
    JSON.stringify(optionTexts(doc.nodes.vote)),
  );
  assert.match(radio.lastVote().options.map((o: { n: number; label: string }) => `[${o.n}] ${o.label}`).join(" "), new RegExp(`\\[${option.n}\\] Salsa`));

  // The chat votes for it; the block ends and a salsa library track goes on air.
  for (const a of ["@a", "@b", "@c"]) radio.chat.post(a, String(option.n));
  await radio.clock.advance(1_500);
  await radio.clock.advance(Math.max(0, offered.endsAt - radio.clock.now()) + 1_000);
  const music = radio.controller.music();
  assert.equal(music.genre, "salsa");
  const lib = radio.of("library_track").at(-1);
  assert.match(lib.id, /^salsa-/);
  const title = radio.of("track").at(-1).title;
  assert.ok(title.startsWith(libraryTitle("salsa", libraryVibe(music.vibe)!)), title);

  // The scene paints it as main.js does: the music on air, then the track's title on the strip.
  overlay.playing({ genre: music.genre, vibe: music.vibe }, lib.name);
  overlay.vote(messages.validate(radio.lastVote()), radio.clock.now());
  assert.match(one(doc.nodes.vote, "vote-now")?.textContent ?? "", /^ahora: salsa /);
  overlay.track(radio.of("track").at(-1).number, title);
  timers.splice(0).forEach((x) => x.fn());
  overlay.update(Date.now() + 1, []);
  const strip = doc.nodes["strip-text"].textContent;
  assert.ok(strip.startsWith("♪ Salsa ") && strip.endsWith(title), strip);
});
