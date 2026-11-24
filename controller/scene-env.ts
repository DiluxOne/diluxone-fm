// The scene server's environment, from an allow-list: it serves static files and reads only FM_SCENE_PORT and, on the
// home target, FM_SCENE_PUBLIC_WS (its public socket, for its CSP; not a secret), so it gets PATH and those and
// nothing else. No API key, OAuth token or YT_ credential ever reaches its
// /proc/<pid>/environ (audit finding F-11).
export function sceneEnv(env: Record<string, string | undefined>, port: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (env.PATH !== undefined) out.PATH = env.PATH;
  out.FM_SCENE_PORT = String(port);
  if (env.FM_SCENE_PUBLIC_WS) out.FM_SCENE_PUBLIC_WS = env.FM_SCENE_PUBLIC_WS;
  return out;
}

// The pages whose browser may open the scene's socket (F-07): the scene's and the control center's own, local
// (127.0.0.1 and localhost) or public (FM_PUBLIC_ORIGIN, FM_SCENE_PUBLIC_ORIGIN). The socket's own public address
// (FM_SCENE_PUBLIC_WS) is no page of ours and is never on the list.
export function sceneOrigins(env: Record<string, string | undefined>, scenePort: number, controlPort: number): string[] {
  const origins = [scenePort, controlPort].flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]);
  for (const origin of [env.FM_PUBLIC_ORIGIN, env.FM_SCENE_PUBLIC_ORIGIN]) if (origin) origins.push(origin);
  return origins;
}
