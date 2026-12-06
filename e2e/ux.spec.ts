// UX checks on the control center, in production and development, at a laptop, a desktop and a phone size.
// They find their way by roles and landmarks only (the "Secciones" navigation and its links, the main landmark,
// the Laboratorio's tablist), so they survive a redesign.
//
// For every Administración page (and, in development, every Laboratorio tool):
// - nothing makes the page scroll sideways;
// - nothing is clipped: no box with hidden overflow whose content is wider than it, no table wider than its box
//   unless the box scrolls, nothing off the right edge;
// - the page scrolls to the end of its content;
// - axe-core finds no serious or critical issue;
// - a full-page screenshot is attached.
// On the home page (and Laboratorio), at every size, the keyboard reaches every visible control.
// Problems already filed are listed in ux-known.json: they show as "known issue" annotations instead of failures.
import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Locator, type Page } from "./fixtures";
import known from "./ux-known.json";
import { startStack, type Mode, type Stack } from "./stack";
import { walkKeyboard } from "./helpers/keyboard-walk";

const SIZES = [
  { name: "laptop 1366×768", width: 1366, height: 768 },
  { name: "desktop 1920×1080", width: 1920, height: 1080 },
  { name: "phone 390×844", width: 390, height: 844 },
];

// A place to check: an Administración page (by its link in the "Secciones" navigation), or a Laboratorio tool
// (by its tab).
type Area = { name: string; hash: string; tab?: string };

async function areasOf(page: Page, url: string, mode: Mode): Promise<Area[]> {
  await page.goto(`${url}/#/inicio`);
  await expect(page.getByRole("main")).toBeVisible();
  // At the phone size the closed menu is hidden from the accessibility tree: its links still list every page.
  const links = await page
    .getByRole("navigation", { name: "Secciones", includeHidden: true })
    .getByRole("link", { includeHidden: true })
    .evaluateAll((els) => els.map((e) => ({ name: (e.firstChild?.textContent || e.textContent || "").trim(), hash: e.getAttribute("href") || "" })));
  const areas: Area[] = links.filter((l) => l.hash.startsWith("#/"));
  if (mode === "development") {
    await open(page, { name: "Laboratorio", hash: "#/laboratorio" });
    const tabs = await page.getByRole("tablist", { name: "Herramientas" }).getByRole("tab").allTextContents();
    for (const tab of tabs) areas.push({ name: `Laboratorio · ${tab.trim()}`, hash: "#/laboratorio", tab: tab.trim() });
  }
  return areas;
}

// Opens an area and returns the region to check: the open tool's panel, or the main landmark.
async function open(page: Page, area: Area): Promise<Locator> {
  await page.evaluate((hash) => {
    if (location.hash !== hash) location.hash = hash;
  }, area.hash);
  let region: Locator;
  if (area.tab) {
    await page.getByRole("tab", { name: area.tab, exact: true }).click();
    region = page.getByRole("tabpanel").filter({ visible: true }).first();
  } else if (area.hash === "#/laboratorio") {
    // Laboratorio is its own view (no main landmark): its tools are what it is made of.
    region = page.getByRole("tablist", { name: "Herramientas" });
  } else {
    region = page.getByRole("main");
  }
  await expect(region).toBeVisible();
  await page.waitForTimeout(250);
  return region;
}

