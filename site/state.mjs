// What the site shows, reduced from the radio's feed (#331): the live vote, the last 10 passes, the block and its
// track, the attacks blocked in the last 24 hours, the spend against the caps, Claude's status, the weather, today's
// totals, the last 7 days and the beach log (#332: its last BEACH_KEPT lines, oldest first; the page groups them).
// Every message has already passed public-feed.schema.json; this only keeps the latest of each and the windows.
// `save()` writes it to a small JSON file (the app's data dir) so a restart shows the last state;
// `load()` reads it back, and a file that is missing or broken is an empty start.
import fs from "node:fs";
import path from "node:path";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const PASSES_SHOWN = 10;
export const DAYS_SHOWN = 8; // today and the last 7
export const BEACH_KEPT = 300;
const KINDS = ["link", "injection", "impersonation", "abuse"];

const emptyKinds = () => ({ link: 0, injection: 0, impersonation: 0, abuse: 0 });
const add = (a, b) => Object.fromEntries(KINDS.map((k) => [k, (a?.[k] || 0) + (b?.[k] || 0)]));

export function createState({ now = Date.now, file = "" } = {}) {
  let s = blank();

  function blank() {
    return { lastSeq: 0, vote: null, passes: [], block: null, spend: null, brain: null, weather: null, days: {}, blocked: [], base: null, beach: [], updatedAt: 0 };
  }

  // The 24 h count: the radio's own (in its last state snapshot) plus what came after it, or the site's window alone.
  function blocked24h() {
    const from = now() - DAY_MS;
    s.blocked = s.blocked.filter((b) => b.at > from);
    const base = s.base && s.base.at > from ? s.base : null;
    return s.blocked.filter((b) => !base || b.at > base.at).reduce((k, b) => add(k, b.kinds), base ? base.kinds : emptyKinds());
  }

  function keepDay(daily) {
    s.days[daily.date] = daily;
    const dates = Object.keys(s.days).sort().slice(-DAYS_SHOWN);
    s.days = Object.fromEntries(dates.map((d) => [d, s.days[d]]));
  }

  function addPass(at, pass) {
    s.passes = [...s.passes.filter((p) => p.at !== at), { at, pass }].sort((a, b) => a.at - b.at).slice(-PASSES_SHOWN);
  }

  // One message in. Returns true when it changed what is shown.
  function apply(m) {
    s.lastSeq = Math.max(s.lastSeq, m.seq);
    s.updatedAt = m.at;
    const d = m.data;
    switch (m.type) {
      case "vote":
        s.vote = d;
        break;
      case "pass":
        addPass(m.at, d);
        break;
      case "block":
        s.block = d;
        break;
      case "blocked":
        s.blocked.push({ at: m.at, kinds: d.kinds });
        break;
      case "spend":
        s.spend = d;
        break;
      case "brain":
        s.brain = d;
        break;
      case "weather":
        s.weather = d;
        break;
      case "daily":
        keepDay(d);
        break;
      case "beach":
        s.beach = [...s.beach, { at: m.at, kind: d.kind, text: d.text }].slice(-BEACH_KEPT);
        break;
      case "state":
        if (d.vote) s.vote = d.vote;
        for (const p of d.passes) addPass(p.at, p.pass);
        if (d.block) s.block = d.block;
        if (d.spend) s.spend = d.spend;
        if (d.brain) s.brain = d.brain;
        if (d.weather) s.weather = d.weather;
        if (d.daily) keepDay(d.daily);
        s.base = { at: m.at, kinds: d.blocked24h };
        break;
      default:
        return false;
    }
    return true;
  }

  // What the pages get: the same shape site.js renders.
  function shown() {
    const days = Object.keys(s.days).sort().reverse().map((date) => s.days[date]);
    return { vote: s.vote, passes: [...s.passes].reverse(), block: s.block, blocked24h: blocked24h(), spend: s.spend, brain: s.brain, weather: s.weather, today: days[0] || null, days, beach: [...s.beach], updatedAt: s.updatedAt };
  }

  function save() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // A disk that fails only loses the restart's memory: the next snapshot from the radio fills it again.
    }
  }

  function load() {
    if (!file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      if (saved && typeof saved === "object" && Number.isFinite(saved.lastSeq)) s = { ...blank(), ...saved, beach: Array.isArray(saved.beach) ? saved.beach.slice(-BEACH_KEPT) : [] };
    } catch {
      s = blank();
    }
  }

  return { apply, shown, save, load, lastSeq: () => s.lastSeq };
}
