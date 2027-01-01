// What the radio suggests asking for (#697): the factory tips, the "how to take part" lines, the template replies, the
// bot's prompt and the public page offer only what the radio can really do, in words it reads as that very request.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { JSDOM } from "jsdom";
import stripMessages from "../scene/strip-messages.js";
import { understand } from "../controller/understand.ts";
import { RoundRunner } from "../controller/round.ts";
import { REPLY_DEFAULTS } from "../controller/reply-texts.ts";

const TIPS: string[] = stripMessages.tipTexts();
const HOWTO: string[] = stripMessages.HOWTO;

// The examples of a line: what it puts between « » or straight quotes, ready to write in the chat.
const quoted = (line: string): string[] => [...line.matchAll(/«([^»]+)»|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);

test("C1 (#697): no factory tip or how-to line offers a change of speed, of the hour or of the sky", () => {
  for (const line of [...TIPS, ...HOWTO]) {
    assert.doesNotMatch(line, /rápido|lento|atardecer|amanecer|se haga de (noche|día)/i, line);
    for (const phrase of [line, ...quoted(line)]) {
      const u = understand(phrase);
      assert.equal(u.music?.bpm, undefined, `"${phrase}" asks for a speed`);
      assert.equal(u.scene?.time_of_day, undefined, `"${phrase}" asks for an hour`);
    }
  }
});

// What a phrase written in the chat does, as the radio does it: Estelita free, Claude off, no pass. The state or the
// visit her line starts ("chasing_foam", "play", "play_friend"), or null.
let next = 0;
function starts(text: string): string | null {
  const sent: Record<string, unknown>[] = [];
  let clock = Date.parse("2026-12-24T20:00:00Z");
  const runner = new RoundRunner({
    brain: async () => assert.fail("Claude was called"),
    broadcast: (m) => void sent.push(m as Record<string, unknown>),
    reply: () => true,
    now: () => clock,
    policy: () => ({ brainOn: false, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedChannels: [], blockedWords: [] }),
  });
  runner.receive({ id: String(++next), author: "@ana", channel: "UC-ana", text, at: 0 });
  clock += 2_000;
  runner.playInteraction(); // the controller's 2 s timer
  const started = sent.find((m) => m.type === "estelita" || m.type === "interaction");
  return started ? String(started.state ?? started.kind) : null;
}

// The three things the radio suggests asking Estelita, and what each one starts.
const ASKS: [string, RegExp, string][] = [
  ["to play with the ball", /pelota/, "play"],
  ["to run", /corra/, "chasing_foam"],
  ["to play with another dog", /otro perro/, "play_friend"],
];

test("C2 (#697): the factory tips and the how-to lines ask Estelita to play with the ball, to run and to play with another dog, in words the radio reads as that", () => {
  for (const [what, words, does] of ASKS) {
    for (const [name, lines] of [["the tips", TIPS], ["the how-to lines", HOWTO]] as const) {
      const phrases = lines.filter((l) => /^Pedile a Estelita/.test(l)).flatMap(quoted).filter((p) => words.test(p));
      assert.ok(phrases.length > 0, `${name}: none asks her ${what}`);
      for (const phrase of phrases) assert.equal(starts(phrase), does, `${name}: "${phrase}"`);
    }
  }
});

// The template replies name her next to what she can do, so a viewer may copy the order of the words too: "que corra
// Estelita" and "que juegue Estelita con la pelota" are read, "que Estelita juegue con la pelota" is not.
test("C2 (#697): the template replies to what can be asked offer the same three things, in words the radio reads", () => {
  for (const key of ["whatToAsk", "whatElse"] as const) {
    assert.match(REPLY_DEFAULTS[key], /que corra Estelita, (que )?juegue con la pelota o con otro perro\./, key);
    assert.doesNotMatch(REPLY_DEFAULTS[key], /que Estelita|rápido|lento/, key);
  }
  assert.equal(starts("que corra Estelita"), "chasing_foam");
  for (const who of ["", "Estelita "]) {
    assert.equal(starts(`que juegue ${who}con la pelota`), "play");
    assert.equal(starts(`que juegue ${who}con otro perro`), "play_friend");
  }
  // whatElse goes after the options' line within the chat's 200 characters: no longer than the text before it (#697).
  assert.ok(REPLY_DEFAULTS.whatElse.length <= 82, `${REPLY_DEFAULTS.whatElse.length} characters`);
});

const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("C3 (#697): what the bot's prompt and the public page suggest asking for holds no change of speed", () => {
  const prompt = read("prompts/round.md");
  const at = prompt.indexOf("\nCatalog:\n");
  assert.ok(at > 0, "the prompt's catalog");
  assert.doesNotMatch(prompt.slice(0, at), /más rápido|más lento/i);
  // How to read whoever writes them stays.
  assert.match(prompt.slice(at), /music\.bpm: "up" \(más rápido\) or "down" \(más lento\)/);

  // The example answer to "What can I ask for?" offers the three things, each as the radio reads it.
  const answer = /"What can I ask for\?": "([^"]+)"/.exec(prompt)?.[1] ?? "";
  const asks = (/Y para Estelita: ([^.]+)\./.exec(answer)?.[1] ?? "").split(/, | o /);
  for (const [what, words, does] of ASKS) {
    const phrases = asks.filter((p) => words.test(p));
    assert.ok(phrases.length > 0, `the prompt's answer does not offer asking her ${what}: "${answer}"`);
    for (const phrase of phrases) assert.equal(starts(phrase), does, phrase);
  }

  const ask = new JSDOM(read("site/public/index.html")).window.document.getElementById("ask");
  assert.ok(ask, "the page's #ask");
  assert.match(ask.textContent!, /Género:.*Onda:/s);
  assert.doesNotMatch(ask.textContent!, /velocidad|rápido|lento/i);
});