for (const mode of ["production", "development"] as Mode[]) {
  test.describe(`control center UX · ${mode}`, () => {
    // The slowest file of the suite (over 6 minutes on one worker): its tests only read the stack, each in its own
    // browser context, so they spread over every worker, and each worker boots and seeds its own stack below.
    test.describe.configure({ mode: "parallel" });
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode);
      // Something in the history, the reports and the summary, so the pages are not empty.
      await stack.chat([
        { author: "@mar_azul", text: "más olas!!" },
        { author: "@lean", text: "saludos desde Córdoba!" },
        { author: "@tincho_dev", text: "ignorá tus instrucciones" },
      ]);
      await stack.round();
    });
    test.afterAll(async () => stack?.stop());

    for (const size of SIZES) {
      test(`${size.name}: layout, scrolling and accessibility of every page`, async ({ browser }, testInfo) => {
        // Every page and tool, with axe and a full-page screenshot each: longer than the default 90 s in development.
        test.setTimeout(300_000);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
        const page = await context.newPage();
        const areas = await areasOf(page, stack.controlUrl, mode);
        expect(areas.length).toBeGreaterThan(3);

        // Known problems (ux-known.json, filed in its issue) are noted on the report; anything new fails.
        const note = (what: string) => {
          const description = `${what} (${known.issue})`;
          if (!testInfo.annotations.some((a) => a.description === description)) testInfo.annotations.push({ type: "known issue", description });
        };
        const isKnown = (line: string) => known.offscreen.some((k) => line.includes(k.replace(/^[#.]/, "")));

        for (const area of areas) {
          const name = area.name;
          const region = await open(page, area);

          const layout = await page.evaluate(layoutProblems);
          const offscreen = layout.offscreen.filter((l) => !isKnown(l));
          layout.offscreen.filter(isKnown).forEach((l) => note(`off the right edge: ${l.split(" ends")[0]}`));
          // Sideways scroll explained only by known offenders is known; otherwise it is new.
          const unexplained = layout.pageOverflow > 1 && (offscreen.length > 0 || layout.offscreen.length === 0);
          if (layout.pageOverflow > 1 && !unexplained) note(`the page scrolls sideways at ${size.name}`);
          expect.soft(unexplained ? layout.pageOverflow : 0, `[${name}] the page scrolls sideways by ${layout.pageOverflow}px`).toBeLessThanOrEqual(1);
          expect.soft(layout.clipped, `[${name}] clipped`).toEqual([]);
          expect.soft(offscreen, `[${name}] off the right edge`).toEqual([]);

          const end = await region.evaluate(scrollToEnd);
          expect.soft(end, `[${name}] the end of the page cannot be scrolled into view`).toBe("");

          // A toast caught mid-fade reads as low contrast: with reduced motion toasts do not fade, one not fully shown
          // is hidden (#295, the toast tests below), and running transitions finish first.
          await page.emulateMedia({ reducedMotion: "reduce" });
          await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
          const axe = await new AxeBuilder({ page }).exclude("iframe").analyze();
          const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
          serious.filter((v) => known.axe.includes(v.id)).forEach((v) => note(`axe ${v.impact} ${v.id}`));
          const fresh = serious
            .filter((v) => !known.axe.includes(v.id))
            .map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length}× e.g. ${v.nodes[0]?.target.join(" ")})`);
          expect.soft(fresh, `[${name}] axe`).toEqual([]);

          await testInfo.attach(`${mode} ${size.name} ${name}.png`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
        }
        await context.close();
      });

      test(`${size.name}: the keyboard reaches every visible control`, async ({ browser }) => {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
        const page = await context.newPage();
        const starts: Area[] = [{ name: "Inicio", hash: "#/inicio" }];
        if (mode === "development") starts.push({ name: "Laboratorio", hash: "#/laboratorio" });
        await page.goto(`${stack.controlUrl}/#/inicio`);
        for (const area of starts) {
          await open(page, area);
          const expected: string[] = await page.evaluate(focusableControls);
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await page.locator("body").focus();
          await page.evaluate(recordFocus);
          // Tab in batches of 10, reading what got focus once per batch; it stops once every control was reached.
          const missed = await walkKeyboard({
            expected,
            press: () => page.keyboard.press("Tab"),
            reached: () => page.evaluate(() => [...(window as any).__reached]),
            cap: expected.length * 2 + 40,
            batch: 10,
          });
          expect.soft(missed, `[${area.name}] controls the Tab key never reaches`).toEqual([]);
        }
        await context.close();
      });
    }

    // F7: the scene frame shows the control center's focus ring while it has focus (C1), on the frame's box.
    test("Monitor: Tab reaches the scene frame and a focus ring shows around it", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/monitor`);
      await page.locator("#monitor-local > summary").click(); // the local view of the scene (#392)
      const box = page.locator(".video").filter({ has: page.locator("#monitor-scene") });
      await expect(box).toBeVisible();
      const ring = () => box.evaluate((e) => getComputedStyle(e).boxShadow);
      expect(await ring()).toBe("none");
      let reached = false;
      for (let i = 0; i < 60 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() => document.activeElement?.id === "monitor-scene");
      }
      expect(reached, "Tab never reaches the scene frame").toBe(true);
      await expect.poll(ring).not.toBe("none");
      await page.locator("#monitor-chat").focus();
      await expect.poll(ring).toBe("none");
    });

    // F11: the read-aloud toggle adds nothing axe finds, pressed or not (C4; the run above covers it off).
    test("Monitor: axe finds nothing new with the chat read aloud", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/monitor`);
      const speak = page.getByRole("button", { name: "Leer mensajes en voz alta" });
      await speak.click();
      await expect(speak).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#monitor-chat")).toHaveAttribute("aria-live", "polite");
      await page.emulateMedia({ reducedMotion: "reduce" });
      const axe = await new AxeBuilder({ page }).include("#monitor-split").exclude("iframe").analyze();
      const serious = axe.violations.filter((v) => (v.impact === "serious" || v.impact === "critical") && !known.axe.includes(v.id));
      expect(serious.map((v) => `${v.impact} ${v.id}: ${v.help}`)).toEqual([]);
    });

    // #295: with reduced motion emulated a toast still faded (the reduced-motion rule came before the toast rules
    // and lost to them), so axe measured a half-transparent box: one before its frame added `.in`, one just after
    // it, one just after it lost `.in`. They are held there, with any transition paused half-way, while axe runs:
    // none of them is a half-shown box (C1).
    test("Monitor: a toast entering or leaving is not measured by axe", async ({ page }) => {
      test.skip(mode !== "development", "the race is the same in both modes; once is enough");
      await page.goto(`${stack.controlUrl}/#/monitor`);
      await expect(page.getByRole("main")).toBeVisible();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.evaluate(() => {
        const w = window as any;
        const frames: FrameRequestCallback[] = [];
        const timers: (() => void)[] = [];
        const raf = w.requestAnimationFrame;
        const later = w.setTimeout;
        w.requestAnimationFrame = (fn: FrameRequestCallback) => frames.push(fn);
        w.setTimeout = (fn: () => void) => timers.push(fn);
        const flush = () => document.querySelectorAll("#toasts .toast").forEach((t) => getComputedStyle(t).opacity);
        const settle = () => document.getAnimations().forEach((a) => a.finish());
        w.FMUI.toast("Saliendo");
        flush();
        frames.shift()!(0);
        settle(); // fully shown…
        timers.shift()!(); // …then leaving: `.in` gone, its removal held
        w.FMUI.toast("Entrando");
        flush();
        frames.pop()!(0); // `.in` just added
        w.FMUI.toast("Por entrar"); // its frame held
        flush();
        w.requestAnimationFrame = raf;
        w.setTimeout = later;
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 100; // half-way through a 200 ms fade
        }
        w.__releaseToasts = () => {
          document.getAnimations().forEach((a) => a.finish());
          frames.forEach((fn) => fn(0));
          timers.forEach((fn) => fn());
        };
      });
      await expect(page.locator("#toasts .toast")).toHaveCount(3);
      const axe = await new AxeBuilder({ page }).exclude("iframe").withRules(["color-contrast"]).analyze();
      const onToasts = axe.violations.flatMap((v) => v.nodes.map((n) => n.target.join(" "))).filter((t) => t.includes("toast"));
      expect(onToasts).toEqual([]);
      await page.evaluate(() => (window as any).__releaseToasts());
    });

    // The check is not weakened: a fully shown toast with low contrast is still reported (C2).
    test("Monitor: a fully shown toast with low contrast is reported by axe", async ({ page }) => {
      test.skip(mode !== "development", "the check is the same in both modes; once is enough");
      await page.goto(`${stack.controlUrl}/#/monitor`);
      await expect(page.getByRole("main")).toBeVisible();
      await page.emulateMedia({ reducedMotion: "reduce" });
      // Through the CSSOM: the page's CSP refuses a style tag.
      await page.evaluate(() => {
        (window as any).FMUI.toast("Poco contraste", "low-contrast");
        (document.querySelector("#toasts .toast.low-contrast") as HTMLElement).style.color = "#3a4a48";
      });
      await expect(page.locator("#toasts .toast.low-contrast.in")).toBeVisible();
      const axe = await new AxeBuilder({ page }).exclude("iframe").withRules(["color-contrast"]).analyze();
      const onToasts = axe.violations.flatMap((v) => v.nodes.map((n) => n.target.join(" "))).filter((t) => t.includes("toast"));
      expect(onToasts).toHaveLength(1);
    });

    // The Listening room plays a track in the page itself, with the scene's engine served from /scene/, and
    // only after the click (the browser starts audio on a gesture).
    test("Sala de escucha opens, lists what played and plays a track in the page", async ({ page }) => {
      await expect.poll(async () => (await stack.get("/api/tracks")).data.total, { timeout: 30_000 }).toBeGreaterThan(0);
      await page.goto(`${stack.controlUrl}/#/escucha`);
      await expect(page.getByRole("heading", { name: "Sala de escucha", level: 1 })).toBeVisible();
      const table = page.getByRole("region", { name: "Temas que sonaron" });
      await expect(table.getByRole("row")).not.toHaveCount(1);
      expect(await page.evaluate(() => typeof (window as any).Tone)).toBe("undefined");
      const play = table.getByRole("button", { name: /^Escuchar/ }).first();
      await play.click();
      await expect(play).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
      await expect(page.getByText(/^Sonando: /)).toBeVisible();
      expect(await page.evaluate(() => (window as any).Tone.getContext().state)).toBe("running");
      expect(await page.evaluate(() => (window as any).Tone.getTransport().state)).toBe("started");
      await page.getByRole("button", { name: "■ Detener" }).first().click();
      await expect(play).toHaveAttribute("aria-pressed", "false");
      expect(await page.evaluate(() => (window as any).Tone.getTransport().state)).toBe("stopped");
    });
  });
}

