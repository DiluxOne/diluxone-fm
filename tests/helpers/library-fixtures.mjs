// Fixtures for the library's tests (#485): a tiny valid MP3 (silent MPEG-1 Layer III frames) and a fake ffmpeg
// that prints an ebur128 summary, so the import's loudness runs without ffmpeg installed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// `frames` MPEG-1 Layer III frames at 128 kbps, 44.1 kHz, no padding: 417 bytes and 1152 samples each.
export function mp3Bytes(frames) {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}

// A directory holding an `ffmpeg` that prints what `ffmpeg -af ebur128` prints at its end, with `lufs` integrated.
export function fakeFfmpeg(dir, lufs) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "ffmpeg");
  fs.writeFileSync(
    file,
    `#!/bin/sh
cat >&2 <<'EOF'
[Parsed_ebur128_0 @ 0x0] Summary:

  Integrated loudness:
    I:         ${lufs.toFixed(1)} LUFS
    Threshold: -30.0 LUFS

  Loudness range:
    LRA:         5.0 LU
EOF
exit 0
`,
  );
  fs.chmodSync(file, 0o755);
  return dir;
}

// A track's file: a small MP3 followed by its id, so every track's bytes (and sha256) are its own.
export function trackBytes(id) {
  return Buffer.concat([mp3Bytes(20), Buffer.from(`TAG${id}`)]);
}
export const sha256Of = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

// A track for tests that need a library without importing: `status` and `rating` as given; its sha256 is the real
// hash of trackBytes(id). `file` is where the old manifest (before #596) kept it, for the migration's tests.
export function libraryTrack(id, { status = "approved", rating = null, durationSeconds = 180, gainDb = 0, name } = {}) {
  const m = /^(.+)-(tranqui|arriba|de-noche)-(\d+)$/.exec(id);
  const bucket = `${m[1]}-${m[2]}`;
  const [genre, style] = m[1].split("-");
  return {
    id,
    ...(name !== undefined && { name }),
    genre: style ? `${genre}/${style}` : genre,
    vibe: m[2] === "de-noche" ? "de noche" : m[2],
    file: `${bucket}/${id}.mp3`,
    durationSeconds,
    bpm: null,
    key: null,
    loudnessLufs: -16 - gainDb,
    gainDb,
    sha256: sha256Of(trackBytes(id)),
    status,
    rating,
    importedAt: "2026-12-16T12:00:00.000Z",
    provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: "instrumental test track" },
  };
}

// Writes a library folder as it was before #596: bucket folders and library.json (what library:migrate reads).
export function writeOldLibrary(dir, tracks) {
  fs.mkdirSync(dir, { recursive: true });
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), trackBytes(t.id));
  }
  fs.writeFileSync(path.join(dir, "library.json"), `${JSON.stringify({ version: 1, tracks }, null, 2)}\n`);
  return dir;
}
export const writeLibrary = writeOldLibrary;

// `count` manifest entries spread over `buckets` in turn (ids "<bucket>-01", "<bucket>-02", …), all with `status`.
export function libraryTracks(count, { buckets = ["cumbia-tranqui", "rock-arriba", "reggae-de-noche"], status = "pending" } = {}) {
  return Array.from({ length: count }, (_, i) => libraryTrack(`${buckets[i % buckets.length]}-${String(Math.floor(i / buckets.length) + 1).padStart(2, "0")}`, { status }));
}

// A directory holding a `claude` that answers the track names' schema (#501, schema/track-names.schema.json) the way
// `claude -p` does: one line per call in $CLAUDE_CONFIG_DIR/calls.jsonl (the arguments and the input), each new track
// named "Ola de Ajó N" (N past the names already taken), and the usage of a paid call. With a `bad` file in
// $CLAUDE_CONFIG_DIR, the first call names every track after an artist, so the retry is what names them.
export function fakeClaude(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "claude");
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.CLAUDE_CONFIG_DIR || "";
let raw = "";
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  const input = JSON.parse(raw || "{}");
  const log = path.join(dir, "calls.jsonl");
  const first = !fs.existsSync(log);
  if (dir) fs.appendFileSync(log, JSON.stringify({ args: process.argv.slice(2), input }) + "\\n");
  const bad = first && dir && fs.existsSync(path.join(dir, "bad"));
  const start = (input.taken || []).length;
  const names = (input.tracks || []).map((t, i) => ({ id: t.id, name: bad ? "Una de Soda Stereo" : "Ola de Ajó " + (start + i + 1) }));
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, subtype: "success", structured_output: { names }, usage: { input_tokens: 700, output_tokens: 90 }, total_cost_usd: 0.0123 }));
});
`,
  );
  fs.chmodSync(file, 0o755);
  return dir;
}
