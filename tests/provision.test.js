const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "infra", "provision.sh");
const DROP_IN = "etc/systemd/journald.conf.d/diluxone.conf";

// A temporary root and a stub systemctl that records every call.
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-provision-"));
  const root = path.join(dir, "root");
  const bin = path.join(dir, "bin");
  const calls = path.join(dir, "systemctl.calls");
  fs.mkdirSync(root);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> "${calls}"\n`, { mode: 0o755 });
  const run = () =>
    execFileSync("bash", [SCRIPT], {
      env: { ...process.env, FM_PROVISION_ROOT: root, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
  const systemctl = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : []);
  return { dir, root, run, systemctl };
}

test("provision.sh writes the journald drop-in: 30 days of retention and 1G at most (C1)", (t) => {
  const box = sandbox();
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  box.run();
  const file = path.join(box.root, DROP_IN);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^\[Journal\]$/m);
  assert.match(text, /^MaxRetentionSec=30day$/m);
  assert.match(text, /^SystemMaxUse=1G$/m);
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(box.systemctl(), ["restart systemd-journald"]);
});

test("provision.sh run twice does not restart journald the second time (C2)", (t) => {
  const box = sandbox();
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  box.run();
  box.run();
  assert.deepEqual(box.systemctl(), ["restart systemd-journald"]);
  // A changed file is put back and journald restarts once more.
  fs.writeFileSync(path.join(box.root, DROP_IN), "[Journal]\nMaxRetentionSec=1year\n");
  box.run();
  assert.deepEqual(box.systemctl(), ["restart systemd-journald", "restart systemd-journald"]);
  assert.match(fs.readFileSync(path.join(box.root, DROP_IN), "utf8"), /^MaxRetentionSec=30day$/m);
});
