// The Mar de Ajó fishing pier (opened in 1936, 270 m of reinforced concrete, the longest in La Costa) and the
// people fishing on it. Everything is built in meters and projected with the shared camera (scene/space.js): a tall
// deck on round piles that lean outward like an A, a big square block on top of each and a thick beam joining the two
// of each row at the bottom, running straight out to sea along the left edge of the frame. The concrete is old: stains,
// rust and moss near the water. On the deck's edge, a railing of whitewashed posts with a pipe, and the lamp posts.
// Its landward start is out of the frame, so the beach (and whoever walks on it) passes under the deck, between
// the piles: the piles standing on the sand are sorted by depth with the figures (FM.pier.near), and are
// footprints the walkers and the dogs steer around.
//
// World coordinates: X across (negative to the left of the camera axis), h up from the sand and the mean sea
// level, Z away from the camera. The camera sits CAMERA_HEIGHT_M above the sand at X = 0, Z = 0, below the
// deck: we see its underside, its beams and the near rail, like from the beach.
//
// Drawing: the static structure is rendered into offscreen parts (one behind and one in front of the fishermen,
// one for the foot of each row in the sea and one for each near pile) and redrawn only when the light, the fog or the
// wetness change; every frame only adds the water at the piles, the lamps' glow and the people fishing.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const { FOCAL: F, HORIZON: HZ, CAMERA_HEIGHT_M: CAM } = FM.space;
  const CX = FM.space.CENTER_X;

  // Sizes in meters, close to the real pier.
  const M = {
    inner: -4.3, // the deck edge closer to the camera axis
    width: 4.0,
    deck: 5.4, // top of the deck above the sand and the mean water line
    slab: 0.35,
    girder: 0.45, // the beams along both edges, under the slab
    beam: 0.35, // the beam across each row of piles
    cap: { h: 0.5, x: 1.0, z: 0.8 }, // the block on each pile: its bottom under the beam, its side; z: how deep the beam is
    pile: 0.5, // across: they are round
    bottomBeam: { h: 0.5, inSea: 0.15, onSand: 0.08 }, // the beam that joins the feet of a row: its height, and its top above the mean water and above the sand
    inset: 0.25, // piles stand this far inside the deck edges
    rail: 1.0, // how tall the railing's posts are
    post: { width: 0.2, lamp: 0.45, first: 10, every: 3 }, // the railing's square posts: their side, the side of the one a lamp post stands on, the first one's Z (the one before is out of the frame) and how far apart they are
    pipe: { h: 0.75, width: 0.08 }, // the metal pipe between them, above the deck
    start: 2.5, // the landward start, behind the camera's view
    length: 270,
    bent: 4.5, // a row of piles every 4.5 m
    head: { length: 16, width: 9 }, // the wider platform at the end
    lampFirst: 31,
    lampEvery: 30,
    lampHeight: 4.0,
    nearZ: 13, // rows of piles up to here stand on the sand, among the figures
  };
  const OUTER = M.inner - M.width;
  const CENTER_X_OF_DECK = M.inner - M.width / 2;
  const END = M.start + M.length;
  const RAIL_END = END - M.head.length; // the railing runs up to the platform
  const UNDER = M.deck - M.slab; // the slab's underside
  const GIRDER_BOTTOM = UNDER - M.girder;
  const BEAM_BOTTOM = GIRDER_BOTTOM - M.beam;
  const CAP_BOTTOM = BEAM_BOTTOM - M.cap.h;
  const PILE_X = [OUTER + M.inset, M.inner - M.inset]; // where their tops are
  const LEAN = Math.tan((7 * Math.PI) / 180); // the piles open outward toward the bottom, like the real ones
  const BLOCK = M.cap.x; // m: the side of the square block on each pile, from its top up to the girder
  const BEAM_LIP = 0.06; // m: the lit edge along the top of the bottom beam
  const FISH_X = M.inner - 0.55; // where the people fishing walk and stand, close to the near rail: seen from the beach, any farther back its thick posts hide them
  const REF_Z = 8; // gradients along the pier start here (the part before it is above the frame)

  const project = (X, h, Z) => [CX + (X * F) / Z, HZ + ((CAM - h) * F) / Z];
  const ppmAt = (Z) => F / Z;
  const groundAt = (X, Z) => (FM.beach && FM.beach.heightAt ? FM.beach.heightAt(X, Z) : 0);

  // Rows of piles along the pier.
  const BENTS = [];
  for (let Z = M.start; Z < END - 0.5; Z += M.bent) BENTS.push(Z);
  BENTS.push(END - 0.3);
  // Single piles are drawn while rows are at least 3 px apart on screen; further out they merge into a band.
  const DRAWN = BENTS.filter((Z) => (Math.abs(PILE_X[1]) * F * M.bent) / (Z * (Z + M.bent)) > 3);

  // Where a pile leaning toward `out` (-1 away from the camera axis, 1 toward it) meets the ground: h 0 in the sea and
  // on flat sand; on the dune, found by stepping between its height and the X the pile has at that height.
  function footOf(X, out, Z, inSea) {
    let h = 0;
    let foot = X + out * CAP_BOTTOM * LEAN;
    for (let i = 0; !inSea && i < 40; i++) {
      h = groundAt(foot, Z);
      const next = X + out * (CAP_BOTTOM - h) * LEAN;
      const moved = Math.abs(next - foot);
      foot = next;
      if (moved < 1e-6) break;
    }
    return { X: foot, h };
  }

  function deepFreeze(o) {
    for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v);
    return Object.freeze(o);
  }

  // The piles, near to far, in meters: the only source for drawing them, for near() and for shape().
  // [{ Z, inSea, piles: [{ side, top: { X, h }, foot: { X, h }, width }], beam: { from: { X, h }, to: { X, h }, thickness } }],
  // the outer pile and then the inner one. The bottom beam runs straight from one foot to the other: from and to are on
  // its top edge. On the dune the sand between the feet may cover it; it never bridges over a dip.
  const ROWS = deepFreeze(DRAWN.map((Z) => {
    const inSea = Z > M.nearZ;
    const pileAt = (side, X, out) => ({ side, top: { X, h: CAP_BOTTOM }, foot: footOf(X, out, Z, inSea), width: M.pile });
    const piles = [pileAt("outer", PILE_X[0], -1), pileAt("inner", PILE_X[1], 1)];
    const [from, to] = piles.map(({ foot }) => ({ X: foot.X, h: foot.h + (inSea ? M.bottomBeam.inSea : M.bottomBeam.onSand) }));
    return { Z, inSea, piles, beam: { from, to, thickness: M.bottomBeam.h } };
  }));
  const SEA_ROWS = ROWS.filter((row) => row.inSea);
  const LAST_ROW = ROWS[ROWS.length - 1];

  const LAMPS = [];
  for (let Z = M.lampFirst; Z < RAIL_END; Z += M.lampEvery) LAMPS.push([M.inner - 0.6, Z]);
  LAMPS.push([M.inner - 0.6, END - 1]);

  // The railing's posts on the near edge of the deck, near to far, in meters: the only source for drawing them and for
  // shape(). One by one while they are at least 3 px apart on screen (further out their faces cover the gaps between
  // them), and then the block of each lamp post left. [{ Z, X, width, lamp }], X the middle of the post, flush with the edge.
  const RAIL_ZS = [];
  for (let Z = M.post.first; (Math.abs(M.inner) * F * M.post.every) / (Z * (Z + M.post.every)) >= 3; Z += M.post.every) RAIL_ZS.push(Z);
  const RAIL_LAST = RAIL_ZS[RAIL_ZS.length - 1];
  const LAMP_ZS = LAMPS.map(([, Z]) => Z);
  const POSTS = deepFreeze([...RAIL_ZS, ...LAMP_ZS.filter((Z) => Z > RAIL_LAST)].map((Z) => {
    const lamp = LAMP_ZS.includes(Z);
    const width = lamp ? M.post.lamp : M.post.width;
    return { Z, X: M.inner - width / 2, width, lamp };
  }));

  // The same piles and posts on the 1280x720 screen, those out of the frame included. A post's x, y is the middle of its
  // foot on the deck.
  const SHAPE = deepFreeze({
    rows: ROWS.map(({ Z, inSea, piles, beam }) => ({
      Z,
      inSea,
      piles: piles.map((p) => ({ side: p.side, top: project(p.top.X, p.top.h, Z), foot: project(p.foot.X, p.foot.h, Z), width: p.width * ppmAt(Z) })),
      beam: { from: project(beam.from.X, beam.from.h, Z), to: project(beam.to.X, beam.to.h, Z), thickness: beam.thickness * ppmAt(Z) },
    })),
    posts: POSTS.map(({ Z, X, width, lamp }) => {
      const [x, y] = project(X, M.deck, Z);
      return { Z, x, y, width: width * ppmAt(Z), height: M.rail * ppmAt(Z), lamp };
    }),
  });

  // The X of a pile's axis at height h, below its foot too.
  const axisX = ({ top, foot }, h) => foot.X + ((top.X - foot.X) * (h - foot.h)) / (top.h - foot.h);

  // The offscreen area that holds the structure (screen pixels).
  const BOX = { x: 0, y: 0, w: 680, h: 480 };
  const FRAME = { w: 1280, h: 720 };
  // Piles in the sea are kept in two: the back part stops at DRY_TOP, above the highest swell, and a strip for each row
  // (drawSeaRow) goes from there down to WET_BOTTOM, below the lowest; each frame shows it down to the water.
  const DRY_TOP = 0.3;
  const WET_BOTTOM = -0.35;
  const WET_EDGE = 0.18; // m: the dark band the water leaves on the concrete, right above it
  const UNDERLAP = 0.05; // m: how far a strip goes up under the back part, so no seam shows

  // ---- the marks of its age -------------------------------------------------------------------------------

  // The same number, 0..1, for the same row, side and mark, always: where each stain is never changes.
  function hash(row, side, n) {
    let h = Math.imul(row + 1, 374761393) ^ Math.imul(side + 1, 668265263) ^ Math.imul(n + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 15), 668265263);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  const MARK = {
    brown: { color: "#8d7350", alpha: 0.26 },
    gray: { color: "#73706a", alpha: 0.26 },
    rust: { color: "#8c4a22", alpha: 0.5 },
    damp: { color: "#3c3830", alpha: 0.18 },
    moss: { color: "#46602f", alpha: 0.6 },
  };
  const across = (u) => Math.max(-1, Math.min(1, u)); // on a pile or a block, u goes from -1 to 1 over its width

  // The marks, as polygons of [u, h]: h in meters, u across what they are on. r gives the numbers of the hash in order.
  const stainAt = (r, kind, u, h, ru, rh) => ({
    ...MARK[kind],
    points: Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      const k = 0.75 + 0.25 * r();
      return [across(u + Math.cos(a) * ru * k), h + Math.sin(a) * rh * k];
    }),
  });
  // A streak that runs down from h, thinner and thinner.
  const streakAt = (r, kind, u, h, length, w) => {
    const bend = (r() - 0.5) * w;
    return { ...MARK[kind], points: [[u - w, h], [u + w, h], [u + w * 0.5 + bend, h - length * 0.4], [u + w * 0.3 + bend, h - length * 0.75], [u + bend, h - length], [u - w * 0.3 + bend, h - length * 0.6], [u - w * 0.6 + bend, h - length * 0.3]] };
  };
  // Everything from h0 up to an uneven edge between low and high.
  const bandUpTo = (r, kind, h0, low, high) => {
    const STEPS = 8;
    const us = Array.from({ length: STEPS + 1 }, (_, i) => -1 + (2 * i) / STEPS);
    return { ...MARK[kind], points: [...us.map((u) => [-u, h0]), ...us.map((u) => [u, low + (high - low) * r()])] };
  };

  // What the years and the sea left on each drawn row, beside ROWS: made once, at load.
  // [{ piles: [marks of the outer pile, of the inner one], blocks: [the same two], beam: marks, drips: marks }], on the
  // beam u goes from -1 at the outer foot to 1 at the inner one, and on the girder it is meters along the pier.
  const MARKS = deepFreeze(ROWS.map(({ inSea, piles, beam }, row) => {
    const numbers = (side) => {
      let n = 0;
      return () => hash(row, side, n++);
    };
    const onPile = ({ foot }, side) => {
      const r = numbers(side);
      const marks = [];
      for (let i = 0; i < 4; i++) marks.push(stainAt(r, i % 2 ? "gray" : "brown", r() * 1.6 - 0.8, 1.1 + 0.62 * (i + r()), 0.35 + 0.4 * r(), 0.12 + 0.3 * r()));
      const streaks = r() < 0.5 ? 1 : 2;
      for (let i = 0; i < streaks; i++) marks.push(streakAt(r, "rust", (i ? -0.55 : 0.1) + 0.5 * r(), CAP_BOTTOM, 0.6 + 1.3 * r(), 0.09 + 0.09 * r()));
      if (inSea) marks.push(bandUpTo(r, "damp", WET_BOTTOM, 0.85, 1.1), bandUpTo(r, "damp", WET_BOTTOM, 0.55, 0.85), bandUpTo(r, "moss", WET_BOTTOM, 0.42, 0.7));
      else marks.push(bandUpTo(r, "damp", foot.h, foot.h + 0.25, foot.h + 0.5));
      return marks;
    };
    // On the front of a block, clear of the part that shows past the deck's edge (drawFront paints it again, plain).
    const onBlock = (side) => {
      const r = numbers(2 + side);
      return [
        stainAt(r, r() < 0.5 ? "brown" : "gray", -0.4 + 0.4 * r(), CAP_BOTTOM + 0.3 + 0.15 * r(), 0.3 + 0.2 * r(), 0.14 + 0.1 * r()),
        streakAt(r, "rust", -0.6 + 0.9 * r(), GIRDER_BOTTOM, 0.35 + 0.4 * r(), 0.04 + 0.05 * r()),
      ];
    };
    const onBeam = () => {
      const r = numbers(4);
      const top = beam.from.h;
      const bottom = top - beam.thickness;
      const stains = [-0.6, 0, 0.6].map((u) => stainAt(r, "damp", u + 0.4 * (r() - 0.5), top - 0.12 - 0.1 * r(), 0.1 + 0.12 * r(), 0.05 + 0.05 * r()));
      return [bandUpTo(r, "moss", bottom, top - 0.14, top - 0.01), ...stains];
    };
    const onGirder = () => {
      const r = numbers(5);
      return [-1.4, 0, 1.4].map((at, i) => {
        const mark = streakAt(r, i === 1 ? "rust" : "gray", at + r() - 0.5, UNDER, 0.2 + 0.24 * r(), 0.05 + 0.06 * r());
        return { ...mark, alpha: mark.alpha * 0.6 };
      });
    };
    return { piles: piles.map(onPile), blocks: [onBlock(0), onBlock(1)], beam: inSea ? onBeam() : [], drips: onGirder() };
  }));

  // The part of a polygon of [u, h] between two heights, cut where its sides cross them.
  function between(points, hFrom, hTo) {
    let kept = points;
    for (const [limit, sign] of [[hFrom, 1], [hTo, -1]]) {
      const inside = ([, h]) => (h - limit) * sign >= 0;
      kept = kept.flatMap((a, i) => {
        const b = kept[(i + 1) % kept.length];
        const own = inside(a) ? [a] : [];
        if (inside(a) === inside(b)) return own;
        return [...own, [a[0] + ((b[0] - a[0]) * (limit - a[1])) / (b[1] - a[1]), limit]];
      });
    }
    return kept;
  }

  // Paints marks in the light of the moment. at(u, h): that point of what they are on, on the screen; light: how lit it is.
  function drawMarks(ctx, C, marks, Z, light, at) {
    for (const { color, alpha, points } of marks) {
      if (points.length < 3) continue;
      ctx.fillStyle = FM.beach.rgba(C.hazed(C.tone(light, C.cast(color)), Z), alpha);
      quad(ctx, points.map(([u, h]) => at(u, h)));
    }
  }

  function makeCanvas(w, h) {
    if (typeof document !== "undefined" && document.createElement) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    return null;
  }

  // ---- light, weather and colors ------------------------------------------------------------------------

  function weatherNow() {
    const w = FM.weather && typeof FM.weather.current === "function" ? FM.weather.current() : null;
    return { fog: w ? w.fog || 0 : 0, wetness: w ? w.wetness || 0 : 0 };
  }

  // Concrete in the light of the moment: warm at sunrise and sunset, blue at night, darker when wet; things
  // far out fade into the haze, much sooner in fog.
  function palette(P, wx) {
    const mix = FM.beach.mixColor;
    const light = P.light;
    const fogColor = mix("#d5dbe0", "#2b333c", 1 - light);
    const haze = mix(P.skyBottom, fogColor, Math.min(1, wx.fog * 1.3));
    const visibility = 45 + 900 * (1 - wx.fog) ** 2;
    const sun = Array.isArray(P.sun) ? P.sun[2] : 0;
    const cast = (c) => mix(mix(c, "#6b665e", 0.45 * wx.wetness), P.glow, 0.18 * sun * (1 - Math.min(1, Math.abs(light - 0.85) * 4)));
    const concrete = cast("#d4cdbf");
    const night = (c) => mix(c, "#1a2238", (1 - light) * 0.95);
    const tone = (k, c) => night(mix(c || concrete, "#000000", 1 - k));
    const hazed = (c, Z) => mix(c, haze, Math.min(0.97, 1 - Math.exp(-Z / visibility)));
    return { cast, tone, hazed, haze, light, sun, lampOn: Math.max(0, Math.min(1, (0.8 - light) / 0.3)), fog: wx.fog };
  }

  // A gradient along a line of the pier at (X, h), toward the end, that fades into the haze.
  function along(ctx, X, h, color, C) {
    const a = project(X, h, REF_Z);
    const b = project(X, h, END);
    const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    const inv = (Z) => (1 / REF_Z - 1 / Z) / (1 / REF_Z - 1 / END);
    for (const Z of [REF_Z, 20, 35, 60, 100, 160, END]) g.addColorStop(Math.min(1, inv(Z)), C.hazed(color, Z));
    return g;
  }

  function quad(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  }

  function line(ctx, a, b) {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  // A box seen from below and from the camera's side: its front face, the side toward the camera axis and,
  // when it is above the eye, its underside.
  function box(ctx, X, Z, wx, wz, h0, h1, front, side, under) {
    const x0 = X - wx / 2;
    const x1 = X + wx / 2;
    const z0 = Z - wz / 2;
    const z1 = Z + wz / 2;
    if (under && h0 > CAM) {
      ctx.fillStyle = under;
      quad(ctx, [project(x0, h0, z0), project(x1, h0, z0), project(x1, h0, z1), project(x0, h0, z1)]);
    }
    if (x1 < 0) {
      ctx.fillStyle = side;
      quad(ctx, [project(x1, h1, z0), project(x1, h1, z1), project(x1, h0, z1), project(x1, h0, z0)]);
    }
    ctx.fillStyle = front;
    quad(ctx, [project(x0, h1, z0), project(x1, h1, z0), project(x1, h0, z0), project(x0, h0, z0)]);
  }

  // The outline of a stretch of a pile between two heights: along its leaning axis, its lower end round as seen
  // from the camera when it is below the eye.
  function shaftPath(ctx, row, pile, hFrom, hTo) {
    const half = (pile.width / 2) * ppmAt(row.Z);
    const [x0, y0] = project(axisX(pile, hFrom), hFrom, row.Z);
    const [x1, y1] = project(axisX(pile, hTo), hTo, row.Z);
    ctx.beginPath();
    ctx.moveTo(x1 - half, y1);
    ctx.lineTo(x1 + half, y1);
    ctx.lineTo(x0 + half, y0);
    ctx.ellipse(x0, y0, half, (half * Math.max(0, CAM - hFrom)) / row.Z, 0, 0, Math.PI);
    ctx.closePath();
  }

  // One pile, or a stretch of it from hFrom up to hTo (meters): round, so its edges are dark and it is lit on the
  // side toward the open beach. The outer piles stand in the deck's shade.
  function drawPile(ctx, C, row, pile, hFrom, hTo) {
    const k = pile.side === "inner" ? 1 : 0.8;
    const half = (pile.width / 2) * ppmAt(row.Z);
    // Straight across the leaning axis, always from the same point of it: two stretches meet with the same shades.
    const [x, y] = project(pile.foot.X, pile.foot.h, row.Z);
    const [tx, ty] = project(pile.top.X, pile.top.h, row.Z);
    const length = Math.hypot(tx - x, ty - y);
    const nx = ((y - ty) / length) * half;
    const ny = ((tx - x) / length) * half;
    const g = ctx.createLinearGradient(x - nx, y - ny, x + nx, y + ny);
    for (const [at, light] of [[0, 0.46], [0.3, 0.68], [0.66, 0.92], [1, 0.56]]) g.addColorStop(at, C.hazed(C.tone(light * k), row.Z));
    ctx.fillStyle = g;
    shaftPath(ctx, row, pile, hFrom, hTo);
    ctx.fill();
    const marks = MARKS[ROWS.indexOf(row)].piles[row.piles.indexOf(pile)];
    const seen = marks.map((mark) => ({ ...mark, points: between(mark.points, hFrom, hTo) }));
    drawMarks(ctx, C, seen, row.Z, k, (u, h) => {
      const [ax, ay] = project(axisX(pile, h), h, row.Z);
      // At its foot on the sand, down to its round lower end (shaftPath).
      const sag = !row.inSea && h === pile.foot.h ? (Math.sqrt(1 - u * u) * half * (CAM - h)) / row.Z : 0;
      return [ax + u * half, ay + sag];
    });
  }

  // The square block on top of a pile, up to the girder.
  function drawBlock(ctx, C, row, pile) {
    const k = pile.side === "inner" ? 1 : 0.8;
    const color = (light) => C.hazed(C.tone(light * k), row.Z);
    box(ctx, pile.top.X, row.Z, BLOCK, BLOCK, CAP_BOTTOM, GIRDER_BOTTOM, color(0.72), color(0.9), color(0.42));
    drawMarks(ctx, C, MARKS[ROWS.indexOf(row)].blocks[row.piles.indexOf(pile)], row.Z, 0.9 * k, (u, h) => project(pile.top.X + (u * BLOCK) / 2, h, row.Z - BLOCK / 2));
  }

  // The beam under the deck that joins the two blocks of a row.
  function drawUpperBeam(ctx, C, { Z, piles: [outer, inner] }) {
    const x0 = outer.top.X + BLOCK / 2;
    const x1 = inner.top.X;
    const z0 = Z - M.cap.z / 2;
    const z1 = Z + M.cap.z / 2;
    ctx.fillStyle = C.hazed(C.tone(0.42), Z);
    quad(ctx, [project(x0, BEAM_BOTTOM, z0), project(x1, BEAM_BOTTOM, z0), project(x1, BEAM_BOTTOM, z1), project(x0, BEAM_BOTTOM, z1)]);
    ctx.fillStyle = C.hazed(C.tone(0.6), Z);
    quad(ctx, [project(x0, GIRDER_BOTTOM, z0), project(x1, GIRDER_BOTTOM, z0), project(x1, BEAM_BOTTOM, z0), project(x0, BEAM_BOTTOM, z0)]);
  }

  // The foot of a row in the sea: the bottom beam, lit along its top edge, and the lower stretch of both piles over its
  // ends. Fixed concrete only: what the water does to it is drawWater's.
  function drawSeaRow(ctx, C, row) {
    const { Z, piles, beam } = row;
    const { from, to, thickness } = beam;
    const face = (depth) => [project(from.X, from.h, Z), project(to.X, to.h, Z), project(to.X, to.h - depth, Z), project(from.X, from.h - depth, Z)];
    ctx.fillStyle = C.hazed(C.tone(0.52), Z);
    quad(ctx, face(thickness));
    ctx.fillStyle = C.hazed(C.tone(0.74), Z);
    quad(ctx, face(BEAM_LIP));
    drawMarks(ctx, C, MARKS[ROWS.indexOf(row)].beam, Z, 0.8, (u, h) => project(from.X + ((to.X - from.X) * (u + 1)) / 2, h, Z));
    for (const pile of piles) drawPile(ctx, C, row, pile, WET_BOTTOM, DRY_TOP + UNDERLAP);
  }

  // What shows of a row's bottom beam above the sand, along the ground between its two feet: [{ X, top, ground }] in
  // meters, the top never under the ground.
  function beamOnSand({ Z, beam: { from, to } }) {
    const STEPS = 48;
    return Array.from({ length: STEPS + 1 }, (_, i) => {
      const X = from.X + ((to.X - from.X) * i) / STEPS;
      const ground = groundAt(X, Z);
      return { X, ground, top: Math.max(ground, from.h + ((to.h - from.h) * i) / STEPS) };
    });
  }

  // The bottom beam of a row on the sand, almost buried: where the dune is over it, nothing is painted.
  function drawSandBeam(ctx, C, row) {
    const seen = beamOnSand(row);
    const lower = seen.slice().reverse();
    ctx.fillStyle = C.hazed(C.tone(0.6), row.Z);
    quad(ctx, [...seen.map(({ X, top }) => project(X, top, row.Z)), ...lower.map(({ X, ground }) => project(X, ground, row.Z))]);
    ctx.fillStyle = C.hazed(C.tone(0.8), row.Z);
    quad(ctx, [...seen.map(({ X, top }) => project(X, top, row.Z)), ...lower.map(({ X, top, ground }) => project(X, Math.max(ground, top - BEAM_LIP / 2), row.Z))]);
  }

  // ---- the static structure -------------------------------------------------------------------------------

  // Everything behind the fisherman: the deck's underside, the far girder, the rows of piles with their
  // blocks and beams, the far piles merging into a band.
  function drawBack(ctx, C) {
    // Far out the piles merge into one dark band under the deck, standing in the water and leaning like them, and
    // their blocks into another on top of it.
    const { top, foot } = LAST_ROW.piles[1];
    const from = LAST_ROW.Z;
    ctx.fillStyle = along(ctx, foot.X, 0, C.tone(0.5), C);
    quad(ctx, [project(top.X, top.h, from), project(top.X, top.h, END), project(foot.X, foot.h, END), project(foot.X, foot.h, from)]);
    ctx.fillStyle = along(ctx, top.X, top.h, C.tone(0.62), C);
    quad(ctx, [project(top.X, GIRDER_BOTTOM, from), project(top.X, GIRDER_BOTTOM, END), project(top.X, top.h, END), project(top.X, top.h, from)]);

    // The slab's underside between the girders, and the far girder's face toward the camera.
    ctx.fillStyle = along(ctx, M.inner, UNDER, C.tone(0.38), C);
    quad(ctx, [project(M.inner, UNDER, M.start), project(M.inner, UNDER, END), project(OUTER, UNDER, END), project(OUTER, UNDER, M.start)]);
    ctx.fillStyle = along(ctx, OUTER + 0.3, UNDER, C.tone(0.55), C);
    quad(ctx, [project(OUTER + 0.3, UNDER, M.start), project(OUTER + 0.3, UNDER, END), project(OUTER + 0.3, GIRDER_BOTTOM, END), project(OUTER + 0.3, GIRDER_BOTTOM, M.start)]);
    // The near girder's underside.
    ctx.fillStyle = along(ctx, M.inner, GIRDER_BOTTOM, C.tone(0.45), C);
    quad(ctx, [project(M.inner, GIRDER_BOTTOM, M.start), project(M.inner, GIRDER_BOTTOM, END), project(M.inner - 0.3, GIRDER_BOTTOM, END), project(M.inner - 0.3, GIRDER_BOTTOM, M.start)]);

    // Rows of piles, far to near: the outer pile, the beam across, the inner pile. The inner piles on the sand are
    // not here: they are drawn among the figures (near). Piles in the sea stop at DRY_TOP: the water at their
    // feet moves every frame.
    for (let i = ROWS.length - 1; i >= 0; i--) {
      const row = ROWS[i];
      const [outer, inner] = row.piles;
      drawPile(ctx, C, row, outer, row.inSea ? DRY_TOP : outer.foot.h, outer.top.h);
      drawBlock(ctx, C, row, outer);
      drawUpperBeam(ctx, C, row);
      if (!row.inSea) continue;
      drawPile(ctx, C, row, inner, DRY_TOP, inner.top.h);
      drawBlock(ctx, C, row, inner);
    }

    // The platform at the end, a little wider.
    const hx0 = CENTER_X_OF_DECK - M.head.width / 2;
    const hx1 = CENTER_X_OF_DECK + M.head.width / 2;
    const hz = END - M.head.length;
    ctx.fillStyle = C.hazed(C.tone(0.4), END);
    quad(ctx, [project(hx0, UNDER, hz), project(hx1, UNDER, hz), project(hx1, UNDER, END), project(hx0, UNDER, END)]);
  }

  // In front of the fisherman: the near rail and the lamp posts, and the near edge of the deck (girder and slab), which
  // hides the foot of their inner side.
  function drawFront(ctx, C) {
    drawRail(ctx, C);
    drawLampPosts(ctx, C);

    ctx.fillStyle = along(ctx, M.inner, M.deck, C.tone(0.84), C);
    quad(ctx, [project(M.inner, M.deck, M.start), project(M.inner, M.deck, END), project(M.inner, GIRDER_BOTTOM, END), project(M.inner, GIRDER_BOTTOM, M.start)]);
    ROWS.forEach(({ Z }, i) => drawMarks(ctx, C, MARKS[i].drips, Z, 0.9, (u, h) => project(M.inner, h, Z + u)));
    // A lit drip edge along the top of the slab.
    ctx.fillStyle = along(ctx, M.inner, M.deck, C.tone(0.96), C);
    quad(ctx, [project(M.inner, M.deck, M.start), project(M.inner, M.deck, END), project(M.inner, M.deck - 0.08, END), project(M.inner, M.deck - 0.08, M.start)]);
    // The line where the slab meets the girder.
    ctx.strokeStyle = along(ctx, M.inner, UNDER, C.tone(0.7), C);
    ctx.lineWidth = 1;
    line(ctx, project(M.inner, UNDER, REF_Z), project(M.inner, UNDER, END));

    // The blocks reach out past the deck's edge: the top of that part stands in front of the girder behind it.
    for (let i = SEA_ROWS.length - 1; i >= 0; i--) {
      const { Z, piles } = SEA_ROWS[i];
      const out = piles[1].top.X + BLOCK / 2 - M.inner;
      box(ctx, M.inner + out / 2, Z, out, BLOCK, GIRDER_BOTTOM - 0.2, GIRDER_BOTTOM, C.hazed(C.tone(0.72), Z), C.hazed(C.tone(0.9), Z), null);
    }
  }

  // The railing on the near edge of the deck: short, thick, whitewashed concrete posts, far to near, over the metal pipe
  // that runs between them. Past the last one drawn alone, their faces are one pale band up to the platform.
  function drawRail(ctx, C) {
    const white = C.cast("#eceff1");
    const top = M.deck + M.rail;
    ctx.fillStyle = along(ctx, M.inner, top, C.tone(0.86, white), C);
    quad(ctx, [project(M.inner, top, RAIL_LAST), project(M.inner, top, RAIL_END), project(M.inner, M.deck, RAIL_END), project(M.inner, M.deck, RAIL_LAST)]);
    const X = M.inner - M.post.width / 2;
    const h = M.deck + M.pipe.h;
    ctx.fillStyle = along(ctx, X, h, C.tone(0.8, C.cast("#9aa3a6")), C);
    quad(ctx, [project(X, h + M.pipe.width / 2, REF_Z), project(X, h + M.pipe.width / 2, RAIL_LAST), project(X, h - M.pipe.width / 2, RAIL_LAST), project(X, h - M.pipe.width / 2, REF_Z)]);
    for (let i = POSTS.length - 1; i >= 0; i--) {
      const { Z, X: middle, width } = POSTS[i];
      box(ctx, middle, Z, width, width, M.deck, top, C.hazed(C.tone(0.84, white), Z), C.hazed(C.tone(1, white), Z), null);
    }
  }

  // The lamp posts, far to near: a tall light-colored pole on a wider block of the railing, a short arm that curves over
  // the deck and a lantern with a white globe.
  function drawLampPosts(ctx, C) {
    for (let i = LAMPS.length - 1; i >= 0; i--) {
      const [X, Z] = LAMPS[i];
      const s = ppmAt(Z);
      const poleX = M.inner - M.post.lamp / 2;
      const post = C.hazed(C.tone(0.84, C.cast("#dcdfd9")), Z);
      const topH = M.deck + M.lampHeight;
      const [lx, ly] = project(X, topH - 0.05, Z);
      ctx.strokeStyle = post;
      ctx.lineWidth = Math.max(0.7, 0.11 * s);
      ctx.beginPath();
      ctx.moveTo(...project(poleX, M.deck + M.rail, Z));
      ctx.lineTo(...project(poleX, topH - 0.45, Z));
      ctx.quadraticCurveTo(...project(poleX, topH + 0.05, Z), lx, ly);
      ctx.stroke();
      const r = Math.max(0.7, 0.16 * s);
      const globe = C.tone(1, "#f2efe6");
      ctx.fillStyle = C.hazed(C.lampOn > 0.05 ? FM.beach.mixColor(globe, "#ffe9b0", C.lampOn) : globe, Z);
      ctx.beginPath();
      ctx.arc(lx, ly + r * 1.2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = post;
      ctx.fillRect(lx - r * 0.8, ly - r * 0.1, r * 1.6, r * 0.5);
    }
  }

  // ---- kept parts -----------------------------------------------------------------------------------------

  const cache = { key: "", at: -1e9, C: null };
  const parts = []; // every fixed part, redrawn together

  // A fixed part of the structure, drawn once into a canvas of its own (box: its place on the screen, in pixels) and
  // copied every frame: paint(ctx, clipY) copies it down to screen row clipY, the whole of it without one. With no
  // canvas it is drawn directly, clipped alike.
  function keepPart(id, box, draw) {
    const part = { id, box, draw, canvas: null, made: false };
    parts.push(part);
    return {
      paint(ctx, clipY = Infinity) {
        const h = Math.min(box.h, clipY - box.y);
        if (!cache.C || h <= 0) return;
        if (part.canvas && h === box.h) ctx.drawImage(part.canvas, box.x, box.y);
        else if (part.canvas) ctx.drawImage(part.canvas, 0, 0, box.w, h, box.x, box.y, box.w, h);
        else {
          ctx.save();
          ctx.beginPath();
          ctx.rect(box.x, box.y, box.w, h);
          ctx.clip();
          draw(ctx, cache.C);
          ctx.restore();
        }
      },
    };
  }

  function redraw(part, C) {
    if (!part.made) {
      part.made = true;
      const canvas = makeCanvas(part.box.w, part.box.h);
      if (canvas && canvas.getContext) part.canvas = canvas;
    }
    if (!part.canvas) return;
    const c = part.canvas.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, part.box.w, part.box.h);
    c.translate(-part.box.x, -part.box.y);
    part.draw(c, C);
  }

  const backPart = keepPart("back", BOX, drawBack);
  const frontPart = keepPart("front", BOX, drawFront);

  // The part of the screen the foot of a sea row covers, both piles and the beam.
  function seaRowBox({ Z, piles }) {
    const half = (M.pile / 2) * ppmAt(Z);
    const [left, bottom] = project(axisX(piles[0], WET_BOTTOM), WET_BOTTOM, Z);
    const [right] = project(axisX(piles[1], WET_BOTTOM), WET_BOTTOM, Z);
    const [, top] = project(0, DRY_TOP + UNDERLAP, Z);
    const x = Math.floor(left - half) - 1;
    const y = Math.floor(top) - 1;
    return { x, y, w: Math.ceil(right + half) + 1 - x, h: Math.ceil(bottom + (half * (CAM - WET_BOTTOM)) / Z) + 1 - y };
  }

  const SEA_STRIPS = SEA_ROWS.map((row) => keepPart(`sea-${row.Z}`, seaRowBox(row), (ctx, C) => drawSeaRow(ctx, C, row)));

  // The colors of the moment, and every kept part drawn in them.
  function layers(P, t) {
    const wx = weatherNow();
    const key = [Math.round(P.light * 60), P.skyBottom, P.glow, Math.round(wx.fog * 25), Math.round(wx.wetness * 12), Array.isArray(P.sun) ? Math.round(P.sun[2] * 20) : 0].join("|");
    // During a slow change (a palette fade, the fog rolling in) the parts are redrawn at most twice a second.
    if (key !== cache.key && (t - cache.at > 500 || !cache.C)) {
      cache.key = key;
      cache.at = t;
      cache.C = palette(P, wx);
      for (const part of parts) redraw(part, cache.C);
    }
    return cache.C;
  }

  // ---- water and lights, every frame ----------------------------------------------------------------------

  const clamp01 = (k) => Math.max(0, Math.min(1, k));

  // Where the sea's own swell (scene/beach.js, already advanced in this frame) is at Z, in radians: it travels toward
  // the beach. The pier only reads it.
  const swellAt = (Z) => FM.beach.swell().phase + Z * 0.45;

  // The water at a pile rises and falls with the swell passing by: its height over the mean water, in meters. At waves
  // 0.2 it never reaches the top of the bottom beam; at 0.8 it goes over and under it; it is never under WET_BOTTOM.
  const waterLevel = (waves, Z) => (0.06 + 0.2 * waves) * Math.sin(swellAt(Z));

  let lastWater = []; // the water at each sea row in the last frame drawn, near to far: { Z, h, y }

  function foamRing(ctx, P, x, y, rx, Z, alpha) {
    ctx.fillStyle = FM.beach.rgba(P.foam, alpha);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, Math.max(0.8, (rx * CAM) / Z), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // The water along the bottom beam of a row, between its two piles, at height hw: what is out of it is wet at its lower
  // edge and has a broken reflection, both less and less until the water reaches the beam's top; a line of foam lies
  // along it, and spreads over the beam when the water goes over.
  function drawBeamWater(ctx, P, C, row, t, hw, foamAlpha) {
    const { Z, piles: [outer, inner], beam } = row;
    const rgba = FM.beach.rgba;
    const s = ppmAt(Z);
    const half = M.pile / 2;
    const left = (h) => axisX(outer, h) + half;
    const right = (h) => axisX(inner, h) - half;
    const top = beam.from.h;
    const [x0, yw] = project(left(hw), hw, Z);
    const [x1] = project(right(hw), hw, Z);
    const dry = top - hw; // m of the beam out of the water
    if (dry > 0) {
      const h = hw + Math.min(dry, WET_EDGE);
      ctx.fillStyle = rgba("#14202a", 0.18);
      quad(ctx, [project(left(h), h, Z), project(right(h), h, Z), [x1, yw], [x0, yw]]);
      for (let j = 0; j < 3; j++) {
        const seen = clamp01((dry - j * 0.12) / 0.12);
        if (seen <= 0) break;
        ctx.fillStyle = rgba("#14202a", 0.09 * seen * (0.4 + 0.6 * C.light));
        ctx.fillRect(x0 + (0.1 + 0.2 * j + Math.sin(t * 0.003 + Z + j * 1.9) * 0.06) * s, yw + 1 + j * 0.2 * s, Math.max(0, x1 - x0 - (0.2 + 0.4 * j) * s), 0.1 * s);
      }
    }
    const over = clamp01((0.05 - dry) / 0.1);
    const STEPS = 16;
    const edge = (i, side) => {
      const taper = clamp01(Math.min(i, STEPS - i) / 2); // it thins out into the rings of foam round the piles
      const wave = 0.6 + 0.4 * Math.sin(i * 1.3 + Z + side + t * 0.0016) * Math.sin(i * 0.5 + side * 2 - t * 0.0009);
      return [x0 + ((x1 - x0) * i) / STEPS, yw + side * Math.max(0.5, (0.035 + 0.05 * over) * s) * wave * taper];
    };
    const band = [];
    for (let i = 0; i <= STEPS; i++) band.push(edge(i, -1));
    for (let i = STEPS; i >= 0; i--) band.push(edge(i, 1));
    ctx.fillStyle = rgba(P.foam, (0.7 + 0.3 * over) * foamAlpha);
    quad(ctx, band);
  }

  // The rows in the sea, far to near: the foot of the row down to the water, the water along its beam, the piles' wet
  // edge, a broken reflection and a ring of foam, all of them on the pile's axis at the water's height.
  function drawWater(ctx, P, C, t, waves) {
    const rgba = FM.beach.rgba;
    const water = [];
    const foamAlpha = 1 - 0.6 * C.fog;
    for (let i = SEA_ROWS.length - 1; i >= 0; i--) {
      const row = SEA_ROWS[i];
      const { Z } = row;
      const s = ppmAt(Z);
      const hw = waterLevel(waves, Z);
      const surge = 0.5 + 0.5 * Math.cos(swellAt(Z));
      const w = M.pile * s;
      const foam = (0.35 + 0.45 * waves * surge) * foamAlpha;
      const [, y] = project(0, hw, Z);
      SEA_STRIPS[i].paint(ctx, y);
      water.unshift({ Z, h: hw, y });
      drawBeamWater(ctx, P, C, row, t, hw, foam);
      for (const pile of row.piles) {
        const [x, yw] = project(axisX(pile, hw), hw, Z);
        ctx.fillStyle = rgba("#14202a", 0.18);
        shaftPath(ctx, row, pile, hw, hw + WET_EDGE);
        ctx.fill();
        ctx.fillStyle = rgba("#14202a", 0.07 * (0.4 + 0.6 * C.light));
        for (let j = 0; j < 3; j++) {
          const yy = yw + 1 + j * 0.2 * s;
          ctx.fillRect(x - w * 0.35 + Math.sin(t * 0.003 + Z + j * 1.9) * 0.06 * s, yy, w * 0.7 * (1 - j * 0.25), 0.1 * s);
        }
        foamRing(ctx, P, x, yw, w * 0.7 + 0.1 * s * (0.5 + waves) * (0.5 + 0.5 * surge), Z, foam);
      }
    }
    lastWater = water;
  }

  // How bright a lamp looks from the beach: they fade in at dusk and the haze swallows the far ones.
  function lampFade(C, Z) {
    return (1 - Math.min(0.9, 1 - Math.exp(-Z / (45 + 900 * (1 - C.fog) ** 2)))) * C.lampOn;
  }

  // The lamps on the water: each reflection shows under its mirror image (the lamp as far below the surface as
  // it is above), broken by the swell, and only where that falls on open sea.
  function drawReflections(ctx, C, t) {
    if (C.lampOn < 0.02) return;
    for (const [X, Z] of LAMPS) {
      const fade = lampFade(C, Z);
      if (fade < 0.02) continue;
      const s = ppmAt(Z);
      const h = M.deck + M.lampHeight;
      const x = CX + X * s;
      const y = HZ + (CAM + h) * s;
      const len = Math.max(4, 0.9 * s);
      if (y + len / 2 > FM.beach.SHORE - 40) continue; // that far down it would be on the beach
      ctx.fillStyle = `rgba(255,205,130,${0.3 * fade})`;
      for (let k = 0; k < 6; k++) {
        const yy = y - len / 2 + (k / 6) * len;
        const ww = Math.max(1, 0.3 * s) * (0.5 + 0.5 * Math.sin(t * 0.004 + k * 1.7 + Z));
        ctx.fillRect(x - ww / 2 + Math.sin(t * 0.002 + k + Z) * 0.15 * s, yy, ww, Math.max(0.8, len / 10));
      }
    }
  }

  // How much the lamp posts light somebody standing at Z on the deck, 0..1: all of `lampOn` at a post, falling evenly
  // to 0.6 of it 15 m away, and no lower, so whoever stands between two posts is still seen.
  const LAMP_FAR_M = 15;
  const LAMP_FAR = 0.6;
  function lampLight(Z, lampOn) {
    const d = Math.min(...LAMPS.map(([, z]) => Math.abs(z - Z)));
    return lampOn * (1 - (1 - LAMP_FAR) * Math.min(1, d / LAMP_FAR_M));
  }

  // Lamps: a glow and a pool of light on the deck. They fade in at dusk.
  function drawLights(ctx, C) {
    if (C.lampOn < 0.02) return;
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = "lighter";
    for (const [X, Z] of LAMPS) {
      const s = ppmAt(Z);
      const fade = lampFade(C, Z);
      if (fade < 0.02) continue;
      const [x, y] = project(X, M.deck + M.lampHeight - 0.1, Z);
      const r = Math.max(3, (1.2 + 1.2 * C.fog) * s);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,214,140,${0.55 * fade})`);
      g.addColorStop(1, "rgba(255,214,140,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    ctx.globalCompositeOperation = prev;
  }

  // The deck's shade on the sand under it while the sun is up: everything left of the near edge's line on the
  // ground, its edge softened by a few widening bands.
  function drawShade(ctx, P) {
    const k = Array.isArray(P.sun) ? P.sun[2] * P.light : 0;
    if (k < 0.05) return;
    const a = project(M.inner + 0.4, 0, 5.4);
    const b = project(M.inner + 0.4, 0, M.nearZ + 1.5);
    ctx.fillStyle = `rgba(40,30,22,${0.05 * k})`;
    for (const d of [0, 10, 20]) quad(ctx, [[-10, b[1]], [b[0] - d * 0.5, b[1]], [a[0] - d, a[1]], [-10, a[1]]]);
  }

  // ---- the piles among the figures ------------------------------------------------------------------------

  const frame = { C: null, P: null, t: 0, waves: 0.5 };

  // The part of the screen a near pile covers, its shaft, its block and the beam at its foot, inside the frame.
  function nearBox(row, pile) {
    const { X, h } = pile.foot;
    const [fx, fy] = project(X, h, row.Z);
    const half = (pile.width / 2) * ppmAt(row.Z);
    const front = [-1, 1].map((d) => project(pile.top.X + (d * BLOCK) / 2, GIRDER_BOTTOM, row.Z - BLOCK / 2));
    const [backX] = project(pile.top.X + BLOCK / 2, GIRDER_BOTTOM, row.Z + BLOCK / 2);
    const beam = beamOnSand(row).map((p) => project(p.X, p.ground, row.Z));
    const x = Math.max(0, Math.floor(Math.min(front[0][0], beam[0][0])) - 1);
    const y = Math.max(0, Math.floor(front[0][1]) - 1);
    const right = Math.min(FRAME.w, Math.ceil(Math.max(front[1][0], backX, fx + half)) + 1);
    const bottom = Math.min(FRAME.h, Math.ceil(Math.max(fy + (half * CAM) / row.Z, ...beam.map((p) => p[1]))) + 1);
    return { x, y, w: right - x, h: bottom - y };
  }

  // The inner piles standing on the sand (or the dune), one per near row in the frame: the beach's figures pass
  // between them and are sorted with them by their ground row y. X, x, y: where the pile's foot stands on the flat
  // beach (the dune lifts it as it lifts the figures); r: its footprint in meters.
  const VISIBLE_NEAR = ROWS.filter((row) => !row.inSea).flatMap((row, i) => {
    const { Z } = row;
    const pile = row.piles[1];
    const { X, h: h0 } = pile.foot;
    const [x, y] = project(X, 0, Z);
    if (x + pile.width * ppmAt(Z) <= 0) return [];
    const id = `pier-pile-${i}`;
    const kept = keepPart(id, nearBox(row, pile), (ctx, C) => {
      drawSandBeam(ctx, C, row);
      drawPile(ctx, C, row, pile, h0, pile.top.h);
      drawBlock(ctx, C, row, pile);
    });
    return [{
      id,
      x,
      y,
      r: pile.width * 0.75,
      X,
      Z,
      draw(ctx) {
        const C = frame.C;
        if (!C) return;
        kept.paint(ctx);
        // A little sand piled at its foot, and the swash around it now and then.
        const [bx, by] = project(X, h0, Z);
        const w = pile.width * ppmAt(Z);
        ctx.fillStyle = FM.beach.rgba("#3b3024", 0.18 * (0.4 + 0.6 * C.light));
        ctx.beginPath();
        ctx.ellipse(bx, by, w * 0.9, Math.max(1.5, (w * 0.9 * CAM) / Z), 0, 0, Math.PI * 2);
        ctx.fill();
        if (frame.P && h0 === 0) {
          const reach = FM.beach.shoreline(frame.t, frame.waves, bx) - by;
          if (reach > -2) foamRing(ctx, frame.P, bx, by, w * 1.1, Z, 0.7 * Math.min(1, (reach + 2) / 8) * (1 - 0.6 * C.fog));
        }
      },
    }];
  });

  // ---- the people fishing ---------------------------------------------------------------------------------

  // Several people fish at once (#576), each at their own spot along the near rail, with their own look, their
  // own timers (so they never move in step) and a small loop of what they do while they wait for a bite.
  const WALK = 1.1; // m/s
  const ENTER_Z = 6; // they come walking along the deck from here, out of the frame above the top-left corner
  const FISH_HEADING = -0.35; // facing the near rail and the sea, a little toward the camera
  const CAST_MS = 2600;
  const REEL_MS = 1600;
  const CATCH_MS = 7000; // the rod bends, they reel in, and lift the fish over the rail into the bucket
  // The spots along the rail, in the stretch we see; each a little off its mark, never closer than 2.2 m.
  const SLOTS = [22, 25, 28, 31, 34, 37, 40];
  const JITTER_M = 0.4;
  const MAX_FISHERS = (FM.pierCrowd && FM.pierCrowd.MAX) || 6;
  // What they do while they wait, and how long each lasts.
  const ACTS = ["hold", "hold", "lean", "look", "sit", "chat", "mate"];
  const ACT_MS = [12000, 45000];
  const smooth = (k) => k * k * (3 - 2 * k);
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

  function arrivalPath(spotZ) {
    return [
      [FISH_X, M.deck, ENTER_Z],
      [FISH_X, M.deck, spotZ],
    ];
  }

  const crew = []; // everyone on the pier, leaving ones included, until they are out of the frame
  let nextFisher = 1;
  let drawn = []; // what the last draw painted for each of them: { id, rod }

  // A free spot: one of the rail's marks nobody holds (whoever is leaving keeps theirs until gone).
  function freeSpot(rnd) {
    const free = SLOTS.filter((z) => crew.every((f) => Math.abs(f.spotZ - z) > 1.5));
    if (!free.length) return null;
    return free[Math.min(free.length - 1, Math.floor(rnd() * free.length))] + (rnd() - 0.5) * 2 * JITTER_M;
  }

  const staying = () => crew.filter((f) => !f.leaving);

  function make(t, human, rnd, spotZ) {
    return {
      id: nextFisher++, human, rnd, spotZ, state: "walk", path: arrivalPath(spotZ), seg: 0, pos: [FISH_X, M.deck, ENTER_Z], heading: -Math.PI / 2,
      since: t, stateAt: t, nextCast: 0, act: "hold", actUntil: 0, sit: 0, lean: 0, seat: rnd() < 0.5 ? "bucket" : "stool", caught: 0, leaving: false,
    };
  }

  // One more walks in along the deck to a free spot. False when the pier is full.
  function arrive(t, human, random) {
    const rnd = random || Math.random;
    if (staying().length >= MAX_FISHERS) return false;
    const spotZ = freeSpot(rnd);
    if (spotZ === null) return false;
    crew.push(make(t, human, rnd, spotZ));
    return true;
  }

  // One who was already there when the scene loaded: at the spot, the line in the water.
  function place(t, human, random) {
    const rnd = random || Math.random;
    if (staying().length >= MAX_FISHERS) return false;
    const spotZ = freeSpot(rnd);
    if (spotZ === null) return false;
    const f = make(t, human, rnd, spotZ);
    f.pos = [FISH_X, M.deck, spotZ];
    f.path = arrivalPath(spotZ);
    f.seg = 1;
    f.heading = FISH_HEADING;
    f.state = "fish";
    f.stateAt = t - 5000; // the splash is long gone
    f.nextCast = t + 20000 + rnd() * 70000;
    pickAct(f, t);
    crew.push(f);
    return true;
  }

  // Reel in, turn around and walk back the way they came.
  function leaveOne(f, t) {
    if (!f || f.leaving) return false;
    f.leaving = true;
    if (f.state === "walk") startReturn(f);
    else {
      f.state = "reel";
      f.stateAt = t;
    }
    return true;
  }

  // One of those staying goes: the one whose id is given, or a random one (drawn with the random function given).
  function leave(t, which) {
    const here = staying();
    if (!here.length) return false;
    const rnd = typeof which === "function" ? which : Math.random;
    const f = typeof which === "number" ? here.find((x) => x.id === which) : here[Math.min(here.length - 1, Math.floor(rnd() * here.length))];
    return leaveOne(f, t);
  }

  function leaveAll(t) {
    let n = 0;
    for (const f of crew) if (leaveOne(f, t)) n++;
    return n;
  }

  // Back along the way they came, from wherever they are: the waypoints they have reached, in reverse.
  function startReturn(f) {
    const p = f.pos;
    const reached = f.path.slice(0, f.seg + 1).reverse();
    f.path = [p.slice(), ...reached.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 0.01)];
    f.seg = 0;
    f.state = "walk";
  }

  // Someone fishing feels a bite. False when nobody has a line in the water.
  function catchFish(t, random) {
    const rnd = random || Math.random;
    let pool = crew.filter((f) => !f.leaving && f.state === "fish");
    if (!pool.length) pool = crew.filter((f) => !f.leaving && f.state === "cast");
    if (!pool.length) return false;
    const f = pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))];
    f.state = "catch";
    f.stateAt = t;
    f.act = "hold";
    return true;
  }

  // The neighbour along the rail, within chatting distance.
  function neighbour(f) {
    let best = null;
    for (const o of crew) {
      if (o === f || o.leaving || o.state === "walk") continue;
      const d = Math.abs(o.spotZ - f.spotZ);
      if (d < 5 && (!best || d < Math.abs(best.spotZ - f.spotZ))) best = o;
    }
    return best;
  }

  function pickAct(f, t) {
    let act = ACTS[Math.floor(f.rnd() * ACTS.length)];
    if (act === "chat" && !neighbour(f)) act = "look";
    f.act = act;
    f.actUntil = t + ACT_MS[0] + f.rnd() * (ACT_MS[1] - ACT_MS[0]);
  }

  // Where they face while they wait: the sea, a little further out when they look at it, or the neighbour.
  function wantHeading(f) {
    if (f.act === "chat") {
      const o = neighbour(f);
      if (o) return o.spotZ > f.spotZ ? -1.25 : 0.55;
    }
    if (f.act === "look") return FISH_HEADING - 0.2;
    return FISH_HEADING;
  }

  function updateOne(f, dt, t) {
    const units = (m) => m / FM.estelita.UNIT_M;
    f.sit = lerp(f.sit, f.state === "fish" && f.act === "sit" ? 1 : 0, 1 - Math.exp(-dt * 3));
    // The rod's butt eases between the hand and the rail, never jumps.
    f.lean = lerp(f.lean, holding(f) ? 0 : 1, 1 - Math.exp(-dt * 3));
    if (f.state === "walk") {
      const a = f.path[f.seg];
      const b = f.path[f.seg + 1];
      if (!b) {
        if (f.leaving) return false;
        f.state = "turn";
        f.stateAt = t;
        f.from = f.heading;
        f.human.step(dt, 0, "walk", 0);
        return true;
      }
      const total = Math.hypot(b[0] - a[0], b[2] - a[2], b[1] - a[1]);
      const done = Math.hypot(f.pos[0] - a[0], f.pos[2] - a[2], f.pos[1] - a[1]) + WALK * dt;
      f.pos = done >= total ? b.slice() : lerp3(a, b, done / total);
      if (done >= total) f.seg++;
      const want = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
      f.heading = turnToward(f.heading, want, dt * 5);
      f.human.step(dt, units(WALK), "walk", 0);
    } else if (f.state === "turn") {
      const k = Math.min(1, (t - f.stateAt) / 1500);
      const before = f.heading;
      f.heading = lerp(f.from, FISH_HEADING, smooth(k));
      f.human.step(dt, 0, "walk", dt > 0 ? (f.heading - before) / dt : 0);
      if (k >= 1) {
        f.state = "cast";
        f.stateAt = t;
      }
    } else if (f.state === "cast") {
      const before = f.heading;
      f.heading = turnToward(f.heading, FISH_HEADING, dt * 2);
      f.human.step(dt, 0, "walk", dt > 0 ? (f.heading - before) / dt : 0);
      if (t - f.stateAt > CAST_MS) {
        f.state = "fish";
        f.stateAt = t;
        f.nextCast = t + 40000 + f.rnd() * 50000;
        pickAct(f, t);
      }
    } else if (f.state === "fish") {
      if (t > f.actUntil) pickAct(f, t);
      const before = f.heading;
      f.heading = turnToward(f.heading, wantHeading(f), dt * 1.2);
      f.human.step(dt, 0, "walk", dt > 0 ? (f.heading - before) / dt : 0);
      // Time to cast again: whoever sits gets up first.
      if (t > f.nextCast && f.sit < 0.05) {
        f.state = "cast";
        f.stateAt = t;
        f.act = "hold";
      } else if (t > f.nextCast && f.act === "sit") f.act = "hold";
    } else if (f.state === "catch") {
      const before = f.heading;
      f.heading = turnToward(f.heading, FISH_HEADING, dt * 2);
      f.human.step(dt, 0, "walk", dt > 0 ? (f.heading - before) / dt : 0);
      if (t - f.stateAt > CATCH_MS) {
        f.caught++;
        f.state = "cast";
        f.stateAt = t;
      }
    } else if (f.state === "reel") {
      f.human.step(dt, 0, "walk", 0);
      if (t - f.stateAt > REEL_MS) startReturn(f);
    }
    return true;
  }

  function update(dt, t) {
    for (let i = crew.length - 1; i >= 0; i--) if (!updateOne(crew[i], dt, t)) crew.splice(i, 1);
  }

  function turnToward(a, b, max) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + Math.max(-max, Math.min(max, d));
  }

  // Where things stand on the deck beside them: the bucket for the fish, the seat.
  const bucketAt = (f) => [f.pos[0] - 0.55, M.deck, f.spotZ - 0.5];
  const holding = (f) => !(f.state === "fish" && (f.act === "lean" || f.act === "chat" || f.act === "mate"));

  // Rod tip and sinker in world meters for the moment; bend: how far the rod bows (a bite), fish: on the hook.
  function tackle(f, t) {
    const [X, h, Z] = f.pos;
    const rest = [X + 2.1, h + 2.2, Z + 0.7];
    const sink = [M.inner + 3.0, 0, f.spotZ + 8];
    if (f.state === "cast") {
      const k = Math.min(1, (t - f.stateAt) / CAST_MS);
      const back = [X - 0.7, h + 2.9, Z - 0.8];
      const fwd = [X + 2.5, h + 1.5, Z + 0.9];
      let tip;
      if (k < 0.35) tip = lerp3(rest, back, smooth(k / 0.35));
      else if (k < 0.55) tip = lerp3(back, fwd, smooth((k - 0.35) / 0.2));
      else tip = lerp3(fwd, rest, smooth((k - 0.55) / 0.45));
      if (k < 0.45) return { tip, sinker: [tip[0], tip[1] - 0.5, tip[2]], flying: true };
      const u = (k - 0.45) / 0.55;
      const fly = lerp3(tip, sink, u);
      fly[1] += Math.sin(u * Math.PI) * 2.2;
      return { tip, sinker: u >= 1 ? sink : fly, flying: u < 1 };
    }
    if (f.state === "reel") {
      const k = Math.min(1, (t - f.stateAt) / REEL_MS);
      const tip = lerp3(rest, [X + 0.4, h + 2.5, Z + 0.2], smooth(k));
      return { tip, sinker: lerp3(sink, [tip[0], tip[1] - 0.4, tip[2]], smooth(k)), flying: k > 0 };
    }
    if (f.state === "catch") {
      const k = Math.min(1, (t - f.stateAt) / CATCH_MS);
      const up = [X + 0.6, h + 2.7, Z + 0.3];
      if (k < 0.3) {
        // The bite: the tip dips and shakes, the float is pulled under.
        const tug = Math.abs(Math.sin(t * 0.012));
        const tip = [rest[0], rest[1] - 0.35 - 0.25 * tug, rest[2]];
        return { tip, sinker: sink, flying: true, bend: 0.5 + 0.4 * tug };
      }
      if (k < 0.65) {
        const u = smooth((k - 0.3) / 0.35);
        const tip = lerp3([rest[0], rest[1] - 0.4, rest[2]], up, u);
        return { tip, sinker: lerp3(sink, [tip[0], tip[1] - 0.6, tip[2]], u), flying: true, bend: 0.6 * (1 - u) + 0.25, fish: true };
      }
      // Over the rail and into the bucket.
      const u = smooth((k - 0.65) / 0.35);
      const b = bucketAt(f);
      const tip = lerp3(up, [b[0] + 0.2, h + 1.6, b[2]], u);
      return { tip, sinker: [tip[0], Math.max(b[1] + 0.35, tip[1] - 0.6), tip[2]], flying: true, bend: 0.2, fish: true };
    }
    if (f.state === "fish") {
      rest[1] += Math.sin(t * 0.0011 + f.id * 1.7) * 0.04;
      return { tip: rest, sinker: sink, splashAge: t - f.stateAt };
    }
    return null;
  }

  // The bucket beside them, and the seat (an upturned bucket or a folding stool) when they sit.
  function drawGear(ctx, C, f) {
    const s = ppmAt(f.spotZ);
    const [bx, by] = project(...bucketAt(f));
    const w = 0.32 * s;
    const hgt = 0.36 * s;
    ctx.fillStyle = C.tone(0.8, "#4f6d7a");
    ctx.fillRect(bx - w / 2, by - hgt, w, hgt);
    ctx.fillStyle = C.tone(0.6, "#33474f");
    ctx.fillRect(bx - w / 2, by - hgt, w, Math.max(0.6, 0.05 * s));
    if (f.sit < 0.05) return;
    const [sx, sy] = project(f.pos[0] - 0.05, M.deck, f.spotZ - 0.1);
    const seatH = 0.45 * s;
    ctx.globalAlpha = Math.min(1, f.sit * 1.5);
    if (f.seat === "bucket") {
      ctx.fillStyle = C.tone(0.75, "#c9b458");
      ctx.fillRect(sx - 0.18 * s, sy - seatH, 0.36 * s, seatH);
    } else {
      ctx.strokeStyle = C.tone(0.55, "#3c3f44");
      ctx.lineWidth = Math.max(0.7, 0.04 * s);
      line(ctx, [sx - 0.18 * s, sy], [sx + 0.18 * s, sy - seatH]);
      line(ctx, [sx + 0.18 * s, sy], [sx - 0.18 * s, sy - seatH]);
      ctx.fillStyle = C.tone(0.7, "#2f5d8a");
      ctx.fillRect(sx - 0.2 * s, sy - seatH - 0.04 * s, 0.4 * s, Math.max(0.8, 0.06 * s));
    }
    ctx.globalAlpha = 1;
  }

  // A small silver fish hanging from the line.
  function drawFish(ctx, C, at, Z, t) {
    const s = ppmAt(Z);
    const wiggle = Math.sin(t * 0.03) * 0.5;
    ctx.save();
    ctx.translate(at[0], at[1] + 0.1 * s);
    ctx.rotate(Math.PI / 2 + wiggle * 0.4);
    ctx.fillStyle = C.tone(1, "#d9e2e8");
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(1.4, 0.13 * s), Math.max(0.6, 0.045 * s), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Is the light low enough for the lamps: the figures then keep a floor of light, so they never sink into the dark.
  const isLit = (C) => C.lampOn > 0.05;

  // The figure alone: the body, the arms, what the hand holds and the rod. Gives the rod's tip on screen and the
  // tackle of the moment (null while they walk).
  function drawFigure(ctx, C, t, f) {
    const [X, h, Z] = f.pos;
    const s = ppmAt(Z) * FM.estelita.UNIT_M;
    const [fx, fy] = project(X, h, Z);
    const H = f.human.look.H;

    ctx.save();
    ctx.translate(fx, fy);
    ctx.scale(s, s);
    f.human.draw(ctx, { heading: f.heading, light: Math.max(C.light, isLit(C) ? 0.45 : 0), holdOut: f.lean < 0.5, sit: f.sit, prop: f.state === "fish" && f.act === "mate" ? "mate" : null });
    ctx.restore();
    const hand = f.human.hand || [0.1 * H, -0.5 * H];
    const hx = fx + hand[0] * s;
    const hy = fy + hand[1] * s;

    // The rod: carried upright while they walk, held out over the water or leaning on the rail while they wait.
    const T = f.state !== "walk" ? tackle(f, t) : null;
    let tip;
    let butt = [hx, hy];
    if (T) tip = project(...T.tip);
    else {
      const dir = Math.cos(f.heading) >= 0 ? -1 : 1;
      tip = [hx + dir * 0.25 * H * s, hy - 1.15 * H * s];
    }
    if (T && f.lean > 0.01) {
      const rail = project(M.inner - 0.35, M.deck + 0.05, f.spotZ + 0.25);
      butt = [lerp(hx, rail[0], f.lean), lerp(hy, rail[1], f.lean)];
    }
    ctx.strokeStyle = C.tone(0.5, "#2b2622");
    ctx.lineWidth = Math.max(0.8, 0.025 * ppmAt(Z));
    ctx.lineCap = "round";
    if (T && T.bend) {
      // The rod bows toward the water under the fish's pull.
      ctx.beginPath();
      ctx.moveTo(butt[0], butt[1]);
      ctx.quadraticCurveTo(lerp(butt[0], tip[0], 0.7), lerp(butt[1], tip[1], 0.25) - T.bend * 0.2 * ppmAt(Z), tip[0], tip[1]);
      ctx.stroke();
    } else line(ctx, butt, tip);
    ctx.lineCap = "butt";
    return { T, tip };
  }

  // The lamp posts' light on the figure (#662): a warm tint on its own pixels and nowhere else, so there is no halo
  // round it. At full strength it covers TINT of them: clothes, face and cap still read apart.
  const TINT = 0.8;
  // Around their feet, in meters: room for the body and the rod in every pose, the back cast included.
  const FIGURE_M = { left: 1.4, right: 3.2, up: 3.6, down: 0.6 };
  let scratch = null; // one canvas for them all, as big as the pier's layers; null until it is needed

  // The part of the pier's layers a figure may paint, in whole pixels, so it is copied back exactly; null out of the frame.
  function figureBox(f) {
    const s = ppmAt(f.pos[2]);
    const [fx, fy] = project(...f.pos);
    const x0 = Math.max(BOX.x, Math.floor(fx - FIGURE_M.left * s));
    const y0 = Math.max(BOX.y, Math.floor(fy - FIGURE_M.up * s));
    const x1 = Math.min(BOX.x + BOX.w, Math.ceil(fx + FIGURE_M.right * s));
    const y1 = Math.min(BOX.y + BOX.h, Math.ceil(fy + FIGURE_M.down * s));
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  // The figure as the lamps light it: drawn apart, tinted there, and copied onto the scene. With the lamps off, out of
  // the frame, or where no canvas can be made, it goes straight onto the scene with no tint.
  function drawLitFigure(ctx, C, t, f) {
    const box = C.lampOn > 0 ? figureBox(f) : null;
    if (box && !scratch) scratch = makeCanvas(BOX.w, BOX.h);
    if (!box || !scratch) return drawFigure(ctx, C, t, f);
    const c = scratch.getContext("2d");
    const x = box.x - BOX.x;
    const y = box.y - BOX.y;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(x, y, box.w, box.h);
    c.translate(-BOX.x, -BOX.y);
    const figure = drawFigure(c, C, t, f);
    c.globalCompositeOperation = "source-atop";
    c.fillStyle = `rgba(255,214,140,${TINT * lampLight(f.pos[2], C.lampOn)})`;
    c.fillRect(box.x, box.y, box.w, box.h);
    c.globalCompositeOperation = "source-over";
    ctx.drawImage(scratch, x, y, box.w, box.h, box.x, box.y, box.w, box.h);
    return figure;
  }

  function drawOne(ctx, C, P, t, waves, f) {
    const Z = f.pos[2];
    if (f.state !== "walk") drawGear(ctx, C, f);
    const { T, tip } = drawLitFigure(ctx, C, t, f);
    if (!T) return;
    const sk = project(...T.sinker);
    ctx.strokeStyle = `rgba(235,238,240,${0.25 + 0.3 * Math.max(C.light, isLit(C) ? 0.4 : 0)})`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    const sag = T.flying ? 0 : 0.6 * ppmAt(f.spotZ);
    ctx.quadraticCurveTo((tip[0] + sk[0]) / 2, Math.max(tip[1], sk[1]) + sag * 0.4, sk[0], sk[1]);
    ctx.stroke();
    if (T.fish) drawFish(ctx, C, sk, Math.min(Z + 8, T.sinker[2]), t);
    // A small splash where the sinker lands, then a float bobbing on the swell.
    const age = T.splashAge !== undefined ? T.splashAge : -1;
    const ps = ppmAt(f.spotZ + 8);
    if (age >= 0 && age < 1200) {
      const r = (0.15 + age / 1200) * ps;
      ctx.strokeStyle = FM.beach.rgba(P.foam, 0.6 * (1 - age / 1200));
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(sk[0], sk[1], r, Math.max(0.6, (r * CAM) / (f.spotZ + 8)), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (!T.flying) {
      const bob = waterLevel(waves, f.spotZ + 8) * ps;
      ctx.fillStyle = C.tone(0.95, "#e8572a");
      ctx.beginPath();
      ctx.arc(sk[0], sk[1] - bob, Math.max(0.8, 0.07 * ps), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Far ones first, so a nearer one stands in front.
  function drawFishermen(ctx, C, P, t, waves) {
    const out = [];
    const order = crew.slice().sort((a, b) => b.pos[2] - a.pos[2]);
    for (const f of order) {
      drawOne(ctx, C, P, t, waves, f);
      out.push({ id: f.id, rod: true });
    }
    drawn = out;
  }

  function stateOf(f) {
    const [X, h, Z] = f.pos;
    const L = f.human.look || {};
    return {
      id: f.id, state: f.state, act: f.state === "fish" ? f.act : null, leaving: Boolean(f.leaving), fishing: !f.leaving && ["cast", "fish", "catch"].includes(f.state),
      X, h, Z, spotZ: f.spotZ, heading: f.heading, screen: project(X, h, Z), scale: ppmAt(Z), caught: f.caught,
      look: { hat: L.hat || "none", raincoat: Boolean(L.raincoat), umbrella: L.umbrella || null, warm: Boolean(L.warm), sleeves: L.sleeves },
    };
  }

  // ---- public ---------------------------------------------------------------------------------------------

  // The pier behind the figures: water at the piles, the structure, the people fishing behind the near rail,
  // the lamps. The piles on the sand come later, sorted with the figures (near).
  function draw(ctx, P, t, waves) {
    const C = layers(P, t);
    frame.C = C;
    frame.P = P;
    frame.t = t;
    frame.waves = waves;
    drawWater(ctx, P, C, t, waves);
    drawReflections(ctx, C, t);
    backPart.paint(ctx);
    drawFishermen(ctx, C, P, t, waves);
    frontPart.paint(ctx);
    drawLights(ctx, C);
  }

  const fishermen = {
    MAX: MAX_FISHERS,
    arrive,
    place,
    leave,
    leaveAll,
    catchFish,
    update,
    clear() {
      crew.length = 0;
      drawn = [];
    },
    // How many are on the pier; staying: those not on their way out.
    count: () => crew.length,
    staying: () => staying().length,
    // Those staying who need it put on what the weather asks: need(look) says who, patch is what changes.
    dress(need, patch) {
      let n = 0;
      for (const f of crew) {
        if (f.leaving || !f.human.look || !need(f.human.look)) continue;
        Object.assign(f.human.look, typeof patch === "function" ? patch() : patch);
        n++;
      }
      return n;
    },
    // How many have their line in the water (casting, waiting or landing a fish).
    fishing: () => crew.filter((f) => !f.leaving && (f.state === "cast" || f.state === "fish" || f.state === "catch")).length,
    // [{ id, state, act, leaving, fishing, X, h, Z, spotZ, heading, screen, scale, caught, look }], one each.
    states: () => crew.map(stateOf),
    // What the last draw painted for each: [{ id, rod }].
    get drawn() {
      return drawn.slice();
    },
    // One figure alone (the body, the arms, what the hand holds and the rod), as the last draw had it but with no
    // tint, gear or line, on the context given: the shape the lamps' light may touch. False when they are not there.
    drawFigure(ctx, id) {
      const f = crew.find((x) => x.id === id);
      if (!f || !frame.C) return false;
      drawFigure(ctx, frame.C, frame.t, f);
      return true;
    },
  };

  FM.pier = {
    METERS: M,
    BENTS, // the Z of every row of piles
    END,
    project,
    deckAt: (X, Z) => project(X, M.deck, Z),
    draw,
    drawShade,
    lampLight, // (Z, lampOn): how much the lamp posts light somebody at Z on the deck, 0..1
    // Every pile drawn one by one, in pixels of the 1280x720 screen, near to far, frozen:
    // { rows: [{ Z, inSea, piles: [{ side: "outer"|"inner", top: [x, y], foot: [x, y], width }], beam: { from: [x, y],
    // to: [x, y], thickness } }], posts: [{ Z, x, y, width, height, lamp }] }; the beam's from and to are on its top edge, at
    // the outer and the inner foot. posts: the railing's drawn one by one and the block of every lamp post (lamp: true),
    // each at the middle of its foot on the deck.
    shape: () => SHAPE,
    // The water at each row in the sea in the last frame drawn, near to far, as copies: [{ Z, h, y }], its height over the
    // mean water in meters and the row of the screen the concrete was shown down to. Empty before the first frame.
    water: () => lastWater.map((w) => ({ ...w })),
    // The piles standing on the sand in the frame, at their feet: [{ id, x, y, r, X, Z, draw(ctx) }].
    near: () => VISIBLE_NEAR,
    fishermen,
    // The one-fisherman view older code reads: arrive brings one more, leave sends everyone off, state is the first's.
    fisherman: {
      arrive,
      leave: leaveAll,
      update,
      clear: fishermen.clear,
      get present() {
        return crew.length > 0;
      },
      // { state, leaving, X, h, Z, heading, screen: [x, y] } or null.
      get state() {
        return crew.length ? stateOf(crew[0]) : null;
      },
    },
  };
})(typeof self !== "undefined" ? self : this);
