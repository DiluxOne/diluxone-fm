// Administración > Al aire, "Estelita y la playa" (#530): how often Estelita changes activity, how many people and dogs
// come by (the beach's life density), the most people at once, and whether friends come to play on their own with the
// least minutes between them. Saved with the rest of the settings (validated and audited by the server) and sent live
// to the scene. The ranges are the server's (controller/settings.ts BEACH_RANGES); a value out of them is refused there
// with its reason. Text from the server goes in with textContent / .value, never innerHTML.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $ } = ui;
  // The density in Laboratorio's steps, with plain words.
  const DENSITY = [
    [0, "Nadie"],
    [0.25, "Casi nadie"],
    [0.5, "Poca"],
    [0.75, "Algo menos de lo normal"],
    [1, "Normal"],
    [1.25, "Algo más de lo normal"],
    [1.5, "Bastante"],
    [1.75, "Mucha"],
    [2, "Muchísima"],
  ];

  let app = null;
  const minutes = (sec) => `${sec / 60} ${sec === 60 ? "minuto" : "minutos"}`;

  // No pause to set while friends do not come on their own.
  const syncPause = () => {
    $("beach-pause").disabled = !$("beach-friends").checked;
  };

  // What the controls hold, in the settings' units: the minutes of Estelita's step become whole seconds.
  function read() {
    return {
      estelitaEverySec: Math.round(Number($("beach-estelita").value) * 60),
      lifeDensity: Number($("beach-density").value),
      peopleMax: Number($("beach-people").value),
      friends: $("beach-friends").checked,
      friendPauseMin: Number($("beach-pause").value),
    };
  }

  // The server's settings came: the card shows them unless it has changes of its own (the save model's, #527).
  const load = () => window.FMSettingsForm.refresh("beach");

  function init(appRef) {
    app = appRef;
    const density = $("beach-density");
    for (const [value, label] of DENSITY) density.append(Object.assign(document.createElement("option"), { value: String(value), textContent: label }));
    $("beach-friends").addEventListener("change", syncPause);
    // Administración's one save model (#527): one "Guardar" enabled only while the card differs from what is saved,
    // "de fábrica: …" next to each value that differs, and "Valores de fábrica" filling the defaults without saving.
    window.FMSettingsForm.register({
      id: "beach", root: $("beach-settings"), save: $("beach-save"), status: $("beach-saved"), factory: $("beach-defaults"),
      fields: [
        { key: "lifeDensity", node: density, type: "number" },
        { key: "peopleMax", node: $("beach-people") },
        { key: "friends", node: $("beach-friends") },
        { key: "friendPauseMin", node: $("beach-pause") },
      ],
      // Estelita's step is shown in minutes and saved in seconds.
      read: () => ({ estelitaEverySec: read().estelitaEverySec }),
      fill: (v) => {
        if ("estelitaEverySec" in v) $("beach-estelita").value = String(v.estelitaEverySec / 60);
      },
      hints: [{ key: "estelitaEverySec", anchor: $("beach-estelita"), label: minutes }],
      onFill: syncPause,
      saved: () => (app.state.settings && app.state.settings.beach ? { ...app.state.settings.beach } : null),
      defaults: () => (app.state.settingsDefaults && app.state.settingsDefaults.beach ? { ...app.state.settingsDefaults.beach } : null),
      post: async (v) => {
        const res = await api.settings({ beach: v });
        return Boolean(res && res.settings);
      },
      done: "Estelita y la playa guardadas",
    });
    app.on("settings", load);
  }

  window.FMBeachSettings = { init, load, read, DENSITY };
})();
