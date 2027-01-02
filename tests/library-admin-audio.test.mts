// Sala de escucha in the admin's own process (#598): GET /api/library/<id>/audio plays a track from the storage, never
// from the station: brought to a folder of the admin's, checked against its sha256 and only then sent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanAudio } from "../controller/admin-app.ts";
import { LIBRARY_CONTAINER, memoryBlobStore } from "../controller/blob-store.ts";
import { LibraryRepo } from "../controller/store/repos.ts";
import { startTestAdmin } from "./helpers/admin-app.mts";
import { libraryTrack, trackBytes } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";

async function adminWith(ids: string[]) {
  const storage = await openTestStorage();
  const repo = new LibraryRepo(storage.db);
  const downloads: string[] = [];
  const memory = memoryBlobStore();
  const blobs = { ...memory, download: (c: string, n: string, f: string) => (downloads.push(n), memory.download(c, n, f)) };
  const sha: Record<string, string> = {};
  for (const id of ids) {
    const { file: _, ...track } = libraryTrack(id);
    await repo.insert({ ...track, sizeBytes: 1, status: "pending", rating: null }, null);
    await memory.upload(LIBRARY_CONTAINER, `${track.sha256}.mp3`, trackBytes(id));
    sha[id] = track.sha256;
  }
  return { admin: await startTestAdmin({ storage, blobs }), memory, downloads, sha };
}

test("a pending track plays from the storage, whole or by a byte range, and is brought once", async () => {
  const { admin, downloads, sha } = await adminWith(["cumbia-arriba-01"]);
  try {
    const bytes = trackBytes("cumbia-arriba-01");
    const whole = await admin.request("GET", "/api/library/cumbia-arriba-01/audio");
    assert.equal(whole.status, 200);
    assert.equal(whole.headers["content-type"], "audio/mpeg");
    assert.ok(whole.bytes.equals(bytes));
    const part = await admin.request("GET", "/api/library/cumbia-arriba-01/audio", undefined, { range: "bytes=10-19" });
    assert.equal(part.status, 206);
    assert.equal(part.headers["content-range"], `bytes 10-19/${bytes.length}`);
    assert.ok(part.bytes.equals(bytes.subarray(10, 20)));
    assert.deepEqual(downloads, [`${sha["cumbia-arriba-01"]}.mp3`]);
  } finally {
    await admin.close();
  }
});

test("a blob that is not its sha256 never plays, and neither does an unknown id", async () => {
  const { admin, memory, sha } = await adminWith(["cumbia-arriba-01"]);
  try {
    memory.containers.get(LIBRARY_CONTAINER)!.set(`${sha["cumbia-arriba-01"]}.mp3`, Buffer.from("another file"));
    assert.equal((await admin.request("GET", "/api/library/cumbia-arriba-01/audio")).status, 404);
    assert.equal((await admin.request("GET", "/api/library/cumbia-arriba-99/audio")).status, 404);
    assert.equal((await admin.request("GET", "/api/library/..%2f..%2fetc%2fpasswd/audio")).status, 404);
  } finally {
    await admin.close();
  }
});

test("approving a track brings no file to the admin: only the station plays it", async () => {
  const { admin, downloads } = await adminWith(["cumbia-arriba-01"]);
  try {
    const res = await admin.request("POST", "/api/library/approve", { id: "cumbia-arriba-01" });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "approved");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(downloads, []);
  } finally {
    await admin.close();
  }
});

test("the admin's folder keeps the last tracks brought only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-clean-audio-"));
  try {
    for (const [i, name] of ["old.mp3", "newer.mp3", "newest.mp3"].entries()) {
      fs.writeFileSync(path.join(dir, name), "x");
      fs.utimesSync(path.join(dir, name), 1000 + i, 1000 + i);
    }
    cleanAudio(dir, 2);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["newer.mp3", "newest.mp3"]);
    cleanAudio(path.join(dir, "gone"), 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
