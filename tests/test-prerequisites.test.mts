// What `npm test` needs on a development machine besides `npm ci` (#495): node-web-audio-api 2.3 (a devDependency, the
// offline render tests) loads PipeWire's client library on Linux, so the README's Tests section says to install it,
// before `npm test`. And with it installed, the real engine loads and renders.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");

// The README's "## Tests" section, up to the next heading of the same level.
function testsSection(text: string): string {
  const start = text.search(/^## Tests\s*$/m);
  assert.ok(start >= 0, "the README has a Tests section");
  const rest = text.slice(start + 1);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

test("#495 C2: the README's Tests section installs PipeWire's client library before npm test, and says why", () => {
  const section = testsSection(readme);
  const install = section.search(/sudo apt-get install[^\n`]*\blibpipewire-0\.3-0t64\b/);
  const run = section.search(/^npm test\s*$/m);
  assert.ok(install >= 0, "it names apt-get install libpipewire-0.3-0t64");
  assert.ok(run >= 0, "it runs npm test");
  assert.ok(install < run, "the library comes before npm test");
  assert.match(section, /`libpipewire-0\.3-0`[^\n]*before 24\.04|before 24\.04[^\n]*`libpipewire-0\.3-0`/, "the older releases' name");
  assert.match(section, /node-web-audio-api/, "it says which dependency needs it");
});

test("#495 C2: the installed node-web-audio-api loads and Tone renders a short offline buffer through the test helper", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(!(pkg.dependencies && "node-web-audio-api" in pkg.dependencies), "never a production dependency");
  const { Tone } = require("./helpers/web-audio.js");
  const buffer = await Tone.Offline(() => {
    new Tone.Oscillator(220).toDestination().start(0);
  }, 0.1, 1, 24000);
  const data = buffer.getChannelData(0);
  assert.equal(data.length, 2400);
  assert.ok(data.some((v: number) => Math.abs(v) > 0.01), "it rendered sound");
});
