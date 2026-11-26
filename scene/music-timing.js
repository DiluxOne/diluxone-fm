// The music's timing (#370): the options Tone's context is made with, so the notes are scheduled far enough ahead
// that a busy main thread (the scene's drawing, a garbage collection) does not make them late. Pure, no DOM, no
// clock: loaded before music.js in the page and required as it is in Node.
(function (root) {
  const FM = (root.FM = root.FM || {});

  // "playback" asks the browser for a larger output buffer (steady over snappy); the lookAhead is how far ahead
  // Tone schedules each note, so the main thread may be busy for up to that long without a note being late. Tone
  // sets the lookAhead after it builds the context, so music.js sets it again on the context.
  const CONTEXT_OPTIONS = Object.freeze({ latencyHint: "playback", lookAhead: 0.3 });

  const mod = { CONTEXT_OPTIONS };
  FM.musicTiming = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;
})(typeof self !== "undefined" ? self : this);
