// The rules that keep the radio from ever going quiet, shared by the scene (scene/main.js) and the tests:
// - a new genre or vibe plays at once: a procedural bridge in the new music from the next bar, and the
//   composer's sheet crossfades in when it arrives (if it is still for what plays; a stale one is dropped);
// - a watchdog: if nothing is audible for 2 s while the audio runs and is not muted, the generator starts a
//   track for the current music.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./sheet.js") : root.FM.sheet);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).director = mod;
})(typeof self !== "undefined" ? self : this, function (sheets) {
  const SILENT_DB = -70; // the music bus under this is silence (the sea plays apart)
  const WATCHDOG_SECONDS = 2;

  // A change of music needs a bridge when the genre, its style or the vibe changed (bpm alone moves inside the track).
  function needsBridge(previous, next) {
    return !previous || previous.genre !== next.genre || (previous.style || null) !== (next.style || null) || previous.vibe !== next.vibe;
  }

  // A sheet from the controller: play it if it is for what plays now, drop it otherwise.
  function onSheet(sheet, playing) {
    return sheets.fits(sheet, playing) ? "play" : "skip";
  }

  // Fed the music bus level every so often; says when it has been silent too long. A track that just started
  // fades in from silence, so the watchdog holds while it comes in (else each rescue would trigger the next).
  function watchdog() {
    let since = null;
    let heldUntil = 0;
    return {
      hold(at, ms) {
        heldUntil = Math.max(heldUntil, at + ms);
        since = null;
      },
      check({ at, db, running, muted }) {
        if (!running || muted || db > SILENT_DB || at < heldUntil) {
          since = null;
          return false;
        }
        if (since === null) since = at;
        if (at - since < WATCHDOG_SECONDS * 1000) return false;
        since = null; // one rescue, then it waits another 2 s
        return true;
      },
    };
  }

  return { needsBridge, onSheet, watchdog, SILENT_DB, WATCHDOG_SECONDS };
});
