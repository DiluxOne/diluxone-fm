// What the scene sends back, only in dev mode (inside the dev center's iframe): its activity lines and who
// controls Estelita, the music and the clock. In both modes, the beach log's lines (`beach_log`, #332: a kind and a
// line, accepted only when the line is one of that kind's templates in scene/activity.js, so no free text, name or
// viewer's words can pass) and, every 5 s, its music state (`music_state`, for the
// music watchdog, controller/music-health.ts): only levels, states and times, and `stuck`, how many the beach's
// watchdog freed since the page loaded (scene/life.js, #368), logged when it grows, and `instruments`,
// what the current sheet played lately as catalog ids (#462). Anything else, or anything
// malformed, is dropped. In both modes too, `track_ended` (#485): the library track it played ended, by its id alone.
// `track`: the number of the track a "track_started" or "track_skipped" line is about. A "watchdog" line says
// which scene went quiet (`scene`: its id and where it is embedded), the music level it measured (`db`, null for
// −∞) and whether its audio was running. `music_state` also names the music that plays (#461): its catalog genre,
// style (a style of that genre, only for a genre with styles) and vibe, and its bpm; a value outside the catalog drops
// the report.
import activity from "../scene/activity.js";
import catalog from "../scene/catalog.js";

export const SCENE_EMBEDS = ["monitor", "preview", "lab", "standalone"] as const;
export type SceneSource = { id: string; embed: (typeof SCENE_EMBEDS)[number] };
export type SceneActivity = { type: "activity"; kind: string; text: string; track?: number; scene?: SceneSource; db?: number | null; running?: boolean };
export type SceneState = {
  type: "scene_state";
  estelita: { manual: boolean; state: string; pose?: string; sheltering?: boolean }; // pose: "asleep", or the still pose name; sheltering: under the umbrella in the rain
  music: { manual: boolean; genre: string; style?: string; vibe: string; bpm: number };
  clock: { forced: boolean; hour: number | null; speed: number };
  mode: string;
};
export const TRANSPORT_STATES = ["started", "stopped", "paused"] as const;
// "rebuild" (#428): the music rebuilt on a new audio context; "restart" is an older page's engine restart.
export const RECOVERY_STAGES = ["replay", "restart", "rebuild", "reload"] as const;
export type RecoveryStage = (typeof RECOVERY_STAGES)[number];
// A reset of the beach's watchdog (#391): the kind of body and a band of the frame in fifths ("left" is the pier's
// first piles). Enums only: no names, no coordinates, nothing from the chat.
export const FREED_WHO = ["person", "dog", "friend", "estelita"] as const;
export const FREED_BANDS = ["left", "center-left", "center", "center-right", "right"] as const;
export const FREED_MAX = 8;
export type Freed = { who: (typeof FREED_WHO)[number]; band: (typeof FREED_BANDS)[number] };
export type MusicState = {
  type: "music_state";
  scene: SceneSource;
  running: boolean; // the audio context runs
  transport: (typeof TRANSPORT_STATES)[number];
  db: number | null; // the music bus level (null for −∞)
  playing: boolean; // above silence, or inside a new track's fade-in
  recovery?: { stage: RecoveryStage; at: number }; // the page's last recovery
  stuck?: number; // how many the beach's watchdog freed since the page loaded
  freed?: Freed[]; // who it freed since the page's last report, and where (at most FREED_MAX)
  late?: number; // late notes in the last minute (scene/music-timing.js, #370); absent from an older page
  behind?: boolean; // the audio context does not keep up (scene/music-timing.js behindMeter, #428)
  clockRatio?: number; // how fast its clock ran against the page's over the last seconds, 0 to 2
  // The render load (#428): the share of real time the music's graph takes to render at the page's Audio quality
  // (scene/load-probe.js, a short offline render of what plays), 0 to LOAD_MAX; absent until measured.
  load?: number;
  // What the current sheet played lately (#462, scene/music-report.js): catalog ids only, at most INSTRUMENTS_MAX;
  // empty for a library track or before the music starts; absent from an older page. Nothing reads it yet.
  instruments?: MusicInstrument[];
  // The music that plays (#461), catalog values only; absent from an older page.
  genre?: string;
  style?: string;
  vibe?: string;
  bpm?: number;
};
// One instrument of `music_state`'s `instruments` (#462): its part, its catalog id and whether its samples or its
// synth stand-in played it. Closed object, enums and an identifier only: no text reaches the controller.
export const INSTRUMENT_PARTS = ["comp", "lead", "bass", "perc"] as const;
export const INSTRUMENT_SOURCES = ["samples", "synth"] as const;
export const INSTRUMENTS_MAX = 24;
export type MusicInstrument = { part: (typeof INSTRUMENT_PARTS)[number]; instrument: string; source: (typeof INSTRUMENT_SOURCES)[number] };
export type SceneBeachLog = { type: "beach_log"; kind: string; text: string };
// The library track the scene played ended, or could not play (#485): its manifest id and, from a current scene, the
// track number it went on air as, so a late report never ends the same id picked again later.
export type SceneTrackEnded = { type: "track_ended"; id: string; number?: number };
export type SceneReport = SceneActivity | SceneState | MusicState | SceneBeachLog | SceneTrackEnded;

