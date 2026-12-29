// The public page's tabs (#477, after the #417 ones), measured in Chromium: the real createSite (site/server.mjs) on
// plain HTTP at 127.0.0.1, no controller or stack. Below the live numbers the sections are five blog-like text tabs,
// an underline on the active one, in a row that wraps on a narrow screen and never scrolls sideways; the fonts and the stylesheet come from the
// site's own origin, and the computed colours pass WCAG AA in light and dark. e2e/site-landing.spec.ts measures
// what is above the fold, the theme switch, the live numbers and the widths.
import { test, expect } from "./fixtures";
import { load, startSite } from "./site-feed";

let site: Awaited<ReturnType<typeof startSite>>;

test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(async () => {
  await site?.close();
});

const TABS = [
  ["how", "Cómo funciona"],
  ["beach", "La playa"],
  ["music", "Música"],
  ["ai", "La IA"],
  ["today", "Hoy"],
];

for (const width of [360, 1366]) {
  test(`C3: at ${width} px the five text tabs wrap inside the page, and each opens its panel with no sideways scroll`, async ({ page }) => {
    await load(page, site.base, width);
    const row = await page.evaluate(() => {
      const list = document.querySelector('[role="tablist"]')!.getBoundingClientRect();
      const tabs = [...document.querySelectorAll('[role="tablist"] [role="tab"]')].map((t) => {
        const r = t.getBoundingClientRect();
        return { text: t.textContent!.trim(), left: r.left, right: r.right, top: Math.round(r.top) };
      });
      return { left: list.left, right: list.right, overflowX: getComputedStyle(document.querySelector('[role="tablist"]')!).overflowX, tabs };
    });
    expect(row.tabs.map((t) => t.text)).toEqual(TABS.map(([, label]) => label));
    expect(row.overflowX, "the tab row never scrolls sideways").toBe("visible");
    for (const t of row.tabs) {
      expect(t.left, `${t.text} inside the row`).toBeGreaterThanOrEqual(row.left - 1);
      expect(t.right, `${t.text} inside the row`).toBeLessThanOrEqual(row.right + 1);
    }
    if (width >= 1366) expect(new Set(row.tabs.map((t) => t.top)).size, "one line on a wide screen").toBe(1);
    for (const [id, label] of TABS) {
      await page.getByRole("tab", { name: label }).click();
      await expect(page.locator(`#${id}`)).toBeVisible();
      await expect(page.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true");
      expect(await page.locator('[role="tabpanel"]:visible').count(), "one panel at a time").toBe(1);
      const underline = await page.getByRole("tab", { name: label }).evaluate((t) => getComputedStyle(t).borderBottomStyle !== "none" && getComputedStyle(t).borderBottomColor !== "rgba(0, 0, 0, 0)");
      expect(underline, `${label} is underlined`).toBe(true);
      const wide = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
      expect(wide.scroll, `${label}: the page's width`).toBe(wide.inner);
    }
    await expect(page).toHaveURL(/#today$/);
  });
}

// #578 C2: the brand is Dilo Radio with "Música y Contenido con IA" in the title, the header and the footer, nothing
// says DiloFM, and nothing scrolls sideways.
for (const width of [360, 390, 1366]) {
  test(`#578 C2: at ${width} px the title, the header and the footer say Dilo Radio and its line, with no sideways scroll`, async ({ page }) => {
    await load(page, site.base, width);
    await expect(page).toHaveTitle("Dilo Radio · Música y Contenido con IA");
    await expect(page.locator(".site-header .brand-name")).toHaveText("Dilo Radio");
    await expect(page.locator(".site-header .tag")).toHaveText("Música y Contenido con IA");
    await expect(page.locator(".site-footer")).toContainText("Dilo Radio · Música y Contenido con IA desde Mar de Ajó.");
    const text = await page.evaluate(() => document.title + " " + document.body.innerText);
    expect(text).not.toMatch(/DiloFM|DiluxOne FM/i);
    const brand = await page.evaluate(() => {
      const b = document.querySelector(".site-header .brand")!.getBoundingClientRect();
      return { left: b.left, right: b.right };
    });
    expect(brand.left, "the brand inside the page").toBeGreaterThanOrEqual(0);
    expect(brand.right, "the brand inside the page").toBeLessThanOrEqual(width);
    const wide = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(wide.scroll, "the page's width").toBe(wide.inner);
  });
}

test("C3: at 360 px the tab row wraps to a second line instead of scrolling sideways", async ({ page }) => {
  await load(page, site.base, 360);
  const lines = await page.evaluate(() => new Set([...document.querySelectorAll('[role="tablist"] [role="tab"]')].map((t) => Math.round(t.getBoundingClientRect().top))).size);
  expect(lines, "the tabs take more than one line").toBeGreaterThan(1);
});

test("C3: an old #vote-style link opens the tab that now holds it, and the arrow keys move between tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(site.base + "#daily");
  await expect(page.locator("#today")).toBeVisible();
  await expect(page.locator("#daily")).toBeVisible();
  await page.goto(site.base + "#spend");
  await expect(page.locator("#ai")).toBeVisible();
  await page.getByRole("tab", { name: "La IA" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Hoy" })).toBeFocused();
  await expect(page.locator("#today")).toBeVisible();
  await expect(page.locator("#ai")).toBeHidden();
});

test("C3: every font and stylesheet request comes from the site's own origin", async ({ page }) => {
  const requests: { type: string; url: string }[] = [];
  page.on("request", (r) => requests.push({ type: r.resourceType(), url: r.url() }));
  await load(page, site.base, 1366, false);
  await page.evaluate(() => document.fonts.ready);
  const origin = new URL(site.base).origin;
  const assets = requests.filter((r) => r.type === "font" || r.type === "stylesheet");
  expect(assets.filter((r) => r.type === "font").length, "the fonts load").toBeGreaterThanOrEqual(2);
  expect(assets.filter((r) => r.type === "stylesheet").length).toBe(1);
  for (const r of assets) expect(new URL(r.url).origin, r.url).toBe(origin);
});

// The WCAG 2.x contrast of two computed rgb() colours.
function ratio(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const scheme of ["light", "dark"] as const) {
  test(`C5: in ${scheme}, the computed text and control colours pass WCAG AA`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await load(page, site.base, 1366);
    const c = await page.evaluate(() => {
      const css = (sel: string) => getComputedStyle(document.querySelector(sel)!);
      return {
        bg: css("body").backgroundColor,
        text: css("body").color,
        panelText: css("#how p").color,
        hint: css("#beach .hint").color,
        tab: css("#tab-beach").color,
        tabOn: css("#tab-how").color,
        tag: css(".tag").color,
        link: css(".blog-link").color,
        eyebrow: css(".eyebrow").color,
        live: css(".live").color,
        liveBg: css(".live").backgroundColor,
        cta: css(".cta-chat").color,
        ctaBg: css(".cta-chat").backgroundColor,
        stat: css("#stat-now .stat-value").color,
        statLabel: css("#stat-now .stat-label").color,
        statBg: css("#stat-now").backgroundColor,
        footer: css(".site-footer").color,
        footerLink: css(".site-footer a").color,
      };
    });
    const pairs: [string, string, number, string][] = [
      [c.text, c.bg, 4.5, "text on the page"],
      [c.panelText, c.bg, 4.5, "a panel's text"],
      [c.hint, c.bg, 4.5, "a panel's hint"],
      [c.tab, c.bg, 4.5, "a tab"],
      [c.tabOn, c.bg, 4.5, "the active tab"],
      [c.tag, c.bg, 4.5, "the tag line"],
      [c.link, c.bg, 4.5, "the blog link"],
      [c.eyebrow, c.bg, 4.5, "the eyebrow"],
      [c.live, c.liveBg, 4.5, "the live state"],
      [c.cta, c.ctaBg, 4.5, "the call to action"],
      [c.stat, c.statBg, 4.5, "a live number"],
      [c.statLabel, c.statBg, 4.5, "a live number's label"],
      [c.footer, c.bg, 4.5, "the footer"],
      [c.footerLink, c.bg, 4.5, "the footer's link"],
    ];
    for (const [fg, bg, min, what] of pairs) expect(ratio(fg, bg), `${scheme}: ${what}, ${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
  });
}

// #491: "Hoy" with its five charts and a bar's detail open, at every width from a phone to a wide screen, in light
// and dark: nothing scrolls sideways, every bar stays inside its chart, and the new text passes AA.
for (const scheme of ["light", "dark"] as const) {
  for (const width of [360, 390, 768, 1366, 1908]) {
    test(`C5: at ${width} px in ${scheme}, Hoy with its charts and an open detail never scrolls sideways and its text passes AA`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await load(page, site.base, width);
      await page.getByRole("tab", { name: "Hoy" }).click();
      await expect(page.locator("#history figure")).toHaveCount(5);
      const bar = page.locator("#history figure").nth(4).locator(".hbar").first();
      await bar.click();
      await expect(page.locator("#history .bar-detail:visible")).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      const got = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
        outside: [...document.querySelectorAll("#today *, .stats *")]
          .filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().right > window.innerWidth + 1)
          .map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
        spill: [...document.querySelectorAll("#history .hbar")]
          .filter((b) => {
            const chart = b.closest("figure")!.getBoundingClientRect();
            const r = b.getBoundingClientRect();
            return r.left < chart.left - 1 || r.right > chart.right + 1;
          })
          .map((b) => b.textContent),
      }));
      expect(got.scroll, "the page's width").toBe(got.inner);
      expect(got.outside, "elements past the right edge").toEqual([]);
      expect(got.spill, "bars wider than their chart").toEqual([]);
      const c = await page.evaluate(() => {
        const css = (sel: string) => getComputedStyle(document.querySelector(sel)!);
        const bg = css("body").backgroundColor;
        return {
          bg,
          card: css(".bar-detail").backgroundColor,
          caption: css("#history figcaption").color,
          label: css("#history .hbar-label").color,
          value: css("#history .hbar-value").color,
          legend: css("#history .legend").color,
          detail: css("#history .bar-detail:not([hidden])").color,
          openBar: css('#history .hbar[aria-expanded="true"]').backgroundColor,
          openLabel: css('#history .hbar[aria-expanded="true"] .hbar-label').color,
          more: css("#stat-now .stat-more").color,
          statBg: css("#stat-now").backgroundColor,
          number: css(".ai-numbers dd").color,
          term: css(".ai-numbers dt").color,
          numberBg: css(".ai-numbers > div").backgroundColor,
        };
      });
      const pairs: [string, string, string][] = [
        [c.caption, c.bg, "a chart's title"],
        [c.label, c.bg, "a bar's label"],
        [c.value, c.bg, "a bar's value"],
        [c.legend, c.bg, "the legend"],
        [c.detail, c.card, "the detail"],
        [c.openLabel, c.openBar, "an open bar's label"],
        [c.more, c.statBg, "the 'Ver más' link"],
        [c.number, c.numberBg, "La IA's number"],
        [c.term, c.numberBg, "La IA's number's name"],
      ];
      for (const [fg, bg, what] of pairs) expect(ratio(fg, bg), `${scheme}: ${what}, ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
  }
}
