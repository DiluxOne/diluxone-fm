// The development overrides the controller holds (#465): the latest command of each kind that stays until it is
// changed back, so a scene that (re)connects gets every one of them again right after its hello. One-shot
// commands (an action, a visitor, the next track) and `scene` are never kept: the round state comes back in the
// runner's snapshot, and replaying stale waves would undo a pass. Development only: the controller feeds it from
// setters that refuse production, and replays it only to a development scene.

export type HeldMessage = { type: string; [key: string]: unknown };

// The replay's order: the clock, then the weather, then the music "a mano", then the other held commands.
export const HELD_KINDS = ["clock", "weather", "music", "estelita_state", "life_density", "mute"] as const;
export type HeldKind = (typeof HELD_KINDS)[number];

// The kind a message holds, or null when it is not one the replay keeps.
function kindOf(message: HeldMessage): HeldKind | null {
  if (message.type === "weather") return "weather";
  if (message.type !== "dev") return null;
  const command = message.command as string;
  return (HELD_KINDS as readonly string[]).includes(command) && command !== "weather" ? (command as HeldKind) : null;
}

// A command that sets its kind back to real: nothing left to hold.
function isBackToReal(kind: HeldKind, message: HeldMessage): boolean {
  switch (kind) {
    case "clock":
      return message.hour === null && message.speed === 1;
    case "weather":
      return message.forced !== true;
    case "music":
      return message.auto === true;
    case "estelita_state":
      return message.state === "auto";
    case "mute":
      return message.muted === false;
    default:
      return false;
  }
}

export function createDevOverrides() {
  const held = new Map<HeldKind, HeldMessage>();
  return {
    // Keeps the latest held command of its kind, or forgets the kind when the command sets it back to real.
    // A `reset` command forgets everything; any other message is ignored.
    remember(message: HeldMessage) {
      if (message.type === "dev" && message.command === "reset") {
        held.clear();
        return;
      }
      const kind = kindOf(message);
      if (!kind) return;
      if (isBackToReal(kind, message)) held.delete(kind);
      else held.set(kind, { ...message });
    },
    forget(kind: HeldKind) {
      held.delete(kind);
    },
    clear() {
      held.clear();
    },
    // Whether a kind is held now (#619: Estelita's line starts no state while her state is pinned).
    holds(kind: HeldKind): boolean {
      return held.has(kind);
    },
    // The held messages in the fixed order, copies so no caller can change what is held.
    replay(): HeldMessage[] {
      return HELD_KINDS.flatMap((kind) => {
        const message = held.get(kind);
        return message ? [{ ...message }] : [];
      });
    },
  };
}

export type DevOverrides = ReturnType<typeof createDevOverrides>;