const TEXT_MAX = 120;
export const LATE_MAX = 10_000; // a late-note count above this is not a count
export const CLOCK_RATIO_MAX = 2;
export const LOAD_MAX = 10;
const WORD_MAX = 30;
const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const isWord = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= WORD_MAX;
const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown) => typeof v === "boolean";
const STYLES = catalog.STYLES as Record<string, string[]>;
const isGenre = (v: unknown): v is string => (catalog.GENRES as unknown[]).includes(v);
const isStyleOf = (genre: unknown, v: unknown) => typeof genre === "string" && Object.hasOwn(STYLES, genre) && STYLES[genre].includes(v as string);
const isVibe = (v: unknown) => (catalog.VIBES as unknown[]).includes(v);
const isBpm = (v: unknown) => isNum(v) && (v as number) >= catalog.BPM_MIN && (v as number) <= catalog.BPM_MAX;
// The music a music_state names: each field optional, but a style only with its genre, and every one a catalog value.
const namesMusic = (m: Record<string, any>) =>
  (m.genre === undefined || isGenre(m.genre)) &&
  (m.style === undefined || isStyleOf(m.genre, m.style)) &&
  (m.vibe === undefined || isVibe(m.vibe)) &&
  (m.bpm === undefined || isBpm(m.bpm));
const isFreed = (v: unknown): v is Freed =>
  isObject(v) &&
  Object.keys(v).length === 2 &&
  (FREED_WHO as readonly unknown[]).includes(v.who) &&
  (FREED_BANDS as readonly unknown[]).includes(v.band);
const isFreedList = (v: unknown): v is Freed[] => Array.isArray(v) && v.length <= FREED_MAX && v.every(isFreed);
const isInstrument = (v: unknown): v is MusicInstrument =>
  isObject(v) &&
  Object.keys(v).length === 3 &&
  (INSTRUMENT_PARTS as readonly unknown[]).includes(v.part) &&
  typeof v.instrument === "string" &&
  /^[a-z][a-zA-Z0-9]{0,23}$/.test(v.instrument) &&
  (INSTRUMENT_SOURCES as readonly unknown[]).includes(v.source);
const isInstrumentList = (v: unknown): v is MusicInstrument[] => Array.isArray(v) && v.length <= INSTRUMENTS_MAX && v.every(isInstrument);
const isSource = (v: unknown): v is SceneSource =>
  isObject(v) && typeof v.id === "string" && /^[a-z0-9]{1,12}$/.test(v.id) && (SCENE_EMBEDS as readonly unknown[]).includes(v.embed);

