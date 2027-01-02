// Wires the scene together: state, autopilot, WebSocket, music, overlay and the drawing loop.
(function (root) {
  const FM = root.FM;
  const { beach, clock, autopilot, catalog } = FM;
  const params = new URLSearchParams(location.search);
  // Dev mode: only when the controller's hello says "development" (FM_MODE), or ?panel=1 with no controller.
  // On air the controller says "production" and it is always false.
  let devMode = FM.dev.enabled({ search: location.search });

  const FPS = 30;
  const PALETTE_FADE_MS = 12000;
  // Standalone tracks (no controller): the scene writes its own sheets with FM.sheet.generate.
  const TRACK_MINUTES = 5;

  const state = {
    // The Piloto automático table the controller sent (#529); null runs today's schedule (autopilot.js DEFAULT_TABLE).
    autopilotTable: null,
    target: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto", genre: "bossa", vibe: "chill", bpm: 84 },
    waves: 0.5,
    bpm: 84,
    connected: false,
    mode: "normal",
    autopilotEnabled: true,
    lastAutopilot: "",
    track: { number: 0, title: "" },
    trackEndsAt: 0,
    controllerTracks: false, // the controller's composer is sending the sheets
    roundSeen: false, // before the first round the controller composes for the autopilot's hour, so the scene plays it
    scheduleMusic: null, // the controller's music for the hour (#561), while connected; null: the scene's own schedule
    history: [], // summaries of the last sheets, so a new one does not repeat them
    controllerSheet: null, // the controller's last sheet that played ({ sheet, number }), for an engine restart
    // Dev center only: a state or music chosen "a mano" holds until "auto"; null means rounds and autopilot decide.
    manual: { estelita: null, music: null },
    external: { scene: null, music: null }, // the latest from rounds or the autopilot, to go back to
    clock: { hour: null, speed: 1 },
  };

  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");
  const stage = document.getElementById("stage");
  const overlay = FM.overlay.create(document);
  // The barks are recorded takes from scene/samples/ (scene/sfx.js), loaded in the background.
  const sfx = FM.sfx.create({ baseUrl: "samples/" });
  // The storm's thunder, a couple of seconds after each flash (scene/sky-weather.js).
  FM.weather.onThunder((e) => sfx.thunder(e.strength));
  // A greeting to the whole audience shows on the strip ("Estelita saluda a Rogelio, Ana, Leo y 34 más").
  const life = FM.life.create({ sfx, announce: (text) => overlay.visit(text) });
  const estelita = FM.estelita.create({ sfx });
  const music = FM.music.create();
  // Never silence (see the watchdog below). A page reload, its last step, is stamped in sessionStorage: at most one
  // every 10 minutes, and the reloaded page tells the controller it came from one.
  const RELOAD_KEY = "fm.musicReload";
  function reloadStamp() {
    try {
      return root.sessionStorage ? root.sessionStorage.getItem(RELOAD_KEY) : null;
    } catch (err) {
      return null;
    }
  }
  const watchdog = FM.director.watchdog({
    canReload: (at) => FM.director.reloadAllowed(reloadStamp(), at),
    // One rebuild every REBUILD_EVERY_MS at most, the page's own and the controller's together (#428).
    canRebuild: (at) => lastRebuildAt === null || at - lastRebuildAt >= FM.director.REBUILD_EVERY_MS,
  });
  let recovery = null; // the last step the watchdog took: { stage, at }, for the controller
  const reloadedAt = Number(reloadStamp());
  if (reloadStamp() !== null && Number.isFinite(reloadedAt) && Date.now() - reloadedAt < FM.director.RELOAD_EVERY_MS) recovery = { stage: "reload", at: reloadedAt };

  function fit() {
    const s = Math.min(innerWidth / beach.W, innerHeight / beach.H);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  addEventListener("resize", fit);
  fit();

  // ---- applying changes --------------------------------------------------------------------------------

  // A change from a round or the autopilot: remembered, and bent to whatever the dev center holds "a mano".
  function applyExternal(change) {
    if (change.scene) state.external.scene = change.scene;
    if (change.music) state.external.music = change.music;
    const held = { ...change };
    if (held.scene && state.manual.estelita) held.scene = { ...held.scene, estelita: state.manual.estelita };
    if (held.music && state.manual.music) held.music = state.manual.music;
    apply(held);
  }

  // What the scene is doing right now, mirrored read-only on #stage's data attributes: the E2E suite asserts on
  // them, and anyone inspecting the page can see them. Nothing reads them back.
  function mirror(extra) {
    const d = stage.dataset;
    const t = state.target;
    Object.assign(d, {
      connected: String(state.connected), mode: state.mode, dev: String(devMode), estelita: t.estelita, timeOfDay: t.time_of_day,
      waves: String(t.waves), genre: t.genre, vibe: t.vibe, bpm: String(t.bpm), track: String(state.track.number),
    }, extra || {});
  }

  // Development only (the controller's hello says so): what the scene is doing right now, read-only, for the E2E
  // contract suite and anyone poking at the dev center. Production never defines it.
  let lastPeriod = null; // the period of the day as of the last frame
  function debugState() {
    const e = estelita.info();
    const ground = (x, y) => (FM.space && FM.space.toGround ? FM.space.toGround(x, y) : {});
    return {
      target: { ...state.target },
      mode: state.mode,
      estelita: { asleep: e.asleep, greeted: e.greeted, still: e.still, speed: e.speed, x: e.x, y: e.y, ...ground(e.x, e.y), focus: e.focus, ...(e.whim && { whim: e.whim }) },
      // Who walks past (#554): where they are on screen and on the ground (m), and where their body faces.
      walkers: (life.entities || []).filter((w) => w.kind === "person" && !w.visit && !w.friendSession).map((w) => ({ id: w.id, style: w.style, dir: w.dir, heading: w.heading, x: w.x, y: w.y, ...ground(w.x, w.y) })),
      friend: FM.life.friend,
      families: FM.life.families,
      visiting: FM.life.visiting,
      density: FM.life.density,
      turn: FM.life.turn, // whose turn it is on the beach, and whether a visit pauses it (#656): a kind, no names
      sheltering: life.sheltering, // under the umbrella from the rain (#634's E2E)
      clock: { ...state.clock },
      // The people fishing on the pier (#576): how many, and what each is doing (no look, no position).
      pier: FM.pier && FM.pier.fishermen ? { period: lastPeriod, count: FM.pier.fishermen.count(), fishing: FM.pier.fishermen.fishing(), states: FM.pier.fishermen.states().map((s) => ({ state: s.state, act: s.act, leaving: s.leaving })) } : null,
      track: { ...state.track },
      library: state.library ? { ...state.library } : null, // the library track on air (#561), its id alone
    };
  }
  function exposeDebug() {
    if (devMode) {
      FM.debug = { state: debugState };
      // The music E2E's probe (#462, e2e/music.spec.ts): the music bus's level from the meter it already feeds (the
      // one music_state and the watchdogs read, no new node on the graph), silence's threshold, the instruments the
      // report carries and the genre that should be playing. Read-only; production never defines it.
      FM.devProbe = {
        level: () => music.level(),
        silentDb: FM.director.SILENT_DB,
        instruments: () => instrumentsNow(),
        genre: () => ({ genre: state.target.genre, style: state.target.style || null, vibe: state.target.vibe }),
        // Every paw and foot on the sand as the last frame has them (#703, e2e/standing-turns.spec.ts): [{ id, X, Z,
        // down }], in meters on the ground. Ids, no names.
        feet: () => [...estelita.feet(), ...life.feet()],
      };
    } else {
      delete FM.debug;
      delete FM.devProbe;
    }
  }

  function apply(change) {
    if (change.scene) {
      state.target.waves = change.scene.waves;
      state.target.estelita = change.scene.estelita;
      state.target.time_of_day = change.scene.time_of_day;
    }
    if (change.music) {
      const before = { genre: state.target.genre, style: state.target.style, vibe: state.target.vibe };
      state.target.genre = change.music.genre;
      state.target.style = change.music.style; // none: the genre's first (a bare cumbia is clásica)
      state.target.vibe = change.music.vibe;
      state.target.bpm = change.music.bpm;
      music.set(change.music);
      // A new genre or vibe plays at once: our sheet from the next bar (a bridge while the composer writes), the
      // composer's when it arrives and still fits. Never a wait in silence.
      if (FM.director.needsBridge(before, change.music)) {
        if (state.controllerTracks) playSheet(localSheet(), undefined, "bridge");
        else nextLocalTrack();
      }
      overlay.playing(change.music);
    }
    panel.sync();
    mirror();
  }

  function setTrack(number, title) {
    state.track = { number, title };
    state.trackEndsAt = Date.now() + TRACK_MINUTES * 60 * 1000;
    overlay.track(number, title);
    mirror();
  }

  function localSheet() {
    const t = state.target;
    return FM.sheet.generate({ genre: t.genre, ...(t.style && { style: t.style }), vibe: t.vibe, bpm: t.bpm, minutes: TRACK_MINUTES, seed: (Date.now() % 1e6) + state.track.number, history: state.history });
  }

  // `number`: a controller's track; the dev center hears when it really starts (on the bar it crossfades in).
  // `number`: a controller's track; `bridge`: ours, while the composer writes. The dev center hears when it
  // really starts (on the bar it crossfades in).
  function playSheet(sheet, number, bridge) {
    state.library = null;
    const started = startLine(sheet, number, bridge);
    // A new track reports its instruments as it starts and once its first bars have played (#462), not only on the
    // 5 s timer.
    music.playSheet(sheet, () => {
      if (started) started();
      reportTrackStart();
    });
    overlay.playing(sheet); // the strip's "Suena: …" line (#443) names what plays, never what is only planned
    // A new track comes in from silence over the next bar and two more: the watchdog waits for it.
    holdForFadeIn();
    state.history = [...state.history, FM.sheet.summary(sheet)].slice(-4);
  }

  // ---- the library (#485): recorded tracks, asked of the controller by id ------------------------------------
  // Only the ids the controller sent are ever requested, from the controller's own HTTP server (the socket's host,
  // over HTTPS when the socket is secure and plain HTTP when it is not), never a path or a URL from a message.
  const libraryIds = new Set();
  function libraryUrl(id) {
    if (!libraryIds.has(id)) return null;
    // Without ?ws= the socket is the default one on 127.0.0.1:8081 (the connect call below).
    const socket = params.get("ws") ? /^(wss?):\/\/([^/?#\s]+)/i.exec(params.get("ws")) : [null, "ws", "127.0.0.1:8081"];
    if (!socket) return null;
    return `${socket[1].toLowerCase() === "wss" ? "https" : "http"}://${socket[2]}/library/${encodeURIComponent(id)}`;
  }
  function playLibraryTrack(m) {
    libraryIds.add(m.id);
    const url = libraryUrl(m.id);
    if (!url) return;
    const t = state.target;
    state.library = { id: m.id, number: m.number };
    state.controllerSheet = null; // a rebuild replays the library track; the generator covers a failure
    const line = { title: m.title, genre: t.genre, vibe: t.vibe };
    music.playLibrary(
      { id: m.id, title: m.title, gainDb: m.gainDb, crossfadeSeconds: m.crossfadeSeconds, url },
      () => FM.activity.emit({ kind: "track_started", track: m.number, ...line }),
      (why) => {
        // The controller sends the next one; one that could not play gives way to the generator meanwhile.
        link.report({ type: "track_ended", id: m.id, number: m.number });
        if (why === "error" && state.library && state.library.id === m.id) playSheet(localSheet());
      },
    );
    overlay.playing({ genre: t.genre, style: t.style, vibe: t.vibe }, m.name);
    watchdog.hold(Date.now(), (m.crossfadeSeconds + 3) * 1000);
  }

  function holdForFadeIn() {
    const ms = 3 * (240 / state.target.bpm) * 1000;
    watchdog.hold(Date.now(), ms);
  }

  // What started the track, for the dev center's feed.
  function startLine(sheet, number, bridge) {
    const line = { title: sheet.title, genre: sheet.genre, vibe: sheet.vibe };
    if (number !== undefined) return () => FM.activity.emit({ kind: "track_started", track: number, ...line });
    if (bridge) return () => FM.activity.emit({ kind: "track_bridge", ...line });
    return undefined;
  }

  function nextLocalTrack() {
    const sheet = localSheet();
    setTrack(state.track.number + 1, sheet.title);
    playSheet(sheet);
  }

  function autopilotActive() {
    // "autopilot" is Claude failing (with the siesta note); "off" is Claude switched off on purpose.
    // Before the first round the controller composes for the autopilot's hour too: the scene plays the same.
    return state.autopilotEnabled && (!state.connected || state.mode === "autopilot" || state.mode === "off" || !state.roundSeen);
  }

  // The hour's proposal: waves and Estelita from the local schedule, and the music the controller decided for the
  // hour while connected (#561: the genre the library plays), else the scene's own schedule.
  function scheduleProposal() {
    const proposal = autopilot.proposal(clock.argentinaHour(), autopilot.currentBlock(clock.now(), state.estelitaEverySec), undefined, undefined, state.autopilotTable);
    if (state.connected && state.scheduleMusic) proposal.music = { ...state.scheduleMusic };
    return proposal;
  }

  function runAutopilot() {
    if (!autopilotActive()) return;
    const proposal = scheduleProposal();
    const key = JSON.stringify(proposal);
    if (key === state.lastAutopilot) return;
    state.lastAutopilot = key;
    applyExternal(proposal);
  }

  function onMessage(m) {
    if (m.type === "round") {
      state.roundSeen = true;
      applyExternal(m);
      overlay.round(m.screen);
      mirror({ round: String(m.round) });
    } else if (m.type === "schedule") {
      state.scheduleMusic = m.music;
      runAutopilot();
    } else if (m.type === "greetings") {
      overlay.greetings(m.items);
      // A greeting to Estelita (#514) has her react: the controller marks only the bubbles new in this message.
      if (m.items.some((g) => g.toEstelita)) estelita.greeted();
    } else if (m.type === "track") {
      setTrack(m.number, m.title);
    } else if (m.type === "library_track") {
      state.controllerTracks = true;
      playLibraryTrack(m);
    } else if (m.type === "track_sheet") {
      // The controller composes for the music it decided (a round, the autopilot's hour, or the dev center's
      // "a mano", which it owns), the same the scene plays. A sheet never changes the genre: one that does not
      // fit what plays is dropped, and the dev center hears why.
      state.controllerTracks = true;
      const t = state.target;
      if (FM.director.onSheet(m.sheet, t) === "play") {
        state.controllerSheet = { sheet: m.sheet, number: m.number };
        playSheet(m.sheet, m.number);
      } else FM.activity.emit({ kind: "track_skipped", track: m.number, title: m.sheet.title, genre: m.sheet.genre, vibe: m.sheet.vibe, playing: { genre: t.genre, vibe: t.vibe } });
    } else if (m.type === "hello") {
      // The controller's mode decides dev mode; production turns it off even with ?panel=1.
      devMode = FM.dev.enabled({ search: location.search, controllerMode: m.mode });
      if (!devMode) panel.close();
      exposeDebug();
      mirrorSettled(Date.now());
      syncMute();
      syncCursor();
      reportControl();
    } else if (m.type === "messages") {
      overlay.messages(m.items, Date.now(), { panel: m.panel, order: m.order, size: m.size });
    } else if (m.type === "beach") {
      // "Estelita y la playa" (#530): the beach's life, and how often Estelita changes activity on autopilot.
      state.estelitaEverySec = m.estelitaEverySec;
      FM.life.setBeach({ density: m.lifeDensity, peopleMax: m.peopleMax, friends: m.friends, friendPauseMin: m.friendPauseMin });
    } else if (m.type === "status") {
      state.mode = m.mode;
      state.lastAutopilot = "";
      overlay.nap(m.mode === "autopilot");
    } else if (m.type === "weather") {
      overlay.weather(m);
      FM.skyWeather.set(m);
      mirror({ weather: m.description, weatherForced: String(Boolean(m.forced)) });
      mirrorSettled(Date.now());
    } else if (m.type === "interaction") {
      FM.life.interaction(m);
      mirror({ visit: `${m.kind}:${m.name}` });
    } else if (m.type === "vote") {
      overlay.vote(m);
    } else if (m.type === "block") {
      overlay.block(m.endsAt);
    } else if (m.type === "estelita") {
      // A state her line started (#619): her state alone, so the scene's autopilot and the music on air go on.
      const t = state.target;
      applyExternal({ scene: { ...(state.external.scene || { waves: t.waves, time_of_day: t.time_of_day }), estelita: m.state } });
    } else if (m.type === "estelita_outing") {
      // The chat took her out in the rain (#618): a state of the catalog only, anything else is ignored.
      if (FM.life.outing) FM.life.outing(m.state);
    } else if (m.type === "banner") {
      overlay.banner(m); // the holiday banner (#690): its days come and go by the clock, with no other message
    } else if (m.type === "chat_replied") {
      overlay.reply();
    } else if (m.type === "music_rebuild") {
      onRebuildRequest();
    } else if (m.type === "audio") {
      onAudioQuality(m.quality);
    } else if (m.type === "liveliness") {
      estelita.setLiveliness(m.level); // her next whim comes at the new pace (#556)
    } else if (m.type === "mix") {
      // The volumes an admin set (#529): each ramps over a second, never a jump.
      if (typeof music.setVolume === "function") music.setVolume(m.musicDb);
      if (typeof sfx.setVolume === "function") sfx.setVolume(m.effectsDb);
    } else if (m.type === "autopilot") {
      // A table that is not one keeps the last good one (or today's): a bad message never stops the music.
      if (autopilot.validTable(m.table)) {
        state.autopilotTable = m.table;
        runAutopilot();
      }
    } else if (m.type === "next_pass") {
      mirror({ nextPass: String(m.seconds) });
    } else if (m.type === "dev") {
      onDev(m);
    }
    panel.sync();
    mirror();
  }

  function onConnection(connected) {
    state.connected = connected;
    state.lastAutopilot = "";
    state.roundSeen = false;
    state.scheduleMusic = null;
    if (!connected) state.controllerTracks = false;
    if (!connected) overlay.nap(false);
    panel.sync();
    mirror();
  }

  // ---- dev center ---------------------------------------------------------------------------------------

  // "a mano" holds until "auto"; then the latest round or autopilot state comes back.
  function pinState(wanted) {
    const t = state.target;
    state.manual.estelita = wanted === "auto" ? null : wanted;
    const back = state.external.scene ? state.external.scene.estelita : t.estelita;
    apply({ scene: { waves: t.waves, estelita: state.manual.estelita || back, time_of_day: t.time_of_day } });
    FM.activity.emit({ kind: "estelita_state", state: state.manual.estelita, manual: Boolean(state.manual.estelita) });
  }

  // Commands from the dev center (already validated by FM.dev.validate, and only accepted in dev mode).
  function onDev(m) {
    const t = state.target;
    const scene = (s) => ({ waves: t.waves, estelita: t.estelita, time_of_day: t.time_of_day, ...s });
    const tune = (s) => ({ genre: t.genre, ...(t.style && (!s.genre || s.genre === t.genre) && { style: t.style }), vibe: t.vibe, bpm: t.bpm, ...s });
    if (m.command === "estelita_act") FM.estelita.act(m.action);
    else if (m.command === "estelita_whim") {
      // A moment of her own, now (#556); in the rain she stays under the umbrella, and the feed says why.
      const done = FM.estelita.whim(m.whim);
      if (!done || !done.ok) FM.activity.emit({ kind: "estelita_whim_skipped", whim: m.whim, reason: done && done.reason });
    }
    else if (m.command === "estelita_state") pinState(m.state);
    else if (m.command === "life") FM.life.trigger(m.kind);
    else if (m.command === "friend_routine") {
      // From a pinned state that is not playing, the game moves the pin to "playing_with_friend".
      const plan = FM.dev.plan(m.routine, state.manual.estelita || t.estelita, Boolean(state.manual.estelita));
      if (plan.mode === "adapt") pinState(plan.state);
      FM.life.trigger("friend_routine", { routine: m.routine });
    }
    else if (m.command === "life_density") FM.life.setDensity(m.value);
    else if (m.command === "life_clear") FM.life.clear();
    else if (m.command === "scene") {
      const s = {};
      if (m.waves !== undefined) s.waves = m.waves;
      if (m.time_of_day !== undefined) s.time_of_day = m.time_of_day;
      apply({ scene: scene(s) });
      if (m.time_of_day !== undefined) {
        paletteNow(Date.now());
        mirrorSettled(Date.now());
      }
    } else if (m.command === "clock") {
      const before = JSON.stringify(daylightNow());
      clock.setFake(m.hour === null && m.speed === 1 ? null : { hour: m.hour, speed: m.speed });
      state.clock = { hour: m.hour, speed: m.speed };
      state.lastAutopilot = "";
      overlay.tick(Date.now());
      runAutopilot();
      // The fade starts now, not at the next frame painted: an offscreen page may paint none for a while; when the
      // clock's jump moves "auto"'s light, it fades from what was drawn to the new hour's. A speed-only change, or a
      // clock under a fixed time of day, leaves the light (and the settled fade) as it was.
      if (JSON.stringify(daylightNow()) !== before) palette.restart(Date.now());
      paletteNow(Date.now());
      mirrorSettled(Date.now());
      FM.activity.emit({ kind: "clock", hour: m.hour, speed: m.speed });
    } else if (m.command === "music") {
      if (m.auto) {
        state.manual.music = null;
        if (state.external.music) apply({ music: state.external.music });
      } else {
        const s = {};
        for (const key of ["genre", "style", "vibe", "bpm"]) if (m[key] !== undefined) s[key] = m[key];
        // The style held stays with its genre only (#461): another genre without one plays its own first.
        const held = { ...tune(s) };
        if (FM.genres.styleOf(held.genre, held.style) === null) delete held.style;
        state.manual.music = held;
        apply({ music: state.manual.music });
      }
      FM.activity.emit({ kind: "music", ...(state.manual.music || {}), manual: Boolean(state.manual.music) });
    } else if (m.command === "next_track") nextLocalTrack();
    else if (m.command === "reset") freshStream();
    else if (m.command === "mute") setMuted(m.muted);
    reportControl();
  }

  // Dev center only: who is in control of Estelita, the music and the clock, and what happens on the beach,
  // sent back to the controller so the page can show it.
  let sendToController = () => {};
  function reportControl() {
    if (!devMode) return;
    const t = state.target;
    sendToController({
      type: "scene_state",
      // Her pose right now, so the dev center can say "está durmiendo: la despierto y …" before you click.
      estelita: { manual: Boolean(state.manual.estelita), state: t.estelita, pose: estelita.info().asleep ? "asleep" : estelita.info().still, ...(FM.life && FM.life.sheltering && { sheltering: true }) },
      music: { manual: Boolean(state.manual.music), genre: t.genre, ...playingStyle(), vibe: t.vibe, bpm: t.bpm },
      clock: { forced: state.clock.hour !== null || state.clock.speed !== 1, hour: state.clock.hour, speed: state.clock.speed },
      mode: state.mode,
    });
  }
  // Sent in dev mode only (scene/activity.js `report`).
  FM.activity.on((e) => sendToController(FM.activity.report(e)));
  // The beach log (#332), in every mode: template lines only, rate-limited, sent from a timer off the frame loop.
  let reportBeach = () => {};
  const beachLog = FM.activity.createBeachLog({ send: (line) => reportBeach({ type: "beach_log", kind: line.kind, text: line.text }) });
  FM.activity.on((e) => beachLog.push(e));

  // A new stream from the dev center: real clock, empty beach, no greetings or round line, and the
  // autopilot's choice for this hour. The controller sends the fresh status, track and countdown after it.
  function freshStream() {
    clock.setFake(null);
    FM.life.clear();
    FM.life.setDensity(null); // back to the saved density (#530)
    overlay.greetings([]);
    overlay.screen("");
    overlay.nap(false);
    state.mode = "normal";
    state.autopilotEnabled = true;
    state.lastAutopilot = "";
    state.manual = { estelita: null, music: null };
    state.roundSeen = false;
    state.clock = { hour: null, speed: 1 };
    applyExternal(scheduleProposal());
    state.track = { number: 0, title: "" };
    nextLocalTrack();
    overlay.tick(Date.now());
    mirror({ round: "", visit: "" });
  }

  // ---- the watchdog: never silence ------------------------------------------------------------------------

  // While the music is not heard (the audio running and not muted) the watchdog climbs its ladder
  // (scene/director.js): at 2 s the generator starts a track for what should be playing; 10 s later the music is
  // rebuilt on a new audio context with the controller's sheet if it still fits (else ours); 30 s after that the
  // page reloads. When the context falls behind (its clock lags or stops, #428), the rebuild is the first step.
  // The dev center hears each step, and the controller hears it in the music report.
  let lag = { behind: false, ratio: null }; // the context against the page's clock (scene/music-timing.js)
  setInterval(() => {
    const muted = Boolean(root.Tone && root.Tone.getDestination().mute);
    const db = music.level();
    const running = music.running();
    lag = typeof music.behind === "function" ? music.behind() : lag;
    const stage = watchdog.check({ at: Date.now(), db, running, muted, behind: lag.behind });
    if (!stage) return;
    const t = state.target;
    // Every connected scene runs its own watchdog: the line says which one went quiet and where it is embedded.
    FM.activity.emit({ kind: "watchdog", stage, genre: t.genre, vibe: t.vibe, scene: FM.activity.source, db: FM.activity.roundDb(db), running });
    recovery = { stage, at: Date.now() };
    if (stage === "rebuild") rebuildMusic();
    else if (stage === "reload") reloadPage();
    else playSheet(localSheet());
    reportMusic();
  }, 250);

  // The sheet a rebuild plays: the controller's last one if it still fits what plays, else ours.
  function recoverySheet() {
    const fits = state.controllerSheet && FM.director.onSheet(state.controllerSheet.sheet, state.target) === "play";
    return fits ? { sheet: state.controllerSheet.sheet, number: state.controllerSheet.number } : { sheet: localSheet(), number: undefined };
  }

  let lastRebuildAt = null; // the last rebuild, the page's own or the controller's
  function rebuildMusic() {
    const { sheet, number } = recoverySheet();
    lastRebuildAt = Date.now();
    Promise.resolve(music.rebuild(sheet, startLine(sheet, number))).catch(() => {});
    holdForFadeIn();
  }

  // The controller's music watchdog asks the kiosk alone (controller/music-health.ts, #428): the air is silent, or
  // the context behind, while this page says it plays. At most one every 2 minutes, whoever asks.
  function onRebuildRequest() {
    if (FM.activity.source.embed !== "standalone") return;
    if (lastRebuildAt !== null && Date.now() - lastRebuildAt < FM.director.REBUILD_EVERY_MS) return;
    const t = state.target;
    FM.activity.emit({ kind: "watchdog", stage: "rebuild", genre: t.genre, vibe: t.vibe, scene: FM.activity.source, db: FM.activity.roundDb(music.level()), running: music.running() });
    recovery = { stage: "rebuild", at: Date.now() };
    rebuildMusic();
    reportMusic();
  }

  // The Audio quality setting (#428, the controller's `audio`, at hello and on each change): the music is rebuilt on
  // a new audio context with it when it changes what plays, and the render load is measured again for it.
  function onAudioQuality(quality) {
    if (typeof music.setQuality !== "function") return;
    const before = JSON.stringify(music.quality());
    // Only a built room is rebuilt: before it, the new quality waits for the build and the cap stays free.
    const rebuilds = typeof music.built !== "function" || music.built();
    Promise.resolve(music.setQuality(quality)).catch(() => {});
    if (JSON.stringify(music.quality()) === before) return;
    if (rebuilds) lastRebuildAt = Date.now();
    renderLoad = null;
    scheduleProbe(PROBE_AFTER_CHANGE_MS);
    reportMusic();
  }

  // The render load (#428): the share of real time the music's graph takes to render at this page's Audio quality,
  // on this machine (scene/load-probe.js, a short offline render of what plays in a hidden frame of its own, so the
  // live music never changes context for it). The kiosk alone measures it: PROBE_FIRST_MS after it loads,
  // PROBE_AFTER_CHANGE_MS after a new quality and every PROBE_EVERY_MS; music_state carries it as `load`, and
  // Administración shows it next to the setting.
  const PROBE_FIRST_MS = 30_000;
  const PROBE_AFTER_CHANGE_MS = 15_000;
  const PROBE_EVERY_MS = 10 * 60_000;
  const PROBE_TIMEOUT_MS = 30_000;
  let renderLoad = null;
  let probing = false;
  let probeTimer = null;
  function scheduleProbe(ms) {
    clearTimeout(probeTimer);
    probeTimer = setTimeout(probeLoad, ms);
  }
  function probeLoad() {
    scheduleProbe(PROBE_EVERY_MS);
    if (probing || FM.activity.source.embed !== "standalone" || typeof music.quality !== "function" || typeof music.current !== "function") return;
    const sheet = music.current();
    if (!sheet || sheet.kind === "library") return; // a recorded track adds nothing to the graph's render load
    probing = true;
    const quality = music.quality();
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Medición de la carga del audio";
    frame.setAttribute("aria-hidden", "true");
    let timeout = null;
    const finish = (load) => {
      if (!probing) return;
      probing = false;
      clearTimeout(timeout);
      removeEventListener("message", onAnswer);
      frame.remove();
      // A load measured for a quality that is no longer the page's says nothing.
      if (Number.isFinite(load) && JSON.stringify(quality) === JSON.stringify(music.quality())) renderLoad = load;
    };
    const onAnswer = (e) => {
      if (e.source !== frame.contentWindow || e.origin !== location.origin || !e.data) return;
      if (e.data.type === "load_probe_ready") e.source.postMessage({ type: "load_probe", sheet, bpm: state.bpm, quality, seconds: 6 }, location.origin);
      else if (e.data.type === "load_probe_result") finish(e.data.load);
    };
    addEventListener("message", onAnswer);
    timeout = setTimeout(() => finish(), PROBE_TIMEOUT_MS);
    frame.src = "load-probe.html";
    document.body.append(frame);
  }
  scheduleProbe(PROBE_FIRST_MS);

  // The last step: a fresh page is in effect a fresh browser, and the stream never stops for it. The stamp goes
  // first, so the new page knows; the report has a moment to leave before the page goes.
  function reloadPage() {
    try {
      root.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch (err) {
      // No storage: the guard cannot hold, so no reload (the music is rebuilt again instead).
      recovery = { stage: "rebuild", at: Date.now() };
      rebuildMusic();
      return;
    }
    setTimeout(() => location.reload(), 300);
  }

  // Every 5 s, in every mode: the music's state for the controller's watchdog (controller/music-health.ts). Only
  // levels, states, times, the late-note count, the instruments that played lately (catalog ids, #462), the beach watchdog's count and resets (kind and band), and the music that
  // plays by its catalog values (genre, style, vibe, bpm; #461). `playing`: the meter alone, above
  // silence. The fade-in hold is only for the page's own watchdog: every rescue re-arms it, so reporting it would
  // hide a ladder that keeps failing from the controller.
  // The style that plays (#461): the one asked for, else the genre's first; none for a genre without styles.
  function playingStyle() {
    const style = FM.genres.playing(state.target.genre, state.target.style);
    return style ? { style } : {};
  }
  // Only catalog values, so the report always passes the controller's check (a bad one would drop the whole report).
  function namedMusic() {
    const t = state.target;
    const c = FM.catalog;
    if (!c.GENRES.includes(t.genre) || !c.VIBES.includes(t.vibe)) return {};
    const bpm = Number.isFinite(t.bpm) && t.bpm >= c.BPM_MIN && t.bpm <= c.BPM_MAX ? { bpm: t.bpm } : {};
    return { genre: t.genre, ...playingStyle(), vibe: t.vibe, ...bpm };
  }
  // What the current sheet played lately, as catalog ids (scene/music-report.js, #462): none for a library track.
  function instrumentsNow() {
    const current = typeof music.current === "function" ? music.current() : null;
    if (!FM.musicReport || typeof music.activeVoices !== "function" || (current && current.kind === "library")) return [];
    return FM.musicReport.instrumentsReport(music.activeVoices());
  }
  let reportReady = false; // the socket's link exists (a track may start before it)
  // A new track reports at once, then every START_CHECK_MS for its first START_WATCH_MS whenever what it played changed,
  // so its instruments are named as soon as they sound (a slow genre's first notes can come a bar after it starts).
  const START_CHECK_MS = 750;
  const START_WATCH_MS = 6000;
  let startWatch = null;
  function reportTrackStart() {
    if (!reportReady) return;
    clearInterval(startWatch);
    reportMusic();
    let sent = JSON.stringify(instrumentsNow());
    let left = Math.floor(START_WATCH_MS / START_CHECK_MS);
    startWatch = setInterval(() => {
      const now = JSON.stringify(instrumentsNow());
      if (now !== sent) {
        sent = now;
        reportMusic();
      }
      if (--left <= 0) clearInterval(startWatch);
    }, START_CHECK_MS);
  }
  function reportMusic() {
    const db = music.level();
    // Who the beach's watchdog reset since the last report and where, at most 8: a kind and a band each (#391).
    const freed = typeof life.freed === "function" ? life.freed().slice(-8) : [];
    link.report({
      type: "music_state",
      scene: FM.activity.source,
      running: music.running(),
      transport: music.transportState(),
      db: FM.activity.roundDb(db),
      playing: db > FM.director.SILENT_DB,
      late: music.lateNotes(), // late notes in the last minute (scene/music-timing.js)
      behind: lag.behind, // the context does not keep up (#428)
      ...(lag.ratio !== null && { clockRatio: lag.ratio }),
      ...(renderLoad !== null && { load: renderLoad }), // the render load at this page's Audio quality
      ...(recovery && { recovery }),
      // How many the beach's watchdog freed since the page loaded (scene/life.js, #368): a count, for the logs.
      ...(life.stuck > 0 && { stuck: life.stuck }),
      ...(freed.length > 0 && { freed }),
      instruments: instrumentsNow(), // catalog ids only (#462)
      // The music that plays, catalog values only (#461): what the dev center chose by hand, or the rounds'.
      ...namedMusic(),
    });
  }
  setInterval(reportMusic, 5000);

  // ---- panel and demo ----------------------------------------------------------------------------------

  const panel = FM.panel.create(document, params.get("panel") === "1", {
    state,
    apply(change) {
      state.autopilotEnabled = false;
      apply(change);
    },
    setAutopilot(on) {
      state.autopilotEnabled = on;
      state.lastAutopilot = "";
      runAutopilot();
    },
    message: onMessage,
    nextTrack: nextLocalTrack,
  });

  if (params.get("demo") === "1") {
    onMessage({ type: "round", round: 32, scene: { waves: 0.75, estelita: "chasing_foam", time_of_day: "auto" }, music: { genre: "cumbia", vibe: "upbeat", bpm: 88 }, screen: "Ganaron las olas" });
    onMessage({ type: "greetings", items: [{ author: "@lean", text: "saludos desde Córdoba" }, { author: "@caro", text: "saludos desde Rosario" }] });
    state.autopilotEnabled = false;
  }

  // ---- audio -------------------------------------------------------------------------------------------

  // Dev mute toggle: in the panel, inside the control center's iframe, or while the browser blocks the audio.
  // On air (autoplay flag, no params) it never shows.
  const muteButton = document.getElementById("mute");
  function syncMute() {
    const muted = !music.running() || Boolean(root.Tone && root.Tone.getDestination().mute);
    muteButton.setAttribute("aria-pressed", String(muted));
    muteButton.setAttribute("aria-label", muted ? "Activar sonido" : "Silenciar");
    muteButton.hidden = !devMode && music.running();
  }
  muteButton.addEventListener("click", async () => {
    if (!music.running()) {
      await music.start();
      root.Tone.getDestination().mute = false;
    } else {
      root.Tone.getDestination().mute = !root.Tone.getDestination().mute;
    }
    syncMute();
  });
  async function setMuted(muted) {
    if (!music.running() && !muted) await music.start();
    if (root.Tone) root.Tone.getDestination().mute = muted;
    syncMute();
  }
  async function startAudio() {
    await music.start();
    syncMute();
  }
  startAudio();
  setTimeout(syncMute, 800);

  // On air the page draws no pointer (#369): <html class="on-air"> hides it from the first paint, and only dev
  // mode (?panel=1 with no controller, or a development hello) gives it back; a production hello hides it again.
  function syncCursor() {
    document.documentElement.classList.toggle("on-air", !devMode);
  }
  syncCursor();

  // ---- loop --------------------------------------------------------------------------------------------

  // "auto" follows the real daylight of Mar de Ajó: the windows around today's sunrise and sunset (from the
  // weather reading); the dev center can still force a fixed time of day.
  function periodNow() {
    const t = state.target.time_of_day;
    return t === "auto" ? FM.weatherModel.periodAt(clock.argentinaHour(), FM.skyWeather.sun()) : t;
  }

  const palette = FM.frameMath.paletteFader({ PALETTES: beach.PALETTES, mixPalette: beach.mixPalette, fadeMs: PALETTE_FADE_MS });
  // "auto" draws the light of the real sun every frame (#558, FM.weatherModel.daylightAt): it moves minute by minute
  // from the hour and today's sunrise and sunset. With no daylight (a fixed time of day from the dev center, or a
  // weather model without daylightAt, as in tests/helpers/main-sandbox.js) the period draws its own palette.
  function daylightNow() {
    return state.target.time_of_day === "auto" ? FM.weatherModel.daylightAt?.(clock.argentinaHour(), FM.skyWeather.sun()) : undefined;
  }
  function paletteNow(now, period = periodNow()) {
    const daylight = daylightNow();
    return palette(daylight ? "auto" : period, now, daylight);
  }
  // Development only (#558): whether the sun drawn last is up (over 0.01 and its top above the horizon), for the E2E.
  let sunShown = false;

  // Development only (#454): whether the hour's palette fade and the weather's easing are done, on #stage, so the E2E
  // suite waits on the scene instead of a fixed time. Written only when a value changes; production carries neither.
  function mirrorSettled(now) {
    const d = stage.dataset;
    if (!devMode) {
      delete d.paletteSettled;
      delete d.weatherSettled;
      delete d.sunShown;
      return;
    }
    const paletteSettled = String(palette.settled(now));
    const weatherSettled = String(FM.skyWeather.settled());
    if (d.sunShown !== String(sunShown)) d.sunShown = String(sunShown);
    if (d.paletteSettled !== paletteSettled) d.paletteSettled = paletteSettled;
    if (d.weatherSettled !== weatherSettled) d.weatherSettled = weatherSettled;
  }

  // Screen boxes the overlay must not cover: Estelita, and anyone standing right next to her.
  const guards = () => FM.frameMath.guards(estelita.position, life.obstacles(), FM.space.ppm);

  let last = performance.now();
  let lastSea = 0;
  let lastOverlay = 0;
  // The frame budget (scene/music-timing.js, #370): after a frame that cost too much, the next ones skip what the
  // eye does not miss (the people's shadows, the rain's particles, every other sea update), so the drawing leaves
  // the main thread to the music's scheduling. Estelita, the beach, the people and the overlay always draw.
  const budget = FM.musicTiming ? FM.musicTiming.frameBudget() : null;
  let seaTurn = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (t - last < 1000 / FPS - 2) return;
    const started = performance.now();
    const lean = Boolean(budget && budget.lean());
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    const now = Date.now();

    // Ease toward the targets over a few seconds; never jump.
    const k = 1 - Math.exp(-dt / 1.6);
    state.waves += (state.target.waves - state.waves) * k;
    state.bpm += (state.target.bpm - state.bpm) * k;

    FM.skyWeather.update(dt, t);
    const period = periodNow();
    lastPeriod = period;
    const P = FM.skyWeather.adjust(paletteNow(now, period));
    sunShown = Array.isArray(P.sun) && P.sun[2] > 0.01 && P.sun[1] - FM.frameMath.SUN_R < beach.HORIZON;
    const env = { estelita: state.target.estelita, waves: state.waves, bpm: state.bpm, light: P.light, period, hour: clock.argentinaHour(), life, palette: P };
    estelita.update(dt, t, env);
    life.update(dt, t, env, estelita.info());
    beach.draw(ctx, P, t, state.waves, { umbrella: false });
    FM.skyWeather.drawBack(ctx, t, P);
    if (!lean) life.draw(ctx, t, env, "shadows");
    estelita.drawShadow(ctx);
    life.draw(ctx, t, env, "back", estelita.position[1]);
    estelita.draw(ctx, t, env);
    life.draw(ctx, t, env, "front", estelita.position[1]);
    FM.skyWeather.drawFront(ctx, t, P, { lean });

    if (t - lastOverlay > 200) {
      lastOverlay = t;
      overlay.update(now, guards(), FM.frameMath.skyDiscs(P));
      mirrorSettled(now);
    }
    overlay.moveBanner(dt); // the holiday banner's text (#690), every frame so it moves evenly

    if (t - lastSea > 100) {
      lastSea = t;
      if (!lean || seaTurn++ % 2 === 0) music.sea(beach.breaker(t, state.waves), state.waves);
    }
    if (budget) budget.frame(performance.now() - started);
  }

  setInterval(() => {
    const now = Date.now();
    overlay.tick(now);
    if (!state.controllerTracks && now > state.trackEndsAt) nextLocalTrack();
    runAutopilot();
  }, 1000);

  nextLocalTrack();
  overlay.tick(Date.now());
  runAutopilot();
  const link = FM.wsClient.connect(params.get("ws") || "ws://127.0.0.1:8081", onMessage, onConnection, { dev: () => devMode });
  sendToController = (message) => devMode && link.send(message);
  reportBeach = (message) => link.report(message);
  reportReady = true;
  setInterval(reportControl, 2000); // rounds, the autopilot and her own pose change things meanwhile (dev only)
  requestAnimationFrame(frame);
})(typeof self !== "undefined" ? self : this);
