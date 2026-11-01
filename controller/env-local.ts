// A tiny loader for `.env.local` (git-ignored) on the laptop, so an ANTHROPIC_API_KEY can live outside the shell
// for npm run dev and the laptop tools (bench, eval). It reads the file only in development: the production entry
// point (npm run control) never loads it, so a stray .env.local in the VM's checkout is ignored (audit F-11). It
// never overrides what the environment already says and never prints values. On the VM, secrets come from
// /etc/diluxone/secrets.env through systemd instead.
import fs from "node:fs";
import path from "node:path";
import type { Mode } from "./mode.ts";

const LINE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/;

// Returns the names it loaded; none in production, where the file is not even read.
export function loadEnvLocal(dir: string, env: Record<string, string | undefined>, mode: Mode): string[] {
  if (mode !== "development") return [];
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, ".env.local"), "utf8");
  } catch {
    return [];
  }
  const loaded: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const [, key, raw] = m;
    if (env[key] !== undefined) continue;
    env[key] = raw.replace(/^(["'])(.*)\1$/, "$2");
    loaded.push(key);
  }
  return loaded;
}
