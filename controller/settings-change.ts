// What a settings change changed, in the admin's words, for Seguridad's "Qué pasó" (#531). The control server keeps
// the structured changes in the `admin_settings` event's details; the sentence is built when Seguridad reads it, so the
// labels can improve without touching stored data. Lists and maps (blocked names, channels and words, their dates,
// the schedule's windows, the screen messages, the holiday banner's texts) give counts only: never a handle, a channel
// id or a text.
import { argentinaTime } from "./dates.ts";
import type { Settings, SettingsPatch } from "./settings.ts";

type Value = string | number | boolean | null;
export type SettingsChange = { path: string; label: string; from: Value; to: Value; count?: true };

const TEXT_MAX = 200;
const yesNo = (v: Value) => (v === true ? "sí" : v === false ? "no" : plain(v));
const onOff = (v: Value) => (v === true ? "prendido" : v === false ? "apagado" : plain(v));
const money = (v: Value) => (v === 0 ? "sin presupuesto" : typeof v === "number" ? `US$ ${String(v).replace(".", ",")}` : plain(v));
const day = (v: Value) => (v === "" ? "sin fecha" : plain(v));
const words = (map: Record<string, string>) => (v: Value) => (typeof v === "string" && map[v]) || plain(v);
function plain(v: Value): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "sí" : "no";
  if (typeof v === "number") return String(v).replace(".", ",");
  return String(v);
}

// Each setting's label, and how its value reads. A path listed here is one change, even when its value is an object.
type Entry = { label: string; format?: (v: Value) => string; count?: true };
const LABELS: Record<string, Entry> = {
  "brain.enabled": { label: "Claude", format: onOff },
  "brain.override": { label: "Excepción de Claude" },
  "brain.schedule.enabled": { label: "Horario de Claude", format: yesNo },
  "brain.schedule.windows": { label: "Franjas del horario", count: true },
  "rounds.repliesPerDay": { label: "Respuestas por día" },
  "blocks.blockMinutes": { label: "Bloque de música (min)" },
  "blocks.passMinutes": { label: "Una pasada cada (min)" },
  "blocks.closeMinutes": { label: "Cierre de la votación (min antes)" },
  "onScreen.greetings": { label: "En pantalla: saludos", format: yesNo },
  "onScreen.kind": { label: "En pantalla: mensajes amables", format: yesNo },
  "onScreen.dedications": { label: "En pantalla: dedicatorias", format: yesNo },
  "screenMessages.items": { label: "Mensajes en pantalla", count: true },
  "holidayBanner.enabled": { label: "Cartel de fiesta", format: onOff },
  "holidayBanner.texts": { label: "Textos del cartel", count: true },
  "holidayBanner.color": { label: "Color del cartel" },
  "holidayBanner.from": { label: "Primer día del cartel", format: day },
  "holidayBanner.to": { label: "Último día del cartel", format: day },
  "moderation.blockedAuthors": { label: "Nombres bloqueados", count: true },
  "moderation.blockedSince": { label: "Fechas de los nombres bloqueados", count: true },
  "moderation.blockedChannels": { label: "Canales bloqueados", count: true },
  "moderation.blockedChannelsSince": { label: "Fechas de los canales bloqueados", count: true },
  "moderation.blockedWords": { label: "Palabras bloqueadas", count: true },
  "moderation.blockDays": { label: "Días de bloqueo" },
  "moderation.strikesToBlock": { label: "Faltas para bloquear" },
  "retention.roundsDays": { label: "Guardar los registros (días)" },
  "retention.securityDays": { label: "Guardar la seguridad (días)" },
  "retention.auditDays": { label: "Guardar la auditoría (días)" },
  "review.enabled": { label: "Marcar \"Lo entendió mal\"", format: yesNo },
  "review.days": { label: "Guardar los casos marcados (días)" },
  "storage.warnMb": { label: "Avisar si la base pasa de (MB)" },
  "storage.backupsKept": { label: "Copias de seguridad guardadas" },
  "budget.dailyUsd": { label: "Presupuesto por día", format: money },
  "budget.monthlyUsd": { label: "Presupuesto por mes", format: money },
  "budget.stopAtMonthly": { label: "Apagar Claude al llegar al presupuesto", format: yesNo },
  "music.creativity": { label: "Música: creatividad" },
  "music.repetition": { label: "Música: repetición del motivo" },
  "music.complexity": { label: "Música: complejidad" },
  "music.model": { label: "Música: modelo" },
  "music.repertoire.mode": { label: "Repertorio", format: words({ off: "apagado", unavailable: "cuando no hay otra", share: "una parte" }) },
  "music.repertoire.share": { label: "Repertorio: porcentaje de temas guardados" },
  "music.repertoire.minRating": { label: "Repertorio: puntaje mínimo" },
  "music.repertoire.windowHours": { label: "Repertorio: sin repetir (h)" },
  "audio.sampleRate": { label: "Calidad de audio: frecuencia (Hz)" },
  "audio.reverb": { label: "Calidad de audio: sala", format: words({ room: "larga", short: "corta" }) },
  "audio.oversample": { label: "Calidad de audio: sobremuestreo", format: words({ none: "ninguno" }) },
  "audio.shaperPoints": { label: "Calidad de audio: puntos de los saturadores" },
  "audio.plucked": { label: "Calidad de audio: cuerdas pulsadas", format: words({ comb: "filtro de peine", synth: "sintetizadores" }) },
  "audio.maxPolyphony": { label: "Calidad de audio: notas a la vez" },
  "library.minApproved": { label: "Temas aprobados para usar la biblioteca" },
  "library.repeatHours": { label: "Biblioteca: sin repetir un tema (h)" },
  "library.crossfadeSeconds": { label: "Biblioteca: fundido entre temas (s)" },
  "vote.mode": { label: "Votación", format: words({ open: "abierta", closed: "cerrada" }) },
  "youtube.silentWarnHours": { label: "Avisar si el chat calla (h)" },
  "infra.monthly": { label: "Costos reales de infraestructura (meses)", count: true },
  "infra.rates.vmPerHour": { label: "Infraestructura: VM por hora (US$)" },
  "infra.rates.egressGbPerHour": { label: "Infraestructura: GB de tráfico por hora" },
  "infra.rates.egressPerGb": { label: "Infraestructura: tráfico por GB (US$)" },
  "infra.rates.diskIpPerMonth": { label: "Infraestructura: disco e IP por mes (US$)" },
  engine: { label: "Motor de Claude" },
};

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const at = (root: unknown, path: string[]) => path.reduce<unknown>((v, k) => (isPlainObject(v) ? v[k] : undefined), root);

