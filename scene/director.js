// The rules that keep the radio from ever going quiet, shared by the scene (scene/main.js) and the tests:
// - a new genre or vibe plays at once: a procedural bridge in the new music from the next bar, and the
//   composer's sheet crossfades in when it arrives (if it is still for what plays; a stale one is dropped);
// - a watchdog that climbs a ladder while nothing is audible (the audio running and not muted): at 2 s the
//   generator replays a track for the current music; 10 s later, still silent, the music is rebuilt on a new audio
//   context (#428: the old engine restart reused the context that had gone silent); 30 s after that the page
//   reloads, at most once every 10 minutes (#347). When the context is behind (scene/music-timing.js behindMeter:
//   its clock lags or stops, the audio thread cannot keep up), the rebuild is the first step, and the reload comes
//   only if it is still behind 30 s later.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./sheet.js") : root.FM.sheet);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).director = mod;
})(typeof self !== "undefined" ? self : this, function (sheets) {
  const SILENT_DB = -70; // the music bus under this is silence (the sea plays apart)
  const REPLAY_SECONDS = 2;
  const WATCHDOG_SECONDS = REPLAY_SECONDS;
  const RESTART_SECONDS = 10; // after a replay, still silent: the rebuild
  const RELOAD_SECONDS = 30; // after a restart, still silent
  const RELOAD_EVERY_MS = 10 * 60 * 1000; // a broken page never reloads in a loop
  const REBUILD_EVERY_MS = 2 * 60 * 1000; // rebuilds, the page's and the controller's, at most one every 2 minutes (#428)
  const CLEAR_SECONDS = 30; // after a rebuild, heard and in time this long: the ladder starts over

  // The last reload's stamp (ms) and now: may the page reload again?
  function reloadAllowed(last, now) {
    const stamp = Number(last);
    return last === null || last === undefined || !Number.isFinite(stamp) || now - stamp >= RELOAD_EVERY_MS;
  }

  // A change of music needs a bridge when the genre, its style or the vibe changed (bpm alone moves inside the track).
  function needsBridge(previous, next) {
    return !previous || previous.genre !== next.genre || (previous.style || null) !== (next.style || null) || previous.vibe !== next.vibe;
  }

  // A sheet from the controller: play it if it is for what plays now, drop it otherwise.
  function onSheet(sheet, playing) {
    return sheets.fits(sheet, playing) ? "play" : "skip";
  }

  // Fed the music bus level and whether the context is behind every so often; says which step of the ladder to take
  // ("replay", "rebuild", "reload"), or false. A track that just started fades in from silence, so the first step
  // holds while it comes in (else each rescue would trigger the next); once the ladder has started, only sound
  // coming back (and the clock caught up) stops it, and after a rebuild only for CLEAR_SECONDS on end: a `behind`
  // that flaps climbs on to the reload instead of rebuilding again at once. `canReload(at)`: whether the page may
  // reload now (else the music is rebuilt again). `canRebuild(at)`: whether it may rebuild now (scene/main.js: at
  // most one every REBUILD_EVERY_MS, the page's own and the controller's together); a rebuild it refuses waits.
  function watchdog(options) {
    const canReload = (options && options.canReload) || (() => true);
    const canRebuild = (options && options.canRebuild) || (() => true);
    let since = null;
    let heldUntil = 0;
    let level = 0; // 0 nothing done, 1 replayed, 2 rebuilt, 3 reloading
    let levelAt = 0;
    let clearSince = null; // after a rebuild: since when the music is heard and in time
    function rebuild(at) {
      if (!canRebuild(at)) return false;
      level = 2;
      levelAt = at;
      return "rebuild";
    }
    // The step after a rebuild that did not help: the reload, if the page may (else another rebuild, if it may).
    function afterRebuild(at) {
      if (at - levelAt < RELOAD_SECONDS * 1000) return false;
      if (!canReload(at)) return rebuild(at);
      levelAt = at;
      level = 3;
      return "reload";
    }
    return {
      hold(at, ms) {
        heldUntil = Math.max(heldUntil, at + ms);
        since = null;
      },
      check({ at, db, running, muted, behind }) {
        if (behind && running && !muted) {
          since = null;
          clearSince = null;
          if (level < 2) return rebuild(at);
          return level === 2 ? afterRebuild(at) : false;
        }
        if (!running || muted || db > SILENT_DB) {
          since = null;
          if (level >= 2 && running && !muted) {
            clearSince ??= at;
            if (at - clearSince < CLEAR_SECONDS * 1000) return false;
          }
          clearSince = null;
          level = 0;
          return false;
        }
        clearSince = null;
        if (level === 0) {
          if (at < heldUntil) {
            since = null;
            return false;
          }
          if (since === null) since = at;
          if (at - since < REPLAY_SECONDS * 1000) return false;
          since = null;
          level = 1;
          levelAt = at;
          return "replay";
        }
        if (level === 1 && at - levelAt >= RESTART_SECONDS * 1000) return rebuild(at);
        if (level === 2) return afterRebuild(at);
        return false;
      },
    };
  }

  return { needsBridge, onSheet, watchdog, reloadAllowed, SILENT_DB, WATCHDOG_SECONDS, REPLAY_SECONDS, RESTART_SECONDS, RELOAD_SECONDS, RELOAD_EVERY_MS, REBUILD_EVERY_MS, CLEAR_SECONDS };
});
