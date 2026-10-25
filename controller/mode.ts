// The one place that decides the mode (FM_MODE). Production is the default: unset, empty or anything other
// than exactly "development" is production. Emulation (fake chat and audience, scene commands, a fresh-stream
// reset) exists only in development, and has to be opted into.
export type Mode = "development" | "production";

export function modeFrom(env: Record<string, string | undefined>): Mode {
  return env.FM_MODE === "development" ? "development" : "production";
}

// Each entry point runs in its own mode and refuses an environment that says the other one:
// npm run dev refuses FM_MODE=production, npm run control refuses FM_MODE=development.
export function requireMode(expected: Mode, env: Record<string, string | undefined>): Mode {
  const said = env.FM_MODE;
  if (said && said !== expected && (said === "production" || said === "development")) {
    throw new Error(`this entry point runs in ${expected} mode, but the environment says FM_MODE=${said}; refusing to start`);
  }
  return expected;
}
