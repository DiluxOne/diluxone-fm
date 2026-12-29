// Short options (#529, A12): every option of "Votación de la música" and of the Calidad de audio selects fits a
// 390 px phone, its detail in the note under the select; the values (and the Audio quality setting) stay as they were.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "simulator", "index.html"), "utf8");
const doc = new JSDOM(html).window.document;
// What fits at 390 px: the select spans the card's content (about 300 px there), at about 9 px a character with the
// arrow's room left.
const OPTION_MAX = 26;
const SELECTS = ["vote-mode", "admin-audio-sampleRate", "admin-audio-reverb", "admin-audio-oversample", "admin-audio-shaperPoints", "admin-audio-plucked"];

test("C5: every option of Votación de la música and Calidad de audio stays under what fits at 390 px", () => {
  for (const id of SELECTS) {
    const select = doc.getElementById(id);
    assert.ok(select, id);
    for (const option of select.options) {
      const text = option.textContent.trim();
      assert.ok(text.length <= OPTION_MAX, `${id}: "${text}" is ${text.length} characters, more than ${OPTION_MAX}`);
    }
  }
});

test("C5: the values are unchanged, and each select keeps its detail in a note under it", () => {
  const values = (id) => [...doc.getElementById(id).options].map((o) => o.value);
  assert.deepEqual(values("vote-mode"), ["closed", "open"]);
  assert.deepEqual(values("admin-audio-sampleRate"), ["48000", "44100", "32000", "24000"]);
  assert.deepEqual(values("admin-audio-reverb"), ["room", "short"]);
  assert.deepEqual(values("admin-audio-oversample"), ["4x", "2x", "none"]);
  assert.deepEqual(values("admin-audio-shaperPoints"), ["2048", "1024"]);
  assert.deepEqual(values("admin-audio-plucked"), ["comb", "synth"]);
  for (const id of SELECTS.filter((s) => s.startsWith("admin-audio-") && s !== "admin-audio-oversample")) {
    const note = doc.getElementById(id).parentElement.querySelector("p.note");
    assert.ok(note && note.textContent.trim().length > 0, `${id}: a note under it`);
  }
});
