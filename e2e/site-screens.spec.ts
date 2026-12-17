// The public page's screenshots for review against pablodiloreto.com (#477): 1366 and 390 px wide, light and dark,
// fed a fixed snapshot at a fixed clock so they come out the same each run. With FM_SITE_SCREENSHOTS=1 they are
// written to docs/site/screenshots/ (committed, and shown in the pull request's description); otherwise to the test's
// output folder only, so an ordinary E2E run never rewrites a tracked file.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "./fixtures";
import { AT, snapshot, startSite } from "./site-feed";

let site: Awaited<ReturnType<typeof startSite>>;

test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(async () => {
  await site?.close();
});

const DOCS = path.join(__dirname, "..", "docs", "site", "screenshots");

for (const scheme of ["light", "dark"] as const) {
  for (const width of [1366, 390]) {
    test(`C6: the page at ${width} px in ${scheme}, for review against the blog`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(AT + 4_000);
      await page.emulateMedia({ colorScheme: scheme });
      await page.routeWebSocket("**/live", (ws) => ws.send(JSON.stringify(snapshot(AT))));
      await page.setViewportSize({ width, height: width > 1000 ? 768 : 844 });
      await page.goto(site.base);
      await page.locator("#passes-body li").nth(9).waitFor({ state: "attached" }); // in La IA, a hidden tab
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator("#stat-now .stat-age")).toHaveText("hace 4 s");
      const name = `site-${width}-${scheme}.png`;
      const file = process.env.FM_SITE_SCREENSHOTS === "1" ? path.join(DOCS, name) : testInfo.outputPath(name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const shot = await page.screenshot({ path: file, fullPage: true });
      expect(shot.length).toBeGreaterThan(10_000);
      await testInfo.attach(name, { path: file, contentType: "image/png" });
    });
  }
}
