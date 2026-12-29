// The E2E suite reads its weather from the fake (tests/fake-youtube/server.mjs, through e2e/stack.ts) and its date
// from the real clock. Beach groups (#577, scene/families.js) come by date and weather, so a fake reading warm enough
// for them would put groups on every E2E scene in summer and none in winter: the suite would load the scene by the
// season. The fake stays under the groups' 18 °C, in every month; the E2E that need groups ask for them by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

const require = createRequire(import.meta.url);
const { load } = require("./helpers/scene-sandbox.js");

test("the fake's weather brings no beach groups in any month, so the E2E suite does not depend on the season", async (t) => {
  const fake = await startFakeYouTube();
  t.after(() => fake.close());
  const res = await fetch(`${fake.url}/v1/forecast`);
  const { current } = await res.json();
  const FM = load(["families.js"]);
  const weather = { temperature: current.temperature_2m, precipitation: current.precipitation, windKmh: current.wind_speed_10m, storm: false };
  for (let month = 0; month < 12; month++) {
    // 15:00 in Argentina (UTC−3), the busiest hour for groups.
    const date = new Date(Date.UTC(2027, month, 14, 18, 0, 0));
    const plan = FM.families.groupPlan(date, null, weather, "day");
    assert.equal(plan.maxGroups, 0, `month ${month + 1}: the fake's ${current.temperature_2m} °C brings groups`);
  }
});
