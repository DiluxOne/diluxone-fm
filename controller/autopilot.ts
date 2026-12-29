// When the brain fails 3 rounds in a row or hits the plan's usage limit, the scene goes on autopilot
// (it runs the hourly schedule of scene/autopilot.js by itself); a round that works takes it back.
import sceneAutopilot from "../scene/autopilot.js";
import clock from "../scene/clock.js";
import type { Playable } from "./library.ts";
import type { Music, Scene } from "./validation.ts";

export const FAILURES_TO_AUTOPILOT = 3;

export type Mode = "normal" | "autopilot";

export class BrainHealth {
  mode: Mode = "normal";
  failures = 0;
  // The failures in a row before the autopilot (#529, settings.json's tuning.failuresToAutopilot), read on each failure.
  #limit: () => number;

  constructor(limit: () => number = () => FAILURES_TO_AUTOPILOT) {
    this.#limit = limit;
  }

  // Returns the new mode when it changed, or null.
  failure(usageLimit: boolean): Mode | null {
    this.failures++;
    if (this.mode === "autopilot") return null;
    if (usageLimit || this.failures >= this.#limit()) {
      this.mode = "autopilot";
      return this.mode;
    }
    return null;
  }

  success(): Mode | null {
    this.failures = 0;
    if (this.mode === "normal") return null;
    this.mode = "normal";
    return this.mode;
  }
}

// What the scene is showing while on autopilot, so the next round starts from there. `playable`: what the library
// plays per vibe (controller/library.ts libraryPlayable), so the hour plays the library when it can (#561).
// `avoid` (#605): the music on air, never chosen again when the library has another bucket to play.
// `everySec`: how often Estelita changes activity ("Estelita y la playa", #530), the scene's own step by default.
// `table`: the saved Piloto automático table (#529, the one the scene was sent); without one, or invalid, today's.
export function autopilotState(now: number, playable?: Playable, avoid?: { genre: string; style?: string; vibe: string }, everySec: number = sceneAutopilot.BLOCK_SECONDS, table?: unknown): { scene: Scene; music: Music } {
  const date = new Date(now);
  return sceneAutopilot.proposal(clock.argentinaHour(date), sceneAutopilot.currentBlock(date, everySec), playable, avoid, table);
}
