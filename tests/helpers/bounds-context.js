// A canvas context that draws nothing and records the extent of everything that would have been drawn,
// tracking translate / rotate / scale, so tests can measure figures in pixels.
function boundsContext() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const pts = [];
  const apply = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const add = (x, y, r) => {
    const sx = Math.hypot(m[0], m[1]);
    const [px, py] = apply(x, y);
    const rr = (r || 0) * sx;
    pts.push([px - rr, py - rr], [px + rr, py + rr]);
  };
  const commit = () => {
    for (const [x, y] of pts) {
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minY = Math.min(box.minY, y);
      box.maxY = Math.max(box.maxY, y);
    }
    pts.length = 0;
  };
  const noop = () => {};
  const ctx = {
    save: () => stack.push(m.slice()),
    restore: () => (m = stack.pop() || [1, 0, 0, 1, 0, 0]),
    translate: (x, y) => (m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]),
    scale: (sx, sy) => (m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]]),
    rotate: (a) => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, -m[0] * s + m[2] * c, -m[1] * s + m[3] * c, m[4], m[5]];
    },
    beginPath: () => (pts.length = 0),
    moveTo: (x, y) => add(x, y),
    lineTo: (x, y) => add(x, y),
    quadraticCurveTo: (cx, cy, x, y) => add(x, y),
    bezierCurveTo: (a, b, c, d, x, y) => add(x, y),
    arc: (x, y, r) => add(x, y, r),
    ellipse: (x, y, rx, ry) => {
      const sx = Math.hypot(m[0], m[1]);
      const [px, py] = apply(x, y);
      const r = Math.max(rx, ry) * sx;
      pts.push([px - r, py - r], [px + r, py + r]);
    },
    closePath: noop,
    fill: commit,
    stroke: commit,
    fillRect: (x, y, w, h) => {
      add(x, y);
      add(x + w, y + h);
      commit();
    },
    fillText: noop,
    clip: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    createLinearGradient: () => ({ addColorStop: noop }),
    set fillStyle(v) {},
    set strokeStyle(v) {},
    set lineWidth(v) {},
    set lineCap(v) {},
    set lineJoin(v) {},
    set globalAlpha(v) {},
    get globalAlpha() {
      return 1;
    },
    set font(v) {},
    box,
  };
  return ctx;
}

module.exports = { boundsContext };
