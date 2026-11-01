// The scene server's environment, from an allow-list: it serves static files and reads only FM_SCENE_PORT, so it
// gets PATH and its port and nothing else. No API key, OAuth token or YT_ credential ever reaches its
// /proc/<pid>/environ (audit finding F-11).
export function sceneEnv(env: Record<string, string | undefined>, port: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (env.PATH !== undefined) out.PATH = env.PATH;
  out.FM_SCENE_PORT = String(port);
  return out;
}
