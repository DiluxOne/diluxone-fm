// Dev commands from the dev center (npm run simulate), sent through the controller WebSocket as
// { type: "dev", command, ... }. The scene accepts them only in dev mode: when the controller's hello says
// "development" (FM_MODE), or with ?panel=1 while no controller has spoken. On air the controller says
// "production", enabled() is false and they are dropped; scene/messages.js never knows the "dev" type.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).dev = mod;
})(typeof self !== "undefined" ? self : this, function (catalog) {
  // Kept in step with FM.estelita.ACTIONS and FM.life.TRIGGERS by tests/dev.test.js.
  const ESTELITA_ACTIONS = ["bark", "look_at_camera", "head_tilt", "shake", "sniff", "sit", "lie_down", "zoomies", "wander"];
  const LIFE_KINDS = ["seagulls", "shorebirds", "dog", "person", "person_greets", "jogger", "leash", "mate", "chair", "fisherman", "friend"];
  const SPEED_MAX = 360;
  // Kept in step with FM.friends.ROUTINES by tests/dev.test.js (the ones the dev center can start).
  const FRIEND_ROUTINES = ["chase", "wrestle", "tug", "ball", "bows", "foam", "rest"];

  // The controller's hello decides (FM_MODE, controller/mode.ts): production always wins. Without a controller,
  // only ?panel=1 turns dev mode on, for opening the scene by itself on the laptop.
  function enabled({ search, controllerMode }) {
    if (controllerMode === "production") return false;
    if (controllerMode === "development") return true;
    return new URLSearchParams(search || "").get("panel") === "1";
  }

  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const inRange = (v, min, max) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  const has = (m, key) => Object.hasOwn(m, key);

  const commands = {
    estelita_act: (m) => (ESTELITA_ACTIONS.includes(m.action) ? { action: m.action } : null),
    // A state holds "a mano" until "auto" gives control back to the rounds and the autopilot.
    estelita_state: (m) => (catalog.ESTELITA.includes(m.state) || m.state === "auto" ? { state: m.state } : null),
    life: (m) => (LIFE_KINDS.includes(m.kind) ? { kind: m.kind } : null),
    friend_routine: (m) => (FRIEND_ROUTINES.includes(m.routine) ? { routine: m.routine } : null),
    life_density: (m) => (inRange(m.value, 0, 2) ? { value: m.value } : null),
    life_clear: () => ({}),
    scene(m) {
      const out = {};
      if (has(m, "waves")) {
        if (!inRange(m.waves, 0, 1)) return null;
        out.waves = m.waves;
      }
      if (has(m, "time_of_day")) {
        if (!catalog.TIMES_OF_DAY.includes(m.time_of_day)) return null;
        out.time_of_day = m.time_of_day;
      }
      return Object.keys(out).length ? out : null;
    },
    clock(m) {
      if (m.hour !== null && !(inRange(m.hour, 0, 24) && m.hour < 24)) return null;
      if (!inRange(m.speed, 1, SPEED_MAX)) return null;
      return { hour: m.hour, speed: m.speed };
    },
    music(m) {
      if (m.auto === true) return { auto: true }; // back to the rounds and the autopilot
      const out = {};
      if (has(m, "genre")) {
        if (!catalog.GENRES.includes(m.genre)) return null;
        out.genre = m.genre;
      }
      if (has(m, "vibe")) {
        if (!catalog.VIBES.includes(m.vibe)) return null;
        out.vibe = m.vibe;
      }
      if (has(m, "bpm")) {
        if (!Number.isInteger(m.bpm) || !inRange(m.bpm, catalog.BPM_MIN, catalog.BPM_MAX)) return null;
        out.bpm = m.bpm;
      }
      return Object.keys(out).length ? out : null;
    },
    next_track: () => ({}),
    reset: () => ({}),
    mute: (m) => (typeof m.muted === "boolean" ? { muted: m.muted } : null),
  };

  function validate(m) {
    if (!isObject(m) || m.type !== "dev" || !Object.hasOwn(commands, m.command)) return null;
    const fields = commands[m.command](m);
    return fields ? { type: "dev", command: m.command, ...fields } : null;
  }

  return { enabled, validate, ESTELITA_ACTIONS, LIFE_KINDS, FRIEND_ROUTINES, SPEED_MAX };
});
