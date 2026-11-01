const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DROP_IN = "etc/systemd/journald.conf.d/diluxone.conf";

// A temporary root and the infra stubs (tests/helpers/infra-stubs.mjs): systemctl and the rest record every call.
async function sandbox(t) {
  const { makeStubs } = await import("./helpers/infra-stubs.mjs");
  const box = makeStubs();
  t.after(box.cleanup);
  const run = () => {
    const r = box.run("provision.sh");
    assert.equal(r.status, 0, r.stderr);
  };
  const journald = () => box.calls().filter((c) => c.endsWith("systemd-journald"));
  return { root: box.root, run, journald };
}

test("provision.sh writes the journald drop-in: 30 days of retention and 1G at most (C1)", async (t) => {
  const box = await sandbox(t);
  box.run();
  const file = path.join(box.root, DROP_IN);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^\[Journal\]$/m);
  assert.match(text, /^MaxRetentionSec=30day$/m);
  assert.match(text, /^SystemMaxUse=1G$/m);
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald"]);
});

test("provision.sh run twice does not restart journald the second time (C2)", async (t) => {
  const box = await sandbox(t);
  box.run();
  box.run();
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald"]);
  // A changed file is put back and journald restarts once more.
  fs.writeFileSync(path.join(box.root, DROP_IN), "[Journal]\nMaxRetentionSec=1year\n");
  box.run();
  assert.deepEqual(box.journald(), ["systemctl restart systemd-journald", "systemctl restart systemd-journald"]);
  assert.match(fs.readFileSync(path.join(box.root, DROP_IN), "utf8"), /^MaxRetentionSec=30day$/m);
});
