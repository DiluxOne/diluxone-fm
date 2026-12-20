// The Laboratorio's whim buttons (#556): the `estelita_whim` dev command is validated against the catalog, starts the
// whim on Estelita, and the beach log tells it with its fixed template.
const test = require("node:test");
const assert = require("node:assert/strict");
const whims = require("../scene/whims.js");
const dev = require("../scene/dev.js");
const activity = require("../scene/activity.js");
const grouping = require("../scene/group-log.js");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { mainSandbox } = require("./helpers/main-sandbox.js");

test("C5: the dev command takes a whim of the catalog and nothing else", () => {
  assert.deepEqual([...dev.ESTELITA_WHIMS].sort(), [...whims.IDS].sort());
  for (const whim of whims.IDS) assert.deepEqual(dev.validate({ type: "dev", command: "estelita_whim", whim }), { type: "dev", command: "estelita_whim", whim });
  for (const whim of ["fly", "", 3, null, undefined, "__proto__", "toString"]) assert.equal(dev.validate({ type: "dev", command: "estelita_whim", whim }), null, String(whim));
  for (const whim of whims.IDS) assert.equal(dev.plan(whim, "watching_sea", false).mode, "run");
});

test("C5: each whim has one fixed beach-log line, the same in the catalog, and a summary for a burst", () => {
  for (const id of whims.IDS) {
    const line = activity.beachLine({ kind: "estelita_whim", whim: id, name: "Alguien", text: "hola" });
    assert.equal(line, whims.WHIMS[id].line, id);
    assert.equal(activity.describe({ kind: "estelita_whim", whim: id }), line);
    assert.ok(activity.isBeachLine("estelita_whim", line), id);
  }
  assert.equal(activity.beachLine({ kind: "estelita_whim", whim: "fly" }), "");
  assert.ok(activity.BEACH_KINDS.includes("estelita_whim"));
  assert.ok(grouping.SUMMARIES.estelita_whim);
  assert.ok(activity.isBeachLine("estelita_whim", grouping.SUMMARIES.estelita_whim));
});

test("C5: on the scene, the command starts the whim at once and the log tells it", () => {
  const FM = load(["whims.js", "estelita.js"], { beach: true });
  const events = [];
  FM.activity = { emit: (e) => events.push(e) };
  const dog = FM.estelita.create({ random: seeded(2) });
  const env = { estelita: "watching_sea", waves: 0.4, bpm: 84, light: 1, hour: 22, period: "night", life: { interest: () => null } };
  for (let i = 0; i < 300; i++) dog.update(1 / 30, (i * 1000) / 30, env);
  for (const id of whims.IDS) {
    events.length = 0;
    // Asked by hand it happens whatever the hour (here, a lively one at night), unless it rains.
    assert.deepEqual({ ...FM.estelita.whim(id) }, { ok: true });
    dog.update(1 / 30, 10000, env);
    assert.equal(dog.sample().whim, id);
    assert.deepEqual(events.map((e) => ({ ...e })), [{ kind: "estelita_whim", whim: id }]);
  }
  assert.deepEqual({ ...FM.estelita.whim("fly") }, { ok: false, reason: "unknown" });
});

test("C5: the scene hands the command to Estelita and says why when she cannot", () => {
  const open = (mode) => {
    const s = mainSandbox({ realSocket: true });
    const [socket] = s.sockets;
    socket.readyState = 1;
    socket.onopen();
    const send = (data) => socket.onmessage({ data: JSON.stringify(data) });
    send({ type: "hello", mode });
    return { s, socket, send };
  };
  const { s, socket, send } = open("development");
  send({ type: "dev", command: "estelita_whim", whim: "dig" });
  send({ type: "dev", command: "estelita_whim", whim: "fly" }); // not in the catalog: dropped
  assert.deepEqual(s.named("estelita.whim"), [["dig"]]);
  // Refused in the rain: the Actividad feed says she stays under the umbrella.
  s.FM.estelita.whim = () => ({ ok: false, reason: "rain" });
  socket.sent.length = 0;
  send({ type: "dev", command: "estelita_whim", whim: "joy_run" });
  const line = socket.sent.find((m) => m.type === "activity" && m.kind === "estelita_whim_skipped");
  assert.ok(line, "a line in the Actividad feed");
  assert.match(line.text, /sombrilla/);
  // In production the command is dropped before it reaches her.
  const p = open("production");
  p.send({ type: "dev", command: "estelita_whim", whim: "dig" });
  assert.equal(p.s.named("estelita.whim").length, 0);
});
