// The render-load probe (#428): what share of real time the music's graph takes to render at an Audio quality, on
// this machine, now. The kiosk's page (scene/main.js) loads scene/load-probe.html in a hidden frame of its own, so
// this Tone and its contexts are not the page's: the live music never changes context for it. The page asks once,
// by postMessage from its own origin, with what plays ({ sheet, bpm, quality, seconds }); the frame renders those
// seconds offline through the radio's graph (scene/render-cost.js) on the wall clock, the load of the machine
// included, and answers { load } (the render's time over the audio's, two decimals, at most LOAD_MAX) or
// { error: true }. The instruments play their synth stand-ins: a sample's playback costs less than its synth.
(function (root) {
  const FM = (root.FM = root.FM || {});

  const SECONDS = 6;
  const SECONDS_MAX = 10;
  const LOAD_MAX = 10;
  // The ticks (the engine's JavaScript) run on the live page's main thread: they yield after this long (#428).
  const SLICE_MS = 4;

  async function measure(Tone, request, now) {
    if (!request || typeof request !== "object" || !request.sheet || typeof request.sheet !== "object") return { error: true };
    const seconds = Math.min(SECONDS_MAX, Math.max(1, Number(request.seconds) || SECONDS));
    try {
      const result = await FM.renderCost.measure(Tone, request.sheet, { bpm: Number(request.bpm) || 100, quality: FM.musicTiming.quality(request.quality), seconds, now, sliceMs: SLICE_MS });
      if (!Number.isFinite(result.ratio)) return { error: true };
      return { load: Math.round(Math.min(LOAD_MAX, Math.max(0, result.ratio)) * 100) / 100 };
    } catch {
      return { error: true };
    }
  }

  const mod = { SECONDS, LOAD_MAX, SLICE_MS, measure };
  FM.loadProbe = mod;
  if (typeof module === "object" && module.exports) module.exports = mod;

  // In its frame: one request from the parent page, one answer.
  const win = typeof window === "object" ? window : null;
  if (!win || !win.parent || win.parent === win || !root.Tone) return;
  // Tone opened a realtime context as it loaded: closed at once, so the probe adds no audio thread of its own.
  root.Tone.setContext(new root.Tone.OfflineContext(1, 0.1, 24000), true);
  let asked = false;
  win.addEventListener("message", async (e) => {
    if (asked || e.source !== win.parent || e.origin !== location.origin || !e.data || e.data.type !== "load_probe") return;
    asked = true;
    const result = await measure(root.Tone, e.data, () => performance.now());
    win.parent.postMessage({ type: "load_probe_result", ...result }, location.origin);
  });
  win.parent.postMessage({ type: "load_probe_ready" }, location.origin);
})(typeof self !== "undefined" ? self : this);
