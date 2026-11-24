// Times scene/space.js's ppm in the scene sandbox (tests/helpers/scene-sandbox.js) against the same file loaded
// straight into a new vm context, whose bare globals go through the sandbox object's interceptor (#364). Run as a
// script it prints the per-round ratios (interceptor time / sandbox time) as JSON: tests/scene-sandbox.test.js runs it
// in a child process without NODE_V8_COVERAGE, because coverage's per-call counters add the same fixed cost to both
// sides and squeeze the ratio (3.8x under coverage, 6 to 7x without), which is not what the scene meets in a page.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load } = require("./scene-sandbox.js");

const SPACE = path.join(__dirname, "..", "..", "scene", "space.js");
const CALLS = 2e5;
const ROUNDS = 15;

function spin(ppm) {
  const start = process.hrtime.bigint();
  let sum = 0;
  for (let i = 0; i < CALLS; i++) sum += ppm(300 + (i % 400));
  return { ms: Number(process.hrtime.bigint() - start) / 1e6, sum };
}

// Short rounds, alternating which side runs first: a stall on a busy machine spoils one round, not the result.
function ratios(rounds = ROUNDS) {
  const plain = { Math, console, FM: {} };
  plain.self = plain;
  vm.runInNewContext(fs.readFileSync(SPACE, "utf8"), plain, { filename: SPACE });
  const through = plain.FM.space.ppm;
  const sandboxed = load([]).space.ppm;
  spin(through);
  spin(sandboxed);
  const out = [];
  for (let r = 0; r < rounds; r++) {
    const throughFirst = r % 2 === 0;
    const a = spin(throughFirst ? through : sandboxed);
    const b = spin(throughFirst ? sandboxed : through);
    if (a.sum !== b.sum) throw new Error(`different results: ${a.sum} and ${b.sum}`);
    const [before, now] = throughFirst ? [a, b] : [b, a];
    out.push(before.ms / Math.max(now.ms, 1e-3));
  }
  return out;
}

if (require.main === module) process.stdout.write(JSON.stringify(ratios()));

module.exports = { ratios };
