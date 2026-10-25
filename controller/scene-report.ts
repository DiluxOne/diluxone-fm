// What the scene sends back, only in dev mode (inside the dev center's iframe): its activity lines and who
// controls Estelita, the music and the clock. Anything else, or anything malformed, is dropped.
// `track`: the number of the track a "track_started" or "track_skipped" line is about.
export type SceneActivity = { type: "activity"; kind: string; text: string; track?: number };
export type SceneState = {
  type: "scene_state";
  estelita: { manual: boolean; state: string; pose?: string }; // pose: "asleep", or the still pose name
  music: { manual: boolean; genre: string; vibe: string; bpm: number };
  clock: { forced: boolean; hour: number | null; speed: number };
  mode: string;
};
export type SceneReport = SceneActivity | SceneState;

const TEXT_MAX = 120;
const WORD_MAX = 30;
const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const isWord = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= WORD_MAX;
const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown) => typeof v === "boolean";

export function validateSceneReport(m: unknown): SceneReport | null {
  if (!isObject(m)) return null;
  if (m.type === "activity") {
    if (!isWord(m.kind) || typeof m.text !== "string" || !m.text || m.text.length > TEXT_MAX) return null;
    if (m.track !== undefined && !(Number.isInteger(m.track) && m.track >= 0)) return null;
    return { type: "activity", kind: m.kind, text: m.text, ...(m.track !== undefined && { track: m.track }) };
  }
  if (m.type === "scene_state") {
    const { estelita: e, music: mu, clock: c } = m;
    if (!isObject(e) || !isBool(e.manual) || !isWord(e.state) || (e.pose !== undefined && !isWord(e.pose))) return null;
    if (!isObject(mu) || !isBool(mu.manual) || !isWord(mu.genre) || !isWord(mu.vibe) || !isNum(mu.bpm)) return null;
    if (!isObject(c) || !isBool(c.forced) || !(c.hour === null || isNum(c.hour)) || !isNum(c.speed)) return null;
    if (!isWord(m.mode)) return null;
    return {
      type: "scene_state",
      estelita: { manual: e.manual, state: e.state, ...(e.pose !== undefined && { pose: e.pose }) },
      music: { manual: mu.manual, genre: mu.genre, vibe: mu.vibe, bpm: mu.bpm },
      clock: { forced: c.forced, hour: c.hour, speed: c.speed },
      mode: m.mode,
    };
  }
  return null;
}
