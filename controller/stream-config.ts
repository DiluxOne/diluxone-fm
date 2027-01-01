// The transmission's file (#597): the validated transmission settings (Administración > Al aire > Transmisión) written
// to FM_RUN_DIR/<station>/stream.json for infra/stream.sh and infra/lib/screen-size.sh, which read it at their start and fall
// back to today's 720p30, 3000 kbps, 128 kbps and 2 s keyframes when it is missing or invalid, so the video never waits
// on the controller. It holds numbers and `live|test` only, never a key: the key itself is picked inside stream.sh,
// which already reads secrets.env. A saved change restarts the stream through the on-air watchdog's trigger files
// (#414): the browser step (the browser and fm-stream), or the stack step when the resolution changed (the display,
// PulseAudio, the browser and fm-stream). Never a signal.
import fs from "node:fs";
import path from "node:path";
import { writeRestartTrigger } from "./music-health.ts";
import { restartFiles, streamConfigFile } from "./paths.ts";
import type { Settings, SettingsCheck, SettingsStore, Transmission } from "./settings.ts";

export type StreamConfig = { width: number; height: number; fps: number; videoKbps: number; audioKbps: number; keyframeSeconds: number; streamKey: "live" | "test" };

const SIZES = { "720p30": { width: 1280, height: 720, fps: 30 }, "1080p30": { width: 1920, height: 1080, fps: 30 } } as const;

export function streamConfigOf(t: Transmission): StreamConfig {
  const size = SIZES[t.resolution] ?? SIZES["720p30"];
  return { ...size, videoKbps: t.videoKbps, audioKbps: t.audioKbps, keyframeSeconds: t.keyframeSeconds, streamKey: t.streamKey };
}

// Written atomically: a temporary file in the same folder, then renamed over the old one.
export function writeStreamConfig(file: string, config: StreamConfig): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(config)}\n`, { mode: 0o644 });
  fs.renameSync(tmp, file);
}

// Whether each stream key is loaded on the station: present or missing, never its value.
export type StreamKeys = { live: boolean; test: boolean };
export const streamKeysOf = (env: Record<string, string | undefined>): StreamKeys => ({ live: Boolean(env.YT_STREAM_KEY), test: Boolean(env.YT_TEST_STREAM_KEY) });

// A chosen key that is not loaded on this station is refused, and the previous choice stays (only whether it is set
// is looked at; its value is never read here beyond that). The admin's process (#598) has no key: it asks what the
// station last said of its own (null while it is not connected: nobody knows, so the key does not change).
export function streamKeyCheck(source: Record<string, string | undefined> | (() => StreamKeys | null)): SettingsCheck {
  return (next, before) => {
    const key = next.transmission.streamKey;
    if (key === before.transmission.streamKey) return null;
    const keys = typeof source === "function" ? source() : streamKeysOf(source);
    if (!keys) return "La radio no está conectada: la clave de transmisión se cambia cuando vuelva";
    if (key === "test" && !keys.test) return "No hay clave de prueba cargada en esta radio";
    if (key === "live" && !keys.live) return "No hay clave real cargada en esta radio";
    return null;
  };
}

const same = (a: StreamConfig, b: StreamConfig) => JSON.stringify(a) === JSON.stringify(b);

// Writes the file now (at start, without a restart) and after every save that changes the transmission, then touches
// the restart trigger the change needs. Answers a stop function.
export function watchTransmission(store: SettingsStore, env: Record<string, string | undefined>, o: { log?: (line: string) => void; now?: () => number } = {}): () => void {
  const file = streamConfigFile(env);
  const log = o.log ?? (() => {});
  const now = o.now ?? Date.now;
  let current = streamConfigOf(store.get().transmission);
  try {
    writeStreamConfig(file, current);
  } catch (err) {
    log(`stream config: not written (${(err as NodeJS.ErrnoException)?.code || "error"}); stream.sh keeps its defaults`);
  }
  const onChange = (settings: Settings) => {
    const next = streamConfigOf(settings.transmission);
    if (same(next, current)) return;
    const resized = next.width !== current.width || next.height !== current.height;
    current = next;
    try {
      writeStreamConfig(file, next);
    } catch (err) {
      log(`stream config: not written (${(err as NodeJS.ErrnoException)?.code || "error"})`);
      return;
    }
    const triggers = restartFiles(env);
    writeRestartTrigger(resized ? triggers.stack : triggers.browser, now(), log);
    log(`stream config: ${next.width}x${next.height} at ${next.fps} fps, ${next.videoKbps}k video, ${next.audioKbps}k audio, keyframe ${next.keyframeSeconds} s, ${next.streamKey} key; ${resized ? "stack" : "browser"} restart asked`);
  };
  store.on("change", onChange);
  return () => store.off("change", onChange);
}
