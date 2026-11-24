// What actually goes on air (#359): the page's own report (controller/music-health.ts) is the music bus inside Web
// Audio, so a sound lost between Chromium and PulseAudio still reads as playing. Every 30 s the controller reads one
// second of the `fm` sink's monitor, the same input fm-stream records, with one fixed ffmpeg command (an argument
// array, no shell, killed after 5 s), and turns it into a peak level in dBFS. Only that number is kept: no audio is
// stored or sent anywhere. A read that fails is "no measurement" (null), logged as a count and a reason, never a
// silence.
import { execFile as nodeExecFile } from "node:child_process";

export const ON_AIR_CHECK_MS = 30_000;
export const ON_AIR_READ_TIMEOUT_MS = 5_000;
export const ON_AIR_FLOOR_DB = -120; // all zeros (-Infinity) is shown and kept as this

// The peak of signed 16-bit little-endian samples, in dBFS: 0 at full scale, -Infinity for silence.
export function peakDb(pcm: Buffer): number {
  let peak = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const v = Math.abs(pcm.readInt16LE(i));
    if (v > peak) peak = v;
  }
  return peak === 0 ? -Infinity : 20 * Math.log10(Math.min(peak, 32767) / 32767);
}

export function onAirArgs(device: string): string[] {
  return ["-nostdin", "-loglevel", "error", "-f", "pulse", "-i", device, "-t", "1", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"];
}

type ExecFile = (
  file: string,
  args: string[],
  opts: { encoding: "buffer"; timeout: number; killSignal: NodeJS.Signals; maxBuffer: number; windowsHide: boolean },
  cb: (err: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null, stdout: Buffer) => void,
) => void;

const defaultExecFile: ExecFile = (file, args, opts, cb) => {
  nodeExecFile(file, args, opts, (err, stdout) => cb(err, stdout as Buffer));
};

// One reader per device: each call is one read, resolving to the level (clamped to the floor) or null.
export function createOnAirReader(deps: { device: string; execFile?: ExecFile; log?: (line: string) => void }): () => Promise<number | null> {
  const run = deps.execFile ?? defaultExecFile;
  const log = deps.log ?? (() => {});
  let failures = 0;
  const fail = (reason: string) => {
    failures++;
    log(JSON.stringify({ onAir: "no_reading", reason, failures }));
    return null;
  };
  return () =>
    new Promise((resolve) => {
      try {
        run("ffmpeg", onAirArgs(deps.device), { encoding: "buffer", timeout: ON_AIR_READ_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 1 << 20, windowsHide: true }, (err, stdout) => {
          if (err) {
            const reason = err.killed || err.signal ? "timeout" : typeof err.code === "string" ? err.code : typeof err.code === "number" ? `exit_${err.code}` : "error";
            return resolve(fail(reason));
          }
          if (!stdout || stdout.length < 2) return resolve(fail("empty"));
          resolve(Math.max(ON_AIR_FLOOR_DB, peakDb(stdout)));
        });
      } catch {
        resolve(fail("spawn"));
      }
    });
}
