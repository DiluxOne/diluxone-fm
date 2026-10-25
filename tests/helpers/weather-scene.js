// Loads the real beach and sky-weather modules (fresh state each time) and a canvas context that records what
// would be painted: every fill and stroke with its colour, alpha and shapes, and every gradient with its stops.
const SCENE = ["space.js", "beach.js", "sky-weather.js"].map((f) => require.resolve(`../../scene/${f}`));

function loadWeatherScene() {
  for (const file of SCENE) delete require.cache[file];
  const root = {};
  root.FM = { weatherModel: require("../../scene/weather-model.js") };
  globalThis.self = root; // the scene modules attach to `self`, as in the browser
  try {
    for (const file of SCENE) require(file);
  } finally {
    delete globalThis.self;
  }
  return root.FM;
}

// "#rrggbb" or "rgba(r,g,b,a)" → { r, g, b, a } (0..255, alpha 0..1).
function parseColor(c) {
  if (typeof c !== "string") return null;
  if (c[0] === "#") {
    const n = parseInt(c.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(",").map(Number);
  return { r, g, b, a };
}

// HSL saturation and relative lightness, 0..1.
function saturation(c) {
  const { r, g, b } = typeof c === "string" ? parseColor(c) : c;
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  return max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
}
function lightness(c) {
  const { r, g, b } = typeof c === "string" ? parseColor(c) : c;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function paintContext() {
  const ops = [];
  const state = { fillStyle: "#000000", strokeStyle: "#000000", globalAlpha: 1, lineWidth: 1 };
  const stack = [];
  let path = [];
  const gradient = (kind, coords) => {
    const g = { kind, coords, stops: [] };
    g.addColorStop = (at, color) => g.stops.push({ at, color: parseColor(color) });
    return g;
  };
  const record = (op, extra) => ops.push({ op, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, alpha: state.globalAlpha, ...extra });
  const ctx = {
    ops,
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop() || {}),
    beginPath: () => (path = []),
    closePath: () => {},
    moveTo: (x, y) => path.push({ kind: "move", x, y }),
    lineTo: (x, y) => path.push({ kind: "line", x, y }),
    quadraticCurveTo: (cx, cy, x, y) => path.push({ kind: "curve", x, y }),
    bezierCurveTo: (a, b, c, d, x, y) => path.push({ kind: "curve", x, y }),
    arc: (x, y, r) => path.push({ kind: "arc", x, y, r }),
    ellipse: (x, y, rx, ry) => path.push({ kind: "ellipse", x, y, rx, ry }),
    rect: (x, y, w, h) => path.push({ kind: "rect", x, y, w, h }),
    fill: () => record("fill", { path }),
    stroke: () => record("stroke", { path }),
    clip: () => {},
    fillRect: (x, y, w, h) => record("fillRect", { rect: [x, y, w, h] }),
    strokeRect: () => {},
    clearRect: () => {},
    fillText: () => {},
    measureText: (t) => ({ width: String(t).length * 6 }),
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setTransform: () => {},
    drawImage: () => {},
    setLineDash: () => {},
    createLinearGradient: (x0, y0, x1, y1) => gradient("linear", [x0, y0, x1, y1]),
    createRadialGradient: (x0, y0, r0, x1, y1, r1) => gradient("radial", [x0, y0, r0, x1, y1, r1]),
  };
  return new Proxy(ctx, {
    get: (t, k) => (k in state ? state[k] : k in t ? t[k] : () => {}),
    set: (t, k, v) => {
      state[k] = v;
      return true;
    },
  });
}

module.exports = { loadWeatherScene, paintContext, parseColor, saturation, lightness };
