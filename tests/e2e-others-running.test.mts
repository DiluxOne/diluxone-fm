// The music's end-to-end spec measures alone (#462): what tells it that the run's other tests have ended.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import config from "../playwright.config.ts";

const load = async () => (await import("../e2e/helpers/others-running.ts").catch(() => null)) as typeof import("../e2e/helpers/others-running.ts") | null;
const of = (id: string, project: string) => ({ id, parent: { project: () => ({ name: project }) } });

test("#462: the music spec sees how many other tests are left, retries included, and never counts its own", async (t) => {
  const m = await load();
  assert.ok(m, "e2e/helpers/others-running.ts exists");
  const reporter = new m.default();
  t.after(() => reporter.onEnd());
  const [a, b, music] = [of("a", "suite"), of("b", "suite"), of("m", "music")];
  reporter.onBegin({}, { allTests: () => [a, b, music] });
  const file = process.env[m.OTHERS_ENV]!;
  assert.equal(m.othersLeft(), 2, "a test that has not started counts");
  reporter.onTestBegin(a);
  reporter.onTestEnd(a);
  reporter.onTestBegin(music);
  assert.equal(m.othersLeft(), 1);
  reporter.onTestBegin(a);
  assert.equal(m.othersLeft(), 2, "a retry counts until it ends again");
  reporter.onTestEnd(a);
  reporter.onTestEnd(b);
  assert.equal(m.othersLeft(), 0);
  reporter.onEnd();
  assert.equal(fs.existsSync(file), false, "nothing is left behind");
  assert.equal(process.env[m.OTHERS_ENV], undefined);
});

test("#462: with nothing counting the others the music spec does not wait", async () => {
  const m = await load();
  assert.ok(m, "e2e/helpers/others-running.ts exists");
  assert.equal(m.othersLeft({}), 0);
  assert.equal(m.othersLeft({ [m.OTHERS_ENV]: "/nonexistent/left" }), 0);
});

test("#462: the config runs the reporter that counts them", () => {
  const names = (config.reporter as [string][]).map(([name]) => name);
  assert.ok(names.includes("./e2e/helpers/others-running.ts"), names.join(", "));
});
