// The specs' test and expect. With COVERAGE=1 (npm run coverage, CI) every page any spec opens records Chromium's
// V8 JS coverage, saved under coverage/raw/browser/ when the page or its context closes, with each script's URL
// turned into its file in the repo (scene/ or simulator/), so scripts/coverage-report.mjs can merge it with the
// unit tests' coverage. Without COVERAGE it is plain Playwright.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export { expect };
export type { Locator, Page } from "@playwright/test";

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "coverage", "raw", "browser");
const ON = process.env.COVERAGE === "1";

// http://127.0.0.1:8400/main.js → scene/main.js; http://127.0.0.1:8402/app.js → simulator/app.js. The two folders
// share no file names; the scene server also serves sub-folders (scene/vendor is left out of the report).
function fileFor(url: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, "");
  } catch {
    return null;
  }
  if (!pathname.endsWith(".js")) return null;
  for (const dir of ["simulator", "scene"]) {
    const file = path.join(ROOT, dir, pathname);
    if (file.startsWith(path.join(ROOT, dir)) && fs.existsSync(file)) return file;
  }
  return null;
}

const tracked = new Set<Page>();

// Idempotent: browser.newPage() goes through newContext() and context.newPage(), both watched.
async function start(page: Page) {
  if (!ON || tracked.has(page)) return;
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  tracked.add(page);
}

async function save(page: Page) {
  if (!tracked.delete(page) || page.isClosed()) return;
  const entries = await page.coverage.stopJSCoverage().catch(() => []);
  const mine = entries.flatMap((e) => {
    const file = fileFor(e.url);
    return file && !file.includes(`${path.sep}vendor${path.sep}`) ? [{ ...e, url: `file://${file}` }] : [];
  });
  if (!mine.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${crypto.randomUUID()}.json`), JSON.stringify(mine));
}

function watchContext(context: BrowserContext): BrowserContext {
  const newPage = context.newPage.bind(context);
  const close = context.close.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    await start(page);
    return page;
  };
  context.close = async (options?: Parameters<BrowserContext["close"]>[0]) => {
    for (const page of context.pages()) await save(page);
    return close(options);
  };
  return context;
}

function watchBrowser(browser: Browser): Browser {
  const newPage = browser.newPage.bind(browser);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options?: Parameters<Browser["newContext"]>[0]) => watchContext(await newContext(options));
  browser.newPage = async (options?: Parameters<Browser["newPage"]>[0]) => {
    const page = await newPage(options);
    const close = page.close.bind(page);
    page.close = async (o?: Parameters<Page["close"]>[0]) => {
      await save(page);
      return close(o);
    };
    await start(page);
    return page;
  };
  return browser;
}

export const test = base.extend<{}, { coverageBrowser: void }>({
  browser: [
    async ({ browser }, use) => {
      await use(ON ? watchBrowser(browser) : browser);
      // Pages a spec left open still count.
      for (const page of [...tracked]) await save(page);
    },
    { scope: "worker" },
  ],
  page: async ({ page }, use) => {
    await start(page);
    await use(page);
    await save(page);
  },
});
