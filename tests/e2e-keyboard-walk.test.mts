// The keyboard walk of e2e/ux.spec.ts (#364): Tab in batches, one read of what got focus per batch, stopping as soon
// as every expected control was reached, and still run at every size, in both modes, from every start.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

type Walk = (o: { expected: string[]; press: () => Promise<void>; reached: () => Promise<string[]>; cap: number; batch: number }) => Promise<string[]>;
// Imported lazily: before #364 the helper did not exist, and its test fails on an assertion, not on the import.
const helper: { walkKeyboard?: Walk } = await import("../e2e/helpers/keyboard-walk.ts").catch(() => ({}));

function walk(): Walk {
  assert.equal(typeof helper.walkKeyboard, "function", "e2e/helpers/keyboard-walk.ts exports walkKeyboard");
  return helper.walkKeyboard!;
}

// A fake page: each Tab press focuses the next control of `order`, wrapping; `reached` reads every control that got
// focus so far.
function fakePage(order: string[]) {
  let presses = 0;
  let reads = 0;
  const seen = new Set<string>();
  return {
    press: async () => {
      seen.add(order[presses % order.length]);
      presses++;
    },
    reached: async () => {
      reads++;
      return [...seen];
    },
    get presses() {
      return presses;
    },
    get reads() {
      return reads;
    },
  };
}

test("C3: the walk stops at the end of the batch that reached every expected control", async () => {
  const page = fakePage(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"]);
  const missed = await walk()({ expected: ["a", "c", "k"], press: page.press, reached: page.reached, cap: 100, batch: 10 });
  assert.deepEqual(missed, []);
  assert.equal(page.presses, 20);
  assert.equal(page.reads, 2);
});

test("C3: a control never reached keeps the walk going up to the cap and is returned, alone", async () => {
  const page = fakePage(["a", "b", "c"]);
  const missed = await walk()({ expected: ["a", "x", "c", "y"], press: page.press, reached: page.reached, cap: 45, batch: 10 });
  assert.deepEqual(missed, ["x", "y"]);
  assert.equal(page.presses, 45);
  // One read per batch: 10, 20, 30, 40 and the last 5.
  assert.equal(page.reads, 5);
});

test("C3: nothing expected still walks one batch and reports nothing missed", async () => {
  const page = fakePage(["a"]);
  assert.deepEqual(await walk()({ expected: [], press: page.press, reached: page.reached, cap: 40, batch: 10 }), []);
  assert.equal(page.reads, 1);
});

test("C3: ux.spec.ts walks the keyboard at every size, in both modes, from Inicio and, in development, Laboratorio", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "e2e", "ux.spec.ts"), "utf8");
  // Three sizes, none skipped.
  const sizes = source.match(/const SIZES = \[([\s\S]*?)\];/);
  assert.ok(sizes, "ux.spec.ts lists SIZES");
  assert.equal(sizes[1].match(/\{ name:/g)?.length, 3);
  assert.match(source, /for \(const mode of \["production", "development"\] as Mode\[\]\)/);
  // The keyboard test is inside the sizes loop, inside the modes loop.
  const modes = source.indexOf('for (const mode of ["production", "development"]');
  const perSize = source.indexOf("for (const size of SIZES)", modes);
  const keyboard = source.indexOf("the keyboard reaches every visible control`", perSize);
  assert.ok(modes >= 0 && perSize > modes && keyboard > perSize, "the keyboard test runs for every mode and size");
  const body = source.slice(keyboard, source.indexOf("\n      });", keyboard));
  assert.match(body, /walkKeyboard\(/, "the keyboard test walks with walkKeyboard");
  assert.match(body, /\{ name: "Inicio", hash: "#\/inicio" \}/);
  assert.match(body, /if \(mode === "development"\) starts\.push\(\{ name: "Laboratorio", hash: "#\/laboratorio" \}\)/);
  assert.match(body, /for \(const area of starts\)/);
  assert.match(body, /controls the Tab key never reaches/);
  assert.doesNotMatch(body, /test\.(skip|fixme)\(/);
});
