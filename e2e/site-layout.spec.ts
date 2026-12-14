// The public page's cards (#477, after the #417 tabs), measured in Chromium: the real createSite (site/server.mjs) on
// plain HTTP at 127.0.0.1, no controller or stack. Every section is a card in a grid the page scrolls through, all of
// them showing at once; the beach log and the daily totals span the row; the fonts and the stylesheet come from the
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

const IDS = ["how", "beach", "vote", "passes", "block", "spend", "blocked", "daily"];

for (const width of [360, 1366]) {
  test(`C3: at ${width} px with a live feed every card shows at once in the grid, the wide ones spanning the row`, async ({ page }) => {
    await load(page, site.base, width);
    const got = await page.evaluate((ids) => {
      const grid = document.querySelector(".cards")!.getBoundingClientRect();
      return {
        grid: { left: grid.left, right: grid.right },
        cards: ids.map((id) => {
          const el = document.getElementById(id)!;
          const r = el.getBoundingClientRect();
          return { id, visible: el.offsetParent !== null && r.height > 0, left: r.left, right: r.right };
        }),
      };
    }, IDS);
    for (const c of got.cards) {
      expect(c.visible, `#${c.id} shows`).toBe(true);
      expect(c.left, `#${c.id} inside the grid`).toBeGreaterThanOrEqual(got.grid.left - 1);
      expect(c.right, `#${c.id} inside the grid`).toBeLessThanOrEqual(got.grid.right + 1);
    }
    for (const id of ["beach", "daily"]) {
      const c = got.cards.find((x) => x.id === id)!;
      expect(Math.abs(c.left - got.grid.left) <= 1 && Math.abs(c.right - got.grid.right) <= 1, `#${id} spans the row`).toBe(true);
    }
    if (width >= 1366) {
      const how = got.cards.find((x) => x.id === "how")!;
      expect(how.right - how.left, "the cards sit side by side on a wide screen").toBeLessThan((got.grid.right - got.grid.left) * 0.7);
    }
  });
}

test("C3: an old #tab link scrolls to its card", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(site.base + "#daily");
  await expect(page.locator("#daily")).toBeInViewport();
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
        card: css("#how").backgroundColor,
        cardText: css("#how p").color,
        hint: css("#vote .hint").color,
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
      [c.cardText, c.card, 4.5, "text on a card"],
      [c.hint, c.card, 4.5, "a card's hint"],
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
