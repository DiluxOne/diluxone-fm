// What the radio suggests asking for (#697): the factory tips, the "how to take part" lines, the template replies, the
// bot's prompt and the public page offer only what the radio can really do, in words it reads as that very request.
import test from "node:test";
import assert from "node:assert/strict";
import stripMessages from "../scene/strip-messages.js";
import { understand } from "../controller/understand.ts";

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
