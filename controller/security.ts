// Security events: everything an audit may ask about, in the security_events table (controller/storage.ts).
// Each event has a time, a type, a severity, the author's handle when there is one, an excerpt of the offending
// text (200 characters at most; only here, never in rounds) and details. The control center's backoffice
// filters them by day, month, type, severity and text, and exports them as CSV.
import { settingsChangeText, type SettingsChange } from "./settings-change.ts";
import { voterKey } from "./chat.ts";
import { argentinaTime, paging, parseRange, type Page, type PageQuery, type Range } from "./dates.ts";
import type { SecurityFilter, SecurityRepo } from "./store/repos.ts";
import { argentinaDate } from "./usage.ts";

export type Severity = "info" | "warn" | "high";
export const SEVERITIES: Severity[] = ["info", "warn", "high"];

// Types, their default severity and how the backoffice names them.
export const EVENT_TYPES: Record<string, { severity: Severity; label: string }> = {
  // from the chat filter
  injection: { severity: "high", label: "Intento de manipular a Claude" },
  spam_link: { severity: "info", label: "Spam o link" },
  blocked_author: { severity: "info", label: "Mensaje de un autor bloqueado" },
  blocked_word: { severity: "info", label: "Mensaje con una palabra bloqueada" },
  flood: { severity: "warn", label: "Un autor inunda el chat" },
  // the harm filter: every harmful message is a strike; `moderation.strikesToBlock` in a day (3 by default) block the author
  harm: { severity: "high", label: "Pedido para lastimar a Estelita" },
  auto_block: { severity: "high", label: "Autor bloqueado automáticamente" },
  // from the wider chat filter (insults and threats against people, sexual content)
  abuse: { severity: "high", label: "Insulto o amenaza" },
  insult: { severity: "warn", label: "Insulto" },
  threat: { severity: "high", label: "Amenaza" },
  sexual: { severity: "high", label: "Contenido sexual" },
  // from the brain and the caps
  brain_rejected: { severity: "warn", label: "Respuesta de Claude rechazada por la validación" },
  reply_dropped: { severity: "warn", label: "Respuesta del bot descartada (promoción o cita textual)" },
  manipulation: { severity: "high", label: "Texto de Claude rechazado (insulto, amenaza o contenido sexual)" },
  hourly_cap: { severity: "info", label: "Tope de rondas por hora" },
  reply_cap: { severity: "info", label: "Tope diario de respuestas del bot" },
  usage_limit: { severity: "warn", label: "Límite de uso de Claude" },
  // from the control center (controller/control-server.ts)
  admin_login: { severity: "info", label: "Ingreso al panel" },
  admin_settings: { severity: "info", label: "Cambio de configuración" },
  admin_block_added: { severity: "info", label: "Bloqueo agregado" },
  admin_block_removed: { severity: "info", label: "Bloqueo quitado" },
  local_access: { severity: "warn", label: "Acceso local de emergencia" },
  local_door_open: { severity: "high", label: "Puerta local de emergencia abierta" },
  auth_failure: { severity: "high", label: "Acceso rechazado al panel" },
  csrf_blocked: { severity: "high", label: "Cambio rechazado: no vino del panel (CSRF)" },
  host_blocked: { severity: "warn", label: "Pedido rechazado: no vino de una dirección propia (Host)" },
  // from the link between the station and the admin (#598, controller/station-hub.ts and controller/station-link.ts):
  // the reason, or the refused command's type, and nothing else of what came
  station_command_refused: { severity: "high", label: "Pedido del panel rechazado: no está en la lista" },
  station_link_refused: { severity: "high", label: "Conexión rechazada: no es una radio permitida" },
  // from the costs (controller/costs.ts)
  budget_daily_80: { severity: "warn", label: "Claude llegó al 80% del presupuesto del día" },
  budget_daily_100: { severity: "high", label: "Claude llegó al presupuesto del día" },
  budget_monthly_80: { severity: "warn", label: "Claude llegó al 80% del presupuesto del mes" },
  budget_monthly_100: { severity: "high", label: "Claude llegó al presupuesto del mes" },
  budget_stop: { severity: "high", label: "Claude se apagó por el presupuesto del mes" },
  budget_daily_stop: { severity: "high", label: "Claude se apagó por el presupuesto del día" },
  budget_slowdown: { severity: "info", label: "Rondas más espaciadas por el presupuesto" },
  // from the music watchdog (controller/music-health.ts)
  music_recovery: { severity: "info", label: "La música se cortó y la escena la recuperó" },
  music_browser_restart: { severity: "high", label: "La música no volvió: se reinició el navegador" },
  music_onair_restart: { severity: "high", label: "No salía sonido al aire: se reinició la cadena al aire (el paso está en el detalle)" },
  // from the broadcast recovery (controller/youtube.ts, issue #412)
  broadcast_recreated: { severity: "high", label: "YouTube terminó la transmisión: se creó una nueva" },
  broadcast_recreate_refused: { severity: "high", label: "YouTube terminó la transmisión: no se creó otra (una por hora)" },
  broadcast_channel_refused: { severity: "high", label: "Una transmisión de otro canal: no se usó (canal de YouTube en Al aire)" },
  // from the deploy (infra/deploy.sh's status, controller/deploy-status.ts, #584): the commits and the time only
  deploy_done: { severity: "high", label: "Salió al aire una versión nueva de la radio" },
  deploy_rolled_back: { severity: "high", label: "Una versión nueva no pasó la prueba al aire y se volvió a la anterior" },
  // from storage
  db_size: { severity: "warn", label: "La base de datos pasó el tamaño de aviso" },
  // from the library's sync and the off-site backup (#596): the track's id or the reason only
  library_sync_mismatch: { severity: "warn", label: "Un tema de la biblioteca no coincidía con su huella: se borró y no suena" },
  offsite_backup_failed: { severity: "warn", label: "La copia de respaldo fuera de la máquina falló" },
};