export function validateSceneReport(m: unknown): SceneReport | null {
  if (!isObject(m)) return null;
  if (m.type === "activity") {
    if (!isWord(m.kind) || typeof m.text !== "string" || !m.text || m.text.length > TEXT_MAX) return null;
    if (m.track !== undefined && !(Number.isInteger(m.track) && m.track >= 0)) return null;
    if (m.scene !== undefined && !isSource(m.scene)) return null;
    if (m.db !== undefined && !(m.db === null || isNum(m.db))) return null;
    if (m.running !== undefined && !isBool(m.running)) return null;
    return {
      type: "activity",
      kind: m.kind,
      text: m.text,
      ...(m.track !== undefined && { track: m.track }),
      ...(m.scene !== undefined && { scene: { id: m.scene.id, embed: m.scene.embed } }),
      ...(m.db !== undefined && { db: m.db }),
      ...(m.running !== undefined && { running: m.running }),
    };
  }
  if (m.type === "beach_log") {
    if (!activity.isBeachLine(m.kind, m.text)) return null;
    return { type: "beach_log", kind: m.kind, text: m.text };
  }
  if (m.type === "track_ended") {
    if (typeof m.id !== "string" || m.id.length > 80 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id)) return null;
    const hasNumber = m.number !== undefined;
    if (hasNumber && (!Number.isSafeInteger(m.number) || m.number < 0)) return null;
    if (Object.keys(m).length !== (hasNumber ? 3 : 2)) return null;
    return { type: "track_ended", id: m.id, ...(hasNumber && { number: m.number }) };
  }
  if (m.type === "music_state") {
    if (!isSource(m.scene) || !isBool(m.running) || !isBool(m.playing)) return null;
    if (!(TRANSPORT_STATES as readonly unknown[]).includes(m.transport)) return null;
    if (!(m.db === null || isNum(m.db))) return null;
    const r = m.recovery;
    if (r !== undefined && !(isObject(r) && (RECOVERY_STAGES as readonly unknown[]).includes(r.stage) && Number.isSafeInteger(r.at) && r.at >= 0)) return null;
    if (m.stuck !== undefined && !(Number.isSafeInteger(m.stuck) && m.stuck >= 0)) return null;
    if (m.late !== undefined && !(Number.isSafeInteger(m.late) && m.late >= 0 && m.late <= LATE_MAX)) return null;
    if (m.freed !== undefined && !isFreedList(m.freed)) return null;
    if (m.behind !== undefined && !isBool(m.behind)) return null;
    if (m.clockRatio !== undefined && !(isNum(m.clockRatio) && m.clockRatio >= 0 && m.clockRatio <= CLOCK_RATIO_MAX)) return null;
    if (m.load !== undefined && !(isNum(m.load) && m.load >= 0 && m.load <= LOAD_MAX)) return null;
    if (m.instruments !== undefined && !isInstrumentList(m.instruments)) return null;
    if (!namesMusic(m)) return null;
    return {
      type: "music_state",
      scene: { id: m.scene.id, embed: m.scene.embed },
      running: m.running,
      transport: m.transport,
      db: m.db,
      playing: m.playing,
      ...(r !== undefined && { recovery: { stage: r.stage, at: r.at } }),
      ...(m.stuck !== undefined && { stuck: m.stuck }),
      ...(m.late !== undefined && { late: m.late }),
      ...(m.freed !== undefined && { freed: m.freed.map((f: Freed) => ({ who: f.who, band: f.band })) }),
      ...(m.behind !== undefined && { behind: m.behind }),
      ...(m.clockRatio !== undefined && { clockRatio: m.clockRatio }),
      ...(m.load !== undefined && { load: m.load }),
      ...(m.instruments !== undefined && {
        instruments: m.instruments.map((i: MusicInstrument) => ({ part: i.part, instrument: i.instrument, source: i.source })),
      }),
      ...(m.genre !== undefined && { genre: m.genre }),
      ...(m.style !== undefined && { style: m.style }),
      ...(m.vibe !== undefined && { vibe: m.vibe }),
      ...(m.bpm !== undefined && { bpm: m.bpm }),
    };
  }
  if (m.type === "scene_state") {
    const { estelita: e, music: mu, clock: c } = m;
    if (!isObject(e) || !isBool(e.manual) || !isWord(e.state) || (e.pose !== undefined && !isWord(e.pose)) || (e.sheltering !== undefined && !isBool(e.sheltering))) return null;
    if (!isObject(mu) || !isBool(mu.manual) || !isWord(mu.genre) || !isWord(mu.vibe) || !isNum(mu.bpm)) return null;
    if (mu.style !== undefined && !isStyleOf(mu.genre, mu.style)) return null;
    if (!isObject(c) || !isBool(c.forced) || !(c.hour === null || isNum(c.hour)) || !isNum(c.speed)) return null;
    if (!isWord(m.mode)) return null;
    return {
      type: "scene_state",
      estelita: { manual: e.manual, state: e.state, ...(e.pose !== undefined && { pose: e.pose }), ...(e.sheltering !== undefined && { sheltering: e.sheltering }) },
      music: { manual: mu.manual, genre: mu.genre, ...(mu.style !== undefined && { style: mu.style }), vibe: mu.vibe, bpm: mu.bpm },
      clock: { forced: c.forced, hour: c.hour, speed: c.speed },
      mode: m.mode,
    };
  }
  return null;
}

// One JSON line each time a page's stuck count grows (`{ "sceneStuck": n, "embed": ..., "freed": [{ "who", "band" }] }`):
// counts, and the kinds and bands of who was reset since the page's last report (#391), never chat data. Each page
// has its own id and counts from its load, so the last count is kept per page, for the latest few pages.
const STUCK_PAGES = 20;
export function createStuckLog(log: (line: string) => void): (report: MusicState) => void {
  const last = new Map<string, number>();
  return (report) => {
    const n = report.stuck;
    if (n === undefined) return;
    const before = last.get(report.scene.id) ?? 0;
    last.delete(report.scene.id);
    last.set(report.scene.id, Math.max(before, n));
    if (last.size > STUCK_PAGES) last.delete(last.keys().next().value as string);
    if (n <= before) return;
    const freed = (report.freed ?? []).slice(0, FREED_MAX).map((f) => ({ who: f.who, band: f.band }));
    log(JSON.stringify({ sceneStuck: n, embed: report.scene.embed, ...(freed.length > 0 && { freed }) }));
  };
}
