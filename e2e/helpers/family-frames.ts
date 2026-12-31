// The scene's own beach groups stepped by hand (#671): in Laboratorio's scene (helpers/lab.ts), a group made from a seed
// and moved at 30 frames a second by a clock of its own, drawn on a canvas of its own over the scene's beach, so each
// picture is of the exact moment it is asked for, and the same in every run.
import type { Page } from "@playwright/test";
import { sceneEval } from "./lab";

export type Moment = "throw" | "catch" | "kick" | "castle" | "float" | "ready" | "rest" | "hair" | "shade" | "arm" | "hips" | "rub";

export interface FamilyFrame {
  seed: number;
  move: string | null; // of whoever it is about (scene/families.js)
  raised: [number, number]; // how high each hand is, as a share of their height
  lie: number; // how far onto their back, 0..1
  ball: string | null;
  shot: Buffer; // the beach around them, enlarged, PNG
}

// The first moment of a kind that comes, seed after seed. All in one synchronous evaluate: the scene's loop cannot run in
// between, and its own beach is not touched.
export async function familyFrame(page: Page, moment: Moment): Promise<FamilyFrame | null> {
  const got = await sceneEval(
    page,
    (moment) => {
      const { FM } = window as any;
      const W = 1280;
      const H = 720;
      const CROP = { w: 400, h: 225, zoom: 3 };
      const FRAME = 1000 / 30;
      const weather = { temperature: 25, precipitation: 0, windKmh: 10, storm: false };
      const ctx = { date: new Date(Date.UTC(2027, 0, 14, 18)), weather, busy: false, near: [], visitors: [], visiting: false }; // three in the afternoon
      const palette = FM.skyWeather.adjust(FM.beach.PALETTES.day);
      const env = { period: "day", waves: 0.3, light: 1, weather, palette };
      const dog = { x: 60, y: 640, asleep: true, speed: 0, r: 0.42 };
      const activity = moment === "float" ? "sea" : moment === "castle" || moment === "rest" ? "sand" : "ball";
      const mode = moment === "kick" ? "kick" : "throw";

      // Whoever the moment is about, if it is now; was: the ball's state a frame ago.
      const whose = (g: any, t: number, was: string | null) => {
        const by = (id: number) => g.members.find((m: any) => m.id === id);
        const doing = (move: string, fits = (_m: any) => true) => g.members.find((m: any) => m.move === move && fits(m));
        const { ball } = g;
        switch (moment) {
          case "throw": return ball?.kind === "throw" && was === "held" ? by(ball.by) : null;
          case "catch": return g.caught?.at === t ? by(g.caught.by) : null;
          case "kick": return ball?.state === "rolling" && was === "foot" ? by(ball.by) : null;
          case "castle": return g.castle > 0.4 ? doing("dig", (m) => m.child && m.body.hands[1][2] > 0.2) : null;
          case "float": return doing("float", (m) => m.body.lie > 0.999);
          case "ready": return ball?.kind === "throw" && g.members.length > 2 ? doing("ready", (m) => m.body.amount === 1 && ball.by !== m.id) : null;
          case "rest": return g.castle > 0.2 ? doing("rest", (m) => m.body.amount === 1) : null;
          default: return doing(moment, (m) => (t - m.small.start) / m.small.dur > 0.5);
        }
      };

      for (let seed = 1; seed <= 60; seed++) {
        let s = seed;
        const random = () => {
          s = (s + 0x6d2b79f5) >>> 0;
          let x = Math.imul(s ^ (s >>> 15), s | 1);
          x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
          return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
        };
        const families = FM.families.create({ random, stayS: [600, 600] });
        let t = 1e6;
        const g = families.spawn(t, env, dog, ctx, activity, true);
        if (!g || (activity === "ball" && g.mode !== mode)) continue;
        let was: string | null = null;
        for (let i = 0; i < 4500; i++) {
          t += FRAME;
          families.update(1 / 30, t, env, dog, ctx);
          const m = whose(g, t, was);
          was = g.ball ? g.ball.state : null;
          if (!m) continue;
          const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
          const c = canvas.getContext("2d")!;
          FM.beach.draw(c, palette, t, env.waves, { umbrella: false });
          families.drawShadows(c);
          families.drawGround(c, env);
          for (const [, paint] of families.items(c, t, env, () => true).sort((a: any, b: any) => a[0] - b[0])) paint();
          const size = m.Hm * FM.space.ppm(m.y);
          const x = Math.max(0, Math.min(W - CROP.w, m.x - CROP.w / 2));
          const y = Math.max(0, Math.min(H - CROP.h, m.y - size / 2 - CROP.h / 2));
          const shot = Object.assign(document.createElement("canvas"), { width: CROP.w * CROP.zoom, height: CROP.h * CROP.zoom });
          shot.getContext("2d")!.drawImage(canvas, x, y, CROP.w, CROP.h, 0, 0, shot.width, shot.height);
          return {
            seed, move: m.move, raised: [1, -1].map((side) => (m.y - m.hands[side][1]) / size) as [number, number], lie: m.body.lie,
            ball: was, shot: shot.toDataURL("image/png").split(",")[1],
          };
        }
      }
      return null;
    },
    moment,
  );
  return got && { ...got, shot: Buffer.from(got.shot, "base64") };
}
