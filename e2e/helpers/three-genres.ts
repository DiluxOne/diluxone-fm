// A library for the vote's specs (#486, #518): six approved tracks (library.minApproved) for cumbia, rock and pop in
// every vibe, so the closed vote offers exactly those three, numbered 1 Cumbia, 2 Rock, 3 Pop.
import fs from "node:fs";
import path from "node:path";

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz).
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

// Six approved tracks (library.minApproved) for cumbia, rock and pop in every vibe: three eligible genres.
export function seedThreeGenres(dataDir: string) {
  const dir = path.join(dataDir, "library");
  const tracks = ["cumbia", "rock", "pop"].flatMap((genre) =>
    ["tranqui", "arriba", "de noche"].flatMap((vibe) =>
      Array.from({ length: 6 }, (_, i) => {
        const id = `${genre}-${vibe.replace(" ", "-")}-0${i + 1}`;
        return {
          id, genre, vibe, file: `${genre}-${vibe.replace(" ", "-")}/${id}.mp3`, durationSeconds: 26.122, bpm: 100, key: null, loudnessLufs: -16, gainDb: 0,
          sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status: "approved", rating: null, importedAt: "2026-12-16T12:00:00.000Z",
          provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: `instrumental ${genre}` },
        };
      }),
    ),
  );
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), mp3(20));
  }
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
}
