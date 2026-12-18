// The public page's derived numbers (#491): site/public/stats.js, pure, required as node requires it. passStats takes
// the passes the site keeps ({at, pass}, newest first) and returns the share of the passes with requests that the code
// resolved without calling Claude, and Claude's average answer time over the passes that called it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// site/ is an ES module package, so the page's classic script is run as the browser runs it, with a CommonJS
// `module` to hand its exports back.
function load() {
  const filename = path.join(__dirname, "..", "site", "public", "stats.js");
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), sandbox, { filename });
  return sandbox.module.exports;
}
const stats = load();

const pass = (over) => ({ at: 0, pass: { pass: 1, skipped: null, messages: 3, byCode: 3, toClaude: 0, called: false, brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0, changes: [], ...over } });

test("C4: passStats gives the share resolved by code and Claude's average answer time", () => {
  const passes = [
    pass({ called: true, brainMs: 3000 }),
    pass({ called: true, brainMs: 4000 }),
    pass({ called: true, brainMs: 2600 }),
    ...Array.from({ length: 7 }, () => pass({})),
  ];
  const s = stats.passStats(passes);
  assert.equal(s.considered, 10);
  assert.equal(s.byCode, 7);
  assert.equal(s.called, 3);
  assert.equal(s.shareByCode, 0.7);
  assert.equal(s.avgBrainMs, 3200);
});

test("C4: passes with no requests and the pass in course are left out; the hourly cap and Claude off count as by code", () => {
  const s = stats.passStats([
    pass({ skipped: "no-requests" }),
    pass({ skipped: "running" }),
    pass({ skipped: "hourly-cap" }),
    pass({ skipped: "brain-off" }),
    pass({ called: true, brainMs: 1500 }),
  ]);
  assert.equal(s.considered, 3);
  assert.equal(s.byCode, 2);
  assert.equal(s.called, 1);
  assert.equal(s.shareByCode, 2 / 3);
  assert.equal(s.avgBrainMs, 1500);
});

test("C4: with no calls the average is null, and with no passes both are null", () => {
  const none = stats.passStats([pass({}), pass({})]);
  assert.equal(none.shareByCode, 1);
  assert.equal(none.avgBrainMs, null);
  // A copy in this realm: the script ran in its own context, whose Object is another one.
  const empty = { ...stats.passStats([]) };
  assert.deepEqual(empty, { considered: 0, byCode: 0, shareByCode: null, called: 0, avgBrainMs: null });
  assert.deepEqual({ ...stats.passStats(undefined) }, empty);
  assert.deepEqual({ ...stats.passStats([null, { at: 1 }, pass({ skipped: "no-requests" })]) }, empty, "malformed entries are left out");
});

test("C4: a called pass with no answer time counts as called but not in the average", () => {
  const s = stats.passStats([pass({ called: true, brainMs: 2000 }), pass({ called: true, brainMs: null })]);
  assert.equal(s.called, 2);
  assert.equal(s.avgBrainMs, 2000);
});