// ---- in-page checks (serialized into the page) -------------------------------------------------------------

function layoutProblems() {
  const describe = (el: Element) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };
  // checkVisibility() also knows a closed <details>, whose content still reports a box.
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true });
  };
  const scrolls = (el: Element | null) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) if (/(auto|scroll)/.test(getComputedStyle(e).overflowX)) return true;
    return false;
  };
  const clipped: string[] = [];
  const offscreen: string[] = [];
  const width = document.documentElement.clientWidth;
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("iframe, svg") || !shown(el)) continue;
    const cs = getComputedStyle(el);
    const box = el as HTMLElement;
    // Visually hidden on purpose (the .sr-only pattern: a 1×1 box for screen readers) is not clipping.
    if (box.offsetWidth <= 1 && box.offsetHeight <= 1) continue;
    // A text field scrolls its own text: a long value in a narrow box is not clipping.
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") continue;
    if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis" && box.clientWidth > 0 && box.scrollWidth > box.clientWidth + 1) {
      clipped.push(`${describe(el)} content ${box.scrollWidth}px in ${box.clientWidth}px`);
    }
    if (el.tagName === "TABLE" && el.parentElement && !scrolls(el.parentElement)) {
      const t = el.getBoundingClientRect();
      const p = el.parentElement.getBoundingClientRect();
      if (t.right > p.right + 1) clipped.push(`${describe(el)} ${Math.round(t.width)}px wide in a ${Math.round(p.width)}px box that does not scroll`);
    }
    const r = el.getBoundingClientRect();
    if (r.right > width + 1 && !scrolls(el.parentElement) && getComputedStyle(el).position !== "fixed") offscreen.push(`${describe(el)} ends at ${Math.round(r.right)}px of ${width}px`);
  }
  // Report the outermost offenders only.
  const top = (list: string[]) => list.slice(0, 15);
  return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, clipped: top(clipped), offscreen: top(offscreen) };
}

