// What is happening on the beach, as events with a plain Spanish line each. The dev center shows them in its
// "Actividad" feed so every button gives visible feedback. Only sent out in dev mode (scene/main.js); on air
// nobody listens.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).activity = mod;
})(typeof self !== "undefined" ? self : this, function (catalog) {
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
  // What she does after getting up for an action.
  const THEN = {
    bark: "ladra", look_at_camera: "mira a cámara", head_tilt: "inclina la cabeza", shake: "se sacude", sniff: "olfatea",
    sit: "se sienta", lie_down: "se acuesta", zoomies: "corre como loca", wander: "sale a pasear",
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
      case "bark":
        return e.asleep ? "Estelita está dormida: no ladra" : "Estelita ladró";
      case "estelita_action":
        return `Estelita ${ACTIONS[e.action] || e.action}`;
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
        if (e.stage === "reload") return `Sigue sin música${where} después de reiniciar el motor: se recarga la página`;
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
  return { describe, createBus, report, embedFrom, newId, roundDb, source, on: bus.on, emit: bus.emit };
});
