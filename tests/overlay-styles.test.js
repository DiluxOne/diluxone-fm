const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// #320: the overlay's text must read on a phone watching the 720p stream. The browser check is
// e2e/overlay.spec.ts (computed sizes, overlaps, the middle); this one reads the stylesheet's own rules.
const CSS = fs.readFileSync(path.join(__dirname, "..", "scene", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The declarations of every rule whose selector list names SELECTOR, later rules overriding earlier ones.
function declarations(selector) {
  const out = {};
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    for (const decl of m[2].split(";")) {
      const i = decl.indexOf(":");
      if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return out;
}

function px(selector, prop, inherited) {
  const value = declarations(selector)[prop] ?? (inherited && declarations(inherited)[prop]);
  assert.ok(value, `${selector} has no ${prop}`);
  const m = /^([\d.]+)px$/.exec(value);
  assert.ok(m, `${selector} ${prop} is ${value}, not px`);
  return Number(m[1]);
}

test("C1: the overlay's font sizes meet the phone floors", () => {
  const floors = [
    [".logo", 34],
    [".ai-note", 18],
    [".live", 22],
    [".credit", 16],
    [".vote-label", 17, ".vote"],
    [".vote-count", 17, ".vote"],
  ];
  for (const [selector, floor, inherited] of floors) {
    assert.ok(px(selector, "font-size", inherited) >= floor, `${selector} font-size is under ${floor}px`);
  }
});

test("C3: \"radio con IA\" and the Open-Meteo attribution are at least 0.85 opaque", () => {
  for (const selector of [".ai-note", ".credit"]) {
    const opacity = Number(declarations(selector).opacity);
    assert.ok(opacity >= 0.85, `${selector} opacity is ${opacity}`);
  }
});

test("C2: \"radio con IA\" sits under the bigger logo and the mute button under it", () => {
  const top = /calc\(var\(--safe\) \+ (\d+)px\)/.exec(declarations(".ai-note").top);
  assert.ok(top, ".ai-note top is not under the logo");
  assert.ok(Number(top[1]) >= px(".logo", "font-size"), ".ai-note overlaps the logo");
  assert.ok(px(".mute", "top") >= Number(top[1]) + 24 + px(".ai-note", "font-size"), ".mute overlaps \"radio con IA\"");
});