// One stored value: a number, text, a yes or no or nothing. A list or a map is its size; any other object (the
// override, the engine) its short form, with no free text from the chat (settings never hold any outside moderation).
function stored(v: unknown, count: boolean): Value {
  if (count) return Array.isArray(v) ? v.length : isPlainObject(v) ? Object.keys(v).length : typeof v === "string" && v ? 1 : 0;
  if (v === undefined || v === null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.length;
  if (isPlainObject(v) && "on" in v) return `${v.on ? "prendido" : "apagado"}${typeof v.until === "number" ? ` hasta ${argentinaTime(v.until).slice(0, 16)}` : ""}`;
  if (isPlainObject(v) && typeof v.engine === "string") return v.engine;
  return isPlainObject(v) ? Object.keys(v).length : null;
}

// Every setting the patch touched whose value changed, in the patch's order.
export function settingsChanges(patch: SettingsPatch, before: Settings, after: Settings): SettingsChange[] {
  const out: SettingsChange[] = [];
  const scalar = (v: unknown) => v === undefined || v === null || typeof v === "number" || typeof v === "boolean";
  const isScalarAt = (path: string[]) => scalar(at(before, path)) && scalar(at(after, path));
  const walk = (node: unknown, path: string[]) => {
    const key = path.join(".");
    const entry = LABELS[key];
    // Under moderation the lists and maps hold YouTube users or words, and any text may: counts only. Its numbers and
    // yes or no settings (the block's days, the strikes) carry no user data and read as themselves.
    const count = Boolean(entry?.count) || (path[0] === "moderation" && path.length > 1 && !isScalarAt(path));
    if (!entry && !count && isPlainObject(node) && path.length < 6) {
      for (const [k, v] of Object.entries(node)) walk(v, [...path, k]);
      return;
    }
    const was = at(before, path);
    const now = at(after, path);
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    const change: SettingsChange = { path: key, label: entry?.label ?? key, from: stored(was, count), to: stored(now, count) };
    if (count) change.count = true;
    out.push(change);
  };
  if (isPlainObject(patch)) for (const [k, v] of Object.entries(patch)) walk(v, [k]);
  return out;
}

// "Presupuesto por día: US$ 2 → US$ 3; Votación: abierta → cerrada", at most 200 characters. A list edited without
// changing its length says so, "Palabras bloqueadas: 2, con cambios", never "2 → 2".
export function settingsChangeText(changes: SettingsChange[]): string {
  const text = changes
    .map((c) => {
      const entry = LABELS[c.path];
      const format = entry?.count || c.count ? plain : (entry?.format ?? plain);
      if (c.count && c.from === c.to) return `${entry?.label ?? c.path}: ${format(c.to)}, con cambios`;
      return `${entry?.label ?? c.path}: ${format(c.from)} → ${format(c.to)}`;
    })
    .join("; ");
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}
