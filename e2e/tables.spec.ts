// The control center's tables at a phone and a laptop size (#274). Below 1200px each row stacks, every cell with
// its column's name, so the page never scrolls sideways; at 1200px or wider the header sticks under the top bar.
// The radio starts over seeded records (e2e/helpers/records.mts), so every listed page has a long table.
import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures";
import { ROOT, startStack, type Mode, type Stack } from "./stack";

const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1366, height: 768 };
const HELPER = "e2e/helpers/records.mts";
const records = (...args: string[]) => execFileSync(process.execPath, [HELPER, ...args], { cwd: ROOT, encoding: "utf8" });

const PAGE_TABLES = "section.page:not([hidden]) table.data";
const PAGES = [
  { name: "Pedidos sin cubrir", hash: "#/pedidos" },
  { name: "Seguridad", hash: "#/seguridad" },
  { name: "Registros", hash: "#/registros" },
  { name: "Resumen", hash: "#/resumen" },
  { name: "Costos", hash: "#/costos" },
  { name: "Datos y retención", hash: "#/datos" },
];

// Thirty rounds and security events today and one a day for four weeks, with their daily summaries; requests
// we don't cover and saved review cases.
function seed(dataDir: string) {
  const ago = [...Array.from({ length: 30 }, (_, i) => String(i * 0.01)), ...Array.from({ length: 27 }, (_, i) => String(i + 1))];
  records("seed", dataDir, ...ago);
  records("tables", dataDir, "30");
}

// Opens an Administración page and waits for its tables to fill; the longest range ("30 días") where it has one.
async function openPage(page: Page, url: string, hash: string) {
  await page.goto(`${url}/${hash}`);
  const section = page.locator("section.page:not([hidden])");
  const days = section.getByRole("button", { name: "30 días", exact: true });
  if (await days.count()) await days.first().click();
  await expect(section.locator("table.data tbody tr").first()).toBeVisible();
  await page.waitForTimeout(250);
  return section;
}

// After scrolling each table (the open page's, or `selector`'s) to its last row: how far the page scrolls sideways, and every cell
// that is off the viewport's sides or does not show its column's name.
function tableProblems(selector: string) {
  const problems: string[] = [];
  const width = document.documentElement.clientWidth;
  const tables = [...document.querySelectorAll(selector)].filter((t) => t.getBoundingClientRect().height > 0);
  for (const table of tables) {
    const name = table.querySelector("caption")?.textContent || "table";
    const rows = table.querySelectorAll("tbody tr");
    rows[rows.length - 1]?.scrollIntoView({ block: "end" });
    const labels = [...table.querySelectorAll("thead th")].map((th) => th.textContent || "");
    rows.forEach((tr, r) => {
      [...tr.children].forEach((td, c) => {
        const box = td.getBoundingClientRect();
        if (box.width === 0) return;
        if (box.left < -0.5 || box.right > width + 0.5) problems.push(`${name} row ${r + 1} cell ${c + 1}: ${Math.round(box.left)}…${Math.round(box.right)} of ${width}px`);
        const label = (td as HTMLElement).dataset.label;
        if (label !== labels[c]) problems.push(`${name} row ${r + 1} cell ${c + 1}: data-label "${label}", column "${labels[c]}"`);
        const before = getComputedStyle(td, "::before");
        const shown = label ? before.content === JSON.stringify(label) && before.display !== "none" : before.content === "none";
        if (!shown) problems.push(`${name} row ${r + 1} cell ${c + 1}: ::before shows ${before.content}`);
      });
    });
  }
  return { tables: tables.length, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems };
}

// Scrolls the page until the open page's first table starts above the top bar, its middle in view, and returns
// where its header and the top bar's bottom are, and whether the table still reaches below the header.
function stuckHeader() {
  const table = document.querySelector("section.page:not([hidden]) table.data")!;
  const bar = document.querySelector(".topbar")!.getBoundingClientRect().bottom;
  window.scrollBy(0, table.getBoundingClientRect().top - bar + table.getBoundingClientRect().height / 2);
  const th = table.querySelector("th")!.getBoundingClientRect();
  const box = table.getBoundingClientRect();
  return { th: th.top, bar, scrolledPast: box.top < bar, inView: box.bottom > th.bottom };
}

