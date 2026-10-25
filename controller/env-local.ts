// A tiny loader for `.env.local` (git-ignored) on the laptop, used only by the dev and control entry points so
// an ANTHROPIC_API_KEY can live outside the shell. It never overrides what the environment already says and
// never prints values. On the VM, secrets come from /etc/diluxone/secrets.env through systemd instead.
import fs from "node:fs";
import path from "node:path";

const LINE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/;

// Returns the names it loaded.
export function loadEnvLocal(dir: string, env: Record<string, string | undefined> = process.env): string[] {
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
