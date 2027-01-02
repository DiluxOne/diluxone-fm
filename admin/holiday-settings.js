// Administración > Al aire, "Cartel de fiesta" (#692): the holiday banner at the top right of the screen, on or off, its
// texts one per line, its color and its first and last day, saved with the rest of the settings through the one save
// model (#527) and sent live to the scene. What a banner may hold is the server's to say (controller/holiday-banner.ts):
// its refusal shows as it comes. The line under the buttons says what the saved banner does now, never the draft, by the
// day in Argentina, as the scene decides it (scene/holiday-banner.js `shown`; tests/simulator-holiday-banner.test.js
// holds the two together). Text goes in with textContent / .value, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $ } = ui;
  const LINE_MS = 60_000; // how often the line is worked out again: a day begins or ends with no message from the server

  let app = null;
  const section = (all) => (all && all.holidayBanner ? { ...all.holidayBanner } : null);
  const day = (ymd) => ui.dayLabel(ymd).replace(",", ""); // "vie 1 ene"
  const dayOrNone = (ymd) => (ymd ? day(ymd) : "sin fecha");

  // What a saved banner does on `today` (YYYY-MM-DD in Argentina). One on always has its two days: the server asks.
  function nowText({ enabled, from, to }, today) {
    if (!enabled) return "Ahora: apagado, no sale en pantalla.";
    if (today < from) return `Ahora: todavía no sale. Empieza el ${day(from)}.`;
    if (today <= to) return `Ahora: sale en pantalla, hasta el ${day(to)} inclusive.`;
    return `Ahora: ya no sale. Terminó el ${day(to)}.`;
  }
  function drawNow() {
    const saved = section(app.state.settings);
    const text = saved ? nowText(saved, ui.today()) : "";
    if ($("holiday-now").textContent !== text) $("holiday-now").textContent = text;
  }

  // The server's settings came: the card shows them unless it has changes of its own, and the line follows them always.
  function load() {
    window.FMSettingsForm.refresh("holiday");
    drawNow();
  }

  function init(appRef) {
    app = appRef;
    window.FMSettingsForm.register({
      id: "holiday", root: $("holiday-settings"), save: $("holiday-save"), status: $("holiday-saved"), factory: $("holiday-defaults"),
      fields: [
        { key: "enabled", node: $("holiday-enabled") },
        { key: "texts", node: $("holiday-texts"), type: "list" },
        { key: "color", node: $("holiday-color") },
        { key: "from", node: $("holiday-from"), label: dayOrNone },
        { key: "to", node: $("holiday-to"), label: dayOrNone },
      ],
      saved: () => section(app.state.settings),
      defaults: () => section(app.state.settingsDefaults),
      post: async (v) => {
        const res = await api.settings({ holidayBanner: v });
        return Boolean(res && res.settings);
      },
      done: "Cartel de fiesta guardado",
    });
    app.on("settings", load);
    drawNow();
    setInterval(drawNow, LINE_MS);
  }

  window.FMHolidaySettings = { init, load };
})();
