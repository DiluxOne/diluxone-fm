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
  let dirty = false;

  function note(text) {
    $("beach-saved").textContent = text;
  }

  // The controls from the saved settings, unless the admin is editing them.
  function load() {
    if (dirty || !app.state.settings || !app.state.settings.beach) return;
    const b = app.state.settings.beach;
    $("beach-estelita").value = String(b.estelitaEverySec / 60);
    $("beach-density").value = String(b.lifeDensity);
    $("beach-people").value = String(b.peopleMax);
    $("beach-friends").checked = b.friends;
    $("beach-pause").value = String(b.friendPauseMin);
    $("beach-pause").disabled = !b.friends;
  }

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

  async function save() {
    const res = await api.settings({ beach: read() });
    if (res && res.settings) {
      dirty = false;
      load();
      note(`Guardado a las ${ui.clockTime(Date.now())}.`);
      ui.toast("Estelita y la playa guardadas");
    }
  }

  function init(appRef) {
    app = appRef;
    const density = $("beach-density");
    for (const [value, label] of DENSITY) density.append(Object.assign(document.createElement("option"), { value: String(value), textContent: label }));
    for (const id of ["beach-estelita", "beach-density", "beach-people", "beach-friends", "beach-pause"]) {
      $(id).addEventListener(id === "beach-friends" || id === "beach-density" ? "change" : "input", () => {
        dirty = true;
        $("beach-pause").disabled = !$("beach-friends").checked;
        note("Hay cambios sin guardar.");
      });
    }
    $("beach-save").addEventListener("click", save);
    app.on("settings", load);
    load();
  }

  window.FMBeachSettings = { init, load, read, DENSITY };
})();
