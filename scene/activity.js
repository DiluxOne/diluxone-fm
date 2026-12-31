// What is happening on the beach, as events with a plain Spanish line each. The dev center shows them in its
// "Actividad" feed so every button gives visible feedback; those reports go out in dev mode only (scene/main.js).
// The beach log (#332) goes out in every mode: only the beach's own kinds, told from fixed templates (`beachLine`,
// never a name or a viewer's words), rate-limited off the frame loop (`createBeachLog`), for the public site.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = isNode ? factory(require("./catalog.js"), require("./group-log.js")) : factory(root.FM.catalog, root.FM.groupLog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).activity = mod;
})(typeof self !== "undefined" ? self : this, function (catalog, grouping) {
  const BREEDS = {
    lab: "labrador", chocolate: "labrador chocolate", golden: "golden", shepherd: "ovejero", street: "callejero",
    white: "blanco de cola enrulada", terrier: "terrier", dachshund: "salchicha",
  };
  const STYLES = { walk: "caminando", jog: "corriendo", leash: "con su perro", mate: "con el mate", chair: "con reposera" };
  const STATES = { sitting: "sentada", watching_sea: "mirando el mar", trotting: "paseando", chasing_foam: "persiguiendo la espuma", sleeping: "durmiendo", playing_with_friend: "jugando con un amigo" };
  const ACTIONS = {
    bark: "va a ladrar", look_at_camera: "mira a cámara", head_tilt: "inclina la cabeza", shake: "se sacude", sniff: "olfatea la arena",
    sit: "se sienta", lie_down: "se acuesta", zoomies: "corre como loca", wander: "sale a pasear",
  };
  // Her moments on her own (#556): one fixed line each, the same as `line` in scene/whims.js (a test keeps them equal).
  const WHIMS = {
    dig: "Estelita cava un pozo en la arena", roll: "Estelita se revuelca en la arena", stretch: "Estelita se estira y bosteza",
    scratch: "Estelita se rasca una oreja", stick: "Estelita encontró un palito y juega con él", gulls: "Estelita corre a las gaviotas",
    joy_run: "Estelita corre de alegría", look_far: "Estelita se queda mirando a lo lejos",
  };
  // What she does after getting up for an action.
  const THEN = {
    bark: "ladra", look_at_camera: "mira a cámara", head_tilt: "inclina la cabeza", shake: "se sacude", sniff: "olfatea",
    sit: "se sienta", lie_down: "se acuesta", zoomies: "corre como loca", wander: "sale a pasear",
  };
  // A beach group's moments (scene/families.js, #577), each one fixed line; the rest of their day says nothing.
  const FAMILY = {
    arrive: "Llega una familia a la playa",
    sea: "Se meten al mar",
    ball: "Juegan a la pelota en la orilla",
    greet: "Una familia saluda a Estelita y se va",
  };
  const VISIT_WHAT = { greet: "saludarla", play: "jugar con ella", treat: "darle un premio", pet: "acariciarla" };
  const GENRES = catalog.GENRE_LABELS;
  const VIBES = catalog.VIBE_LABELS;

  // Where a scene is embedded, from its ?embed parameter (only a label for diagnosis: the mode comes from the
  // controller's hello), and how the feed says it.
  const PLACES = { monitor: "en el Monitor", preview: "en la vista previa de Inicio", lab: "en el Laboratorio", standalone: "en una escena suelta" };
  function embedFrom(search) {
    const found = /[?&]embed=([^&#]*)/.exec(search || "");
    return found && Object.hasOwn(PLACES, found[1]) ? found[1] : "standalone";
  }
  // A short random id, picked once when the page loads, so a reconnect keeps it.
  const newId = (random = Math.random) => Math.floor(random() * 0x10000).toString(16).padStart(4, "0");
  const source = { id: newId(), embed: embedFrom(typeof location !== "undefined" ? location.search : "") };
  // The music level the watchdog measured, to 0.1 dB; silence below any number (−∞) is null.
  const roundDb = (db) => (Number.isFinite(db) ? Math.round(db * 10) / 10 : null);

  // Who arrives from the left walks right (→); from the right, left (←).
  const way = (dir, text) => (dir === -1 ? `← ${text}` : `${text} →`);

  function describe(e) {
    switch (e && e.kind) {
      case "dog":
        return way(e.dir, `Pasa un perro ${e.leashed ? "con correa" : "suelto"} (${BREEDS[e.breed] || "perro"})`);
      case "person":
        return way(e.dir, e.greets ? "Viene alguien a saludar a Estelita" : `Pasa alguien ${STYLES[e.style] || "caminando"}`);
      case "birds":
        return e.species === "gulls" ? "Aterrizan gaviotas" : "Llegan chorlitos a la orilla";
      case "greet":
        return e.phase === "petting" ? "Una persona acaricia a Estelita" : "Una persona espera para saludar a Estelita";
      case "fisherman":
        return "Llega un pescador al muelle";
      case "catch":
        return "Hay pique en el muelle";
      case "family":
        return Object.hasOwn(FAMILY, e.phase) ? FAMILY[e.phase] : "";
      case "bark":
        return e.asleep ? "Estelita está dormida: no ladra" : "Estelita ladró";
      case "estelita_action":
        return `Estelita ${ACTIONS[e.action] || e.action}`;
      case "estelita_whim":
        return Object.hasOwn(WHIMS, e.whim) ? WHIMS[e.whim] : "";
      case "estelita_whim_skipped":
        return e.reason === "rain" ? "Llueve: Estelita se queda bajo la sombrilla (ahí solo se estira o se rasca)" : "Estelita no puede hacer eso ahora";
      case "wake":
        return e.asleep
          ? `Estelita estaba durmiendo: se despierta y ${THEN[e.action] || e.action}`
          : `Estelita se levanta y ${THEN[e.action] || e.action}`;
      case "estelita_state":
        return e.manual ? `Estelita: a mano · ${STATES[e.state] || e.state}` : "Estelita: automático";
      case "music":
        return e.manual ? `Música: a mano · ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe]} · ${e.bpm} BPM` : "Música: automática";
      case "track_started":
        return `Empezó el tema ${e.track} «${e.title}» (${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe})`;
      case "track_bridge":
        return `Puente: suena ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe} mientras se compone el tema nuevo`;
      case "watchdog": {
        const where = e.scene ? ` ${PLACES[e.scene.embed] || PLACES.standalone} (escena ${e.scene.id})` : "";
        if (e.stage === "restart") return `Sigue sin música${where}: se reinicia el motor de música con ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe}`;
        if (e.stage === "rebuild") return `Sin sonido o con el audio atrasado${where}: se rehace la música en un audio nuevo con ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe}`;
        if (e.stage === "reload") return `Sigue sin música${where} después de rehacer el audio: se recarga la página`;
        return `Sin música por 2 s${where}: arranca el generador con ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe}`;
      }
      case "track_skipped":
        return `Tema ${e.track} «${e.title}» descartado: es ${GENRES[e.genre] || e.genre} ${VIBES[e.vibe] || e.vibe} y suena ${GENRES[e.playing.genre] || e.playing.genre} ${VIBES[e.playing.vibe] || e.playing.vibe}`;
      case "clock":
        return e.hour === null ? "Reloj: hora real" : `Reloj: forzado a las ${Math.floor(e.hour)}:${e.hour % 1 ? "30" : "00"}${e.speed > 1 ? ` (×${e.speed})` : ""}`;
      case "visit": {
        // A group or the whole audience: a few steps of their own.
        if (e.visit === "greet_group") {
          const group = { queued: `${e.name} están en la fila para saludarla juntos`, arriving: `${e.name} entran juntos a saludarla`, with: "Estelita va de uno a otro", bye: `${e.name} se despiden de Estelita` };
          return group[e.phase] || "";
        }
        if (e.visit === "crowd_greet") {
          const crowd = { queued: "Toda la tribuna quiere saludarla", arriving: "Estelita corre a saludar a la tribuna", greet: e.name };
          return crowd[e.phase] || "";
        }
        // A viewer's visit (greet, play, treat, pet), step by step; quiet steps say nothing.
        const what = VISIT_WHAT[e.visit] || "visitar a Estelita";
        const steps = {
          queued: `${e.name} está en la fila para ${what}`,
          arriving: `${e.name} entra a la playa para ${what}`,
          waiting: `${e.name} espera a Estelita`,
          with: `${e.name} está con Estelita`,
          throw: `${e.name} le tira la pelota`,
          fetched: `Estelita le trae la pelota a ${e.name}`,
          treat_given: `${e.name} le da el premio a Estelita`,
          bye: `${e.name} se despide de Estelita`,
        };
        return steps[e.phase] || "";
      }
      case "friend": {
        // A dog friend's play session: arrival, each routine, going home; the small moments say nothing.
        const who = e.name || "un amigo";
        const routines = {
          chase: "se persiguen", bows: "se hacen reverencias de juego", wrestle: "juegan a la lucha", tug: "tiran de un palito",
          foam: "corren la espuma juntos", ball: "corren la pelota los dos", rest: "descansan juntos",
        };
        const steps = {
          arriving: `Llega ${e.name || "alguien"} con ${e.name ? "su dueño" : "su perro"} a jugar con Estelita`,
          unleashed: `${who} queda suelto: ¡a jugar!`,
          routine: routines[e.routine] ? `Estelita y ${who} ${routines[e.routine]}` : "",
          leaving: `${who} se vuelve a casa`,
        };
        return steps[e.phase] || "";
      }
      case "stuck": {
        // The beach's watchdog freed someone who stood a minute while walking or playing (#368): a kind of body,
        // never a name.
        const who = { person: "una persona que no podía pasar", dog: "un perro que no podía pasar", friend: "el perro amigo: descansan un rato", estelita: "Estelita: sigue desde un lugar libre" };
        return `Se destrabó ${who[e.who] || who.person}`;
      }
      case "clear":
        return "Se despejó la playa";
      default:
        return "";
    }
  }

  // What the scene sends the controller for a line (controller/scene-report.ts): `track` says which track it is
  // about; a watchdog line says which scene went quiet, the level it measured and whether its audio ran.
  function report(e) {
    return {
      type: "activity",
      kind: e.kind,
      text: e.text.slice(0, 120),
      ...(e.track !== undefined && { track: e.track }),
      ...(e.scene && { scene: { id: e.scene.id, embed: e.scene.embed }, db: e.db, running: e.running }),
    };
  }

  // ---- the beach log (#332) --------------------------------------------------------------------------------
  // The kinds the public log tells; the rest (watchdog, manual control, clock, skipped tracks, bridges, friends,
  // the stuck watchdog) stay in the dev center.
  const BEACH_KINDS = ["person", "dog", "birds", "greet", "fisherman", "catch", "bark", "estelita_action", "estelita_whim", "wake", "track_started", "visit", "family"];
  // A viewer's visit (a greeting from the chat, a visit by name, a group, the whole audience) is told once, when it
  // arrives, with this one line built from the kind alone: never the viewer's name or words.
  const CHAT_VISIT_LINE = "Alguien del chat saludó a Estelita";

  // The public line for an event: built only from the template fields of its kind, so a name or a text on the
  // event can never reach it; "" when the kind is not the beach's or a field is not one the templates know.
  function beachLine(e) {
    const kind = e && e.kind;
    if (!BEACH_KINDS.includes(kind)) return "";
    if ((kind === "estelita_action" && !Object.hasOwn(ACTIONS, e.action)) || (kind === "wake" && !Object.hasOwn(THEN, e.action))) return "";
    if (kind === "visit") return e.phase === "arriving" ? CHAT_VISIT_LINE : "";
    if (kind === "estelita_whim") return Object.hasOwn(WHIMS, e.whim) ? WHIMS[e.whim] : "";
    if (kind === "family") return typeof e.phase === "string" && Object.hasOwn(FAMILY, e.phase) ? FAMILY[e.phase] : "";
    if (kind === "track_started") {
      // No title (a free text) and no number: the genre and the vibe from the catalog.
      if (!Object.hasOwn(GENRES, e.genre) || !Object.hasOwn(VIBES, e.vibe)) return "";
      return `Empezó un tema nuevo (${GENRES[e.genre]} ${VIBES[e.vibe]})`;
    }
    return describe({
      kind,
      dir: e.dir === -1 ? -1 : 1,
      leashed: Boolean(e.leashed),
      breed: Object.hasOwn(BREEDS, e.breed) ? e.breed : undefined,
      greets: Boolean(e.greets),
      style: Object.hasOwn(STYLES, e.style) ? e.style : undefined,
      species: e.species === "gulls" ? "gulls" : "plovers",
      phase: e.phase === "petting" ? "petting" : "waiting",
      asleep: Boolean(e.asleep),
      action: e.action,
    });
  }

  // Every line the beach log can say, by kind: what the controller and the public feed's schema accept.
  function beachLines() {
    const each = (kind, variants) => variants.map((v) => beachLine({ kind, ...v }));
    const dirs = [1, -1];
    const flags = [true, false];
    const lines = {
      dog: each("dog", dirs.flatMap((dir) => flags.flatMap((leashed) => [...Object.keys(BREEDS), undefined].map((breed) => ({ dir, leashed, breed }))))),
      person: each("person", dirs.flatMap((dir) => [{ dir, greets: true }, ...[...Object.keys(STYLES), undefined].map((style) => ({ dir, style }))])),
      birds: each("birds", [{ species: "gulls" }, { species: "plovers" }]),
      greet: each("greet", [{ phase: "petting" }, { phase: "waiting" }]),
      fisherman: each("fisherman", [{}]),
      catch: each("catch", [{}]),
      bark: each("bark", [{ asleep: true }, { asleep: false }]),
      estelita_action: each("estelita_action", Object.keys(ACTIONS).map((action) => ({ action }))),
      estelita_whim: each("estelita_whim", Object.keys(WHIMS).map((whim) => ({ whim }))),
      wake: each("wake", flags.flatMap((asleep) => Object.keys(THEN).map((action) => ({ action, asleep })))),
      visit: [CHAT_VISIT_LINE],
      family: Object.values(FAMILY),
      track_started: each("track_started", Object.keys(GENRES).flatMap((genre) => Object.keys(VIBES).map((vibe) => ({ genre, vibe })))),
    };
    // A burst's summary (scene/group-log.js) is a line of its kind too.
    return Object.fromEntries(Object.entries(lines).map(([kind, list]) => [kind, [...new Set([...list, grouping.SUMMARIES[kind]])]]));
  }
  const BEACH_LINES = beachLines();
  const isBeachLine = (kind, text) => typeof kind === "string" && Object.hasOwn(BEACH_LINES, kind) && BEACH_LINES[kind].includes(text);

  // The scene's side of the log: at most one line a second (so at most BEACH_LIMIT per BEACH_WINDOW_MS), paced from
  // a timer: the frame loop only queues. A line that finds BEACH_BACKLOG already waiting is held back, so a burst
  // never delays the log by more than a few seconds; BEACH_WINDOW_MS after the first held line, each kind held back
  // is told once: its summary ("Pasaron varias personas") for several, the line itself for one.
  // opts: send({kind, text}), now(), later(fn, ms).
  const BEACH_GAP_MS = 1000;
  const BEACH_WINDOW_MS = 10_000;
  const BEACH_LIMIT = 10;
  const BEACH_BACKLOG = 3;
  function createBeachLog(opts) {
    const now = opts.now || Date.now;
    const later = opts.later || ((fn, ms) => setTimeout(fn, ms));
    const queue = [];
    let timer = false;
    let lastSent = -Infinity;
    let held = null; // kind → {count, text}, while a burst's window is open
    function pump() {
      timer = false;
      const wait = lastSent + BEACH_GAP_MS - now();
      if (wait > 0) return arm(wait);
      const line = queue.shift();
      if (!line) return;
      lastSent = now();
      try {
        opts.send(line);
      } catch (err) {
        // A send that breaks never stops the scene.
      }
      if (queue.length) arm(BEACH_GAP_MS);
    }
    function arm(ms) {
      if (timer) return;
      timer = true;
      later(pump, ms);
    }
    function hold(line) {
      if (!held) {
        held = {};
        later(tell, BEACH_WINDOW_MS);
      }
      const h = held[line.kind] || (held[line.kind] = { count: 0, text: line.text });
      h.count++;
    }
    function tell() {
      const burst = held;
      held = null;
      for (const [kind, h] of Object.entries(burst)) queue.push({ kind, text: h.count > 1 ? grouping.SUMMARIES[kind] : h.text });
      arm(0);
    }
    return {
      push(e) {
        const text = beachLine(e);
        if (!text) return;
        const line = { kind: e.kind, text };
        if (queue.length >= BEACH_BACKLOG) return hold(line);
        queue.push(line);
        arm(0);
      },
    };
  }

  function createBus() {
    const listeners = [];
    return {
      on(fn) {
        listeners.push(fn);
      },
      emit(event) {
        const text = describe(event);
        if (!text) return; // steps with nothing to say (a visit picking up the ball, leaving)
        const full = { ...event, text, at: Date.now() };
        for (const fn of listeners) {
          try {
            fn(full);
          } catch (err) {
            // A listener that breaks never stops the scene.
          }
        }
      },
    };
  }

  const bus = createBus();
  return { FAMILY, describe, createBus, report, embedFrom, newId, roundDb, source, on: bus.on, emit: bus.emit, BEACH_KINDS, BEACH_LINES, CHAT_VISIT_LINE, beachLine, isBeachLine, createBeachLog, groupLog: grouping.groupLog, BEACH_GAP_MS, BEACH_WINDOW_MS, BEACH_LIMIT, BEACH_BACKLOG };
});