for (const mode of ["production", "development"] as Mode[]) {
  test.describe(`tables · ${mode}`, () => {
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode, { review: { enabled: true, days: 30 } }, seed);
    });
    test.afterAll(async () => stack?.stop());

    // Laboratorio · Música with a "Medir costos" result, run through the fake claude only: the page's button would
    // also try the API engine with the stack's fake key.
    async function measure(page: Page) {
      await page.goto(`${stack.controlUrl}/#/laboratorio`);
      await page.getByRole("tab", { name: "Música", exact: true }).click();
      expect((await stack.post("/api/bench", { engines: ["claude-code"], tracks: 1, rounds: 1, maxUsd: 1 })).status).toBe(202);
      await expect(page.getByRole("region", { name: "Medir costos" }).locator("tbody tr").first()).toBeVisible({ timeout: 120_000 });
      await page.waitForTimeout(250);
    }

    test("C1: at 390×844 a long table never scrolls the page sideways and every value shows its column's name", async ({ browser }) => {
      test.setTimeout(180_000);
      const context = await browser.newContext({ viewport: PHONE });
      const page = await context.newPage();
      for (const p of PAGES) {
        await openPage(page, stack.controlUrl, p.hash);
        const seen = await page.evaluate(tableProblems, PAGE_TABLES);
        expect.soft(seen.tables, `[${p.name}] tables`).toBeGreaterThan(0);
        expect.soft(seen.sideways, `[${p.name}] the page scrolls sideways`).toBeLessThanOrEqual(0);
        expect.soft(seen.problems, `[${p.name}] cells`).toEqual([]);
      }
      await context.close();
    });

    test("C2: at 1366×768 a long table's header stays stuck under the top bar while the page scrolls", async ({ browser }) => {
      const context = await browser.newContext({ viewport: LAPTOP });
      const page = await context.newPage();
      for (const p of PAGES.filter((x) => x.name === "Registros" || x.name === "Costos")) {
        await openPage(page, stack.controlUrl, p.hash);
        const seen = await page.evaluate(stuckHeader);
        expect(seen.scrolledPast, `[${p.name}] the table starts above the top bar`).toBe(true);
        expect(seen.inView, `[${p.name}] the table is still in view`).toBe(true);
        expect(Math.abs(seen.th - seen.bar), `[${p.name}] header at ${seen.th}px, top bar ends at ${seen.bar}px`).toBeLessThanOrEqual(1);
      }
      await context.close();
    });

    if (mode === "development") {
      test("C3: at 390×844 the \"Medir costos\" result does not make Laboratorio · Música scroll sideways", async ({ browser }) => {
        test.setTimeout(180_000);
        const context = await browser.newContext({ viewport: PHONE });
        const page = await context.newPage();
        await measure(page);
        const seen = await page.evaluate(tableProblems, "#bench-result table.data");
        expect(seen.tables).toBe(1);
        expect(seen.sideways, "the page scrolls sideways").toBeLessThanOrEqual(0);
        expect(seen.problems).toEqual([]);
        await context.close();
      });
    }

    // For the pull request's "📸 Screenshots": Registros and Costos from production, Laboratorio · Música (with a
    // "Medir costos" result) from development, each at both sizes; CI uploads them in the playwright-report-e2e-<part>
    // artifact of the part that ran this spec.
    test("C4: screenshots of Registros, Costos and Laboratorio · Música at 390×844 and 1366×768", async ({ browser }, testInfo) => {
      test.setTimeout(240_000);
      for (const [label, viewport] of [["390×844", PHONE], ["1366×768", LAPTOP]] as const) {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const shots = mode === "production" ? PAGES.filter((p) => p.name === "Registros" || p.name === "Costos") : [{ name: "Laboratorio · Música", hash: "" }];
        for (const p of shots) {
          if (p.hash) await openPage(page, stack.controlUrl, p.hash);
          else await measure(page);
          await page.evaluate(() => window.scrollTo(0, 0));
          expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `[${p.name} ${label}] the page scrolls sideways`).toBeLessThanOrEqual(0);
          await testInfo.attach(`${p.name} ${label}.png`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
        }
        await context.close();
      }
      expect(testInfo.attachments.filter((a) => a.name.endsWith(".png"))).toHaveLength(mode === "production" ? 4 : 2);
    });
  });
}
