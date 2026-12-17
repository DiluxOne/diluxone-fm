// Fixtures for the library's tests (#485): a tiny valid MP3 (silent MPEG-1 Layer III frames) and a fake ffmpeg
// that prints an ebur128 summary, so the import's loudness runs without ffmpeg installed.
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

// A manifest entry for tests that need a library without importing: `status` and `rating` as given.
export function libraryTrack(id, { status = "approved", rating = null, durationSeconds = 180, gainDb = 0 } = {}) {
  const m = /^(.+)-(tranqui|arriba|de-noche)-(\d+)$/.exec(id);
  const bucket = `${m[1]}-${m[2]}`;
  const [genre, style] = m[1].split("-");
  return {
    id,
    genre: style ? `${genre}/${style}` : genre,
    vibe: m[2] === "de-noche" ? "de noche" : m[2],
    file: `${bucket}/${id}.mp3`,
    durationSeconds,
    bpm: null,
    key: null,
    loudnessLufs: -16 - gainDb,
    gainDb,
    sha256: id.split("").map((c) => c.charCodeAt(0).toString(16)).join("").padEnd(64, "0").slice(0, 64),
    status,
    rating,
    importedAt: "2026-12-16T12:00:00.000Z",
    provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: "instrumental test track" },
  };
}

// Writes a library folder with these entries and a small MP3 for each.
export function writeLibrary(dir, tracks) {
  fs.mkdirSync(dir, { recursive: true });
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), mp3Bytes(20));
  }
  fs.writeFileSync(path.join(dir, "library.json"), `${JSON.stringify({ version: 1, tracks }, null, 2)}\n`);
  return dir;
}

// `count` manifest entries spread over `buckets` in turn (ids "<bucket>-01", "<bucket>-02", …), all with `status`.
export function libraryTracks(count, { buckets = ["cumbia-tranqui", "rock-arriba", "reggae-de-noche"], status = "pending" } = {}) {
  return Array.from({ length: count }, (_, i) => libraryTrack(`${buckets[i % buckets.length]}-${String(Math.floor(i / buckets.length) + 1).padStart(2, "0")}`, { status }));
}
