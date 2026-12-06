// Monitor's on-air picture (#392): fm-stream's ffmpeg writes a 640x360 JPEG of what it encodes every 2 s to
// FM_ONAIR_FRAME (infra/stream.sh, a tmpfs under /run that systemd removes when the stream stops). The control
// server serves that one file, behind the admin guard, and says how old it is: a frame that stops changing, or is
// gone, means the stream is down. The path is fixed by the environment at start; no request names a file.
import fs from "node:fs";

export const FRAME_LIVE_MS = 10_000; // at most this old: live
export const FRAME_NO_SIGNAL_MS = 30_000; // older than this, or missing: no signal (stale in between)
export const FRAME_MAX_BYTES = 1 << 20; // a 640x360 JPEG is far smaller; anything bigger is not served

export type FrameState = "live" | "stale" | "no-signal" | "unconfigured";
export type FrameStatus = { state: FrameState; ageMs: number | null; at: number | null };

// The frame's state from its file's mtime: only the state, its age and its time, never the path.
export function frameStatus(file: string | undefined | null, now = Date.now()): FrameStatus {
  if (!file) return { state: "unconfigured", ageMs: null, at: null };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return { state: "no-signal", ageMs: null, at: null };
  }
  if (!stat.isFile()) return { state: "no-signal", ageMs: null, at: null };
  const at = Math.round(stat.mtimeMs);
  const ageMs = Math.max(0, now - at);
  const state: FrameState = ageMs <= FRAME_LIVE_MS ? "live" : ageMs <= FRAME_NO_SIGNAL_MS ? "stale" : "no-signal";
  return { state, ageMs, at };
}

// The frame's bytes, while it is live or stale: null when there is no file, no signal, an empty file or one over
// the cap. Read whole in one go: ffmpeg's -atomic_writing replaces the file by a rename, never writes it in place.
export function readFrame(file: string | undefined | null, now = Date.now()): Buffer | null {
  const status = frameStatus(file, now);
  if (status.state !== "live" && status.state !== "stale") return null;
  let fd: number | null = null;
  try {
    fd = fs.openSync(file as string, "r");
    const size = fs.fstatSync(fd).size;
    if (size === 0 || size > FRAME_MAX_BYTES) return null;
    const buf = Buffer.alloc(size);
    let read = 0;
    while (read < size) {
      const n = fs.readSync(fd, buf, read, size - read, read);
      if (n === 0) break;
      read += n;
    }
    return read === size ? buf : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
