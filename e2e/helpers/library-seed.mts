// The library of an E2E stack (#596). The specs seed the library as a radio held it before #596 (library.json and
// bucket folders, the layout npm run library:migrate moves); e2e/stack.ts runs `migrate` before the radio starts, as
// infra/provision.sh does on a real one. A spec's fixture files may share their bytes (hard links of one MP3) and carry
// a made-up sha256, so each file is first rewritten with its id appended (its own content) and its real sha256.
// Run with Node (type stripping), not inside Playwright:
//   node e2e/helpers/library-seed.mts migrate <dataDir>
//   node e2e/helpers/library-seed.mts view <dataDir>   → the station's tracks (id, status, rating, name) as JSON
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { foldTrackName, Library } from "../../controller/library.ts";
import { migrateLibrary } from "../../controller/library-migrate.ts";
import { Storage } from "../../controller/storage.ts";
import { LibraryRepo } from "../../controller/store/repos.ts";

const [command, dataDir] = process.argv.slice(2);
const dir = path.join(dataDir, "library");
const storage = await Storage.connect({ FM_DATABASE_URL: fs.readFileSync(`${dataDir}.db-url`, "utf8"), FM_DATABASE_POOL_MAX: "1" });
try {
  if (command === "migrate") {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "library.json"), "utf8"));
    // A track a spec left without its file (Faltan los archivos) has its row only: the migration would refuse it.
    const repo = new LibraryRepo(storage.db);
    const gone = manifest.tracks.filter((t: { file: string }) => !fs.existsSync(path.join(dir, t.file)));
    for (const t of gone) {
      const { file: _, ...row } = { ...t, sizeBytes: 1 };
      await repo.insert(row, t.name === undefined ? null : foldTrackName(t.name));
      await repo.setStation(storage.station, t.id, t.status, t.rating, null);
    }
    manifest.tracks = manifest.tracks.filter((t: unknown) => !gone.includes(t));
    for (const t of manifest.tracks) {
      const file = path.join(dir, t.file);
      const bytes = Buffer.concat([fs.readFileSync(file), Buffer.from(`TAG${t.id}`)]);
      fs.rmSync(file);
      fs.writeFileSync(file, bytes);
      t.sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    }
    fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify(manifest));
    await migrateLibrary({ dir, db: storage.db, station: storage.station, blobs: null });
  } else if (command === "view") {
    const library = await Library.open({ dir, db: storage.db, station: storage.station });
    process.stdout.write(JSON.stringify(library.tracks().map((t) => ({ id: t.id, status: t.status, rating: t.rating, name: t.name ?? null }))));
  } else throw new Error(`unknown command ${command}`);
} finally {
  await storage.close();
}
