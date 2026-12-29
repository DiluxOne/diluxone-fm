// Administración > Al aire, "YouTube" and "Transmisión", and Monitor, "Reconexión y vigilancia" (#597): the channel a
// broadcast must belong to, the privacy of a recreated broadcast, the quota per day and the recovery's times; what
// fm-stream sends (720p30 unless 1080p30 is picked and confirmed, the bitrates, the keyframe interval, the key in use);
// and the music watchdogs' timings. Saved with the rest of the settings (validated and audited by the server) through
// the one save model (#527). The keys show as present or missing, never their values. Text goes in with textContent.
(function () {
  const ui = window.FMUI;
  const api = window.FMAPI;
  const { $ } = ui;
  let app = null;

  const section = (name, keys) => {
    const all = app && app.state.settings && app.state.settings[name];
    return all ? Object.fromEntries(keys.map((k) => [k, all[k]])) : null;
  };
  const defaults = (name, keys) => {
    const all = app && app.state.settingsDefaults && app.state.settingsDefaults[name];
    return all ? Object.fromEntries(keys.map((k) => [k, all[k]])) : null;
  };
  const post = (name) => async (v) => {
    const res = await api.settings({ [name]: v });
    return Boolean(res && res.settings);
  };

  const YT_KEYS = ["channelId", "privacy", "quotaPerDay", "recoverAfterMin", "recoverCheckMin", "recoverIdleMaxMin", "recreateMinIntervalMin"];
  const TX_KEYS = ["resolution", "confirm1080", "videoKbps", "audioKbps", "keyframeSeconds", "streamKey"];
  const WD_KEYS = ["rebuildGraceSec", "ladderEveryMin", "recoveredMin"];

  // What the state says besides the settings: the quota in use and whether each key is loaded on this station.
  function draw() {
    const st = (app && app.state) || {};
    const perDay = st.youtube && st.youtube.quota && st.youtube.quota.perDay;
    const saved = st.settings && st.settings.youtube && st.settings.youtube.quotaPerDay;
    $("yt-quota-effective").textContent = Number(perDay || saved || 10000).toLocaleString("es-AR");
    const keys = st.streamKeys;
    for (const [id, present] of [["tx-key-live", keys && keys.live], ["tx-key-test", keys && keys.test]]) {
      const node = $(id);
      node.className = `cred ${present ? "ok" : present === false ? "missing" : ""}`;
      node.textContent = present ? "cargada" : present === false ? "falta" : "–";
    }
  }
  // 1080p needs its confirmation: the box shows only while 1080p is chosen.
  const syncConfirm = () => {
    const box = $("tx-confirm1080");
    const label = box.closest("label");
    if (label) label.hidden = $("tx-resolution").value !== "1080p30";
  };

  function load() {
    window.FMSettingsForm.refresh("youtube-live");
    window.FMSettingsForm.refresh("transmission");
    window.FMSettingsForm.refresh("watchdog");
    draw();
  }

  function init(appRef) {
    app = appRef;
    window.FMSettingsForm.register({
      id: "youtube-live", root: $("yt-live-settings"), save: $("yt-live-save"), status: $("yt-live-saved"), factory: $("yt-live-defaults"),
      fields: [
        { key: "channelId", node: $("yt-channel"), trim: true, label: (v) => (v ? v : "cualquiera") },
        { key: "privacy", node: $("yt-privacy") },
        { key: "quotaPerDay", node: $("yt-quota"), type: "number", label: (v) => (v === null ? "la del servidor" : String(v)) },
        { key: "recoverAfterMin", node: $("yt-recover-after") },
        { key: "recoverCheckMin", node: $("yt-recover-check") },
        { key: "recoverIdleMaxMin", node: $("yt-recover-idle") },
        { key: "recreateMinIntervalMin", node: $("yt-recreate-every") },
      ],
      saved: () => section("youtube", YT_KEYS),
      defaults: () => defaults("youtube", YT_KEYS),
      post: post("youtube"),
      done: "YouTube guardado",
    });
    window.FMSettingsForm.register({
      id: "transmission", root: $("transmission-settings"), save: $("tx-save"), status: $("tx-saved"), factory: $("tx-defaults"),
      fields: [
        { key: "resolution", node: $("tx-resolution") },
        { key: "confirm1080", node: $("tx-confirm1080") },
        { key: "videoKbps", node: $("tx-video") },
        { key: "audioKbps", node: $("tx-audio"), type: "number" },
        { key: "keyframeSeconds", node: $("tx-keyframe") },
        { key: "streamKey", node: $("tx-key") },
      ],
      onFill: syncConfirm,
      saved: () => section("transmission", TX_KEYS),
      defaults: () => defaults("transmission", TX_KEYS),
      post: post("transmission"),
      done: "Transmisión guardada: se reinicia en unos segundos",
    });
    window.FMSettingsForm.register({
      id: "watchdog", root: $("watchdog-settings"), save: $("wd-save"), status: $("wd-saved"), factory: $("wd-defaults"),
      fields: [
        { key: "rebuildGraceSec", node: $("wd-grace") },
        { key: "ladderEveryMin", node: $("wd-ladder") },
        { key: "recoveredMin", node: $("wd-recovered") },
      ],
      saved: () => section("watchdog", WD_KEYS),
      defaults: () => defaults("watchdog", WD_KEYS),
      post: post("watchdog"),
      done: "Reconexión y vigilancia guardadas",
    });
    $("tx-resolution").addEventListener("change", syncConfirm);
    app.on("settings", load);
    app.on("state", draw);
    syncConfirm();
    load();
  }

  window.FMOnAirSettings = { init, load };
})();