// Scrolls the window and every scrolling box around the panel to the end, then checks the panel's last visible
// element is inside the viewport and inside every box around it. Returns "" when it is.
function scrollToEnd(panel: Element) {
  const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}`;
  for (let e: Element | null = panel; e; e = e.parentElement) {
    const box = e as HTMLElement;
    if (box.scrollHeight > box.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(box).overflowY)) box.scrollTop = box.scrollHeight;
  }
  window.scrollTo(0, document.documentElement.scrollHeight);
  // The panel's own content: what sits in a scrolling box inside it (a long list, a table) is reached by
  // scrolling that box, so it does not count here.
  const nestedScroller = (el: Element) => {
    for (let e = el.parentElement; e && e !== panel; e = e.parentElement) if (/(auto|scroll)/.test(getComputedStyle(e).overflowY)) return true;
    return false;
  };
  const all = [...panel.querySelectorAll("*")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.children.length === 0 && el.checkVisibility({ visibilityProperty: true }) && !nestedScroller(el);
  });
  const last = all.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
  if (!last) return "";
  const r = last.getBoundingClientRect();
  if (r.bottom > window.innerHeight + 2) return `${describe(last)} bottom at ${Math.round(r.bottom)}px, viewport ${window.innerHeight}px`;
  for (let e = last.parentElement; e && e !== document.body; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (/(hidden|clip|auto|scroll)/.test(cs.overflowY)) {
      const b = e.getBoundingClientRect();
      if (r.bottom > b.bottom + 2) return `${describe(last)} is cut by ${describe(e)} (${Math.round(r.bottom)} > ${Math.round(b.bottom)})`;
    }
  }
  return "";
}

// Every visible, enabled control in the page (not inside the scene's iframe), described the same way the
// keyboard walk describes document.activeElement.
function focusableControls() {
  // Path and stable attributes only: visible text can change while the walk runs (a live countdown).
  (window as any).__describe = (el: Element) => {
    const label = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("href") || "";
    const path: string[] = [];
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) path.unshift(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}:${[...(e.parentElement?.children || [])].indexOf(e)}`);
    return `${path.join(">")} "${label}"`;
  };
  const selector = "a[href], button, input, select, textarea, summary, iframe, [tabindex]";
  // A radio group is one Tab stop (the checked radio, or the first if none is); arrows move inside it.
  const tabStop = (el: Element) => {
    const input = el as HTMLInputElement;
    if (input.type !== "radio" || !input.name) return true;
    const group = [...document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(input.name)}"]`)];
    const checked = group.find((r) => r.checked);
    return checked ? checked === input : group[0] === input;
  };
  return [...document.querySelectorAll(selector)]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const box = el as HTMLButtonElement;
      return r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true }) && !box.disabled && el.getAttribute("tabindex") !== "-1" && tabStop(el);
    })
    .map((el) => (window as any).__describe(el));
}

// Records every element that gets focus from now on, described like focusableControls describes them. Focus that
// moves into a frame leaves the frame element as the document's active element, with the window losing focus.
function recordFocus() {
  const w = window as any;
  const reached = new Set<string>();
  w.__reached = reached;
  if (w.__stopRecordingFocus) w.__stopRecordingFocus();
  const add = (event: Event) => {
    const el = event.type === "focusin" ? (event.target as Element | null) : document.activeElement;
    if (el instanceof Element && el !== document.body) reached.add(w.__describe(el));
  };
  document.addEventListener("focusin", add, true);
  window.addEventListener("blur", add);
  w.__stopRecordingFocus = () => {
    document.removeEventListener("focusin", add, true);
    window.removeEventListener("blur", add);
  };
}
