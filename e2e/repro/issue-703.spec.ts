// Issue #703: Estelita turning on the spot in front of a visitor must step, never float round on the sand. Her paws are
// read through the page: a real Estelita of the scene's own code is driven frame by frame and drawn on a canvas whose
// ellipse() is watched for her four white toes (scene/estelita.js `toes`, the only ellipses of radius 2.8 in depth).
import { test, expect } from "../fixtures";
import { startStack, type Stack } from "../stack";

let stack: Stack;

test.beforeAll(async () => {
  stack = await startStack("development");
});

test.afterAll(async () => {
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

test("when Estelita turns on the spot to face a visitor, no paw on the sand slides along it (#703)", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.goto(stack.sceneUrl);
    await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");

    const turns = await page.evaluate((degrees) => {
      const FM = (window as any).FM;
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext("2d")!;
      let toes: { x: number; y: number }[] = [];
      const realEllipse = ctx.ellipse.bind(ctx);
      (ctx as any).ellipse = (x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) => {
        if (ry === 2.8 && rot === 0) {
          const p = ctx.getTransform().transformPoint(new DOMPoint(x, y));
          toes.push({ x: p.x, y: p.y });
        }
        return realEllipse(x, y, rx, ry, rot, a0, a1, ccw);
      };

      const PERMUTATIONS: number[][] = [];
      const permute = (head: number[], rest: number[]) => {
        if (!rest.length) PERMUTATIONS.push(head);
        rest.forEach((n, i) => permute([...head, n], rest.filter((_, j) => j !== i)));
      };
      permute([], [0, 1, 2, 3]);

      const K = FM.estelita.K;
      const [sx, sy, h0] = [700, 600, -1.1];
      const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      const MOVING_M_PER_S = 0.08; // a paw on the sand that moves faster than this is not planted
      const out: any[] = [];

      for (const deg of degrees) {
        let seed = 7;
        const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
        const dog = FM.estelita.create({ random });
        const visitor = (phi: number) => ({ kind: "visit", id: "v", x: sx + 200 * Math.cos(phi), y: sy + K * 200 * Math.sin(phi), spot: [sx, sy], gait: "trot", still: "stand", face: phi, wake: true });
        let interest = visitor(h0);
        const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => interest } };
        let t = 0;
        const frame = () => {
          t += 1000 / 30;
          dog.update(1 / 30, t, env);
          toes = [];
          ctx.clearRect(0, 0, 1280, 720);
          dog.draw(ctx, t, env);
        };
        for (let i = 0; i < 150; i++) frame(); // she settles on her spot facing the visitor
        const startHeading = dog.sample().heading;
        interest = visitor(h0 + (deg * Math.PI) / 180);

        let tracks: { x: number; y: number }[] | null = null;
        const moving: boolean[][] = [[], [], [], []];
        const counts: number[] = [];
        let maxSpeed = 0;
        for (let i = 0; i < 90; i++) {
          frame();
          counts.push(toes.length);
          if (toes.length !== 4) continue;
          if (!tracks) {
            tracks = toes.map((p) => ({ ...p }));
            continue;
          }
          let best = PERMUTATIONS[0];
          let bestCost = Infinity;
          for (const perm of PERMUTATIONS) {
            const cost = perm.reduce((sum, j, k) => sum + (toes[j].x - tracks![k].x) ** 2 + (toes[j].y - tracks![k].y) ** 2, 0);
            if (cost < bestCost) [best, bestCost] = [perm, cost];
          }
          const ppm = FM.space.ppm(dog.sample().y);
          best.forEach((j, k) => {
            const speed = (Math.hypot(toes[j].x - tracks![k].x, toes[j].y - tracks![k].y) / ppm) * 30;
            maxSpeed = Math.max(maxSpeed, speed);
            moving[k].push(speed > MOVING_M_PER_S);
            tracks![k] = { ...toes[j] };
          });
        }
        // The longest stretch a paw keeps moving, a gap of two frames or less not breaking it.
        const longest = moving.map((flags) => {
          let best = 0;
          let start = -1;
          let last = -10;
          flags.forEach((on, f) => {
            if (!on) return;
            if (f - last > 3) start = f;
            last = f;
            best = Math.max(best, last - start + 1);
          });
          return best / 30;
        });
        out.push({ deg, turned: Math.abs(wrap(dog.sample().heading - startHeading)), longest, maxSpeed, counts });
      }
      return out;
    }, [90, -90, 180]);

    for (const turn of turns) {
      expect(turn.counts, `${turn.deg}°: her four toes are drawn every frame`).toEqual(Array(90).fill(4));
      expect(turn.turned, `${turn.deg}°: she turned to face the visitor`).toBeGreaterThan((Math.abs(turn.deg) * Math.PI) / 180 - 0.3);
      // Stepping: a paw moves only while it is lifted and swung, a fraction of a second, then it stays where it came down.
      // Floating round: every paw is carried along the sand for the whole turn.
      expect(Math.max(...turn.longest), `${turn.deg}°: seconds each paw keeps moving ${JSON.stringify(turn.longest)}`).toBeLessThanOrEqual(0.6);
    }
  } finally {
    await page.close();
  }
});
