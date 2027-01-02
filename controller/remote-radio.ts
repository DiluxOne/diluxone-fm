// The stand-in for the radio in the admin's own process (#598): what controller/control-server.ts asks of the
// controller, answered from what the station last said over its link (controller/station-hub.ts feeds it), with the
// same events. The settings are the admin's own view of the station's row, read again before they are answered or
// saved, since the station writes it too. While the station is not connected nothing is invented: what only the radio
// knows is null, Claude's status is worked out from the settings, and what needs the radio is refused.
import { EventEmitter } from "node:events";
import type { LiveHistory, RadioView, StationCommands } from "./control-server.ts";
import type { LinkCommand, LinkEvent, StationValues } from "./link-protocol.ts";
import { brainStatus, type Settings, type SettingsStore } from "./settings.ts";

export type RemoteRadioOptions = {
  store: SettingsStore;
  station: string;
  now?: () => number;
  log?: (line: string) => void;
};
export type Send = (command: LinkCommand) => Promise<boolean>;

export class RemoteRadio extends EventEmitter implements RadioView, StationCommands {
  readonly store: SettingsStore;
  readonly station: string;
  // The chat's lines, for the chat column, with the radio's own channel (which marks the bot's lines).
  readonly chat: EventEmitter & { botChannel?: string };
  #values: StationValues | null = null;
  #send: Send | null = null;
  #frame: { at: number; bytes: Buffer } | null = null;
  #now: () => number;
  #log: (line: string) => void;

  constructor(o: RemoteRadioOptions) {
    super();
    this.store = o.store;
    this.station = o.station;
    this.#now = o.now ?? Date.now;
    this.#log = o.log ?? (() => {});
    const values = () => this.#values;
    this.chat = Object.defineProperty(new EventEmitter(), "botChannel", { get: () => values()?.chat.botChannel || undefined });
    // A save of this process: the station reads the row again once the database holds it. A change that came from the
    // row (the station's own) asks for one more read there, which finds nothing new.
    o.store.on("change", (settings: Settings) => {
      this.emit("settings", settings);
      void this.store.flush().then(() => this.#ask({ type: "settings_changed" }));
    });
  }

  // ---- what the station says (controller/station-hub.ts) ----

  // A station's session starts: its values and its page history replace what was there.
  connect(values: StationValues, history: LiveHistory, send: Send): void {
    this.#values = values;
    this.#send = send;
    this.#frame = null;
    this.emit("session", history);
  }

  // The station went away: nothing it said is told as if it still held.
  disconnect(): void {
    if (!this.#values) return;
    this.#values = null;
    this.#send = null;
    this.#frame = null;
    this.emit("away");
  }

  apply(values: StationValues): void {
    if (!this.#values) return;
    this.#values = values;
    this.emit("values");
  }

  // One of the station's events: its values first, so whoever hears it reads the new ones.
  hear(event: LinkEvent, data: unknown, values?: StationValues): void {
    if (!this.#values) return;
    if (values) this.#values = values;
    if (event === "chat") this.chat.emit("message", data);
    else if (event === "settings") void this.refresh();
    else if (event === "status") this.emit("values");
    else if (event === "next") this.emit("next", this.nextAt());
    else if (event === "brain") this.emit("brain", this.brainStatus());
    else this.emit(event, data);
  }

  frame(bytes: Buffer): void {
    if (this.#values) this.#frame = { at: this.#now(), bytes };
  }

  values(): StationValues | null {
    return this.#values;
  }

  connected(): boolean {
    return this.#values !== null;
  }

  // ---- what the control server asks ----

  nextAt = () => this.#values?.nextAt ?? 0;
  block = () => this.#values?.block ?? null;
  visits = () => this.#values?.visits ?? null;
  sceneClients = () => this.#values?.sceneClients ?? 0;
  musicHealth = () => this.#values?.musicHealth ?? null;
  musicSource = () => this.#values?.musicSource ?? null;
  publicFeed = () => this.#values?.publicFeed ?? null;
  brainStatus = () => this.#values?.brain ?? brainStatus(this.store.get(), this.#now());
  lastFrame = () => this.#frame;

  // The settings as the row holds them now; a database that does not answer leaves the last ones (a save then says why).
  async refresh(): Promise<void> {
    await this.store.refresh().catch((err) => this.#log(JSON.stringify({ records_failed: "settings", error: (err as Error)?.name || "Error" })));
  }

  // ---- what the admin asks of the station: false when it is not connected, does not answer or refuses ----

  async #ask(command: LinkCommand): Promise<boolean> {
    return this.#send ? this.#send(command) : false;
  }
  runNow = () => this.#ask({ type: "round_now" });
  musicRebuild = () => this.#ask({ type: "music_rebuild" });
  restart = (step: Extract<LinkCommand, { type: "restart" }>["step"]) => this.#ask({ type: "restart", step });
  libraryChanged = () => this.#ask({ type: "library_changed" });
}