export const EXCERPT_MAX = 200;
const AUTHOR_MAX = 60;
const CHANNEL_MAX = 64;
const CSV_MAX_ROWS = 50_000;
// One author with this many messages in a single round is flooding the chat.
export const FLOOD_PER_ROUND = 6;

export type SecurityInput = {
  type: string;
  severity?: Severity;
  at?: number;
  author?: string;
  channel?: string; // the author's stable id, only for Moderación's "Bloquear canal"; kept with the row, never elsewhere
  excerpt?: string;
  details?: Record<string, unknown>;
};
// As the backoffice reads it: actor is the chat author's handle or the admin's email; message is the excerpt of
// the offending text, or the type's label when there is none.
export type SecurityEvent = {
  id: number;
  at: number;
  time: string; // Argentina, YYYY-MM-DD HH:MM:SS
  type: string;
  label: string;
  severity: Severity;
  actor: string | null;
  channel: string | null;
  message: string;
  excerpt: string | null;
  details: Record<string, unknown>;
};
export type SecurityQuery = PageQuery & { type?: string; severity?: string; minSeverity?: string; q?: string };

// What a round report brings, as far as security cares.
type Message = { author: string; channel?: string; text: string };
export type SecurityReport = {
  at: number;
  round?: number;
  skipped?: string;
  accepted: Message[];
  dropped: { message: Message; reason: string }[];
  greetings: Message[];
  errors?: string[];
  rejected?: boolean; // the brain answered, and validation turned the answer down
  replyDropped?: string; // the reply was promotion or quoted a viewer: only the reply was dropped
  usageLimit?: boolean;
  struck?: string[]; // authors the harm filter blocked in this round (the strike that reached `moderation.strikesToBlock` today)
};

const list = (v: string | undefined) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

// CSV that a spreadsheet opens safely: cells that would start a formula get a leading apostrophe.
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

const noNul = (s: string) => s.replace(/\u0000/g, "");

export class SecurityLog {
  #repo: SecurityRepo;

  constructor(repo: SecurityRepo) {
    this.#repo = repo;
  }

  async record(e: SecurityInput): Promise<SecurityEvent> {
    const type = EVENT_TYPES[e.type];
    if (!type) throw new RangeError(`type: unknown security event type "${e.type}"`);
    const severity = e.severity && SEVERITIES.includes(e.severity) ? e.severity : type.severity;
    const at = e.at ?? Date.now();
    // PostgreSQL refuses a NUL in text and in jsonb: a chat line carrying one is still recorded, without it.
    const author = e.author ? noNul(e.author).slice(0, AUTHOR_MAX) : null;
    const channel = e.channel ? noNul(e.channel).slice(0, CHANNEL_MAX) : null;
    const excerpt = e.excerpt ? noNul(e.excerpt).slice(0, EXCERPT_MAX) : null;
    const details = JSON.parse(JSON.stringify(e.details || {}, (_k, v) => (typeof v === "string" ? noNul(v) : v)));
    const id = await this.#repo.insert({ at, day: argentinaDate(at), type: e.type, severity, author, channel, excerpt, details: JSON.stringify(details) });
    return this.#event({ id, at, type: e.type, severity, author, channel, excerpt, details });
  }

