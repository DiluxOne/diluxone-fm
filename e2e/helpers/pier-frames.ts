// The pier drawn twice at the same moment, time and sky (#662): with people fishing and without them, so the light on
// them is judged pixel by pixel against the very frame they stand in. Read in Laboratorio's scene (helpers/lab.ts).
import type { Page } from "@playwright/test";
import { sceneEval } from "./lab";

export const FRAME = { w: 1280, h: 720 };

// What FM.pier.fishermen.states() says of each person, as far as these helpers need it.
export interface Fisher {
  id: number;
  state: string;
  act: string | null;
  Z: number;
  screen: [number, number]; // their feet, px
  scale: number; // pixels per meter there
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// How far from their feet a person's things reach, in meters at their scale: the back cast, the bucket and the seat to
// the left; the rod, the line and the float (8 m further out to sea) with its splash to the right and down; the raised
// rod up.
const PAD_M = { left: 1.1, right: 5.5, up: 3.5, down: 6.5 };

// A person's box on screen, padded to hold the rod, the line, the float, the splash, the bucket and the seat.
export function fisherBox({ screen: [x, y], scale }: Pick<Fisher, "screen" | "scale">): Box {
  return { x0: x - PAD_M.left * scale, y0: y - PAD_M.up * scale, x1: x + PAD_M.right * scale, y1: y + PAD_M.down * scale };
}

export const inBox = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

// The stretch of the pier where they stand, for the screenshot.
const STRETCH = { x: 360, y: 60, w: 320, h: 330, zoom: 3 };

export interface PierFrames {
  drawn: Record<string, unknown>[]; // FM.pier.fishermen.drawn after the frame with the crowd
  people: Fisher[];
  crowd: Uint8Array; // the frame with them, RGBA
  empty: Uint8Array; // the same frame after FM.pier.fishermen.clear(), RGBA
  masks: { id: number; railY: number; alpha: Uint8Array }[]; // each figure alone (FM.pier.fishermen.drawFigure): its opacity per pixel, and the row of the rail's top bar at their depth
  shot: Buffer; // the stretch with them, enlarged, PNG
  control: number; // bytes that differ between two draws of the empty frame: 0, or the comparison means nothing
}

// Draws the beach at night under the scene's own weather with `people` fishing (their spots, looks and poses out of
// `seed`), then without them. All of it in one synchronous evaluate, on canvases of its own: the scene's loop cannot
// run in between, so nobody arrives or leaves and nothing moves.
export async function pierTwice(page: Page, { seed, people }: { seed: number; people: number }): Promise<PierFrames> {
  const got = await sceneEval(
    page,
    ({ seed, people, w, h, stretch }) => {
      const FM = (window as any).FM;
      const F = FM.pier.fishermen;
      let s = seed >>> 0;
      const rnd = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const base64 = (bytes: Uint8ClampedArray | Uint8Array) => {
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      };
      const context = () => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        return canvas.getContext("2d", { willReadFrequently: true })!;
      };
      const P = FM.skyWeather.adjust(FM.beach.PALETTES.night);
      let t = performance.now();
      const frame = () => {
        const ctx = context();
        FM.beach.draw(ctx, P, t, 0.4, { umbrella: false });
        return ctx;
      };
      const pixels = (ctx: CanvasRenderingContext2D) => ctx.getImageData(0, 0, w, h).data;

      // The looks scene/life.js gives those who fish, a few seconds into what each is doing.
      F.clear();
      for (let i = 0; i < people; i++) {
        const look = { ...FM.human.randomLook(rnd, true), shorts: false, sleeves: "long", shoes: "sneakers", hat: rnd() < 0.6 ? "cap" : "beanie", umbrella: null };
        F.place(t, FM.human.create(look), rnd);
      }
      for (let i = 0; i < 90; i++) F.update(1 / 30, (t += 1000 / 30));

      frame(); // once unread, so the pier's cached layers and the dune are the same in every frame below
      const scene = frame();
      const crowd = pixels(scene);
      const drawn = F.drawn;
      const states = F.states();
      const M = FM.pier.METERS;
      const masks = states.map((f: any) => {
        const ctx = context();
        F.drawFigure?.(ctx, f.id);
        const rgba = pixels(ctx);
        return { id: f.id, railY: FM.pier.project(M.inner, M.deck + M.rail, f.Z)[1], alpha: base64(Uint8Array.from({ length: w * h }, (_, i) => rgba[4 * i + 3])) };
      });
      const shot = document.createElement("canvas");
      shot.width = stretch.w * stretch.zoom;
      shot.height = stretch.h * stretch.zoom;
      shot.getContext("2d")!.drawImage(scene.canvas, stretch.x, stretch.y, stretch.w, stretch.h, 0, 0, shot.width, shot.height);
      F.clear();
      const empty = pixels(frame());
      const again = pixels(frame());
      let control = 0;
      for (let i = 0; i < empty.length; i++) if (empty[i] !== again[i]) control++;
      return { drawn, people: states, crowd: base64(crowd), empty: base64(empty), masks, shot: shot.toDataURL("image/png").split(",")[1], control };
    },
    { seed, people, ...FRAME, stretch: STRETCH },
  );
  const bytes = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
  return {
    ...got,
    crowd: bytes(got.crowd),
    empty: bytes(got.empty),
    masks: got.masks.map((m: { id: number; railY: number; alpha: string }) => ({ ...m, alpha: bytes(m.alpha) })),
    shot: Buffer.from(got.shot, "base64"),
  };
}
