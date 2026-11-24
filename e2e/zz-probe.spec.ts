import { test } from "./fixtures";
import { startStack } from "./stack";

test("probe", async ({ browser }) => {
  test.setTimeout(600_000);
  const stack = await startStack("development");
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("console", (m) => { if (m.text().startsWith("PROBE")) require("fs").appendFileSync("/tmp/probe.log", m.text() + "\n"); });
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
  const frame = page.frames().find((f) => f.url().includes(":" + new URL(stack.controlUrl).port) === false) ?? page.mainFrame();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  for (const genre of (process.env.GENRES || "lofi,cumbia,cuarteto,chacarera").split(",")) {
    await stack.post("/api/dev", { command: "music", genre });
    await page.waitForTimeout(8_000);
    await Promise.race([cdp.send("Profiler.start"), new Promise((r) => setTimeout(r, 20_000))]);
    const t0 = Date.now();
    const lag = await Promise.race([
      page.evaluate(() => new Promise<number>((r) => { let worst = 0; let last = performance.now(); const id = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 50); last = now; }, 50); setTimeout(() => { clearInterval(id); r(worst); }, 10_000); })),
      new Promise<string>((r) => setTimeout(() => r("TIMEOUT"), 40_000)),
    ]);
    const { profile } = (await Promise.race([cdp.send("Profiler.stop"), new Promise((r) => setTimeout(() => r({ profile: { nodes: [], samples: [], timeDeltas: [] } }), 30_000))])) as any;
    const self = new Map<string, number>();
    const dt = profile.timeDeltas as number[];
    const byId = new Map(profile.nodes.map((n: any) => [n.id, n]));
    profile.samples.forEach((id: number, i: number) => {
      const n: any = byId.get(id);
      const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
      self.set(k, (self.get(k) || 0) + (dt[i] || 0));
    });
    const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${(v / 1000).toFixed(0)}ms ${k}`);
    require("fs").appendFileSync("/tmp/probe.log", `== ${genre} lag=${lag} wall=${Date.now() - t0}\n${top.join("\n")}\n`);
  }
  require("fs").appendFileSync("/tmp/probe.log", stack.logs.filter((l) => l.includes("instruments")).map((l) => l.slice(0, 600)).join("\n") + "\n");
  void frame;
  await page.close();
  await stack.stop();
});