  // The events a round brings: filtered messages, flooding, a rejected answer, the caps and the plan's limit.
  async fromReport(r: SecurityReport, context: { blockedAuthors?: string[]; blockedChannels?: string[] } = {}): Promise<SecurityEvent[]> {
    const out: SecurityInput[] = [];
    const base = { at: r.at, details: r.round !== undefined ? { round: r.round } : {} };
    const blocked = new Set((context.blockedAuthors || []).map((a) => a.toLowerCase()));
    const channels = new Set(context.blockedChannels || []);
    const isBlocked = (m: Message) => (m.channel !== undefined && channels.has(m.channel)) || blocked.has(m.author.toLowerCase());
    for (const d of r.dropped) {
      const type =
        d.reason === "manipulation" ? "injection"
        : d.reason === "link" ? "spam_link"
        : d.reason === "blocked" ? (isBlocked(d.message) ? "blocked_author" : "blocked_word")
        : d.reason === "harm" ? "harm"
        : d.reason === "abuse" ? "abuse"
        : d.reason === "sexual" ? "sexual"
        : null;
      if (type) out.push(({ ...base, type, author: d.message.author, channel: d.message.channel, excerpt: d.message.text }));
    }

    const byAuthor = new Map<string, Message[]>(); // by viewer (channel): a flood under several names is one
    for (const m of [...r.accepted, ...r.dropped.map((d) => d.message), ...r.greetings]) {
      const key = voterKey(m);
      byAuthor.set(key, [...(byAuthor.get(key) || []), m]);
    }
    for (const messages of byAuthor.values()) {
      if (messages.length < FLOOD_PER_ROUND) continue;
      out.push(({ ...base, type: "flood", author: messages[0].author, channel: messages[0].channel, excerpt: messages[0].text, details: { ...base.details, messages: messages.length } }));
    }

    if (r.usageLimit) out.push(({ ...base, type: "usage_limit", details: { ...base.details, error: (r.errors || []).join("; ").slice(0, 300) } }));
    else if (r.rejected && r.errors?.length) out.push(({ ...base, type: "brain_rejected", details: { ...base.details, errors: r.errors } }));
    if (r.replyDropped) out.push(({ ...base, type: "reply_dropped", details: { ...base.details, reason: r.replyDropped } }));
    if (r.skipped === "hourly-cap" || r.capped) out.push(({ ...base, type: "hourly_cap" }));
    for (const author of r.struck || []) out.push(({ ...base, type: "auto_block", author, channel: r.dropped.find((d) => d.message.author === author)?.message.channel, details: { ...base.details, reason: "third harmful message of the day" } }));
    // One after the other, in the order they happened.
    const events: SecurityEvent[] = [];
    for (const e of out) events.push(await this.record(e));
    return events;
  }

  #filter(q: SecurityQuery, now: number): { range: Range; filter: SecurityFilter } {
    const range = parseRange(q, now);
    let severities = list(q.severity);
    if (q.minSeverity) {
      const index = SEVERITIES.indexOf(q.minSeverity as Severity);
      if (index < 0) throw new RangeError(`minSeverity: one of ${SEVERITIES.join(", ")}`);
      const atLeast = SEVERITIES.slice(index);
      severities = severities.length ? severities.filter((v) => atLeast.includes(v as Severity)) : atLeast;
      if (!severities.length) severities = ["none"];
    }
    return { range, filter: { ...range, types: list(q.type), severities, text: q.q ? q.q.slice(0, 100) : null } };
  }

  #event(r: { id: number; at: number; type: string; severity: Severity; author: string | null; channel?: string | null; excerpt: string | null; details: Record<string, unknown> }): SecurityEvent {
    const label = EVENT_TYPES[r.type]?.label ?? r.type;
    return { id: r.id, at: r.at, time: argentinaTime(r.at), type: r.type, label, severity: r.severity, actor: r.author, channel: r.channel ?? null, message: r.excerpt ?? label, excerpt: r.excerpt, details: r.details };
  }

  #row(r: any): SecurityEvent {
    const event = this.#event({ ...r, details: typeof r.details === "string" ? JSON.parse(r.details) : r.details });
    // A settings change names each setting with its old and new value (#531); an older event without them keeps its label.
    const changes = event.type === "admin_settings" ? event.details?.changes : undefined;
    if (Array.isArray(changes) && changes.length) event.message = settingsChangeText(changes as SettingsChange[]);
    return event;
  }

  // Newest first.
  async page(q: SecurityQuery, now = Date.now()): Promise<Page<SecurityEvent>> {
    const { range, filter } = this.#filter(q, now);
    const { page, pageSize, offset } = paging(q);
    const rows = await this.#repo.list(filter, { limit: pageSize, offset }, "newest");
    return { from: range.from, to: range.to, page, pageSize, total: await this.#repo.count(filter), items: rows.map((r) => this.#row(r)) };
  }

  // For an audit: every matching event, oldest first, as CSV.
  async csv(q: SecurityQuery, now = Date.now()): Promise<string> {
    const rows = await this.#repo.list(this.#filter(q, now).filter, { limit: CSV_MAX_ROWS, offset: 0 }, "oldest");
    const header = ["id", "fecha_hora_argentina", "tipo", "descripcion", "severidad", "actor", "extracto", "detalles"];
    return toCsv([
      header,
      ...rows.map((r) => this.#row(r)).map((e) => [e.id, e.time, e.type, e.label, e.severity, e.actor, e.excerpt, e.details]),
    ]);
  }

  countsByDay(window: Range) {
    return this.#repo.countsByDay(window);
  }

  happenedOn(day: string, type: string): Promise<boolean> {
    return this.#repo.existsOn(day, type);
  }

  // The newest event of a type, or null: what the deploy's events are checked against (#584).
  async latest(type: string): Promise<SecurityEvent | null> {
    const row = await this.#repo.latestOf(type);
    return row ? this.#row(row) : null;
  }

  deleteBefore(ms: number): Promise<number> {
    return this.#repo.deleteBefore(ms);
  }
}
