const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

const ENGINE = { engine: "api", billing: "api", roundModel: "sonnet", roundEffort: "high", composerEffort: "low", thinking: "disabled" };

async function open(config, posts = {}) {
  const p = openSimulator({
    scripts: ["ui.js", "live-events.js", "engine-controls.js"],
    routes: { "GET /api/config": config, "POST /api/engine": { ok: true }, "POST /api/bench": { ok: true }, ...posts },
  });
  await settle();
  return p;
}

test("production page: nothing is drawn or listened to (no Laboratorio there)", async () => {
  const p = await open({ mode: "production", engine: ENGINE });
  assert.equal(p.sources().length, 0);
  assert.equal(p.$("engine-engine").value, "claude-code", "controls keep their defaults");
});

test("development page: the selects show the engine's state and the key line says if the API key is there", async () => {
  const p = await open({ mode: "development", engine: ENGINE, apiKey: true });
  assert.equal(p.$("engine-engine").value, "api");
  assert.equal(p.$("engine-billing").value, "api");
  assert.equal(p.$("engine-round-model").value, "sonnet");
  assert.equal(p.$("engine-round-effort").value, "high");
  assert.equal(p.$("engine-composer-effort").value, "low");
  assert.equal(p.$("engine-thinking").value, "disabled");
  assert.match(p.$("engine-key").textContent, /cargada/);
  const events = p.sources()[0];
  events.emit("state", { engine: { ...ENGINE, engine: "claude-code" }, apiKey: false });
  assert.equal(p.$("engine-engine").value, "claude-code");
  assert.match(p.$("engine-key").textContent, /falta.*ANTHROPIC_API_KEY/);
  events.emit("state", { apiKey: true }); // a state without engine leaves the controls alone
  assert.equal(p.$("engine-engine").value, "claude-code");
});

test("changing a select posts only that setting to /api/engine", async () => {
  const p = await open({ mode: "development", engine: ENGINE, apiKey: true });
  const posted = [];
  for (const [id, value, key] of [
    ["engine-engine", "claude-code", "engine"],
    ["engine-billing", "subscription", "billing"],
    ["engine-round-model", "haiku", "roundModel"],
    ["engine-round-effort", "low", "roundEffort"],
    ["engine-composer-effort", "medium", "composerEffort"],
    ["engine-thinking", "adaptive", "thinking"],
  ]) {
    p.type(p.$(id), value, "change");
    posted.push(p.calls.at(-1));
    assert.deepEqual([p.calls.at(-1).method, p.calls.at(-1).url, p.calls.at(-1).body], ["POST", "/api/engine", { [key]: value }]);
  }
  assert.equal(posted.length, 6);
});

test("a select being used is not overwritten by the live state", async () => {
  const p = await open({ mode: "development", engine: ENGINE, apiKey: true });
  p.reveal(p.$("engine-thinking")).focus();
  p.sources()[0].emit("state", { engine: { ...ENGINE, thinking: "adaptive" }, apiKey: true });
  assert.equal(p.$("engine-thinking").value, "disabled");
  assert.equal(p.$("engine-engine").value, "api");
});

test("Medir costos sends the three numbers, shows that it is working, and an error gives the button back", async () => {
  let reply = { ok: true };
  const p = await open({ mode: "development", engine: ENGINE, apiKey: true }, { "POST /api/bench": () => reply });
  const run = p.$("bench-tracks").closest(".section").querySelector("button");
  p.type(p.$("bench-tracks"), "5");
  p.type(p.$("bench-rounds"), "4");
  p.type(p.$("bench-max"), "0.5");
  p.click(run);
  assert.deepEqual(p.calls.at(-1).body, { tracks: 5, rounds: 4, maxUsd: 0.5 });
  assert.equal(run.disabled, true);
  assert.match(p.$("bench-status").textContent, /Midiendo/);
  await settle();
  assert.equal(run.disabled, true, "stays disabled while the run goes on");

  reply = { error: "sin API key" };
  p.window.document.querySelector("#bench-tracks").value = "1";
  p.click(run);
  await settle();
  assert.equal(p.$("bench-status").textContent, "sin API key");
  assert.equal(run.disabled, false);
});

test("the benchmark result is a table per engine and preset with its projections; running or failed states say so", async () => {
  const p = await open({ mode: "development", engine: ENGINE, apiKey: true });
  const status = () => p.$("bench-status").textContent;
  const run = p.$("bench-tracks").closest(".section").querySelector("button");
  const events = p.sources()[0];
  events.emit("state", { bench: { running: true } });
  assert.equal(run.disabled, true);
  events.emit("state", { bench: { running: false, error: "tope" } });
  assert.equal(run.disabled, false);
  assert.equal(status(), "No se pudo medir: tope");

  events.emit("state", {
    bench: {
      running: false,
      result: {
        spentUsd: 0.1234,
        stoppedByCap: true,
        skipped: { api: "falta la API key" },
        engines: {
          "claude-code": {
            tracks: { usdPerTrack: 0.05 },
            presets: { quiet: { label: "Tranquilo", usdPerRound: 0.002, projection: { intervalSeconds: 60, usdPerHour: 0.12, month4h: 14.4, month24h: 86.4 } } },
          },
          api: { tracks: { usdPerTrack: 0.01 }, presets: {} },
        },
      },
    },
  });
  assert.equal(status(), "Gastado en la medición: US$ 0,1234 (se cortó en el tope). Omitido: falta la API key.");
  const cells = [...p.$("bench-result").querySelectorAll("tbody td")].map((td) => td.textContent);
  assert.deepEqual(cells, ["claude-code", "US$ 0,0500", "Tranquilo", "US$ 0,0020", "60 s", "US$ 0,120", "US$ 14,40", "US$ 86,40"]);
  // Drawn by the shared table component, so below 1200px it stacks like every other table (#274).
  const result = p.$("bench-result");
  assert.ok(result.querySelector(".table-wrap > table.data"));
  assert.equal(result.querySelector("caption").textContent, "Medir costos");
  assert.equal(result.querySelectorAll("th").length, 8);
  assert.deepEqual([...result.querySelectorAll("tbody td")].map((td) => td.dataset.label), ["Motor", "US$ por tema", "Audiencia", "US$ por ronda", "Cada", "US$ por hora", "Mes 4 h/día", "Mes 24 h"]);
  assert.deepEqual([...result.querySelectorAll("th")].map((th) => th.className === "n"), [false, true, false, true, false, true, true, true], "money in number columns");

  events.emit("state", { bench: { running: false, result: { spentUsd: 0, engines: undefined } } });
  assert.equal(status(), "Gastado en la medición: US$ 0,0000.");
  assert.equal(p.$("bench-result").querySelectorAll("tbody tr").length, 0);
  events.emit("state", { bench: null });
});
